import { Chess, type Square } from "chess.js";
import {
  INITIAL_FEN,
  isColorPreference,
  oppositeColor,
  type ClientWsMessage,
  type ColorPreference,
  type PlayerColor,
  type PlayerSeatSnapshot,
  type RoomOutcome,
  type RoomPreviewResponse,
  type RoomSnapshot,
  type RoomStatus,
  type ServerWsMessage,
  type TerminationCode,
  type WsErrorCode,
} from "../shared/protocol.js";
import { getTimeControl, isTimeControlId, type TimeControlId } from "../shared/timeControls.js";
import {
  computeClockAfterMove,
  DISCONNECT_GRACE_MS,
  FINISHED_ROOM_TTL_MS,
  getClockDeadlineMs,
  getEffectiveClock,
  WAITING_ROOM_TTL_MS,
} from "./clock.js";
import { sanitizePlayerName } from "./roomCode.js";

const STORAGE_KEY = "room";
const UCI_REGEX = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

export interface WorkerEnv {
  GAME_ROOMS: DurableObjectNamespace;
  ASSETS?: Fetcher;
  ANDROID_SHA256_CERT_FINGERPRINTS?: string;
}

export interface PlayerSeatState {
  token: string;
  name: string;
  connected: boolean;
  disconnectDeadlineMs: number | null;
}

export interface PersistedRoomState {
  roomCode: string;
  status: RoomStatus;
  timeControlId: TimeControlId;
  initialMs: number;
  incrementMs: number;
  hostColor: PlayerColor;
  fen: string;
  uciMoves: string[];
  turn: PlayerColor;
  white: PlayerSeatState | null;
  black: PlayerSeatState | null;
  whiteTimeMs: number;
  blackTimeMs: number;
  clockRunning: boolean;
  clockUpdatedAtMs: number;
  drawOfferBy: PlayerColor | null;
  rematchOfferBy: PlayerColor | null;
  outcome: RoomOutcome | null;
  gameNumber: number;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number | null;
}

interface SocketAttachment {
  token: string;
  cid: string | null;
}

interface InitRoomPayload {
  roomCode: string;
  hostName?: string;
  timeControlId: TimeControlId;
  hostColorPreference?: ColorPreference;
}

interface JoinRoomPayload {
  playerName?: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function errorResponse(error: string, message: string, status: number): Response {
  return jsonResponse({ error, message }, status);
}

function chooseHostColor(preference: ColorPreference): PlayerColor {
  if (preference === "WHITE" || preference === "BLACK") {
    return preference;
  }
  const buf = new Uint8Array(1);
  crypto.getRandomValues(buf);
  return (buf[0] & 1) === 0 ? "WHITE" : "BLACK";
}

function parseUciMove(
  uci: string,
): { from: Square; to: Square; promotion?: "q" | "r" | "b" | "n" } | null {
  const match = uci.trim().toLowerCase().match(UCI_REGEX);
  if (!match) return null;
  return {
    from: match[1] as Square,
    to: match[2] as Square,
    promotion: match[3] as "q" | "r" | "b" | "n" | undefined,
  };
}

function detectChessOutcome(chess: Chess, moverColor: PlayerColor): RoomOutcome | null {
  if (chess.isCheckmate()) {
    return { termination: "CHECKMATE", winner: moverColor };
  }
  if (chess.isStalemate()) {
    return { termination: "STALEMATE", winner: null };
  }
  if (chess.isInsufficientMaterial()) {
    return { termination: "DRAW_INSUFFICIENT_MATERIAL", winner: null };
  }
  if (chess.isThreefoldRepetition()) {
    return { termination: "DRAW_THREEFOLD", winner: null };
  }
  if (chess.isDrawByFiftyMoves()) {
    return { termination: "DRAW_FIFTY_MOVE", winner: null };
  }
  if (chess.isDraw()) {
    // Fallback for any other draw condition (e.g., 50-move edge case).
    const halfmoveClock = Number(chess.fen().split(" ")[4] ?? "0");
    const termination: TerminationCode =
      halfmoveClock >= 100 ? "DRAW_FIFTY_MOVE" : "DRAW_INSUFFICIENT_MATERIAL";
    return { termination, winner: null };
  }
  return null;
}

function toSeatSnapshot(seat: PlayerSeatState | null): PlayerSeatSnapshot | null {
  if (!seat) return null;
  return {
    name: seat.name,
    connected: seat.connected,
    disconnectDeadlineMs: seat.disconnectDeadlineMs,
  };
}

export class GameRoom {
  private readonly ctx: DurableObjectState;
  private readonly env: WorkerEnv;
  private state: PersistedRoomState | null = null;
  private chess: Chess | null = null;
  private loaded = false;
  private loadPromise: Promise<void> | null = null;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    this.ctx = ctx;
    this.env = env;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        const stored = await this.ctx.storage.get<PersistedRoomState>(STORAGE_KEY);
        this.state = stored ?? null;
        this.chess = null;
        this.loaded = true;
      })();
    }
    await this.loadPromise;
  }

  private getChess(state: PersistedRoomState): Chess {
    if (this.chess && this.chess.fen() === state.fen && this.chess.history().length === state.uciMoves.length) {
      return this.chess;
    }
    const chess = new Chess();
    for (const uci of state.uciMoves) {
      const parsed = parseUciMove(uci);
      if (!parsed) {
        throw new Error(`Corrupted UCI move in storage: ${uci}`);
      }
      chess.move(parsed);
    }
    this.chess = chess;
    return chess;
  }

  private isExpired(state: PersistedRoomState, nowMs: number): boolean {
    return state.status !== "PLAYING" && state.expiresAtMs !== null && nowMs >= state.expiresAtMs;
  }

  private async purgeRoom(): Promise<void> {
    for (const sock of this.ctx.getWebSockets()) {
      try {
        sock.close(1000, "Room expired");
      } catch {
        // Ignore already-closed sockets.
      }
    }
    this.state = null;
    this.chess = null;
    this.loaded = true;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  private async persistAndSchedule(): Promise<void> {
    if (!this.state) return;
    await this.ctx.storage.put(STORAGE_KEY, this.state);
    await this.rescheduleAlarm(this.state);
  }

  private async rescheduleAlarm(state: PersistedRoomState): Promise<void> {
    const deadlines: number[] = [];

    if (state.status === "PLAYING") {
      const clockDeadline = getClockDeadlineMs(state);
      if (clockDeadline !== null) {
        deadlines.push(clockDeadline);
      }
      if (state.white && !state.white.connected && state.white.disconnectDeadlineMs !== null) {
        deadlines.push(state.white.disconnectDeadlineMs);
      }
      if (state.black && !state.black.connected && state.black.disconnectDeadlineMs !== null) {
        deadlines.push(state.black.disconnectDeadlineMs);
      }
    } else if (state.expiresAtMs !== null) {
      deadlines.push(state.expiresAtMs);
    }

    if (deadlines.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const nextAlarm = Math.min(...deadlines);
    await this.ctx.storage.setAlarm(nextAlarm);
  }

  private buildSnapshot(state: PersistedRoomState, nowMs: number): RoomSnapshot {
    const effective = getEffectiveClock(state, nowMs);
    return {
      roomCode: state.roomCode,
      status: state.status,
      timeControlId: state.timeControlId,
      initialMs: state.initialMs,
      incrementMs: state.incrementMs,
      fen: state.fen,
      uciMoves: [...state.uciMoves],
      turn: state.turn,
      white: toSeatSnapshot(state.white),
      black: toSeatSnapshot(state.black),
      whiteTimeMs: effective.whiteTimeMs,
      blackTimeMs: effective.blackTimeMs,
      clockRunning: state.clockRunning,
      clockUpdatedAtMs: state.clockRunning ? nowMs : state.clockUpdatedAtMs,
      serverNowMs: nowMs,
      drawOfferBy: state.drawOfferBy,
      rematchOfferBy: state.rematchOfferBy,
      outcome: state.outcome ? { ...state.outcome } : null,
      gameNumber: state.gameNumber,
    };
  }

  private buildPreview(state: PersistedRoomState): RoomPreviewResponse {
    const hostSeat = state.hostColor === "WHITE" ? state.white : state.black;
    return {
      roomCode: state.roomCode,
      status: state.status,
      timeControlId: state.timeControlId,
      hostName: hostSeat?.name ?? "Player",
      hostColor: state.hostColor,
      guestColor: oppositeColor(state.hostColor),
      whiteName: state.white?.name ?? null,
      blackName: state.black?.name ?? null,
      canJoin: state.status === "WAITING" && (state.white === null || state.black === null),
    };
  }

  /**
   * Settles any expired clock flagout or disconnect abandon deadline in chronological order.
   * Returns true if the game transitioned to FINISHED.
   */
  private settleTimeouts(state: PersistedRoomState, nowMs: number): boolean {
    if (state.status !== "PLAYING") return false;

    interface ExpiredEvent {
      at: number;
      termination: "TIMEOUT" | "ABANDONED";
      winner: PlayerColor;
      loser: PlayerColor;
    }

    const expired: ExpiredEvent[] = [];

    const clockDeadline = getClockDeadlineMs(state);
    if (clockDeadline !== null && clockDeadline <= nowMs) {
      expired.push({
        at: clockDeadline,
        termination: "TIMEOUT",
        winner: oppositeColor(state.turn),
        loser: state.turn,
      });
    }

    if (
      state.white &&
      !state.white.connected &&
      state.white.disconnectDeadlineMs !== null &&
      state.white.disconnectDeadlineMs <= nowMs
    ) {
      expired.push({
        at: state.white.disconnectDeadlineMs,
        termination: "ABANDONED",
        winner: "BLACK",
        loser: "WHITE",
      });
    }

    if (
      state.black &&
      !state.black.connected &&
      state.black.disconnectDeadlineMs !== null &&
      state.black.disconnectDeadlineMs <= nowMs
    ) {
      expired.push({
        at: state.black.disconnectDeadlineMs,
        termination: "ABANDONED",
        winner: "WHITE",
        loser: "BLACK",
      });
    }

    if (expired.length === 0) return false;

    expired.sort((a, b) => a.at - b.at);
    const earliest = expired[0];

    if (earliest.termination === "TIMEOUT") {
      if (earliest.loser === "WHITE") {
        state.whiteTimeMs = 0;
      } else {
        state.blackTimeMs = 0;
      }
      state.clockRunning = false;
      state.clockUpdatedAtMs = nowMs;
    } else {
      const effective = getEffectiveClock(state, earliest.at);
      state.whiteTimeMs = effective.whiteTimeMs;
      state.blackTimeMs = effective.blackTimeMs;
      state.clockRunning = false;
      state.clockUpdatedAtMs = nowMs;
    }

    state.status = "FINISHED";
    state.outcome = { termination: earliest.termination, winner: earliest.winner };
    state.drawOfferBy = null;
    if (state.white) state.white.disconnectDeadlineMs = null;
    if (state.black) state.black.disconnectDeadlineMs = null;
    state.expiresAtMs = nowMs + FINISHED_ROOM_TTL_MS;
    state.updatedAtMs = nowMs;
    return true;
  }

  private freezeClocks(state: PersistedRoomState, nowMs: number): void {
    const effective = getEffectiveClock(state, nowMs);
    state.whiteTimeMs = effective.whiteTimeMs;
    state.blackTimeMs = effective.blackTimeMs;
    state.clockRunning = false;
    state.clockUpdatedAtMs = nowMs;
  }

  private getSocketToken(ws: WebSocket): string | null {
    try {
      const attachment = ws.deserializeAttachment() as SocketAttachment | null | undefined;
      if (attachment && typeof attachment.token === "string" && attachment.token.length > 0) {
        return attachment.token;
      }
    } catch {
      // Fallback to tags if attachment is unavailable.
    }
    const tags = this.ctx.getTags(ws);
    for (const tag of tags) {
      if (tag.startsWith("token:")) {
        return tag.slice("token:".length);
      }
    }
    return null;
  }

  private getSocketCid(ws: WebSocket): string | null {
    try {
      const attachment = ws.deserializeAttachment() as Partial<SocketAttachment> | null | undefined;
      if (attachment && typeof attachment.cid === "string" && attachment.cid.length > 0) {
        return attachment.cid;
      }
    } catch {
      // Fallback to tags if attachment is unavailable.
    }
    const tags = this.ctx.getTags(ws);
    for (const tag of tags) {
      if (tag.startsWith("cid:")) {
        const value = tag.slice("cid:".length);
        return value.length > 0 ? value : null;
      }
    }
    return null;
  }

  private getColorForToken(state: PersistedRoomState, token: string | null): PlayerColor | null {
    if (!token) return null;
    if (state.white?.token === token) return "WHITE";
    if (state.black?.token === token) return "BLACK";
    return null;
  }

  private getSeat(state: PersistedRoomState, color: PlayerColor): PlayerSeatState | null {
    return color === "WHITE" ? state.white : state.black;
  }

  private getSocketsForToken(token: string): WebSocket[] {
    return this.ctx.getWebSockets(`token:${token}`);
  }

  private isSocketOpen(ws: WebSocket): boolean {
    // 1 === WebSocket.OPEN (Cloudflare READY_STATE_OPEN)
    return ws.readyState === undefined || ws.readyState === 1;
  }

  private sendJson(ws: WebSocket, message: ServerWsMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Ignore send errors on stale sockets.
    }
  }

  private sendError(ws: WebSocket, code: WsErrorCode, message: string): void {
    this.sendJson(ws, { type: "error", code, message });
  }

  private broadcastState(state: PersistedRoomState, nowMs: number, exclude?: WebSocket): void {
    const payload = JSON.stringify({
      type: "state",
      snapshot: this.buildSnapshot(state, nowMs),
    } satisfies ServerWsMessage);

    for (const sock of this.ctx.getWebSockets()) {
      if (sock === exclude) continue;
      if (!this.isSocketOpen(sock)) continue;
      try {
        sock.send(payload);
      } catch {
        // Ignore broken sockets.
      }
    }
  }

  private startRematch(state: PersistedRoomState, nowMs: number): void {
    const prevWhite = state.white!;
    const prevBlack = state.black!;

    state.white = {
      token: prevBlack.token,
      name: prevBlack.name,
      connected: prevBlack.connected,
      disconnectDeadlineMs: prevBlack.connected ? null : nowMs + DISCONNECT_GRACE_MS,
    };
    state.black = {
      token: prevWhite.token,
      name: prevWhite.name,
      connected: prevWhite.connected,
      disconnectDeadlineMs: prevWhite.connected ? null : nowMs + DISCONNECT_GRACE_MS,
    };
    state.hostColor = oppositeColor(state.hostColor);

    state.status = "PLAYING";
    state.fen = INITIAL_FEN;
    state.uciMoves = [];
    state.turn = "WHITE";
    state.whiteTimeMs = state.initialMs;
    state.blackTimeMs = state.initialMs;
    state.clockRunning = false;
    state.clockUpdatedAtMs = nowMs;
    state.drawOfferBy = null;
    state.rematchOfferBy = null;
    state.outcome = null;
    state.gameNumber += 1;
    state.expiresAtMs = null;
    state.updatedAtMs = nowMs;

    this.chess = new Chess();
  }

  private sendRematchWelcomes(state: PersistedRoomState, nowMs: number): void {
    const snapshot = this.buildSnapshot(state, nowMs);
    for (const sock of this.ctx.getWebSockets()) {
      if (!this.isSocketOpen(sock)) continue;
      const token = this.getSocketToken(sock);
      const newColor = this.getColorForToken(state, token);
      if (!newColor) continue;
      this.sendJson(sock, {
        type: "welcome",
        assignedColor: newColor,
        snapshot,
      });
    }
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureLoaded();
    const nowMs = Date.now();
    const url = new URL(request.url);

    // Handle room expiration eagerly on access.
    if (this.state && this.isExpired(this.state, nowMs)) {
      await this.purgeRoom();
    }

    if (request.method === "POST" && url.pathname === "/internal/init") {
      return this.handleInit(request, nowMs);
    }

    if (request.method === "GET" && url.pathname === "/internal/preview") {
      return this.handlePreview(nowMs);
    }

    if (request.method === "POST" && url.pathname === "/internal/join") {
      return this.handleJoin(request, nowMs);
    }

    if (request.method === "GET" && url.pathname.endsWith("/ws")) {
      return this.handleWebSocketUpgrade(request, url, nowMs);
    }

    return errorResponse("NOT_FOUND", "Unknown room endpoint.", 404);
  }

  private async handleInit(request: Request, nowMs: number): Promise<Response> {
    if (this.state) {
      return errorResponse("ROOM_EXISTS", "Room code already in use.", 409);
    }

    let body: InitRoomPayload;
    try {
      body = (await request.json()) as InitRoomPayload;
    } catch {
      return errorResponse("INVALID_REQUEST", "Invalid JSON body.", 400);
    }

    if (!isTimeControlId(body.timeControlId)) {
      return errorResponse("INVALID_TIME_CONTROL", "Unsupported timeControlId.", 400);
    }

    const colorPref: ColorPreference = body.hostColorPreference ?? "RANDOM";
    if (!isColorPreference(colorPref)) {
      return errorResponse("INVALID_COLOR_PREFERENCE", "Unsupported hostColorPreference.", 400);
    }

    const tc = getTimeControl(body.timeControlId);
    const hostColor = chooseHostColor(colorPref);
    const hostName = sanitizePlayerName(body.hostName, "Player");
    const playerToken = crypto.randomUUID();

    const hostSeat: PlayerSeatState = {
      token: playerToken,
      name: hostName,
      connected: false,
      disconnectDeadlineMs: null,
    };

    const state: PersistedRoomState = {
      roomCode: body.roomCode,
      status: "WAITING",
      timeControlId: tc.id,
      initialMs: tc.initialMs,
      incrementMs: tc.incrementMs,
      hostColor,
      fen: INITIAL_FEN,
      uciMoves: [],
      turn: "WHITE",
      white: hostColor === "WHITE" ? hostSeat : null,
      black: hostColor === "BLACK" ? hostSeat : null,
      whiteTimeMs: tc.initialMs,
      blackTimeMs: tc.initialMs,
      clockRunning: false,
      clockUpdatedAtMs: nowMs,
      drawOfferBy: null,
      rematchOfferBy: null,
      outcome: null,
      gameNumber: 1,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      expiresAtMs: nowMs + WAITING_ROOM_TTL_MS,
    };

    this.state = state;
    this.chess = new Chess();
    await this.persistAndSchedule();

    return jsonResponse(
      {
        roomCode: state.roomCode,
        playerToken,
        assignedColor: hostColor,
        snapshot: this.buildSnapshot(state, nowMs),
      },
      201,
    );
  }

  private async handlePreview(nowMs: number): Promise<Response> {
    if (!this.state) {
      return errorResponse("ROOM_NOT_FOUND", "Room not found or expired.", 404);
    }

    if (this.settleTimeouts(this.state, nowMs)) {
      await this.persistAndSchedule();
      this.broadcastState(this.state, nowMs);
    }

    return jsonResponse(this.buildPreview(this.state), 200);
  }

  private async handleJoin(request: Request, nowMs: number): Promise<Response> {
    if (!this.state) {
      return errorResponse("ROOM_NOT_FOUND", "Room not found or expired.", 404);
    }

    if (this.settleTimeouts(this.state, nowMs)) {
      await this.persistAndSchedule();
      this.broadcastState(this.state, nowMs);
    }

    if (this.state.status === "FINISHED" || this.state.status === "ABORTED") {
      return errorResponse("ROOM_ENDED", "This game has already ended.", 410);
    }

    if (this.state.status !== "WAITING" || (this.state.white !== null && this.state.black !== null)) {
      return errorResponse("ROOM_FULL", "This game already has two players.", 409);
    }

    let body: JoinRoomPayload = {};
    try {
      const text = await request.text();
      if (text.trim().length > 0) {
        body = JSON.parse(text) as JoinRoomPayload;
      }
    } catch {
      return errorResponse("INVALID_REQUEST", "Invalid JSON body.", 400);
    }

    const guestColor: PlayerColor = this.state.white === null ? "WHITE" : "BLACK";
    const guestName = sanitizePlayerName(body.playerName, "Guest");
    const playerToken = crypto.randomUUID();

    const guestSeat: PlayerSeatState = {
      token: playerToken,
      name: guestName,
      connected: false,
      disconnectDeadlineMs: null,
    };

    if (guestColor === "WHITE") {
      this.state.white = guestSeat;
    } else {
      this.state.black = guestSeat;
    }

    this.state.status = "PLAYING";
    this.state.clockRunning = false;
    this.state.clockUpdatedAtMs = nowMs;
    this.state.expiresAtMs = null;
    this.state.updatedAtMs = nowMs;

    await this.persistAndSchedule();
    this.broadcastState(this.state, nowMs);

    return jsonResponse(
      {
        roomCode: this.state.roomCode,
        playerToken,
        assignedColor: guestColor,
        snapshot: this.buildSnapshot(this.state, nowMs),
      },
      200,
    );
  }

  private async handleWebSocketUpgrade(
    request: Request,
    url: URL,
    nowMs: number,
  ): Promise<Response> {
    if (!this.state) {
      return errorResponse("ROOM_NOT_FOUND", "Room not found or expired.", 404);
    }

    const token = url.searchParams.get("token");
    const color = this.getColorForToken(this.state, token);
    if (!token || !color) {
      return errorResponse("UNAUTHORIZED", "Invalid or missing player token.", 401);
    }

    const upgrade = request.headers.get("Upgrade");
    if (!upgrade || upgrade.toLowerCase() !== "websocket") {
      return errorResponse("UPGRADE_REQUIRED", "Expected Upgrade: websocket header.", 426);
    }

    this.settleTimeouts(this.state, nowMs);

    const rawCid = url.searchParams.get("cid")?.trim() || null;
    const cid = rawCid ? rawCid.slice(0, 128) : null;

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    // Tag socket with immutable token tag + initial color tag (+ optional cid tag);
    // authoritative color is always resolved dynamically from token so rematch swaps stay accurate.
    const tags = [`token:${token}`, color.toLowerCase()];
    if (cid) {
      tags.push(`cid:${cid}`);
    }
    this.ctx.acceptWebSocket(server, tags);
    server.serializeAttachment({ token, cid } satisfies SocketAttachment);

    // Close any older stale socket for this same player token.
    // Same non-null cid -> 4002 (same tab/device reconnecting over its own stale socket).
    // Different or missing cid -> 4000 (replaced by another tab/device).
    for (const existing of this.getSocketsForToken(token)) {
      if (existing === server) continue;
      const existingCid = this.getSocketCid(existing);
      const sameClient = cid !== null && existingCid !== null && existingCid === cid;
      try {
        if (sameClient) {
          existing.close(4002, "Superseded by reconnect");
        } else {
          existing.close(4000, "Replaced by another connection");
        }
      } catch {
        // Ignore already-closed sockets.
      }
    }

    const seat = this.getSeat(this.state, color)!;
    seat.connected = true;
    seat.disconnectDeadlineMs = null;
    this.state.updatedAtMs = nowMs;

    await this.persistAndSchedule();

    const snapshot = this.buildSnapshot(this.state, nowMs);
    this.sendJson(server, {
      type: "welcome",
      assignedColor: color,
      snapshot,
    });
    this.broadcastState(this.state, nowMs, server);

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    await this.ensureLoaded();
    const nowMs = Date.now();

    if (typeof rawMessage !== "string") {
      this.sendError(ws, "INVALID_ACTION", "Expected JSON text message.");
      return;
    }

    let msg: ClientWsMessage;
    try {
      const parsed = JSON.parse(rawMessage) as unknown;
      if (!parsed || typeof parsed !== "object" || typeof (parsed as { type?: unknown }).type !== "string") {
        this.sendError(ws, "INVALID_ACTION", "Malformed message.");
        return;
      }
      msg = parsed as ClientWsMessage;
    } catch {
      this.sendError(ws, "INVALID_ACTION", "Invalid JSON message.");
      return;
    }

    if (msg.type === "ping") {
      const ts = typeof msg.ts === "number" && Number.isFinite(msg.ts) ? msg.ts : nowMs;
      this.sendJson(ws, { type: "pong", ts, serverNowMs: nowMs });
      return;
    }

    if (!this.state || this.isExpired(this.state, nowMs)) {
      if (this.state) {
        await this.purgeRoom();
      }
      this.sendError(ws, "GAME_NOT_ACTIVE", "Room no longer exists.");
      return;
    }

    const token = this.getSocketToken(ws);
    const color = this.getColorForToken(this.state, token);
    if (!color) {
      this.sendError(ws, "UNAUTHORIZED", "Unauthorized WebSocket connection.");
      return;
    }

    const justTimedOut = this.settleTimeouts(this.state, nowMs);
    if (justTimedOut) {
      await this.persistAndSchedule();
      this.broadcastState(this.state, nowMs);
    }

    switch (msg.type) {
      case "move":
        await this.handleMoveMessage(ws, color, msg, nowMs, justTimedOut);
        return;
      case "offer_draw":
        await this.handleOfferDrawMessage(ws, color, nowMs);
        return;
      case "respond_draw":
        await this.handleRespondDrawMessage(ws, color, msg, nowMs);
        return;
      case "resign":
        await this.handleResignMessage(ws, color, nowMs);
        return;
      case "abort":
        await this.handleAbortMessage(ws, nowMs);
        return;
      case "offer_rematch":
        await this.handleOfferRematchMessage(ws, color, nowMs);
        return;
      case "respond_rematch":
        await this.handleRespondRematchMessage(ws, color, msg, nowMs);
        return;
      default:
        this.sendError(ws, "INVALID_ACTION", "Unknown message type.");
    }
  }

  private async handleMoveMessage(
    ws: WebSocket,
    color: PlayerColor,
    msg: Extract<ClientWsMessage, { type: "move" }>,
    nowMs: number,
    justTimedOut: boolean,
  ): Promise<void> {
    const state = this.state!;

    if (
      typeof msg.uci !== "string" ||
      typeof msg.clientMoveIndex !== "number" ||
      !Number.isInteger(msg.clientMoveIndex) ||
      msg.clientMoveIndex < 0
    ) {
      this.sendError(ws, "INVALID_ACTION", "Invalid move payload.");
      return;
    }

    // Idempotent retry handling: ignore duplicates silently and return fresh state.
    if (msg.clientMoveIndex < state.uciMoves.length) {
      this.sendJson(ws, { type: "state", snapshot: this.buildSnapshot(state, nowMs) });
      return;
    }

    if (state.status !== "PLAYING") {
      if (!justTimedOut) {
        this.sendError(ws, "GAME_NOT_ACTIVE", "Game is not active.");
      }
      return;
    }

    if (msg.clientMoveIndex > state.uciMoves.length) {
      this.sendError(ws, "INVALID_ACTION", "Move index is ahead of server state.");
      this.sendJson(ws, { type: "state", snapshot: this.buildSnapshot(state, nowMs) });
      return;
    }

    if (state.turn !== color) {
      this.sendError(ws, "NOT_YOUR_TURN", "It is not your turn.");
      return;
    }

    // Double-check clock has not hit <= 0 before applying the move.
    const preClock = getEffectiveClock(state, nowMs);
    if (preClock.flaggedColor === color) {
      this.settleTimeouts(state, nowMs);
      await this.persistAndSchedule();
      this.broadcastState(state, nowMs);
      return;
    }

    const parsed = parseUciMove(msg.uci);
    if (!parsed) {
      this.sendError(ws, "ILLEGAL_MOVE", "Malformed UCI move.");
      return;
    }

    const chess = this.getChess(state);
    const legalMoves = chess.moves({ square: parsed.from, verbose: true });
    const matched = legalMoves.find(
      (m) =>
        m.from === parsed.from &&
        m.to === parsed.to &&
        (m.promotion ?? undefined) === parsed.promotion,
    );

    if (!matched) {
      this.sendError(ws, "ILLEGAL_MOVE", "Illegal chess move.");
      return;
    }

    const applied = chess.move({
      from: parsed.from,
      to: parsed.to,
      promotion: parsed.promotion,
    });

    const normalizedUci = `${applied.from}${applied.to}${applied.promotion ?? ""}`;
    state.uciMoves.push(normalizedUci);
    state.fen = chess.fen();
    state.turn = chess.turn() === "w" ? "WHITE" : "BLACK";
    state.drawOfferBy = null;

    const outcome = detectChessOutcome(chess, color);
    const gameEnded = outcome !== null;

    const nextClock = computeClockAfterMove(
      state,
      color,
      state.uciMoves.length,
      gameEnded,
      nowMs,
    );
    state.whiteTimeMs = nextClock.whiteTimeMs;
    state.blackTimeMs = nextClock.blackTimeMs;
    state.clockRunning = nextClock.clockRunning;
    state.clockUpdatedAtMs = nextClock.clockUpdatedAtMs;

    if (outcome) {
      state.status = "FINISHED";
      state.outcome = outcome;
      if (state.white) state.white.disconnectDeadlineMs = null;
      if (state.black) state.black.disconnectDeadlineMs = null;
      state.expiresAtMs = nowMs + FINISHED_ROOM_TTL_MS;
    }

    state.updatedAtMs = nowMs;
    await this.persistAndSchedule();
    this.broadcastState(state, nowMs);
  }

  private async handleOfferDrawMessage(
    ws: WebSocket,
    color: PlayerColor,
    nowMs: number,
  ): Promise<void> {
    const state = this.state!;
    if (state.status !== "PLAYING") {
      this.sendError(ws, "GAME_NOT_ACTIVE", "Cannot offer a draw when game is not active.");
      return;
    }

    if (state.drawOfferBy === color) {
      this.sendJson(ws, { type: "state", snapshot: this.buildSnapshot(state, nowMs) });
      return;
    }

    if (state.drawOfferBy === oppositeColor(color)) {
      this.freezeClocks(state, nowMs);
      state.status = "FINISHED";
      state.outcome = { termination: "DRAW_AGREED", winner: null };
      state.drawOfferBy = null;
      if (state.white) state.white.disconnectDeadlineMs = null;
      if (state.black) state.black.disconnectDeadlineMs = null;
      state.expiresAtMs = nowMs + FINISHED_ROOM_TTL_MS;
      state.updatedAtMs = nowMs;
      await this.persistAndSchedule();
      this.broadcastState(state, nowMs);
      return;
    }

    state.drawOfferBy = color;
    state.updatedAtMs = nowMs;
    await this.persistAndSchedule();
    this.broadcastState(state, nowMs);
  }

  private async handleRespondDrawMessage(
    ws: WebSocket,
    color: PlayerColor,
    msg: Extract<ClientWsMessage, { type: "respond_draw" }>,
    nowMs: number,
  ): Promise<void> {
    const state = this.state!;
    if (typeof msg.accept !== "boolean") {
      this.sendError(ws, "INVALID_ACTION", "Expected boolean accept field.");
      return;
    }
    if (state.status !== "PLAYING") {
      this.sendError(ws, "GAME_NOT_ACTIVE", "Game is not active.");
      return;
    }
    if (!state.drawOfferBy) {
      this.sendError(ws, "INVALID_ACTION", "No pending draw offer.");
      return;
    }
    if (state.drawOfferBy === color) {
      this.sendError(ws, "INVALID_ACTION", "You cannot respond to your own draw offer.");
      return;
    }

    if (msg.accept) {
      this.freezeClocks(state, nowMs);
      state.status = "FINISHED";
      state.outcome = { termination: "DRAW_AGREED", winner: null };
      state.drawOfferBy = null;
      if (state.white) state.white.disconnectDeadlineMs = null;
      if (state.black) state.black.disconnectDeadlineMs = null;
      state.expiresAtMs = nowMs + FINISHED_ROOM_TTL_MS;
    } else {
      state.drawOfferBy = null;
    }

    state.updatedAtMs = nowMs;
    await this.persistAndSchedule();
    this.broadcastState(state, nowMs);
  }

  private async handleResignMessage(
    ws: WebSocket,
    color: PlayerColor,
    nowMs: number,
  ): Promise<void> {
    const state = this.state!;
    if (state.status !== "PLAYING") {
      this.sendError(ws, "GAME_NOT_ACTIVE", "Cannot resign when game is not active.");
      return;
    }

    this.freezeClocks(state, nowMs);
    state.status = "FINISHED";
    state.outcome = { termination: "RESIGNED", winner: oppositeColor(color) };
    state.drawOfferBy = null;
    if (state.white) state.white.disconnectDeadlineMs = null;
    if (state.black) state.black.disconnectDeadlineMs = null;
    state.expiresAtMs = nowMs + FINISHED_ROOM_TTL_MS;
    state.updatedAtMs = nowMs;

    await this.persistAndSchedule();
    this.broadcastState(state, nowMs);
  }

  private async handleAbortMessage(ws: WebSocket, nowMs: number): Promise<void> {
    const state = this.state!;
    const canAbortWaiting = state.status === "WAITING";
    const canAbortOpening = state.status === "PLAYING" && state.uciMoves.length < 2;

    if (!canAbortWaiting && !canAbortOpening) {
      if (state.status === "PLAYING") {
        this.sendError(
          ws,
          "INVALID_ACTION",
          "Cannot abort after 2 plies. Resign or offer a draw instead.",
        );
      } else {
        this.sendError(ws, "GAME_NOT_ACTIVE", "Game cannot be aborted.");
      }
      return;
    }

    this.freezeClocks(state, nowMs);
    state.status = "ABORTED";
    state.outcome = { termination: "ABORTED", winner: null };
    state.drawOfferBy = null;
    state.rematchOfferBy = null;
    if (state.white) state.white.disconnectDeadlineMs = null;
    if (state.black) state.black.disconnectDeadlineMs = null;
    state.expiresAtMs = nowMs + FINISHED_ROOM_TTL_MS;
    state.updatedAtMs = nowMs;

    await this.persistAndSchedule();
    this.broadcastState(state, nowMs);
  }

  private async handleOfferRematchMessage(
    ws: WebSocket,
    color: PlayerColor,
    nowMs: number,
  ): Promise<void> {
    const state = this.state!;
    if (state.status !== "FINISHED" || !state.white || !state.black) {
      this.sendError(ws, "INVALID_ACTION", "Rematch is only available after a finished game.");
      return;
    }

    if (state.rematchOfferBy === color) {
      this.sendJson(ws, { type: "state", snapshot: this.buildSnapshot(state, nowMs) });
      return;
    }

    if (state.rematchOfferBy === oppositeColor(color)) {
      this.startRematch(state, nowMs);
      await this.persistAndSchedule();
      this.sendRematchWelcomes(state, nowMs);
      return;
    }

    state.rematchOfferBy = color;
    state.updatedAtMs = nowMs;
    await this.persistAndSchedule();
    this.broadcastState(state, nowMs);
  }

  private async handleRespondRematchMessage(
    ws: WebSocket,
    color: PlayerColor,
    msg: Extract<ClientWsMessage, { type: "respond_rematch" }>,
    nowMs: number,
  ): Promise<void> {
    const state = this.state!;
    if (typeof msg.accept !== "boolean") {
      this.sendError(ws, "INVALID_ACTION", "Expected boolean accept field.");
      return;
    }
    if (state.status !== "FINISHED" || !state.white || !state.black) {
      this.sendError(ws, "INVALID_ACTION", "Rematch is only available after a finished game.");
      return;
    }
    if (!state.rematchOfferBy) {
      this.sendError(ws, "INVALID_ACTION", "No pending rematch offer.");
      return;
    }
    if (state.rematchOfferBy === color) {
      this.sendError(ws, "INVALID_ACTION", "You cannot respond to your own rematch offer.");
      return;
    }

    if (msg.accept) {
      this.startRematch(state, nowMs);
      await this.persistAndSchedule();
      this.sendRematchWelcomes(state, nowMs);
      return;
    }

    state.rematchOfferBy = null;
    state.updatedAtMs = nowMs;
    await this.persistAndSchedule();
    this.broadcastState(state, nowMs);
  }

  private async handleDisconnect(ws: WebSocket): Promise<void> {
    await this.ensureLoaded();
    if (!this.state) return;

    const nowMs = Date.now();
    if (this.isExpired(this.state, nowMs)) {
      await this.purgeRoom();
      return;
    }

    const token = this.getSocketToken(ws);
    const color = this.getColorForToken(this.state, token);
    if (!token || !color) return;

    // If this player already has another live WebSocket (e.g., seamless reconnect), keep them connected.
    const remainingOpen = this.getSocketsForToken(token).filter(
      (sock) => sock !== ws && this.isSocketOpen(sock),
    );
    if (remainingOpen.length > 0) {
      return;
    }

    this.settleTimeouts(this.state, nowMs);

    const seat = this.getSeat(this.state, color);
    if (!seat) return;

    seat.connected = false;
    if (this.state.status === "PLAYING") {
      seat.disconnectDeadlineMs = nowMs + DISCONNECT_GRACE_MS;
    }
    this.state.updatedAtMs = nowMs;

    await this.persistAndSchedule();
    this.broadcastState(this.state, nowMs, ws);
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
    const safeReason = safeCode === code ? reason : reason || "Closed";
    try {
      ws.close(safeCode, safeReason);
    } catch {
      // Socket may already be closed.
    }
    await this.handleDisconnect(ws);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      // Socket may already be closed.
    }
    await this.handleDisconnect(ws);
  }

  async alarm(): Promise<void> {
    await this.ensureLoaded();
    if (!this.state) return;

    const nowMs = Date.now();

    if (this.isExpired(this.state, nowMs)) {
      await this.purgeRoom();
      return;
    }

    if (this.state.status === "PLAYING") {
      const finished = this.settleTimeouts(this.state, nowMs);
      if (finished) {
        await this.persistAndSchedule();
        this.broadcastState(this.state, nowMs);
        return;
      }
    }

    // Re-arm for any remaining future deadline (e.g., if alarm fired slightly early).
    await this.rescheduleAlarm(this.state);
  }
}
