import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONNECT_TIMEOUT_MS,
  HEARTBEAT_INTERVAL_MS,
  LIVENESS_PROBE_TIMEOUT_MS,
  OnlineRoomSocket,
  PONG_TIMEOUT_MS,
  type ConnectionStatus,
} from '../OnlineClient';
import type { RoomSnapshot } from '../protocol';

// ============================================================================
// Deterministic Mock WebSocket & Browser Environment
// ============================================================================

class MockWebSocket {
  public static readonly CONNECTING = 0;
  public static readonly OPEN = 1;
  public static readonly CLOSING = 2;
  public static readonly CLOSED = 3;

  public static instances: MockWebSocket[] = [];

  public readonly url: string;
  public readyState: number = MockWebSocket.CONNECTING;
  public sent: string[] = [];
  public closeCalls: Array<{ code?: number; reason?: string }> = [];

  public onopen: ((ev: Event) => void) | null = null;
  public onmessage: ((ev: MessageEvent) => void) | null = null;
  public onerror: ((ev: Event) => void) | null = null;
  public onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  public send(data: string): void {
    this.sent.push(data);
  }

  public close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    this.readyState = MockWebSocket.CLOSED;
  }

  public triggerOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.({} as Event);
  }

  public triggerMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  public triggerClose(code: number, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

function makeSnapshot(overrides: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    roomCode: 'K7M4NP',
    status: 'PLAYING',
    timeControlId: 'BLITZ_5_0',
    initialMs: 300_000,
    incrementMs: 0,
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    uciMoves: [],
    turn: 'WHITE',
    white: { name: 'Ishara', connected: true, disconnectDeadlineMs: null },
    black: { name: 'Alex', connected: true, disconnectDeadlineMs: null },
    whiteTimeMs: 300_000,
    blackTimeMs: 300_000,
    clockRunning: false,
    clockUpdatedAtMs: 1_000_000,
    serverNowMs: 1_000_000,
    drawOfferBy: null,
    rematchOfferBy: null,
    outcome: null,
    gameNumber: 1,
    ...overrides,
  };
}

describe('OnlineRoomSocket reconnect & liveness hygiene', () => {
  const windowListeners = new Map<string, Set<EventListener>>();
  const documentListeners = new Map<string, Set<EventListener>>();
  let visibilityState: DocumentVisibilityState = 'visible';

  const emitWindow = (event: string) => {
    windowListeners.get(event)?.forEach((fn) => fn({} as Event));
  };

  const emitVisibility = (next: DocumentVisibilityState) => {
    visibilityState = next;
    documentListeners.get('visibilitychange')?.forEach((fn) => fn({} as Event));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    windowListeners.clear();
    documentListeners.clear();
    visibilityState = 'visible';

    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.stubGlobal('window', {
      location: { protocol: 'https:', host: 'apex-chess-online.apexchess.workers.dev' },
      addEventListener: (ev: string, fn: EventListener) => {
        if (!windowListeners.has(ev)) windowListeners.set(ev, new Set());
        windowListeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: EventListener) => {
        windowListeners.get(ev)?.delete(fn);
      },
    });
    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (ev: string, fn: EventListener) => {
        if (!documentListeners.has(ev)) documentListeners.set(ev, new Set());
        documentListeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: EventListener) => {
        documentListeners.get(ev)?.delete(fn);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('appends a stable cid query parameter and does not open duplicate sockets during CONNECTING', () => {
    const statuses: ConnectionStatus[] = [];
    const client = new OnlineRoomSocket('K7M4NP', 'tok-1', {
      onStatusChange: (s) => statuses.push(s),
      onWelcome: () => {},
      onState: () => {},
      onServerError: () => {},
    });

    expect(MockWebSocket.instances).toHaveLength(1);
    const first = MockWebSocket.instances[0];
    expect(first.url).toContain('/api/rooms/K7M4NP/ws?token=tok-1&cid=');
    expect(first.url).toContain(`cid=${encodeURIComponent(client.getClientId())}`);

    // Visibility resume & online events while still CONNECTING must NOT open a second socket
    emitVisibility('visible');
    emitWindow('online');
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(statuses).toEqual(['connecting']);

    // Connect timeout (8s) detaches stalled socket and schedules reconnect with the same cid
    vi.advanceTimersByTime(CONNECT_TIMEOUT_MS);
    expect(first.closeCalls).toHaveLength(1);
    expect(statuses[statuses.length - 1]).toBe('reconnecting');

    vi.advanceTimersByTime(1_100);
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(MockWebSocket.instances[1].url).toBe(first.url);

    client.close();
  });

  it('probes an OPEN socket on visibility resume and tears down zombie sockets when pong times out', () => {
    const statuses: ConnectionStatus[] = [];
    const client = new OnlineRoomSocket('K7M4NP', 'tok-2', {
      onStatusChange: (s) => statuses.push(s),
      onWelcome: () => {},
      onState: () => {},
      onServerError: () => {},
    });

    const ws1 = MockWebSocket.instances[0];
    ws1.triggerOpen();
    ws1.triggerMessage({ type: 'welcome', assignedColor: 'WHITE', snapshot: makeSnapshot() });
    expect(statuses).toEqual(['connecting', 'connected']);

    // Returning to foreground sends an immediate ping liveness probe
    emitVisibility('visible');
    expect(ws1.sent).toHaveLength(1);
    expect(JSON.parse(ws1.sent[0]).type).toBe('ping');

    // If pong arrives before 3.5s, socket stays healthy
    vi.advanceTimersByTime(1_000);
    ws1.triggerMessage({ type: 'pong', ts: 1, serverNowMs: 2 });
    vi.advanceTimersByTime(LIVENESS_PROBE_TIMEOUT_MS);
    expect(MockWebSocket.instances).toHaveLength(1);

    // Next visibility resume hits a silent zombie socket (no pong in 3.5s) -> tears down & reconnects immediately
    emitVisibility('visible');
    expect(ws1.sent).toHaveLength(2);
    vi.advanceTimersByTime(LIVENESS_PROBE_TIMEOUT_MS);

    expect(ws1.closeCalls).toHaveLength(1);
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(statuses[statuses.length - 1]).toBe('reconnecting');

    // Also verify periodic 10s heartbeat + 5s pong watchdog on the new socket
    const ws2 = MockWebSocket.instances[1];
    ws2.triggerOpen();
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(ws2.sent.map((s) => JSON.parse(s).type)).toContain('ping');
    vi.advanceTimersByTime(PONG_TIMEOUT_MS);
    expect(ws2.closeCalls).toHaveLength(1);
    expect(MockWebSocket.instances).toHaveLength(3);

    client.close();
  });

  it('retries cleanly on 1006 without triggering unauthorized, and only unauthorized on 4001/1008', () => {
    const statuses: ConnectionStatus[] = [];
    const client = new OnlineRoomSocket('K7M4NP', 'tok-3', {
      onStatusChange: (s) => statuses.push(s),
      onWelcome: () => {},
      onState: () => {},
      onServerError: () => {},
    });

    // Repeated 1006 failures before first connect must keep retrying, never wipe session via unauthorized
    MockWebSocket.instances[0].triggerClose(1006);
    vi.advanceTimersByTime(1_200);
    expect(MockWebSocket.instances).toHaveLength(2);

    MockWebSocket.instances[1].triggerClose(1006);
    vi.advanceTimersByTime(2_000);
    expect(MockWebSocket.instances).toHaveLength(3);
    expect(statuses).not.toContain('unauthorized');

    // Explicit 4001 does mark unauthorized and stops reconnecting
    MockWebSocket.instances[2].triggerClose(4001);
    expect(statuses[statuses.length - 1]).toBe('unauthorized');
    vi.advanceTimersByTime(10_000);
    expect(MockWebSocket.instances).toHaveLength(3);

    client.close();
  });

  it('retries on 4002 (same-client superseded), stops on 4000 (another tab), and recovers on reconnectNow()', () => {
    const statuses: ConnectionStatus[] = [];
    const client = new OnlineRoomSocket('K7M4NP', 'tok-4', {
      onStatusChange: (s) => statuses.push(s),
      onWelcome: () => {},
      onState: () => {},
      onServerError: () => {},
    });

    const ws1 = MockWebSocket.instances[0];
    ws1.triggerOpen();

    // 4002 must retry cleanly
    ws1.triggerClose(4002, 'Superseded by reconnect');
    expect(statuses[statuses.length - 1]).toBe('reconnecting');
    vi.advanceTimersByTime(1_200);
    expect(MockWebSocket.instances).toHaveLength(2);

    const ws2 = MockWebSocket.instances[1];
    ws2.triggerOpen();

    // 4000 must transition to disconnected and stop auto-reconnecting
    ws2.triggerClose(4000, 'Replaced by another connection');
    expect(statuses[statuses.length - 1]).toBe('disconnected');
    vi.advanceTimersByTime(15_000);
    expect(MockWebSocket.instances).toHaveLength(2);

    // Visibility resume must NOT fight while paused in disconnected state
    emitVisibility('visible');
    expect(MockWebSocket.instances).toHaveLength(2);

    // Manual reconnectNow() immediately opens a fresh socket
    client.reconnectNow();
    expect(MockWebSocket.instances).toHaveLength(3);
    expect(statuses[statuses.length - 1]).toBe('reconnecting');

    MockWebSocket.instances[2].triggerOpen();
    expect(statuses[statuses.length - 1]).toBe('connected');

    client.close();
  });

  it('flushes queued moves only after welcome and drops stale queued moves', () => {
    const client = new OnlineRoomSocket('K7M4NP', 'tok-5', {
      onStatusChange: () => {},
      onWelcome: () => {},
      onState: () => {},
      onServerError: () => {},
    });

    // Queue move while still CONNECTING
    client.sendMove('e2e4', 0);
    expect(client.hasQueuedMove(0)).toBe(true);

    const ws1 = MockWebSocket.instances[0];
    ws1.triggerOpen();

    // Must NOT flush on onopen before welcome
    expect(ws1.sent).toHaveLength(0);

    // Welcome at moveIndex 0 flushes the matching move
    ws1.triggerMessage({
      type: 'welcome',
      assignedColor: 'WHITE',
      snapshot: makeSnapshot({ uciMoves: [], status: 'PLAYING' }),
    });
    expect(ws1.sent).toHaveLength(1);
    expect(JSON.parse(ws1.sent[0])).toEqual({ type: 'move', uci: 'e2e4', clientMoveIndex: 0 });
    expect(client.hasQueuedMove(0)).toBe(false);

    // Simulate reconnect with a stale queued move (index 1, but server already at ply 2)
    ws1.triggerClose(1006);
    client.sendMove('e7e5', 1);
    vi.advanceTimersByTime(1_200);
    const ws2 = MockWebSocket.instances[1];
    ws2.triggerOpen();
    ws2.triggerMessage({
      type: 'welcome',
      assignedColor: 'BLACK',
      snapshot: makeSnapshot({ uciMoves: ['e2e4', 'e7e5'], status: 'PLAYING' }),
    });
    expect(ws2.sent).toHaveLength(0);

    client.close();
  });
});
