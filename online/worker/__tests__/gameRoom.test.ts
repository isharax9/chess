import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  INITIAL_FEN,
  type CreateRoomResponse,
  type JoinRoomResponse,
  type PlayerColor,
  type RoomPreviewResponse,
  type ServerWsMessage,
} from "../../shared/protocol.js";
import {
  DISCONNECT_GRACE_MS,
  FINISHED_ROOM_TTL_MS,
  WAITING_ROOM_TTL_MS,
} from "../clock.js";
import { GameRoom, type WorkerEnv } from "../gameRoom.js";
import worker from "../index.js";

// ---------------------------------------------------------------------------
// In-memory Durable Object + WebSocket Hibernation Test Harness
// ---------------------------------------------------------------------------

class MockWebSocket {
  static readonly OPEN = 1;
  static readonly CLOSED = 3;

  readyState = MockWebSocket.OPEN;
  peer!: MockWebSocket;
  received: string[] = [];
  closeEvents: Array<{ code: number; reason: string }> = [];
  private attachment: unknown = null;

  send(data: string): void {
    if (this.readyState !== MockWebSocket.OPEN) {
      throw new Error("Socket is not open");
    }
    this.peer.received.push(data);
  }

  close(code = 1000, reason = ""): void {
    if (code === 1005 || code === 1006 || code === 1015) {
      throw new RangeError(`Invalid reserved WebSocket close code: ${code}`);
    }
    if (this.readyState === MockWebSocket.CLOSED) return;
    this.readyState = MockWebSocket.CLOSED;
    this.closeEvents.push({ code, reason });
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return this.attachment === null ? null : structuredClone(this.attachment);
  }

  drainMessages(): ServerWsMessage[] {
    const out = this.received.map((raw) => JSON.parse(raw) as ServerWsMessage);
    this.received = [];
    return out;
  }
}

class MockWebSocketPair {
  0: MockWebSocket;
  1: MockWebSocket;

  constructor() {
    const client = new MockWebSocket();
    const server = new MockWebSocket();
    client.peer = server;
    server.peer = client;
    this[0] = client;
    this[1] = server;
  }
}

class MockStorage {
  private map = new Map<string, unknown>();
  alarmMs: number | null = null;

  async get<T>(key: string): Promise<T | undefined> {
    const val = this.map.get(key);
    return val === undefined ? undefined : (structuredClone(val) as T);
  }

  async put(key: string, value: unknown): Promise<void> {
    this.map.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<boolean> {
    return this.map.delete(key);
  }

  async deleteAll(): Promise<void> {
    this.map.clear();
  }

  async setAlarm(scheduledTime: number | Date): Promise<void> {
    this.alarmMs = scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
  }

  async deleteAlarm(): Promise<void> {
    this.alarmMs = null;
  }

  async getAlarm(): Promise<number | null> {
    return this.alarmMs;
  }

  hasAnyData(): boolean {
    return this.map.size > 0;
  }
}

class MockDurableObjectState {
  readonly storage = new MockStorage();
  private sockets = new Map<MockWebSocket, string[]>();

  acceptWebSocket(ws: WebSocket, tags: string[] = []): void {
    this.sockets.set(ws as unknown as MockWebSocket, [...tags]);
  }

  getWebSockets(tag?: string): WebSocket[] {
    const results: WebSocket[] = [];
    for (const [sock, tags] of this.sockets.entries()) {
      if (sock.readyState === MockWebSocket.CLOSED) continue;
      if (!tag || tags.includes(tag)) {
        results.push(sock as unknown as WebSocket);
      }
    }
    return results;
  }

  getTags(ws: WebSocket): string[] {
    return [...(this.sockets.get(ws as unknown as MockWebSocket) ?? [])];
  }
}

interface RoomInstance {
  ctx: MockDurableObjectState;
  room: GameRoom;
}

class TestHarness {
  readonly rooms = new Map<string, RoomInstance>();
  readonly env: WorkerEnv;

  constructor(extraEnv: Partial<WorkerEnv> = {}) {
    const self = this;
    const namespace = {
      idFromName(name: string) {
        return { toString: () => name } as DurableObjectId;
      },
      get(id: DurableObjectId) {
        const key = id.toString();
        return {
          fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
            let entry = self.rooms.get(key);
            if (!entry) {
              const ctx = new MockDurableObjectState();
              const room = new GameRoom(ctx as unknown as DurableObjectState, self.env);
              entry = { ctx, room };
              self.rooms.set(key, entry);
            }
            const req = input instanceof Request ? input : new Request(input, init);
            return entry.room.fetch(req);
          },
        } as unknown as DurableObjectStub;
      },
    } as unknown as DurableObjectNamespace;

    this.env = {
      GAME_ROOMS: namespace,
      ANDROID_SHA256_CERT_FINGERPRINTS: extraEnv.ANDROID_SHA256_CERT_FINGERPRINTS,
      ASSETS: extraEnv.ASSETS,
    };
  }

  async fetch(path: string, init?: RequestInit, origin = "https://apex-chess-online.workers.dev"): Promise<Response> {
    const req = new Request(`${origin}${path}`, init);
    return worker.fetch(req, this.env);
  }

  getRoom(roomCode: string): RoomInstance {
    const entry = this.rooms.get(roomCode);
    if (!entry) throw new Error(`Room ${roomCode} not found in harness`);
    return entry;
  }

  /**
   * Simulates Cloudflare Durable Object hibernation by discarding the in-memory GameRoom
   * instance and reconstructing a fresh one over the persisted storage + hibernated sockets.
   */
  simulateHibernation(roomCode: string): void {
    const entry = this.getRoom(roomCode);
    entry.room = new GameRoom(entry.ctx as unknown as DurableObjectState, this.env);
  }

  async triggerAlarm(roomCode: string): Promise<void> {
    const entry = this.getRoom(roomCode);
    entry.ctx.storage.alarmMs = null;
    await entry.room.alarm();
  }

  async connectWs(
    roomCode: string,
    token: string,
    cid?: string,
  ): Promise<{ client: MockWebSocket; server: MockWebSocket; messages: ServerWsMessage[] }> {
    const cidQuery = cid !== undefined ? `&cid=${encodeURIComponent(cid)}` : "";
    const resp = await this.fetch(
      `/api/rooms/${roomCode}/ws?token=${encodeURIComponent(token)}${cidQuery}`,
      {
        headers: { Upgrade: "websocket" },
      },
    );
    expect(resp.status).toBe(101);
    const client = (resp as unknown as { webSocket: MockWebSocket }).webSocket;
    const server = client.peer;
    return { client, server, messages: client.drainMessages() };
  }

  async sendWs(roomCode: string, serverSocket: MockWebSocket, payload: unknown): Promise<void> {
    const entry = this.getRoom(roomCode);
    await entry.room.webSocketMessage(
      serverSocket as unknown as WebSocket,
      typeof payload === "string" ? payload : JSON.stringify(payload),
    );
  }

  async closeWs(roomCode: string, serverSocket: MockWebSocket, code = 1006, reason = "dropped"): Promise<void> {
    const entry = this.getRoom(roomCode);
    await entry.room.webSocketClose(serverSocket as unknown as WebSocket, code, reason, false);
  }

  async createRoom(opts: {
    hostName?: string;
    timeControlId?: string;
    hostColorPreference?: string;
    origin?: string;
  } = {}): Promise<CreateRoomResponse> {
    const resp = await this.fetch(
      "/api/rooms",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostName: opts.hostName ?? "Ishara",
          timeControlId: opts.timeControlId ?? "RAPID_10_0",
          hostColorPreference: opts.hostColorPreference ?? "WHITE",
        }),
      },
      opts.origin,
    );
    expect(resp.status).toBe(201);
    return (await resp.json()) as CreateRoomResponse;
  }

  async joinRoom(roomCode: string, playerName = "Alex"): Promise<JoinRoomResponse> {
    const resp = await this.fetch(`/api/rooms/${roomCode}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerName }),
    });
    expect(resp.status).toBe(200);
    return (await resp.json()) as JoinRoomResponse;
  }

  async setupConnectedMatch(opts: {
    timeControlId?: string;
    hostColorPreference?: "WHITE" | "BLACK";
  } = {}) {
    const created = await this.createRoom({
      hostName: "Ishara",
      timeControlId: opts.timeControlId ?? "RAPID_10_0",
      hostColorPreference: opts.hostColorPreference ?? "WHITE",
    });
    const hostWs = await this.connectWs(created.roomCode, created.playerToken);
    const joined = await this.joinRoom(created.roomCode, "Alex");
    const guestWs = await this.connectWs(created.roomCode, joined.playerToken);

    // Drain initial join/connect state broadcasts so tests start clean.
    hostWs.client.drainMessages();
    guestWs.client.drainMessages();

    const white = created.assignedColor === "WHITE"
      ? { token: created.playerToken, ...hostWs }
      : { token: joined.playerToken, ...guestWs };
    const black = created.assignedColor === "BLACK"
      ? { token: created.playerToken, ...hostWs }
      : { token: joined.playerToken, ...guestWs };

    return { roomCode: created.roomCode, created, joined, white, black };
  }
}

// Patch global WebSocketPair & 101 Response support in Node Vitest runtime only.
const OriginalResponse = globalThis.Response;

class WorkersCompatResponse extends OriginalResponse {
  readonly webSocket: WebSocket | null = null;

  constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: WebSocket | null }) {
    if (init?.status === 101) {
      super(null, { status: 200 });
      Object.defineProperty(this, "status", { value: 101, configurable: true });
      this.webSocket = init.webSocket ?? null;
      return;
    }
    super(body, init);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-29T12:00:00.000Z"));
  (globalThis as unknown as Record<string, unknown>).WebSocketPair = MockWebSocketPair;
  (globalThis as unknown as Record<string, unknown>).Response = WorkersCompatResponse;
});

afterEach(() => {
  vi.useRealTimers();
  (globalThis as unknown as Record<string, unknown>).Response = OriginalResponse;
  delete (globalThis as unknown as Record<string, unknown>).WebSocketPair;
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Worker REST endpoints, CORS, and assetlinks.json", () => {
  it("serves GET /api/health and OPTIONS preflight with CORS headers", async () => {
    const h = new TestHarness();

    const healthResp = await h.fetch("/api/health");
    expect(healthResp.status).toBe(200);
    expect(healthResp.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await healthResp.json()).toEqual({ ok: true, version: 1 });

    const optResp = await h.fetch("/api/rooms", { method: "OPTIONS" });
    expect(optResp.status).toBe(204);
    expect(optResp.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(optResp.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });

  it("serves /.well-known/assetlinks.json empty when unset and populated when configured", async () => {
    const emptyHarness = new TestHarness();
    const emptyResp = await emptyHarness.fetch("/.well-known/assetlinks.json");
    expect(emptyResp.status).toBe(200);
    expect(await emptyResp.json()).toEqual([]);

    const configuredHarness = new TestHarness({
      ANDROID_SHA256_CERT_FINGERPRINTS: "AA:BB:CC, DD:EE:FF ",
    });
    const resp = await configuredHarness.fetch("/.well-known/assetlinks.json");
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.macna.apexchess",
          sha256_cert_fingerprints: ["AA:BB:CC", "DD:EE:FF"],
        },
      },
    ]);
  });

  it("validates room creation, previews, and join error codes (404 / 409 / 410)", async () => {
    const h = new TestHarness();

    // Bad timeControlId -> 400
    const badTc = await h.fetch("/api/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostName: "Ishara", timeControlId: "HYPER_0_0" }),
    });
    expect(badTc.status).toBe(400);

    // Unknown room preview & join -> 404
    const missingPreview = await h.fetch("/api/rooms/K7M4NP");
    expect(missingPreview.status).toBe(404);
    expect(await missingPreview.json()).toEqual({
      error: "ROOM_NOT_FOUND",
      message: "Room not found or expired.",
    });

    const missingJoin = await h.fetch("/api/rooms/K7M4NP/join", {
      method: "POST",
      body: JSON.stringify({ playerName: "Alex" }),
    });
    expect(missingJoin.status).toBe(404);

    // Create room over http://127.0.0.1:8787 (verifies ws:// URL generation)
    const created = await h.createRoom({
      hostName: "  Ishara  ",
      timeControlId: "BLITZ_3_2",
      hostColorPreference: "BLACK",
      origin: "http://127.0.0.1:8787",
    });
    expect(created.assignedColor).toBe("BLACK");
    expect(created.shareUrl).toBe(`http://127.0.0.1:8787/r/${created.roomCode}`);
    expect(created.wsUrl).toBe(`ws://127.0.0.1:8787/api/rooms/${created.roomCode}/ws`);
    expect(created.snapshot.status).toBe("WAITING");
    expect(created.snapshot.initialMs).toBe(180_000);
    expect(created.snapshot.incrementMs).toBe(2_000);
    expect(created.snapshot.black?.name).toBe("Ishara");
    expect(created.snapshot.white).toBeNull();

    // Preview using lowercase hyphenated code
    const hyphenated = `${created.roomCode.slice(0, 3).toLowerCase()}-${created.roomCode.slice(3).toLowerCase()}`;
    const previewResp = await h.fetch(`/api/rooms/${hyphenated}`);
    expect(previewResp.status).toBe(200);
    const preview = (await previewResp.json()) as RoomPreviewResponse;
    expect(preview).toEqual({
      roomCode: created.roomCode,
      status: "WAITING",
      timeControlId: "BLITZ_3_2",
      hostName: "Ishara",
      hostColor: "BLACK",
      guestColor: "WHITE",
      whiteName: null,
      blackName: "Ishara",
      canJoin: true,
    });

    // Join claims the open WHITE seat
    const joined = await h.joinRoom(created.roomCode, "");
    expect(joined.assignedColor).toBe("WHITE");
    expect(joined.snapshot.status).toBe("PLAYING");
    expect(joined.snapshot.white?.name).toBe("Guest");

    // Third player gets 409 ROOM_FULL
    const thirdJoin = await h.fetch(`/api/rooms/${created.roomCode}/join`, {
      method: "POST",
      body: JSON.stringify({ playerName: "Charlie" }),
    });
    expect(thirdJoin.status).toBe(409);
    expect(await thirdJoin.json()).toEqual({
      error: "ROOM_FULL",
      message: "This game already has two players.",
    });

    // Host aborts game (< 2 plies) -> subsequent join gets 410 ROOM_ENDED
    const hostWs = await h.connectWs(created.roomCode, created.playerToken);
    await h.sendWs(created.roomCode, hostWs.server, { type: "abort" });

    const endedJoin = await h.fetch(`/api/rooms/${created.roomCode}/join`, {
      method: "POST",
      body: JSON.stringify({ playerName: "Charlie" }),
    });
    expect(endedJoin.status).toBe(410);
    expect(await endedJoin.json()).toEqual({
      error: "ROOM_ENDED",
      message: "This game has already ended.",
    });
  });

  it("rejects unauthorized WebSocket tokens and missing Upgrade headers", async () => {
    const h = new TestHarness();
    const created = await h.createRoom();

    const badToken = await h.fetch(`/api/rooms/${created.roomCode}/ws?token=wrong-token`, {
      headers: { Upgrade: "websocket" },
    });
    expect(badToken.status).toBe(401);

    const noUpgrade = await h.fetch(
      `/api/rooms/${created.roomCode}/ws?token=${created.playerToken}`,
    );
    expect(noUpgrade.status).toBe(426);

    const missingRoom = await h.fetch("/api/rooms/K7M4NP/ws?token=abc", {
      headers: { Upgrade: "websocket" },
    });
    expect(missingRoom.status).toBe(404);
  });
});

describe("Authoritative Chess Rules & Terminations", () => {
  it("validates moves, rejects illegal/out-of-turn moves, and supports castling, en passant, and promotion", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "UNLIMITED" });

    // Out-of-turn move by Black
    await h.sendWs(roomCode, black.server, { type: "move", uci: "e7e5", clientMoveIndex: 0 });
    expect(black.client.drainMessages()).toEqual([
      expect.objectContaining({ type: "error", code: "NOT_YOUR_TURN" }),
    ]);

    // Illegal move by White
    await h.sendWs(roomCode, white.server, { type: "move", uci: "e2e5", clientMoveIndex: 0 });
    expect(white.client.drainMessages()).toEqual([
      expect.objectContaining({ type: "error", code: "ILLEGAL_MOVE" }),
    ]);

    // Spurious promotion suffix on non-promotion move is rejected
    await h.sendWs(roomCode, white.server, { type: "move", uci: "e2e4q", clientMoveIndex: 0 });
    expect(white.client.drainMessages()).toEqual([
      expect.objectContaining({ type: "error", code: "ILLEGAL_MOVE" }),
    ]);

    // Sequence covering en passant (e5xd6), kingside castling (e1g1), and underpromotion (d7c8n)
    const sequence: Array<[PlayerColor, string]> = [
      ["WHITE", "e2e4"],
      ["BLACK", "a7a6"],
      ["WHITE", "e4e5"],
      ["BLACK", "d7d5"],
      ["WHITE", "e5d6"], // en passant!
      ["BLACK", "b7b6"],
      ["WHITE", "g1f3"],
      ["BLACK", "c8b7"],
      ["WHITE", "f1e2"],
      ["BLACK", "b8c6"],
      ["WHITE", "e1g1"], // kingside castling!
      ["BLACK", "c6b8"],
      ["WHITE", "d6d7"],
      ["BLACK", "e8d7"],
      ["WHITE", "d2d4"],
      ["BLACK", "d7c8"],
      ["WHITE", "d4d5"],
      ["BLACK", "a6a5"],
      ["WHITE", "d5d6"],
      ["BLACK", "a5a4"],
      ["WHITE", "d6c7"],
      ["BLACK", "a4a3"],
    ];

    for (let i = 0; i < sequence.length; i++) {
      const [side, uci] = sequence[i];
      const sock = side === "WHITE" ? white.server : black.server;
      await h.sendWs(roomCode, sock, { type: "move", uci, clientMoveIndex: i });
      white.client.drainMessages();
      black.client.drainMessages();
    }

    // Missing promotion piece on c7b8 MUST be rejected
    await h.sendWs(roomCode, white.server, {
      type: "move",
      uci: "c7b8",
      clientMoveIndex: sequence.length,
    });
    expect(white.client.drainMessages()).toEqual([
      expect.objectContaining({ type: "error", code: "ILLEGAL_MOVE" }),
    ]);

    // Valid queen promotion c7b8q (White promotes on b8 beside Black's a8 rook & c8 king)
    await h.sendWs(roomCode, white.server, {
      type: "move",
      uci: "c7b8q",
      clientMoveIndex: sequence.length,
    });
    const msgs = white.client.drainMessages();
    expect(msgs).toHaveLength(1);
    expect(msgs[0].type).toBe("state");
    if (msgs[0].type === "state") {
      expect(msgs[0].snapshot.uciMoves.at(-1)).toBe("c7b8q");
      expect(msgs[0].snapshot.fen.startsWith("rQk")).toBe(true);
      expect(msgs[0].snapshot.clockRunning).toBe(false);
      expect(msgs[0].snapshot.whiteTimeMs).toBe(0);
      expect(msgs[0].snapshot.blackTimeMs).toBe(0);
    }
  });

  it("detects CHECKMATE (Fool's Mate)", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "UNLIMITED" });

    const moves: Array<[PlayerColor, string]> = [
      ["WHITE", "f2f3"],
      ["BLACK", "e7e5"],
      ["WHITE", "g2g4"],
      ["BLACK", "d8h4"],
    ];

    let lastMsg: ServerWsMessage | undefined;
    for (let i = 0; i < moves.length; i++) {
      const [side, uci] = moves[i];
      await h.sendWs(roomCode, side === "WHITE" ? white.server : black.server, {
        type: "move",
        uci,
        clientMoveIndex: i,
      });
      lastMsg = white.client.drainMessages().at(-1);
      black.client.drainMessages();
    }

    expect(lastMsg?.type).toBe("state");
    if (lastMsg?.type === "state") {
      expect(lastMsg.snapshot.status).toBe("FINISHED");
      expect(lastMsg.snapshot.outcome).toEqual({ termination: "CHECKMATE", winner: "BLACK" });
    }
  });

  it("detects STALEMATE", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "UNLIMITED" });

    // Sam Loyd's 10-move stalemate
    const moves = [
      "e2e3", "a7a5",
      "d1h5", "a8a6",
      "h5a5", "h7h5",
      "h2h4", "a6h6",
      "a5c7", "f7f6",
      "c7d7", "e8f7",
      "d7b7", "d8d3",
      "b7b8", "d3h7",
      "b8c8", "f7g6",
      "c8e6",
    ];

    let lastMsg: ServerWsMessage | undefined;
    for (let i = 0; i < moves.length; i++) {
      const sock = i % 2 === 0 ? white.server : black.server;
      await h.sendWs(roomCode, sock, { type: "move", uci: moves[i], clientMoveIndex: i });
      lastMsg = white.client.drainMessages().at(-1);
      black.client.drainMessages();
    }

    expect(lastMsg?.type).toBe("state");
    if (lastMsg?.type === "state") {
      expect(lastMsg.snapshot.status).toBe("FINISHED");
      expect(lastMsg.snapshot.outcome).toEqual({ termination: "STALEMATE", winner: null });
    }
  });

  it("detects DRAW_THREEFOLD even across Durable Object hibernation", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "UNLIMITED" });

    const moves = ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8"];
    let lastMsg: ServerWsMessage | undefined;

    for (let i = 0; i < moves.length; i++) {
      // Simulate DO hibernation right before the final repeating move!
      if (i === 4 || i === 7) {
        h.simulateHibernation(roomCode);
      }
      const sock = i % 2 === 0 ? white.server : black.server;
      await h.sendWs(roomCode, sock, { type: "move", uci: moves[i], clientMoveIndex: i });
      lastMsg = white.client.drainMessages().at(-1);
      black.client.drainMessages();
    }

    expect(lastMsg?.type).toBe("state");
    if (lastMsg?.type === "state") {
      expect(lastMsg.snapshot.status).toBe("FINISHED");
      expect(lastMsg.snapshot.outcome).toEqual({ termination: "DRAW_THREEFOLD", winner: null });
    }
  });

  it("detects DRAW_INSUFFICIENT_MATERIAL (K vs K)", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "UNLIMITED" });

    // Verified clean K-vs-K line:
    const kVsKMoves = [
      "e2e4", "d7d5", "e4d5", "d8d5", "d1h5", "d5h5",
      "f1e2", "h5e2", "g1e2", "g8f6", "b1c3", "b8c6",
      "c3b5", "c6b4", "b5c7", "e8d8", "c7a8", "b4c2",
      "e1d1", "c2a1", "b2b3", "a1b3", "a2b3", "c8f5",
      "c1a3", "f5c2", "d1c2", "f6e4", "a8b6", "a7b6",
      "a3e7", "f8e7", "e2d4", "e4f2", "h1f1", "f2g4",
      "f1f7", "h8f8", "f7e7", "d8e7", "d4f5", "f8f5",
      "h2h3", "f5c5", "c2b2", "g4e5", "d2d4", "e5d3",
      "b2b1", "c5c1", "b1a2", "c1c2", "a2a3", "c2g2",
      "h3h4", "g2g4", "d4d5", "g4h4", "d5d6", "e7d6",
      "b3b4", "h4b4", "a3a2", "b4b2", "a2a1", "b2c2",
      "a1b1", "c2c1", "b1a2", "c1c2", "a2b3", "c2b2",
      "b3c3", "d3c5", "c3b2", "g7g5", "b2c3", "g5g4",
      "c3d4", "g4g3", "d4e3", "g3g2", "e3f2", "g2g1q",
      "f2g1", "h7h5", "g1h2", "h5h4", "h2h3", "b6b5",
      "h3h4", "b5b4", "h4g4", "b4b3", "g4f4", "b3b2",
      "f4e3", "b2b1q", "e3d4", "b1e4", "d4c3", "e4d3",
      "c3b4", "d3b3", "b4a5", "b3a4", "a5b6", "a4c6",
      "b6a5", "c5b3", "a5b4", "c6c5", "b4b3", "c5c4",
      "b3c4", "b7b5", "c4b5",
    ];

    let lastMsg: ServerWsMessage | undefined;
    for (let i = 0; i < kVsKMoves.length; i++) {
      const sock = i % 2 === 0 ? white.server : black.server;
      await h.sendWs(roomCode, sock, { type: "move", uci: kVsKMoves[i], clientMoveIndex: i });
      lastMsg = white.client.drainMessages().at(-1);
      black.client.drainMessages();
      if (lastMsg?.type === "state" && lastMsg.snapshot.status === "FINISHED") {
        break;
      }
    }

    expect(lastMsg?.type).toBe("state");
    if (lastMsg?.type === "state") {
      expect(lastMsg.snapshot.status).toBe("FINISHED");
      expect(lastMsg.snapshot.outcome).toEqual({
        termination: "DRAW_INSUFFICIENT_MATERIAL",
        winner: null,
      });
    }
  });

  it("detects DRAW_FIFTY_MOVE after 100 reversible plies without threefold repetition", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "UNLIMITED" });

    // Generate 100 non-repeating reversible plies dynamically using chess.js moves of knights/rooks/kings
    // after opening a1/h1/a8/h8 lanes with a2a4, a7a5, h2h4, h7h5.
    const { Chess } = await import("chess.js");
    const sim = new Chess();
    const opening = ["a2a4", "a7a5", "h2h4", "h7h5"];
    const allMoves: string[] = [];

    for (const uci of opening) {
      sim.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
      allMoves.push(uci);
    }

    const fenCounts = new Map<string, number>();
    const posKey = (fen: string) => fen.split(" ").slice(0, 4).join(" ");
    fenCounts.set(posKey(sim.fen()), 1);

    let safety = 0;
    while (!sim.isDrawByFiftyMoves() && safety < 120) {
      safety++;
      const candidates = sim
        .moves({ verbose: true })
        .filter((m) => m.piece !== "p" && !m.captured);
      const chosen = candidates.find((m) => {
        sim.move(m);
        const count = fenCounts.get(posKey(sim.fen())) ?? 0;
        const ok = count < 2 && !sim.isCheckmate() && !sim.isStalemate();
        sim.undo();
        return ok;
      });
      if (!chosen) throw new Error("Could not find non-repeating reversible move");
      sim.move(chosen);
      const key = posKey(sim.fen());
      fenCounts.set(key, (fenCounts.get(key) ?? 0) + 1);
      allMoves.push(`${chosen.from}${chosen.to}`);
    }
    expect(sim.isDrawByFiftyMoves()).toBe(true);

    let lastMsg: ServerWsMessage | undefined;
    for (let i = 0; i < allMoves.length; i++) {
      const sock = i % 2 === 0 ? white.server : black.server;
      await h.sendWs(roomCode, sock, { type: "move", uci: allMoves[i], clientMoveIndex: i });
      lastMsg = white.client.drainMessages().at(-1);
      black.client.drainMessages();
    }

    expect(lastMsg?.type).toBe("state");
    if (lastMsg?.type === "state") {
      expect(lastMsg.snapshot.status).toBe("FINISHED");
      expect(lastMsg.snapshot.outcome).toEqual({ termination: "DRAW_FIFTY_MOVE", winner: null });
    }
  });
});

describe("Authoritative Clocks, Timeouts, Idempotency & Alarms", () => {
  it("starts clock after ply 1, applies increment, and rejects flagged move race with TIMEOUT", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "BULLET_2_1" });

    // 10 seconds pass before White makes ply 1: clock is NOT running yet so no deduction!
    vi.advanceTimersByTime(10_000);
    await h.sendWs(roomCode, white.server, { type: "move", uci: "e2e4", clientMoveIndex: 0 });
    const afterPly1 = white.client.drainMessages()[0];
    black.client.drainMessages();
    expect(afterPly1.type).toBe("state");
    if (afterPly1.type === "state") {
      expect(afterPly1.snapshot.clockRunning).toBe(true);
      expect(afterPly1.snapshot.whiteTimeMs).toBe(120_000);
      expect(afterPly1.snapshot.blackTimeMs).toBe(120_000);
    }

    // Black takes 5 seconds then moves e7e5 -> 120000 - 5000 + 1000 increment = 116000
    vi.advanceTimersByTime(5_000);
    await h.sendWs(roomCode, black.server, { type: "move", uci: "e7e5", clientMoveIndex: 1 });
    const afterPly2 = black.client.drainMessages()[0];
    white.client.drainMessages();
    expect(afterPly2.type).toBe("state");
    if (afterPly2.type === "state") {
      expect(afterPly2.snapshot.blackTimeMs).toBe(116_000);
      expect(afterPly2.snapshot.whiteTimeMs).toBe(120_000);
      expect(afterPly2.snapshot.turn).toBe("WHITE");
    }

    // REVIEW FOCUS #1: White's clock hits 0ms (120_000ms elapse), and BEFORE DO alarm fires,
    // White submits a legal move g1f3. Server MUST reject move and end game with TIMEOUT for Black!
    vi.advanceTimersByTime(120_000);
    await h.sendWs(roomCode, white.server, { type: "move", uci: "g1f3", clientMoveIndex: 2 });

    const whiteMsgs = white.client.drainMessages();
    const blackMsgs = black.client.drainMessages();
    expect(whiteMsgs).toHaveLength(1);
    expect(blackMsgs).toHaveLength(1);
    expect(whiteMsgs[0].type).toBe("state");
    if (whiteMsgs[0].type === "state") {
      expect(whiteMsgs[0].snapshot.status).toBe("FINISHED");
      expect(whiteMsgs[0].snapshot.outcome).toEqual({ termination: "TIMEOUT", winner: "BLACK" });
      expect(whiteMsgs[0].snapshot.whiteTimeMs).toBe(0);
      expect(whiteMsgs[0].snapshot.clockRunning).toBe(false);
      // Move g1f3 was NOT applied!
      expect(whiteMsgs[0].snapshot.uciMoves).toEqual(["e2e4", "e7e5"]);
    }
  });

  it("flags out via Durable Object alarm when no move arrives", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "BULLET_1_0" });

    await h.sendWs(roomCode, white.server, { type: "move", uci: "e2e4", clientMoveIndex: 0 });
    white.client.drainMessages();
    black.client.drainMessages();

    const alarmAt = await h.getRoom(roomCode).ctx.storage.getAlarm();
    expect(alarmAt).toBe(Date.now() + 60_000);

    vi.advanceTimersByTime(60_000);
    await h.triggerAlarm(roomCode);

    const msgs = white.client.drainMessages();
    expect(msgs).toHaveLength(1);
    expect(msgs[0].type).toBe("state");
    if (msgs[0].type === "state") {
      expect(msgs[0].snapshot.status).toBe("FINISHED");
      expect(msgs[0].snapshot.outcome).toEqual({ termination: "TIMEOUT", winner: "WHITE" });
      expect(msgs[0].snapshot.blackTimeMs).toBe(0);
    }
  });

  it("handles duplicate move retries idempotently (clientMoveIndex < uciMoves.length) and responds to ping", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "RAPID_10_0" });

    // White plays move 0
    await h.sendWs(roomCode, white.server, { type: "move", uci: "e2e4", clientMoveIndex: 0 });
    white.client.drainMessages();
    black.client.drainMessages();

    // REVIEW FOCUS #2: White reconnect-retries move 0 while it's now Black's turn -> fresh state, NO error!
    await h.sendWs(roomCode, white.server, { type: "move", uci: "e2e4", clientMoveIndex: 0 });
    const retryMsgs = white.client.drainMessages();
    expect(retryMsgs).toHaveLength(1);
    expect(retryMsgs[0].type).toBe("state");
    if (retryMsgs[0].type === "state") {
      expect(retryMsgs[0].snapshot.uciMoves).toEqual(["e2e4"]);
      expect(retryMsgs[0].snapshot.turn).toBe("BLACK");
    }

    // Ping/pong
    await h.sendWs(roomCode, black.server, { type: "ping", ts: 123456 });
    expect(black.client.drainMessages()).toEqual([
      { type: "pong", ts: 123456, serverNowMs: Date.now() },
    ]);
  });
});

describe("Draws, Aborts, Resignations, Disconnects, Rematches & TTL", () => {
  it("enforces draw offer lifecycle (cannot accept own offer, auto-clears on move, accept/decline)", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "UNLIMITED" });

    await h.sendWs(roomCode, white.server, { type: "offer_draw" });
    const afterOffer = black.client.drainMessages()[0];
    white.client.drainMessages();
    expect(afterOffer.type === "state" && afterOffer.snapshot.drawOfferBy).toBe("WHITE");

    // White cannot accept their own draw offer
    await h.sendWs(roomCode, white.server, { type: "respond_draw", accept: true });
    expect(white.client.drainMessages()).toEqual([
      expect.objectContaining({ type: "error", code: "INVALID_ACTION" }),
    ]);

    // Making a move auto-clears pending drawOfferBy
    await h.sendWs(roomCode, white.server, { type: "move", uci: "e2e4", clientMoveIndex: 0 });
    const afterMove = black.client.drainMessages()[0];
    white.client.drainMessages();
    expect(afterMove.type === "state" && afterMove.snapshot.drawOfferBy).toBeNull();

    // Black offers draw, White declines
    await h.sendWs(roomCode, black.server, { type: "offer_draw" });
    white.client.drainMessages();
    black.client.drainMessages();

    await h.sendWs(roomCode, white.server, { type: "respond_draw", accept: false });
    const afterDecline = black.client.drainMessages()[0];
    white.client.drainMessages();
    expect(afterDecline.type === "state" && afterDecline.snapshot.drawOfferBy).toBeNull();
    expect(afterDecline.type === "state" && afterDecline.snapshot.status).toBe("PLAYING");

    // White offers draw, Black accepts -> DRAW_AGREED
    await h.sendWs(roomCode, white.server, { type: "offer_draw" });
    white.client.drainMessages();
    black.client.drainMessages();

    await h.sendWs(roomCode, black.server, { type: "respond_draw", accept: true });
    const afterAccept = white.client.drainMessages()[0];
    expect(afterAccept.type).toBe("state");
    if (afterAccept.type === "state") {
      expect(afterAccept.snapshot.status).toBe("FINISHED");
      expect(afterAccept.snapshot.outcome).toEqual({ termination: "DRAW_AGREED", winner: null });
    }
  });

  it("enforces abort boundary (< 2 plies allowed, >= 2 plies rejected) and resign", async () => {
    // WAITING room abort -> ABORTED
    const h0 = new TestHarness();
    const waiting = await h0.createRoom({ hostColorPreference: "RANDOM" });
    expect(["WHITE", "BLACK"]).toContain(waiting.assignedColor);
    const waitingWs = await h0.connectWs(waiting.roomCode, waiting.playerToken);
    await h0.sendWs(waiting.roomCode, waitingWs.server, { type: "abort" });
    const waitAborted = waitingWs.client.drainMessages()[0];
    expect(waitAborted.type).toBe("state");
    if (waitAborted.type === "state") {
      expect(waitAborted.snapshot.status).toBe("ABORTED");
      expect(waitAborted.snapshot.outcome).toEqual({ termination: "ABORTED", winner: null });
    }

    // 1 ply abort -> allowed
    const h1 = new TestHarness();
    const m1 = await h1.setupConnectedMatch({ timeControlId: "RAPID_10_0" });
    await h1.sendWs(m1.roomCode, m1.white.server, { type: "move", uci: "e2e4", clientMoveIndex: 0 });
    m1.white.client.drainMessages();
    m1.black.client.drainMessages();

    await h1.sendWs(m1.roomCode, m1.black.server, { type: "abort" });
    const abortedMsg = m1.white.client.drainMessages()[0];
    expect(abortedMsg.type).toBe("state");
    if (abortedMsg.type === "state") {
      expect(abortedMsg.snapshot.status).toBe("ABORTED");
      expect(abortedMsg.snapshot.outcome).toEqual({ termination: "ABORTED", winner: null });
      expect(abortedMsg.snapshot.clockRunning).toBe(false);
    }

    // Rematch is NOT allowed after ABORTED
    await h1.sendWs(m1.roomCode, m1.white.server, { type: "offer_rematch" });
    expect(m1.white.client.drainMessages()).toEqual([
      expect.objectContaining({ type: "error", code: "INVALID_ACTION" }),
    ]);

    // 2 plies abort -> rejected; resign -> succeeds
    const h2 = new TestHarness();
    const m2 = await h2.setupConnectedMatch({ timeControlId: "RAPID_10_0" });
    await h2.sendWs(m2.roomCode, m2.white.server, { type: "move", uci: "e2e4", clientMoveIndex: 0 });
    await h2.sendWs(m2.roomCode, m2.black.server, { type: "move", uci: "e7e5", clientMoveIndex: 1 });
    m2.white.client.drainMessages();
    m2.black.client.drainMessages();

    await h2.sendWs(m2.roomCode, m2.white.server, { type: "abort" });
    expect(m2.white.client.drainMessages()).toEqual([
      expect.objectContaining({ type: "error", code: "INVALID_ACTION" }),
    ]);

    await h2.sendWs(m2.roomCode, m2.white.server, { type: "resign" });
    const resignMsg = m2.black.client.drainMessages()[0];
    expect(resignMsg.type).toBe("state");
    if (resignMsg.type === "state") {
      expect(resignMsg.snapshot.status).toBe("FINISHED");
      expect(resignMsg.snapshot.outcome).toEqual({ termination: "RESIGNED", winner: "BLACK" });
    }
  });

  it("handles 120s disconnect grace period, reconnect clearing, and ABANDONED alarm", async () => {
    expect(DISCONNECT_GRACE_MS).toBe(120_000);
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "UNLIMITED" });

    // Seamless reconnect (new socket connects before old socket closes) must NOT mark disconnected
    const blackSecond = await h.connectWs(roomCode, black.token);
    white.client.drainMessages();
    blackSecond.client.drainMessages();
    await h.closeWs(roomCode, black.server);
    expect(white.client.drainMessages()).toHaveLength(0);

    // Black disconnects cleanly from active socket during PLAYING
    const dropTime = Date.now();
    await h.closeWs(roomCode, blackSecond.server);
    const dropState = white.client.drainMessages()[0];
    expect(dropState.type).toBe("state");
    if (dropState.type === "state") {
      expect(dropState.snapshot.black?.connected).toBe(false);
      expect(dropState.snapshot.black?.disconnectDeadlineMs).toBe(dropTime + 120_000);
    }

    // Reconnect after 75s (past old 60s threshold, within 120s grace) clears disconnectDeadlineMs
    vi.advanceTimersByTime(75_000);
    const blackReconn = await h.connectWs(roomCode, black.token);
    expect(blackReconn.messages[0].type).toBe("welcome");
    if (blackReconn.messages[0].type === "welcome") {
      expect(blackReconn.messages[0].assignedColor).toBe("BLACK");
      expect(blackReconn.messages[0].snapshot.status).toBe("PLAYING");
      expect(blackReconn.messages[0].snapshot.black?.connected).toBe(true);
      expect(blackReconn.messages[0].snapshot.black?.disconnectDeadlineMs).toBeNull();
    }
    white.client.drainMessages();

    // Now White drops and stays disconnected past 120s -> ABANDONED, Black wins
    await h.closeWs(roomCode, white.server);
    blackReconn.client.drainMessages();

    vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
    await h.triggerAlarm(roomCode);

    const abandonMsg = blackReconn.client.drainMessages()[0];
    expect(abandonMsg.type).toBe("state");
    if (abandonMsg.type === "state") {
      expect(abandonMsg.snapshot.status).toBe("FINISHED");
      expect(abandonMsg.snapshot.outcome).toEqual({ termination: "ABANDONED", winner: "BLACK" });
    }
  });

  it("uses close code 4002 for same-cid reconnect, 4000 for different-cid, and safely maps reserved close code 1006", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "UNLIMITED" });

    // Connect White with client id "tab-1" (replaces initial no-cid socket with 4000)
    const tab1First = await h.connectWs(roomCode, white.token, "tab-1");
    expect(white.server.closeEvents).toEqual([
      { code: 4000, reason: "Replaced by another connection" },
    ]);

    // Simulate hibernation to confirm cid persists via attachment/tags
    h.simulateHibernation(roomCode);

    // Same token + same cid ("tab-1") -> closes stale socket with 4002 (NOT 4000)
    const tab1Reconnect = await h.connectWs(roomCode, white.token, "tab-1");
    expect(tab1First.server.closeEvents).toEqual([
      { code: 4002, reason: "Superseded by reconnect" },
    ]);

    // Same token + different cid ("tab-2") -> closes prior socket with 4000
    const tab2 = await h.connectWs(roomCode, white.token, "tab-2");
    expect(tab1Reconnect.server.closeEvents).toEqual([
      { code: 4000, reason: "Replaced by another connection" },
    ]);

    black.client.drainMessages();

    // Reserved close code 1006 in webSocketClose must NOT throw and must close safely with 1000
    const dropTime = Date.now();
    await expect(h.closeWs(roomCode, tab2.server, 1006, "")).resolves.toBeUndefined();
    expect(tab2.server.closeEvents).toEqual([{ code: 1000, reason: "Closed" }]);

    const opponentMsg = black.client.drainMessages()[0];
    expect(opponentMsg.type).toBe("state");
    if (opponentMsg.type === "state") {
      expect(opponentMsg.snapshot.white?.connected).toBe(false);
      expect(opponentMsg.snapshot.white?.disconnectDeadlineMs).toBe(dropTime + 120_000);
    }
  });

  it("swaps colors on rematch while preserving existing playerTokens and sending fresh welcomes", async () => {
    const h = new TestHarness();
    const { roomCode, white, black } = await h.setupConnectedMatch({ timeControlId: "BLITZ_5_0" });

    // Finish Game 1 by resignation
    await h.sendWs(roomCode, white.server, { type: "move", uci: "e2e4", clientMoveIndex: 0 });
    await h.sendWs(roomCode, white.server, { type: "resign" });
    white.client.drainMessages();
    black.client.drainMessages();

    // White (Ishara) offers rematch
    await h.sendWs(roomCode, white.server, { type: "offer_rematch" });
    const offerState = black.client.drainMessages()[0];
    white.client.drainMessages();
    expect(offerState.type === "state" && offerState.snapshot.rematchOfferBy).toBe("WHITE");

    // Offerer cannot accept own rematch
    await h.sendWs(roomCode, white.server, { type: "respond_rematch", accept: true });
    expect(white.client.drainMessages()).toEqual([
      expect.objectContaining({ type: "error", code: "INVALID_ACTION" }),
    ]);

    // REVIEW FOCUS #3: Black (Alex) accepts rematch -> colors swap, same tokens stay valid!
    await h.sendWs(roomCode, black.server, { type: "respond_rematch", accept: true });

    const prevWhiteMsgs = white.client.drainMessages();
    const prevBlackMsgs = black.client.drainMessages();
    expect(prevWhiteMsgs).toHaveLength(1);
    expect(prevBlackMsgs).toHaveLength(1);

    expect(prevWhiteMsgs[0].type).toBe("welcome");
    expect(prevBlackMsgs[0].type).toBe("welcome");
    if (prevWhiteMsgs[0].type === "welcome" && prevBlackMsgs[0].type === "welcome") {
      expect(prevWhiteMsgs[0].assignedColor).toBe("BLACK");
      expect(prevBlackMsgs[0].assignedColor).toBe("WHITE");
      expect(prevBlackMsgs[0].snapshot.gameNumber).toBe(2);
      expect(prevBlackMsgs[0].snapshot.status).toBe("PLAYING");
      expect(prevBlackMsgs[0].snapshot.fen).toBe(INITIAL_FEN);
      expect(prevBlackMsgs[0].snapshot.uciMoves).toEqual([]);
      expect(prevBlackMsgs[0].snapshot.white?.name).toBe("Alex");
      expect(prevBlackMsgs[0].snapshot.black?.name).toBe("Ishara");
      expect(prevBlackMsgs[0].snapshot.whiteTimeMs).toBe(300_000);
      expect(prevBlackMsgs[0].snapshot.blackTimeMs).toBe(300_000);
      expect(prevBlackMsgs[0].snapshot.clockRunning).toBe(false);
    }

    // Verify swapped turn enforcement & hibernation persistence with same sockets/tokens!
    h.simulateHibernation(roomCode);

    // Old White (now Black) CANNOT move first
    await h.sendWs(roomCode, white.server, { type: "move", uci: "e2e4", clientMoveIndex: 0 });
    expect(white.client.drainMessages()).toEqual([
      expect.objectContaining({ type: "error", code: "NOT_YOUR_TURN" }),
    ]);

    // Old Black (now White) plays d2d4 cleanly
    await h.sendWs(roomCode, black.server, { type: "move", uci: "d2d4", clientMoveIndex: 0 });
    const g2Move = white.client.drainMessages()[0];
    expect(g2Move.type).toBe("state");
    if (g2Move.type === "state") {
      expect(g2Move.snapshot.uciMoves).toEqual(["d2d4"]);
      expect(g2Move.snapshot.turn).toBe("BLACK");
    }

    // Reconnecting with the original playerToken yields the NEW color!
    const reconn = await h.connectWs(roomCode, white.token);
    expect(reconn.messages[0].type).toBe("welcome");
    if (reconn.messages[0].type === "welcome") {
      expect(reconn.messages[0].assignedColor).toBe("BLACK");
    }
  });

  it("purges WAITING rooms after 30 minutes and FINISHED rooms after 2 hours via alarms", async () => {
    // Waiting TTL (30 min)
    const h1 = new TestHarness();
    const waiting = await h1.createRoom();
    expect(await h1.getRoom(waiting.roomCode).ctx.storage.getAlarm()).toBe(
      Date.now() + WAITING_ROOM_TTL_MS,
    );

    vi.advanceTimersByTime(WAITING_ROOM_TTL_MS);
    await h1.triggerAlarm(waiting.roomCode);
    expect(h1.getRoom(waiting.roomCode).ctx.storage.hasAnyData()).toBe(false);
    expect((await h1.fetch(`/api/rooms/${waiting.roomCode}`)).status).toBe(404);

    // Finished TTL (2 hours)
    const h2 = new TestHarness();
    const match = await h2.setupConnectedMatch({ timeControlId: "UNLIMITED" });
    await h2.sendWs(match.roomCode, match.white.server, { type: "resign" });
    expect(await h2.getRoom(match.roomCode).ctx.storage.getAlarm()).toBe(
      Date.now() + FINISHED_ROOM_TTL_MS,
    );

    vi.advanceTimersByTime(FINISHED_ROOM_TTL_MS);
    await h2.triggerAlarm(match.roomCode);
    expect(h2.getRoom(match.roomCode).ctx.storage.hasAnyData()).toBe(false);
    expect((await h2.fetch(`/api/rooms/${match.roomCode}`)).status).toBe(404);
  });
});
