import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import { ChessPieceSvg } from './pieces';
import type { PieceColorShort, PieceType, PlayerColor } from './protocol';

export interface ChessBoardProps {
  fen: string;
  orientation: PlayerColor;
  myColor: PlayerColor;
  canInteract: boolean;
  lastMoveFrom: string | null;
  lastMoveTo: string | null;
  checkKingSquare: string | null;
  onMove: (uci: string) => void;
}

interface PendingPromotion {
  from: Square;
  to: Square;
  color: PieceColorShort;
}

interface DragState {
  pointerId: number;
  from: Square;
  piece: { color: PieceColorShort; type: PieceType };
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  isDragging: boolean;
  wasAlreadySelected: boolean;
  hoverSquare: Square | null;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;
const PROMO_PIECES: readonly PieceType[] = ['q', 'r', 'b', 'n'];

export const ChessBoard: React.FC<ChessBoardProps> = ({
  fen,
  orientation,
  myColor,
  canInteract,
  lastMoveFrom,
  lastMoveTo,
  checkKingSquare,
  onMove,
}) => {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [boardPx, setBoardPx] = useState<number>(360);

  const myColorShort: PieceColorShort = myColor === 'WHITE' ? 'w' : 'b';

  // Parse board state and legal moves from FEN using chess.js
  const { boardMap, chessTurn, legalMovesByFrom } = useMemo(() => {
    const chess = new Chess();
    try {
      chess.load(fen);
    } catch {
      // Fallback to startpos if invalid
    }

    const map = new Map<Square, { color: PieceColorShort; type: PieceType }>();
    for (const row of chess.board()) {
      for (const cell of row) {
        if (cell) {
          map.set(cell.square, { color: cell.color, type: cell.type });
        }
      }
    }

    const movesMap = new Map<Square, Move[]>();
    if (canInteract && chess.turn() === myColorShort) {
      const verboseMoves = chess.moves({ verbose: true });
      for (const m of verboseMoves) {
        const list = movesMap.get(m.from);
        if (list) list.push(m);
        else movesMap.set(m.from, [m]);
      }
    }

    return {
      boardMap: map,
      chessTurn: chess.turn(),
      legalMovesByFrom: movesMap,
    };
  }, [fen, canInteract, myColorShort]);

  // Clear selection/drag/promotion whenever FEN changes or interaction disables
  useEffect(() => {
    setSelectedSquare(null);
    setPendingPromotion(null);
    setDrag(null);
  }, [fen, canInteract]);

  // Track board pixel width for properly sized floating dragged piece
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const update = () => setBoardPx(el.getBoundingClientRect().width || 360);
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // Cancel promotion / selection on Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingPromotion(null);
        setSelectedSquare(null);
        setDrag(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isMyTurn = canInteract && chessTurn === myColorShort;

  const activeSourceSquare: Square | null = drag?.from ?? selectedSquare;

  const legalTargets = useMemo(() => {
    const targets = new Map<Square, { isCapture: boolean; moves: Move[] }>();
    if (!activeSourceSquare) return targets;
    const moves = legalMovesByFrom.get(activeSourceSquare) ?? [];
    for (const m of moves) {
      const existing = targets.get(m.to);
      if (existing) {
        existing.moves.push(m);
      } else {
        targets.set(m.to, {
          isCapture: Boolean(m.captured) || m.flags.includes('e'),
          moves: [m],
        });
      }
    }
    return targets;
  }, [activeSourceSquare, legalMovesByFrom]);

  const tryCommitMove = useCallback(
    (from: Square, to: Square): boolean => {
      const moves = (legalMovesByFrom.get(from) ?? []).filter((m) => m.to === to);
      if (moves.length === 0) return false;

      const isPromo = moves.some((m) => Boolean(m.promotion));
      if (isPromo) {
        setPendingPromotion({ from, to, color: myColorShort });
        setSelectedSquare(null);
        return true;
      }

      setSelectedSquare(null);
      onMove(`${from}${to}`);
      return true;
    },
    [legalMovesByFrom, myColorShort, onMove],
  );

  const squareFromClientPoint = useCallback(
    (clientX: number, clientY: number): Square | null => {
      const el = boardRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        return null;
      }
      const col = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
      const row = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));

      const fileIndex = orientation === 'WHITE' ? col : 7 - col;
      const rankIndex = orientation === 'WHITE' ? row : 7 - row;
      return `${FILES[fileIndex]}${RANKS[rankIndex]}` as Square;
    },
    [orientation],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (pendingPromotion || !isMyTurn) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      const sq = squareFromClientPoint(e.clientX, e.clientY);
      if (!sq) return;

      // If a square is already selected and user tapped a legal target, execute move immediately
      if (selectedSquare && selectedSquare !== sq) {
        if (tryCommitMove(selectedSquare, sq)) {
          return;
        }
      }

      const piece = boardMap.get(sq);
      if (piece && piece.color === myColorShort) {
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture unsupported
        }
        const wasAlreadySelected = selectedSquare === sq;
        setSelectedSquare(sq);
        setDrag({
          pointerId: e.pointerId,
          from: sq,
          piece,
          startX: e.clientX,
          startY: e.clientY,
          currentX: e.clientX,
          currentY: e.clientY,
          isDragging: false,
          wasAlreadySelected,
          hoverSquare: sq,
        });
      } else {
        setSelectedSquare(null);
      }
    },
    [pendingPromotion, isMyTurn, squareFromClientPoint, selectedSquare, tryCommitMove, boardMap, myColorShort],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      const movedEnough = drag.isDragging || Math.hypot(dx, dy) > 5;
      const hoverSquare = movedEnough ? squareFromClientPoint(e.clientX, e.clientY) : drag.hoverSquare;

      setDrag((prev) =>
        prev
          ? {
              ...prev,
              currentX: e.clientX,
              currentY: e.clientY,
              isDragging: movedEnough,
              hoverSquare,
            }
          : null,
      );
    },
    [drag, squareFromClientPoint],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      const dropSquare = squareFromClientPoint(e.clientX, e.clientY);

      if (drag.isDragging) {
        if (dropSquare && dropSquare !== drag.from) {
          const committed = tryCommitMove(drag.from, dropSquare);
          if (!committed) {
            setSelectedSquare(null);
          }
        } else if (dropSquare === drag.from) {
          // Dropped back on origin square: keep selected for convenience
          setSelectedSquare(drag.from);
        } else {
          setSelectedSquare(null);
        }
      } else {
        // Pure tap on own piece: toggle selection off if it was already selected
        if (drag.wasAlreadySelected) {
          setSelectedSquare(null);
        } else {
          setSelectedSquare(drag.from);
        }
      }

      setDrag(null);
    },
    [drag, squareFromClientPoint, tryCommitMove],
  );

  const handlePointerCancel = useCallback(() => {
    setDrag(null);
  }, []);

  const handlePromotionChoice = useCallback(
    (piece: PieceType) => {
      if (!pendingPromotion) return;
      const uci = `${pendingPromotion.from}${pendingPromotion.to}${piece}`;
      setPendingPromotion(null);
      setSelectedSquare(null);
      onMove(uci);
    },
    [pendingPromotion, onMove],
  );

  const displayRanks = orientation === 'WHITE' ? RANKS : [...RANKS].reverse();
  const displayFiles = orientation === 'WHITE' ? FILES : [...FILES].reverse();
  const squareSizePx = boardPx / 8;

  return (
    <div className="board-shell">
      <div
        ref={boardRef}
        className={`chess-board${isMyTurn ? ' chess-board--interactive' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        role="grid"
        aria-label="Chessboard"
      >
        {displayRanks.map((rank, rowIdx) =>
          displayFiles.map((file, colIdx) => {
            const sq = `${file}${rank}` as Square;
            const fileIdx = FILES.indexOf(file);
            const rankNum = Number(rank);
            const isLight = (fileIdx + rankNum) % 2 === 1;
            const isLastMove = sq === lastMoveFrom || sq === lastMoveTo;
            const isSelected = sq === selectedSquare;
            const isCheckKing = sq === checkKingSquare;
            const targetInfo = legalTargets.get(sq);
            const isDragHover = Boolean(drag?.isDragging && drag.hoverSquare === sq && targetInfo);
            const piece = boardMap.get(sq);
            const hideForDrag = Boolean(drag?.isDragging && drag.from === sq);

            const classes = [
              'sq',
              isLight ? 'sq--light' : 'sq--dark',
              isLastMove ? (isLight ? 'sq--last-light' : 'sq--last-dark') : '',
              isSelected ? 'sq--selected' : '',
              isDragHover ? 'sq--drag-hover' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <div key={sq} className={classes} data-square={sq} role="gridcell">
                {isCheckKing && <div className="sq-check-glow" />}

                {colIdx === 0 && (
                  <span className={`coord coord--rank ${isLight ? 'coord--on-light' : 'coord--on-dark'}`}>
                    {rank}
                  </span>
                )}
                {rowIdx === 7 && (
                  <span className={`coord coord--file ${isLight ? 'coord--on-light' : 'coord--on-dark'}`}>
                    {file}
                  </span>
                )}

                {piece && !hideForDrag && (
                  <ChessPieceSvg color={piece.color} type={piece.type} className="piece-svg" />
                )}

                {targetInfo && (
                  <div
                    className={
                      targetInfo.isCapture ? 'legal-indicator legal-indicator--capture' : 'legal-indicator legal-indicator--dot'
                    }
                  />
                )}
              </div>
            );
          }),
        )}

        {/* Promotion picker overlay */}
        {pendingPromotion && (
          <div
            className="promo-backdrop"
            onPointerDown={(e) => {
              e.stopPropagation();
              setPendingPromotion(null);
            }}
          >
            <div
              className="promo-card"
              onPointerDown={(e) => e.stopPropagation()}
              role="dialog"
              aria-label="Choose promotion piece"
            >
              <div className="promo-title">Promote pawn</div>
              <div className="promo-choices">
                {PROMO_PIECES.map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    className="promo-btn"
                    onClick={() => handlePromotionChoice(pt)}
                    aria-label={`Promote to ${pt.toUpperCase()}`}
                  >
                    <ChessPieceSvg color={pendingPromotion.color} type={pt} className="promo-piece-svg" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Floating dragged piece (fixed viewport coordinates so it smoothly follows finger/cursor) */}
      {drag?.isDragging && (
        <div
          className="drag-ghost"
          style={{
            width: `${squareSizePx * 1.18}px`,
            height: `${squareSizePx * 1.18}px`,
            transform: `translate3d(${drag.currentX - (squareSizePx * 1.18) / 2}px, ${
              drag.currentY - (squareSizePx * 1.18) / 2
            }px, 0)`,
          }}
        >
          <ChessPieceSvg color={drag.piece.color} type={drag.piece.type} className="piece-svg" />
        </div>
      )}
    </div>
  );
};
