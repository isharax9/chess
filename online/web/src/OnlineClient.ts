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
const HEARTBEAT_INTERVAL_MS = 15_000;

export class OnlineRoomSocket {
  private readonly roomCode: string;
  private readonly playerToken: string;
  private readonly callbacks: OnlineRoomSocketCallbacks;

  private ws: WebSocket | null = null;
  private closed = false;
  private hasConnectedOnce = false;
  private attempt = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private pendingMessages: ClientWsMessage[] = [];

  private readonly handleOnline = (): void => {
    if (!this.closed && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
      this.attempt = 0;
      this.clearReconnectTimer();
      this.connect();
    }
  };

  private readonly handleVisibility = (): void => {
    if (
      document.visibilityState === 'visible' &&
      !this.closed &&
      (!this.ws || this.ws.readyState !== WebSocket.OPEN)
    ) {
      this.attempt = 0;
      this.clearReconnectTimer();
      this.connect();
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

  private buildWsUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/api/rooms/${encodeURIComponent(
      this.roomCode,
    )}/ws?token=${encodeURIComponent(this.playerToken)}`;
  }

  private connect(): void {
    if (this.closed) return;
    this.clearReconnectTimer();
    this.stopHeartbeat();

    this.callbacks.onStatusChange(this.hasConnectedOnce ? 'reconnecting' : 'connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.buildWsUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    ws.onopen = () => {
      if (this.closed || this.ws !== ws) {
        ws.close();
        return;
      }
      this.hasConnectedOnce = true;
      this.attempt = 0;
      this.callbacks.onStatusChange('connected');
      this.startHeartbeat();
      this.flushQueue();
    };

    ws.onmessage = (event) => {
      if (this.closed || this.ws !== ws) return;
      const receivedAt = Date.now();
      let msg: ServerWsMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerWsMessage;
      } catch {
        return;
      }

      switch (msg.type) {
        case 'welcome':
          this.callbacks.onWelcome(msg.assignedColor, msg.snapshot, receivedAt);
          break;
        case 'state':
          this.callbacks.onState(msg.snapshot, receivedAt);
          break;
        case 'error':
          if (msg.code === 'UNAUTHORIZED') {
            this.closed = true;
            this.stopHeartbeat();
            this.callbacks.onStatusChange('unauthorized');
          }
          this.callbacks.onServerError(msg.code, msg.message);
          break;
        case 'pong':
          // Heartbeat acknowledged
          break;
      }
    };

    ws.onerror = () => {
      // onclose will trigger reconnect handling
    };

    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopHeartbeat();

      if (this.closed) {
        this.callbacks.onStatusChange('disconnected');
        return;
      }

      // Server replaced this socket with a newer connection (e.g. duplicate tab) — do not reconnect-loop
      if (event.code === 4000) {
        this.closed = true;
        this.callbacks.onStatusChange('disconnected');
        return;
      }

      // If server rejected the initial handshake cleanly before ever connecting
      // with policy/auth codes, surface unauthorized so UI can fall back to Join Card.
      if (event.code === 4001 || event.code === 1008 || (!this.hasConnectedOnce && event.code === 1006 && this.attempt >= 1)) {
        this.closed = true;
        this.callbacks.onStatusChange('unauthorized');
        return;
      }

      this.callbacks.onStatusChange('reconnecting');
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    this.clearReconnectTimer();
    const baseDelay = BACKOFF_STEPS_MS[Math.min(this.attempt, BACKOFF_STEPS_MS.length - 1)];
    const jitter = Math.floor(Math.random() * 250);
    this.attempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.connect();
    }, baseDelay + jitter);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping', ts: Date.now() } satisfies ClientWsMessage));
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private flushQueue(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    while (this.pendingMessages.length > 0) {
      const next = this.pendingMessages.shift()!;
      this.ws.send(JSON.stringify(next));
    }
  }

  private send(msg: ClientWsMessage, queueIfOffline = false): void {
    if (this.closed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else if (queueIfOffline) {
      // Keep only the most recent move/action to avoid stale bursts
      if (msg.type === 'move') {
        this.pendingMessages = this.pendingMessages.filter((m) => m.type !== 'move');
      }
      this.pendingMessages.push(msg);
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
    this.stopHeartbeat();
    window.removeEventListener('online', this.handleOnline);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      try {
        this.ws.close(1000, 'Client closed');
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }
}
