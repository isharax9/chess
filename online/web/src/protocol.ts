import { Chess } from 'chess.js';

// ============================================================================
// Canonical Wire Protocol v1 (Section 5 of Online Multiplayer Design Spec)
// ============================================================================

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
const ROOM_CODE_REGEX = /^[A-HJ-NP-Z2-9]{6}$/;

export type TimeControlId =
  | 'UNLIMITED'
  | 'BULLET_1_0'
  | 'BULLET_2_1'
  | 'BLITZ_3_2'
  | 'BLITZ_5_0'
  | 'RAPID_10_0'
  | 'RAPID_15_10';

export type PlayerColor = 'WHITE' | 'BLACK';
export type ColorPreference = 'WHITE' | 'BLACK' | 'RANDOM';
export type RoomStatus = 'WAITING' | 'PLAYING' | 'FINISHED' | 'ABORTED';

export type TerminationCode =
  | 'CHECKMATE'
  | 'STALEMATE'
  | 'DRAW_FIFTY_MOVE'
  | 'DRAW_THREEFOLD'
  | 'DRAW_INSUFFICIENT_MATERIAL'
  | 'DRAW_AGREED'
  | 'RESIGNED'
  | 'TIMEOUT'
  | 'ABANDONED'
  | 'ABORTED';

export type ServerErrorCode =
  | 'ILLEGAL_MOVE'
  | 'NOT_YOUR_TURN'
  | 'GAME_NOT_ACTIVE'
  | 'INVALID_ACTION'
  | 'UNAUTHORIZED';

export interface TimeControlSpec {
  id: TimeControlId;
  label: string;
  category: 'Unlimited' | 'Bullet' | 'Blitz' | 'Rapid';
  initialMs: number;
  incrementMs: number;
}

export const TIME_CONTROLS: readonly TimeControlSpec[] = [
  { id: 'UNLIMITED', label: 'Unlimited', category: 'Unlimited', initialMs: 0, incrementMs: 0 },
  { id: 'BULLET_1_0', label: '1 min', category: 'Bullet', initialMs: 60_000, incrementMs: 0 },
  { id: 'BULLET_2_1', label: '2 | 1', category: 'Bullet', initialMs: 120_000, incrementMs: 1_000 },
  { id: 'BLITZ_3_2', label: '3 | 2', category: 'Blitz', initialMs: 180_000, incrementMs: 2_000 },
  { id: 'BLITZ_5_0', label: '5 min', category: 'Blitz', initialMs: 300_000, incrementMs: 0 },
  { id: 'RAPID_10_0', label: '10 min', category: 'Rapid', initialMs: 600_000, incrementMs: 0 },
  { id: 'RAPID_15_10', label: '15 | 10', category: 'Rapid', initialMs: 900_000, incrementMs: 10_000 },
] as const;

export const TIME_CONTROL_MAP: Readonly<Record<TimeControlId, TimeControlSpec>> = Object.fromEntries(
  TIME_CONTROLS.map((tc) => [tc.id, tc]),
) as Record<TimeControlId, TimeControlSpec>;

export function getTimeControl(id: TimeControlId | string): TimeControlSpec {
  if (id in TIME_CONTROL_MAP) {
    return TIME_CONTROL_MAP[id as TimeControlId];
  }
  return TIME_CONTROL_MAP.RAPID_10_0;
}

// ============================================================================
// REST API DTOs (Section 5.3)
// ============================================================================

export interface HealthResponse {
  ok: boolean;
  version: number;
}

export interface CreateRoomRequest {
  hostName: string;
  timeControlId: TimeControlId;
  hostColorPreference: ColorPreference;
}

export interface CreateRoomResponse {
  roomCode: string;
  playerToken: string;
  assignedColor: PlayerColor;
  shareUrl: string;
  wsUrl: string;
  snapshot: RoomSnapshot;
}

export interface RoomInfoResponse {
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
  playerName: string;
}

export interface JoinRoomResponse {
  roomCode: string;
  playerToken: string;
  assignedColor: PlayerColor;
  wsUrl: string;
  snapshot: RoomSnapshot;
}

export interface ApiErrorPayload {
  error: string;
  message: string;
}

// ============================================================================
// Canonical RoomSnapshot & WebSocket Messages (Sections 5.4 & 5.5)
// ============================================================================

export interface SeatSnapshot {
  name: string;
  connected: boolean;
  disconnectDeadlineMs: number | null;
}

export interface OutcomeSnapshot {
  termination: TerminationCode;
  winner: PlayerColor | null;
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
  white: SeatSnapshot | null;
  black: SeatSnapshot | null;
  whiteTimeMs: number;
  blackTimeMs: number;
  clockRunning: boolean;
  clockUpdatedAtMs: number;
  serverNowMs: number;
  drawOfferBy: PlayerColor | null;
  rematchOfferBy: PlayerColor | null;
  outcome: OutcomeSnapshot | null;
  gameNumber: number;
}

export type ClientWsMessage =
  | { type: 'move'; uci: string; clientMoveIndex: number }
  | { type: 'offer_draw' }
  | { type: 'respond_draw'; accept: boolean }
  | { type: 'resign' }
  | { type: 'abort' }
  | { type: 'offer_rematch' }
  | { type: 'respond_rematch'; accept: boolean }
  | { type: 'ping'; ts: number };

export type ServerWsMessage =
  | { type: 'welcome'; assignedColor: PlayerColor; snapshot: RoomSnapshot }
  | { type: 'state'; snapshot: RoomSnapshot }
  | { type: 'error'; code: ServerErrorCode; message: string }
  | { type: 'pong'; ts: number; serverNowMs: number };

// ============================================================================
// Room Code Normalization & Formatting (Section 5.1)
// ============================================================================

/**
 * Normalizes raw user input (plain code, hyphenated code, HTTPS share link,
 * or apexchess://room/ deep link) to a canonical 6-char room code, or null.
 */
export function normalizeRoomCode(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let candidate = trimmed;

  // Handle apexchess://room/<code>
  const customSchemeMatch = trimmed.match(/apexchess:\/\/room\/([^/?#\s]+)/i);
  if (customSchemeMatch) {
    candidate = customSchemeMatch[1];
  } else {
    // Handle https://.../r/<code> or /r/<code>
    const webRouteMatch = trimmed.match(/(?:^|\/)r\/([^/?#\s]+)/i);
    if (webRouteMatch) {
      candidate = webRouteMatch[1];
    }
  }

  const cleaned = candidate.replace(/[-\s]/g, '').toUpperCase();
  return ROOM_CODE_REGEX.test(cleaned) ? cleaned : null;
}

export function formatRoomCode(code: string): string {
  const normalized = normalizeRoomCode(code) ?? code.replace(/[-\s]/g, '').toUpperCase();
  if (normalized.length === ROOM_CODE_LENGTH) {
    return `${normalized.slice(0, 3)}-${normalized.slice(3)}`;
  }
  return normalized;
}

export function buildShareUrl(roomCode: string, origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/r/${roomCode}`;
}

export function buildDeepLinkUrl(roomCode: string): string {
  return `apexchess://room/${roomCode}`;
}

export function sanitizeDisplayName(name: string, fallback = 'Guest'): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (!trimmed) return fallback;
  return trimmed.slice(0, 24);
}

// ============================================================================
// Clock Interpolation & Formatting
// ============================================================================

export interface DisplayClocks {
  whiteMs: number;
  blackMs: number;
}

/**
 * Computes skew-compensated display clocks from an authoritative RoomSnapshot.
 * Anchors elapsed local time since the snapshot arrived to serverNowMs so
 * device clock skew never shifts the player's countdown.
 */
export function computeDisplayClocks(
  snapshot: Pick<
    RoomSnapshot,
    | 'status'
    | 'initialMs'
    | 'clockRunning'
    | 'turn'
    | 'whiteTimeMs'
    | 'blackTimeMs'
    | 'clockUpdatedAtMs'
    | 'serverNowMs'
  >,
  receivedAtLocalMs: number,
  nowLocalMs: number,
): DisplayClocks {
  const baseWhite = Math.max(0, snapshot.whiteTimeMs);
  const baseBlack = Math.max(0, snapshot.blackTimeMs);

  if (snapshot.initialMs <= 0 || !snapshot.clockRunning || snapshot.status !== 'PLAYING') {
    return { whiteMs: baseWhite, blackMs: baseBlack };
  }

  const localDeltaMs = Math.max(0, nowLocalMs - receivedAtLocalMs);
  const estimatedServerNowMs = snapshot.serverNowMs + localDeltaMs;
  const elapsedMs = Math.max(0, estimatedServerNowMs - snapshot.clockUpdatedAtMs);

  if (snapshot.turn === 'WHITE') {
    return {
      whiteMs: Math.max(0, baseWhite - elapsedMs),
      blackMs: baseBlack,
    };
  }
  return {
    whiteMs: baseWhite,
    blackMs: Math.max(0, baseBlack - elapsedMs),
  };
}

export function computeRemainingDisconnectSeconds(
  disconnectDeadlineMs: number | null,
  serverNowMs: number,
  receivedAtLocalMs: number,
  nowLocalMs: number,
): number | null {
  if (disconnectDeadlineMs == null) return null;
  const localDeltaMs = Math.max(0, nowLocalMs - receivedAtLocalMs);
  const estimatedServerNowMs = serverNowMs + localDeltaMs;
  return Math.max(0, Math.ceil((disconnectDeadlineMs - estimatedServerNowMs) / 1000));
}

export function formatClockMs(ms: number, isUnlimited = false): string {
  if (isUnlimited) return '∞';
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) {
    const tenthsTotal = Math.floor(clamped / 100);
    const secs = Math.floor(tenthsTotal / 10);
    const tenths = tenthsTotal % 10;
    return `0:${secs.toString().padStart(2, '0')}.${tenths}`;
  }
  const totalSeconds = Math.ceil(clamped / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

// ============================================================================
// Termination Formatting & PGN Export
// ============================================================================

export function terminationLabel(code: TerminationCode): string {
  switch (code) {
    case 'CHECKMATE':
      return 'Checkmate';
    case 'STALEMATE':
      return 'Stalemate';
    case 'DRAW_FIFTY_MOVE':
      return '50-move rule';
    case 'DRAW_THREEFOLD':
      return 'Threefold repetition';
    case 'DRAW_INSUFFICIENT_MATERIAL':
      return 'Insufficient material';
    case 'DRAW_AGREED':
      return 'Draw by agreement';
    case 'RESIGNED':
      return 'Resignation';
    case 'TIMEOUT':
      return 'Time expired';
    case 'ABANDONED':
      return 'Opponent abandoned';
    case 'ABORTED':
      return 'Game aborted';
  }
}

export function pgnResultString(outcome: OutcomeSnapshot | null): string {
  if (!outcome || outcome.termination === 'ABORTED') return '*';
  if (outcome.winner === 'WHITE') return '1-0';
  if (outcome.winner === 'BLACK') return '0-1';
  return '1/2-1/2';
}

export function buildPgnFromSnapshot(
  snapshot: Pick<
    RoomSnapshot,
    | 'white'
    | 'black'
    | 'timeControlId'
    | 'initialMs'
    | 'incrementMs'
    | 'uciMoves'
    | 'outcome'
    | 'gameNumber'
  >,
  date: Date = new Date(),
): string {
  const chess = new Chess();
  const sanMoves: string[] = [];

  for (const uci of snapshot.uciMoves) {
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4].toLowerCase() : undefined;
    try {
      const moved = chess.move({ from, to, promotion });
      if (moved) {
        sanMoves.push(moved.san);
      }
    } catch {
      break;
    }
  }

  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const result = pgnResultString(snapshot.outcome);
  const tcHeader =
    snapshot.initialMs > 0
      ? `${Math.floor(snapshot.initialMs / 1000)}+${Math.floor(snapshot.incrementMs / 1000)}`
      : '-';

  const headers: string[] = [
    `[Event "Apex Chess Friend Game"]`,
    `[Site "Apex Chess Online"]`,
    `[Date "${yyyy}.${mm}.${dd}"]`,
    `[Round "${snapshot.gameNumber}"]`,
    `[White "${(snapshot.white?.name ?? 'White').replace(/"/g, "'")}"]`,
    `[Black "${(snapshot.black?.name ?? 'Black').replace(/"/g, "'")}"]`,
    `[Result "${result}"]`,
    `[TimeControl "${tcHeader}"]`,
  ];

  if (snapshot.outcome) {
    headers.push(`[Termination "${terminationLabel(snapshot.outcome.termination)}"]`);
  }

  const moveTokens: string[] = [];
  for (let i = 0; i < sanMoves.length; i++) {
    if (i % 2 === 0) {
      moveTokens.push(`${Math.floor(i / 2) + 1}. ${sanMoves[i]}`);
    } else {
      moveTokens.push(sanMoves[i]);
    }
  }
  moveTokens.push(result);

  return `${headers.join('\n')}\n\n${moveTokens.join(' ')}`;
}

// ============================================================================
// Game Replay / Captured Pieces / Material Advantage
// ============================================================================

export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PieceColorShort = 'w' | 'b';

export interface PlyFrame {
  ply: number;
  fen: string;
  san: string | null;
  uci: string | null;
  from: string | null;
  to: string | null;
  isCheck: boolean;
  isCapture: boolean;
  isCastle: boolean;
  checkKingSquare: string | null;
  capturedByWhite: PieceType[]; // Black pieces captured by White
  capturedByBlack: PieceType[]; // White pieces captured by Black
  whiteMaterialAdvantage: number; // > 0 means White ahead, < 0 means Black ahead
}

const PIECE_VALUES: Record<PieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const CAPTURE_ORDER: Record<PieceType, number> = {
  q: 0,
  r: 1,
  b: 2,
  n: 3,
  p: 4,
  k: 5,
};

function findKingSquare(chess: Chess, color: PieceColorShort): string | null {
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (sq && sq.type === 'k' && sq.color === color) {
        return sq.square;
      }
    }
  }
  return null;
}

function computeBoardMaterialDiff(chess: Chess): number {
  let white = 0;
  let black = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const val = PIECE_VALUES[sq.type];
      if (sq.color === 'w') white += val;
      else black += val;
    }
  }
  return white - black;
}

/**
 * Replays UCI moves from the standard starting position to build per-ply
 * frames for history inspection, last-move highlights, check glow, and material.
 */
export function buildPlyTimeline(uciMoves: readonly string[]): PlyFrame[] {
  const chess = new Chess();
  const capturedByWhite: PieceType[] = [];
  const capturedByBlack: PieceType[] = [];

  const frames: PlyFrame[] = [
    {
      ply: 0,
      fen: chess.fen(),
      san: null,
      uci: null,
      from: null,
      to: null,
      isCheck: false,
      isCapture: false,
      isCastle: false,
      checkKingSquare: null,
      capturedByWhite: [],
      capturedByBlack: [],
      whiteMaterialAdvantage: 0,
    },
  ];

  for (let i = 0; i < uciMoves.length; i++) {
    const uci = uciMoves[i];
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4].toLowerCase() : undefined;

    try {
      const move = chess.move({ from, to, promotion });
      if (!move) break;

      if (move.captured) {
        const cap = move.captured as PieceType;
        if (move.color === 'w') {
          capturedByWhite.push(cap);
          capturedByWhite.sort((a, b) => CAPTURE_ORDER[a] - CAPTURE_ORDER[b]);
        } else {
          capturedByBlack.push(cap);
          capturedByBlack.sort((a, b) => CAPTURE_ORDER[a] - CAPTURE_ORDER[b]);
        }
      }

      const inCheck = chess.inCheck();
      frames.push({
        ply: i + 1,
        fen: chess.fen(),
        san: move.san,
        uci,
        from: move.from,
        to: move.to,
        isCheck: inCheck,
        isCapture: Boolean(move.captured),
        isCastle: move.flags.includes('k') || move.flags.includes('q'),
        checkKingSquare: inCheck ? findKingSquare(chess, chess.turn()) : null,
        capturedByWhite: [...capturedByWhite],
        capturedByBlack: [...capturedByBlack],
        whiteMaterialAdvantage: computeBoardMaterialDiff(chess),
      });
    } catch {
      break;
    }
  }

  return frames;
}
