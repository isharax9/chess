import type {
  ApiErrorPayload,
  ClientWsMessage,
  CreateRoomRequest,
  CreateRoomResponse,
  JoinRoomRequest,
  JoinRoomResponse,
  PlayerColor,
  RoomInfoResponse,
  RoomSnapshot,
  ServerErrorCode,
  ServerWsMessage,
} from './protocol';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach Apex Chess server. Check your connection.');
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON error body
  }

  if (!response.ok) {
    const errPayload = data as Partial<ApiErrorPayload> | null;
    throw new ApiError(
      response.status,
      errPayload?.error ?? `HTTP_${response.status}`,
      errPayload?.message ?? `Request failed (${response.status}).`,
    );
  }

  return data as T;
}

export async function createRoom(req: CreateRoomRequest): Promise<CreateRoomResponse> {
  return requestJson<CreateRoomResponse>('/api/rooms', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export async function getRoomInfo(roomCode: string): Promise<RoomInfoResponse> {
  return requestJson<RoomInfoResponse>(`/api/rooms/${encodeURIComponent(roomCode)}`, {
    method: 'GET',
  });
}

export async function joinRoom(roomCode: string, req: JoinRoomRequest): Promise<JoinRoomResponse> {
  return requestJson<JoinRoomResponse>(`/api/rooms/${encodeURIComponent(roomCode)}/join`, {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

// ============================================================================
// Session Storage Persistence (survives accidental Safari / browser refreshes)
// ============================================================================

export interface StoredRoomSession {
  roomCode: string;
  playerToken: string;
  playerName: string;
}

const SESSION_PREFIX = 'apexchess_room_session_';
const DISPLAY_NAME_KEY = 'apexchess_display_name';

export function saveRoomSession(session: StoredRoomSession): void {
  try {
    window.sessionStorage.setItem(`${SESSION_PREFIX}${session.roomCode}`, JSON.stringify(session));
  } catch {
    // Ignore private mode restrictions
  }
}

export function loadRoomSession(roomCode: string): StoredRoomSession | null {
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_PREFIX}${roomCode}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredRoomSession>;
    if (
      typeof parsed.roomCode === 'string' &&
      typeof parsed.playerToken === 'string' &&
      parsed.playerToken.length > 0
    ) {
      return {
        roomCode: parsed.roomCode,
        playerToken: parsed.playerToken,
        playerName: typeof parsed.playerName === 'string' ? parsed.playerName : 'Guest',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearRoomSession(roomCode: string): void {
  try {
    window.sessionStorage.removeItem(`${SESSION_PREFIX}${roomCode}`);
  } catch {
    // Ignore
  }
}

export function loadSavedDisplayName(): string {
  try {
    return window.localStorage.getItem(DISPLAY_NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveDisplayName(name: string): void {
  try {
    const trimmed = name.trim();
    if (trimmed) {
      window.localStorage.setItem(DISPLAY_NAME_KEY, trimmed.slice(0, 24));
    }
  } catch {
    // Ignore
  }
}

// ============================================================================
// Resilient WebSocket Room Client
// ============================================================================

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'unauthorized';

export interface OnlineRoomSocketCallbacks {
  onStatusChange: (status: ConnectionStatus) => void;
  onWelcome: (assignedColor: PlayerColor, snapshot: RoomSnapshot, receivedAtLocalMs: number) => void;
  onState: (snapshot: RoomSnapshot, receivedAtLocalMs: number) => void;
  onServerError: (code: ServerErrorCode, message: string) => void;
}

const BACKOFF_STEPS_MS = [750, 1500, 3000, 5000, 8000];
export const HEARTBEAT_INTERVAL_MS = 10_000;
export const PONG_TIMEOUT_MS = 5_000;
export const LIVENESS_PROBE_TIMEOUT_MS = 3_500;
export const CONNECT_TIMEOUT_MS = 8_000;

function generateClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class OnlineRoomSocket {
  private readonly roomCode: string;
  private readonly playerToken: string;
  private readonly cid: string = generateClientId();
  private readonly callbacks: OnlineRoomSocketCallbacks;

  private ws: WebSocket | null = null;
  private closed = false;
  private hasConnectedOnce = false;
  private welcomed = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingMessages: ClientWsMessage[] = [];

  private readonly handleOnline = (): void => {
    this.handleResumeSignal();
  };

  private readonly handleVisibility = (): void => {
    if (document.visibilityState === 'visible') {
      this.handleResumeSignal();
    }
  };

  constructor(roomCode: string, playerToken: string, callbacks: OnlineRoomSocketCallbacks) {
    this.roomCode = roomCode;
    this.playerToken = playerToken;
    this.callbacks = callbacks;

    window.addEventListener('online', this.handleOnline);
    document.addEventListener('visibilitychange', this.handleVisibility);

    this.connect();
  }

  public getClientId(): string {
    return this.cid;
  }

  public hasQueuedMove(clientMoveIndex: number): boolean {
    return this.pendingMessages.some(
      (msg) => msg.type === 'move' && msg.clientMoveIndex === clientMoveIndex,
    );
  }

  private buildWsUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/api/rooms/${encodeURIComponent(
      this.roomCode,
    )}/ws?token=${encodeURIComponent(this.playerToken)}&cid=${encodeURIComponent(this.cid)}`;
  }

  private handleResumeSignal(): void {
    if (this.closed) return;
    const readyState = this.ws?.readyState;
    if (readyState === WebSocket.CONNECTING) {
      // Let the in-flight handshake finish instead of racing a second socket
      return;
    }
    if (readyState === WebSocket.OPEN) {
      this.probeLiveness();
      return;
    }
    this.attempt = 0;
    this.clearReconnectTimer();
    this.connect();
  }

  private detachAndCloseSocket(reason: string): void {
    this.clearConnectTimeout();
    this.stopHeartbeat();
    this.clearPongTimeout();
    this.welcomed = false;

    const old = this.ws;
    if (!old) return;
    this.ws = null;
    old.onopen = null;
    old.onmessage = null;
    old.onerror = null;
    old.onclose = null;
    try {
      old.close(1000, reason);
    } catch {
      // Ignore close errors on already-closed sockets
    }
  }

  private connect(): void {
    if (this.closed) return;
    this.clearReconnectTimer();
    this.detachAndCloseSocket('Replacing socket');

    this.callbacks.onStatusChange(this.hasConnectedOnce ? 'reconnecting' : 'connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.buildWsUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    this.connectTimeoutTimer = globalThis.setTimeout(() => {
      this.connectTimeoutTimer = null;
      if (this.closed || this.ws !== ws) return;
      if (ws.readyState === WebSocket.CONNECTING) {
        this.detachAndCloseSocket('Connect timeout');
        this.callbacks.onStatusChange('reconnecting');
        this.scheduleReconnect();
      }
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.closed || this.ws !== ws) {
        try {
          ws.close(1000, 'Stale socket');
        } catch {
          // Ignore
        }
        return;
      }
      this.clearConnectTimeout();
      this.hasConnectedOnce = true;
      this.attempt = 0;
      this.callbacks.onStatusChange('connected');
      this.startHeartbeat();
    };

    ws.onmessage = (event) => {
      if (this.closed || this.ws !== ws) return;
      // Any message from the server proves socket liveness
      this.clearPongTimeout();

      const receivedAt = Date.now();
      let msg: ServerWsMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerWsMessage;
      } catch {
        return;
      }

      switch (msg.type) {
        case 'welcome':
          this.welcomed = true;
          this.callbacks.onWelcome(msg.assignedColor, msg.snapshot, receivedAt);
          this.flushQueueAfterWelcome(msg.snapshot);
          break;
        case 'state':
          this.callbacks.onState(msg.snapshot, receivedAt);
          break;
        case 'error':
          if (msg.code === 'UNAUTHORIZED') {
            this.closed = true;
            this.detachAndCloseSocket('Unauthorized');
            this.callbacks.onStatusChange('unauthorized');
          }
          this.callbacks.onServerError(msg.code, msg.message);
          break;
        case 'pong':
          // Watchdog cleared above
          break;
      }
    };

    ws.onerror = () => {
      // onclose (or connect/pong watchdog) handles reconnect
    };

    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.welcomed = false;
      this.clearConnectTimeout();
      this.stopHeartbeat();
      this.clearPongTimeout();

      if (this.closed) {
        this.callbacks.onStatusChange('disconnected');
        return;
      }

      // Server replaced this socket with a newer connection from another tab/device.
      // Pause auto-reconnect to avoid fighting; user can recover anytime via reconnectNow().
      if (event.code === 4000) {
        this.closed = true;
        this.callbacks.onStatusChange('disconnected');
        return;
      }

      // Explicit auth/policy rejection -> clear session and fall back to Join Card.
      if (event.code === 4001 || event.code === 1008) {
        this.closed = true;
        this.callbacks.onStatusChange('unauthorized');
        return;
      }

      // 4002 (same-client superseded) and all transient close codes (including 1006) keep retrying cleanly.
      this.callbacks.onStatusChange('reconnecting');
      this.scheduleReconnect();
    };
  }

  public reconnectNow(): void {
    this.closed = false;
    this.attempt = 0;
    this.clearReconnectTimer();
    this.detachAndCloseSocket('Manual reconnect');
    this.connect();
  }

  private probeLiveness(): void {
    this.sendPingWithWatchdog(LIVENESS_PROBE_TIMEOUT_MS);
  }

  private sendPingWithWatchdog(timeoutMs: number): void {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const targetWs = this.ws;

    try {
      targetWs.send(JSON.stringify({ type: 'ping', ts: Date.now() } satisfies ClientWsMessage));
    } catch {
      this.detachAndCloseSocket('Ping send failed');
      this.attempt = 0;
      this.callbacks.onStatusChange('reconnecting');
      this.connect();
      return;
    }

    this.clearPongTimeout();
    this.pongTimeoutTimer = globalThis.setTimeout(() => {
      this.pongTimeoutTimer = null;
      if (this.closed || this.ws !== targetWs) return;
      this.detachAndCloseSocket('Pong timeout');
      this.attempt = 0;
      this.callbacks.onStatusChange('reconnecting');
      this.connect();
    }, timeoutMs);
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    this.clearReconnectTimer();
    const baseDelay = BACKOFF_STEPS_MS[Math.min(this.attempt, BACKOFF_STEPS_MS.length - 1)];
    const jitter = Math.floor(Math.random() * 250);
    this.attempt += 1;
    this.reconnectTimer = globalThis.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, baseDelay + jitter);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearConnectTimeout(): void {
    if (this.connectTimeoutTimer !== null) {
      globalThis.clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
  }

  private clearPongTimeout(): void {
    if (this.pongTimeoutTimer !== null) {
      globalThis.clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = null;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = globalThis.setInterval(() => {
      this.sendPingWithWatchdog(PONG_TIMEOUT_MS);
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      globalThis.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private flushQueueAfterWelcome(snapshot: RoomSnapshot): void {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN || !this.welcomed) return;
    const queued = this.pendingMessages;
    this.pendingMessages = [];

    for (const msg of queued) {
      if (msg.type === 'move') {
        if (snapshot.status !== 'PLAYING' || msg.clientMoveIndex !== snapshot.uciMoves.length) {
          continue;
        }
      }
      try {
        this.ws.send(JSON.stringify(msg));
      } catch {
        if (msg.type === 'move') {
          this.pendingMessages.push(msg);
        }
        this.detachAndCloseSocket('Flush send failed');
        this.callbacks.onStatusChange('reconnecting');
        this.scheduleReconnect();
        return;
      }
    }
  }

  private queueMessage(msg: ClientWsMessage): void {
    if (msg.type === 'move') {
      this.pendingMessages = this.pendingMessages.filter((m) => m.type !== 'move');
    }
    this.pendingMessages.push(msg);
  }

  private send(msg: ClientWsMessage, queueIfOffline = false): void {
    if (this.closed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.welcomed) {
      try {
        this.ws.send(JSON.stringify(msg));
      } catch {
        if (queueIfOffline) {
          this.queueMessage(msg);
        }
        this.detachAndCloseSocket('Send failed');
        this.callbacks.onStatusChange('reconnecting');
        this.scheduleReconnect();
      }
    } else if (queueIfOffline) {
      this.queueMessage(msg);
    }
  }

  public sendMove(uci: string, clientMoveIndex: number): void {
    this.send({ type: 'move', uci, clientMoveIndex }, true);
  }

  public offerDraw(): void {
    this.send({ type: 'offer_draw' });
  }

  public respondDraw(accept: boolean): void {
    this.send({ type: 'respond_draw', accept });
  }

  public resign(): void {
    this.send({ type: 'resign' });
  }

  public abort(): void {
    this.send({ type: 'abort' });
  }

  public offerRematch(): void {
    this.send({ type: 'offer_rematch' });
  }

  public respondRematch(accept: boolean): void {
    this.send({ type: 'respond_rematch', accept });
  }

  public close(): void {
    this.closed = true;
    this.clearReconnectTimer();
    this.detachAndCloseSocket('Client closed');
    window.removeEventListener('online', this.handleOnline);
    document.removeEventListener('visibilitychange', this.handleVisibility);
  }
}
