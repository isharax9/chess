import type { TimeControlId } from "./timeControls.js";

export const PROTOCOL_VERSION = 1 as const;

export const INITIAL_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export type PlayerColor = "WHITE" | "BLACK";

export type ColorPreference = "WHITE" | "BLACK" | "RANDOM";

export type RoomStatus = "WAITING" | "PLAYING" | "FINISHED" | "ABORTED";

export type TerminationCode =
  | "CHECKMATE"
  | "STALEMATE"
  | "DRAW_FIFTY_MOVE"
  | "DRAW_THREEFOLD"
  | "DRAW_INSUFFICIENT_MATERIAL"
  | "DRAW_AGREED"
  | "RESIGNED"
  | "TIMEOUT"
  | "ABANDONED"
  | "ABORTED";

export interface RoomOutcome {
  termination: TerminationCode;
  winner: PlayerColor | null;
}

export interface PlayerSeatSnapshot {
  name: string;
  connected: boolean;
  disconnectDeadlineMs: number | null;
}

export interface RoomSnapshot {
  roomCode: string;
  status: RoomStatus;
  timeControlId: TimeControlId;
  initialMs: number;
  incrementMs: number;
  fen: string;
  uciMoves: string[];
  turn: PlayerColor;
  white: PlayerSeatSnapshot | null;
  black: PlayerSeatSnapshot | null;
  whiteTimeMs: number;
  blackTimeMs: number;
  clockRunning: boolean;
  clockUpdatedAtMs: number;
  serverNowMs: number;
  drawOfferBy: PlayerColor | null;
  rematchOfferBy: PlayerColor | null;
  outcome: RoomOutcome | null;
  gameNumber: number;
}

// REST payloads

export interface HealthResponse {
  ok: true;
  version: typeof PROTOCOL_VERSION;
}

export interface CreateRoomRequest {
  hostName?: string;
  timeControlId: TimeControlId;
  hostColorPreference?: ColorPreference;
}

export interface CreateRoomResponse {
  roomCode: string;
  playerToken: string;
  assignedColor: PlayerColor;
  shareUrl: string;
  wsUrl: string;
  snapshot: RoomSnapshot;
}

export interface RoomPreviewResponse {
  roomCode: string;
  status: RoomStatus;
  timeControlId: TimeControlId;
  hostName: string;
  hostColor: PlayerColor;
  guestColor: PlayerColor;
  whiteName: string | null;
  blackName: string | null;
  canJoin: boolean;
}

export interface JoinRoomRequest {
  playerName?: string;
}

export interface JoinRoomResponse {
  roomCode: string;
  playerToken: string;
  assignedColor: PlayerColor;
  wsUrl: string;
  snapshot: RoomSnapshot;
}

export interface ApiErrorResponse {
  error: string;
  message: string;
}

// WebSocket messages

export type WsErrorCode =
  | "ILLEGAL_MOVE"
  | "NOT_YOUR_TURN"
  | "GAME_NOT_ACTIVE"
  | "INVALID_ACTION"
  | "UNAUTHORIZED";

export type ClientWsMessage =
  | { type: "move"; uci: string; clientMoveIndex: number }
  | { type: "offer_draw" }
  | { type: "respond_draw"; accept: boolean }
  | { type: "resign" }
  | { type: "abort" }
  | { type: "offer_rematch" }
  | { type: "respond_rematch"; accept: boolean }
  | { type: "ping"; ts: number };

export type ServerWsMessage =
  | { type: "welcome"; assignedColor: PlayerColor; snapshot: RoomSnapshot }
  | { type: "state"; snapshot: RoomSnapshot }
  | { type: "error"; code: WsErrorCode; message: string }
  | { type: "pong"; ts: number; serverNowMs: number };

export function oppositeColor(color: PlayerColor): PlayerColor {
  return color === "WHITE" ? "BLACK" : "WHITE";
}

export function isColorPreference(value: unknown): value is ColorPreference {
  return value === "WHITE" || value === "BLACK" || value === "RANDOM";
}
