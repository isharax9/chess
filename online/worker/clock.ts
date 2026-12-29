import type { PlayerColor, RoomStatus } from "../shared/protocol.js";

export const DISCONNECT_GRACE_MS = 120_000;
export const WAITING_ROOM_TTL_MS = 30 * 60_000;
export const FINISHED_ROOM_TTL_MS = 2 * 60 * 60_000;

export interface ClockStateLike {
  status: RoomStatus;
  initialMs: number;
  incrementMs: number;
  turn: PlayerColor;
  whiteTimeMs: number;
  blackTimeMs: number;
  clockRunning: boolean;
  clockUpdatedAtMs: number;
}

export interface EffectiveClock {
  whiteTimeMs: number;
  blackTimeMs: number;
  elapsedMs: number;
  flaggedColor: PlayerColor | null;
}

export function getEffectiveClock(state: ClockStateLike, nowMs: number): EffectiveClock {
  if (state.status !== "PLAYING" || !state.clockRunning || state.initialMs <= 0) {
    return {
      whiteTimeMs: state.whiteTimeMs,
      blackTimeMs: state.blackTimeMs,
      elapsedMs: 0,
      flaggedColor: null,
    };
  }

  const elapsedMs = Math.max(0, nowMs - state.clockUpdatedAtMs);
  if (state.turn === "WHITE") {
    const raw = state.whiteTimeMs - elapsedMs;
    return {
      whiteTimeMs: Math.max(0, raw),
      blackTimeMs: state.blackTimeMs,
      elapsedMs,
      flaggedColor: raw <= 0 ? "WHITE" : null,
    };
  }

  const raw = state.blackTimeMs - elapsedMs;
  return {
    whiteTimeMs: state.whiteTimeMs,
    blackTimeMs: Math.max(0, raw),
    elapsedMs,
    flaggedColor: raw <= 0 ? "BLACK" : null,
  };
}

export function getClockDeadlineMs(state: ClockStateLike): number | null {
  if (state.status !== "PLAYING" || !state.clockRunning || state.initialMs <= 0) {
    return null;
  }
  const remaining = state.turn === "WHITE" ? state.whiteTimeMs : state.blackTimeMs;
  return state.clockUpdatedAtMs + Math.max(0, remaining);
}

export interface AppliedMoveClock {
  whiteTimeMs: number;
  blackTimeMs: number;
  clockRunning: boolean;
  clockUpdatedAtMs: number;
}

/**
 * Computes updated clock state AFTER verifying the mover has not flagged and AFTER
 * the move has been validated and applied on the chess board.
 */
export function computeClockAfterMove(
  state: ClockStateLike,
  mover: PlayerColor,
  plyCountAfterMove: number,
  gameEnded: boolean,
  nowMs: number,
): AppliedMoveClock {
  if (state.initialMs <= 0) {
    return {
      whiteTimeMs: 0,
      blackTimeMs: 0,
      clockRunning: false,
      clockUpdatedAtMs: nowMs,
    };
  }

  if (state.clockRunning) {
    const elapsedMs = Math.max(0, nowMs - state.clockUpdatedAtMs);
    const moverRemaining =
      (mover === "WHITE" ? state.whiteTimeMs : state.blackTimeMs) - elapsedMs;
    const moverAfter = Math.max(0, moverRemaining) + state.incrementMs;
    return {
      whiteTimeMs: mover === "WHITE" ? moverAfter : state.whiteTimeMs,
      blackTimeMs: mover === "BLACK" ? moverAfter : state.blackTimeMs,
      clockRunning: !gameEnded,
      clockUpdatedAtMs: nowMs,
    };
  }

  // First ply of a timed game: clock activates once status == PLAYING && uciMoves.length >= 1.
  return {
    whiteTimeMs: state.whiteTimeMs,
    blackTimeMs: state.blackTimeMs,
    clockRunning: !gameEnded && plyCountAfterMove >= 1,
    clockUpdatedAtMs: nowMs,
  };
}
