import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChessBoard } from './ChessBoard';
import {
  ApiError,
  OnlineRoomSocket,
  clearRoomSession,
  createRoom,
  getRoomInfo,
  joinRoom,
  loadRoomSession,
  loadSavedDisplayName,
  saveDisplayName,
  saveRoomSession,
  type ConnectionStatus,
} from './OnlineClient';
import { ChessPieceSvg } from './pieces';
import {
  TIME_CONTROLS,
  buildDeepLinkUrl,
  buildPgnFromSnapshot,
  buildPlyTimeline,
  buildShareUrl,
  computeDisplayClocks,
  computeRemainingDisconnectSeconds,
  formatClockMs,
  formatRoomCode,
  getTimeControl,
  normalizeRoomCode,
  sanitizeDisplayName,
  terminationLabel,
  type ColorPreference,
  type PieceType,
  type PlayerColor,
  type PlyFrame,
  type RoomInfoResponse,
  type RoomSnapshot,
  type TimeControlId,
} from './protocol';
import { soundEngine } from './sound';

// ============================================================================
// Lightweight Pathname Router (`/` and `/r/:code`)
// ============================================================================

type AppRoute = { kind: 'home' } | { kind: 'room'; rawCode: string };

function parseLocationRoute(pathname: string): AppRoute {
  const match = pathname.match(/^\/r\/([^/]+)\/?$/i);
  if (match) {
    return { kind: 'room', rawCode: decodeURIComponent(match[1]) };
  }
  return { kind: 'home' };
}

function isAndroidBrowser(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to textarea copy
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// ============================================================================
// Inline UI Icons (zero icon library bloat)
// ============================================================================

const CrownIcon: React.FC<{ size?: number }> = ({ size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M4 17h16v2.5H4V17zm1.5-2L3.5 7.5 9 11l3-6.5L15 11l5.5-3.5L18.5 15h-13z"
      fill="#81B64C"
    />
  </svg>
);

const FlipIcon: React.FC = () => (
  <svg className="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M7 16V4m0 0L3 8m4-4 4 4M17 8v12m0 0 4-4m-4 4-4-4" />
  </svg>
);

const DrawIcon: React.FC = () => (
  <svg className="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 12h6l2 2 4-4 4 2" />
    <circle cx="12" cy="12" r="9" />
  </svg>
);

const FlagIcon: React.FC = () => (
  <svg className="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 4v17M5 5h11l-2 4.5L16 14H5" />
  </svg>
);

const SoundIcon: React.FC<{ muted: boolean }> = ({ muted }) =>
  muted ? (
    <svg className="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 5 6 9H3v6h3l5 4V5zM22 9l-6 6M16 9l6 6" />
    </svg>
  ) : (
    <svg className="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 5 6 9H3v6h3l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a9.5 9.5 0 0 1 0 14" />
    </svg>
  );

// ============================================================================
// Initial Hand-off Between Home (Create) -> Room
// ============================================================================

interface InitialSeatBootstrap {
  roomCode: string;
  playerToken: string;
  assignedColor: PlayerColor;
  snapshot: RoomSnapshot;
  receivedAtLocalMs: number;
}

// ============================================================================
// Root App
// ============================================================================

export const App: React.FC = () => {
  const [route, setRoute] = useState<AppRoute>(() => parseLocationRoute(window.location.pathname));
  const [bootstrap, setBootstrap] = useState<InitialSeatBootstrap | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const navigate = useCallback((path: string, initialSeat: InitialSeatBootstrap | null = null) => {
    setBootstrap(initialSeat);
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(parseLocationRoute(path));
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setBootstrap(null);
      setRoute(parseLocationRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  return (
    <>
      {route.kind === 'home' ? (
        <HomeView onNavigate={navigate} />
      ) : (
        <RoomView
          key={route.rawCode.toUpperCase()}
          rawCode={route.rawCode}
          initialSeat={bootstrap}
          onNavigate={navigate}
          onToast={showToast}
        />
      )}
      {toastMsg && (
        <div className="toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}
    </>
  );
};

// ============================================================================
// Home View (`/`) — Create Friend Game or Join by Room Code / Link
// ============================================================================

interface HomeViewProps {
  onNavigate: (path: string, initialSeat?: InitialSeatBootstrap | null) => void;
}

const HomeView: React.FC<HomeViewProps> = ({ onNavigate }) => {
  const [tab, setTab] = useState<'create' | 'join'>('create');
  const [displayName, setDisplayName] = useState<string>(() => loadSavedDisplayName());
  const [timeControlId, setTimeControlId] = useState<TimeControlId>('RAPID_10_0');
  const [colorPref, setColorPref] = useState<ColorPreference>('RANDOM');
  const [joinInput, setJoinInput] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedJoinCode = useMemo(() => normalizeRoomCode(joinInput), [joinInput]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    soundEngine.unlock();
    setError(null);
    setSubmitting(true);

    const hostName = sanitizeDisplayName(displayName, 'Player');
    if (displayName.trim()) {
      saveDisplayName(hostName);
    }

    try {
      const res = await createRoom({
        hostName,
        timeControlId,
        hostColorPreference: colorPref,
      });
      saveRoomSession({
        roomCode: res.roomCode,
        playerToken: res.playerToken,
        playerName: hostName,
      });
      onNavigate(`/r/${res.roomCode}`, {
        roomCode: res.roomCode,
        playerToken: res.playerToken,
        assignedColor: res.assignedColor,
        snapshot: res.snapshot,
        receivedAtLocalMs: Date.now(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create room.');
      setSubmitting(false);
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const code = normalizeRoomCode(joinInput);
    if (!code) {
      setError('Enter a valid 6-character room code (e.g. K7M-4NP) or paste an invite link.');
      return;
    }
    onNavigate(`/r/${code}`);
  };

  return (
    <main className="page-center">
      <div className="brand-header">
        <div className="brand-logo-row">
          <div className="brand-badge">
            <CrownIcon size={24} />
          </div>
          <h1 className="brand-title">Apex Chess</h1>
        </div>
        <p className="brand-subtitle">Play live with a friend · Instant link, zero sign-up</p>
      </div>

      <section className="card">
        <div className="segmented" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'create'}
            className={`segmented-btn${tab === 'create' ? ' segmented-btn--active' : ''}`}
            onClick={() => {
              setTab('create');
              setError(null);
            }}
          >
            Create Game
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'join'}
            className={`segmented-btn${tab === 'join' ? ' segmented-btn--active' : ''}`}
            onClick={() => {
              setTab('join');
              setError(null);
            }}
          >
            Join by Code
          </button>
        </div>

        {tab === 'create' ? (
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <label className="field">
              <span className="field-label">Your Name</span>
              <input
                className="text-input"
                type="text"
                maxLength={24}
                placeholder="Player"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="nickname"
              />
            </label>

            <div className="field">
              <span className="field-label">Time Control</span>
              <div className="tc-grid">
                {TIME_CONTROLS.map((tc) => (
                  <button
                    key={tc.id}
                    type="button"
                    className={`tc-pill${timeControlId === tc.id ? ' tc-pill--active' : ''}`}
                    onClick={() => setTimeControlId(tc.id)}
                  >
                    <span className="tc-pill-main">{tc.label}</span>
                    <span className="tc-pill-sub">{tc.category}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <span className="field-label">Play As</span>
              <div className="color-grid">
                {(
                  [
                    { id: 'WHITE', label: 'White', cls: 'color-swatch--white' },
                    { id: 'RANDOM', label: 'Random', cls: 'color-swatch--random' },
                    { id: 'BLACK', label: 'Black', cls: 'color-swatch--black' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`color-pill${colorPref === opt.id ? ' color-pill--active' : ''}`}
                    onClick={() => setColorPref(opt.id)}
                  >
                    <span className={`color-swatch ${opt.cls}`} />
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {error && <div className="form-error">{error}</div>}

            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? 'Creating Room...' : 'Create Friend Game'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleJoinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <label className="field">
              <span className="field-label">Room Code or Invite Link</span>
              <input
                className="text-input text-input--code"
                type="text"
                placeholder="K7M-4NP or paste link"
                value={joinInput}
                onChange={(e) => {
                  setJoinInput(e.target.value);
                  setError(null);
                }}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>

            {parsedJoinCode && (
              <div className="parsed-code-hint">Detected room: {formatRoomCode(parsedJoinCode)}</div>
            )}

            {error && <div className="form-error">{error}</div>}

            <button type="submit" className="btn btn--primary" disabled={!joinInput.trim()}>
              Continue to Room
            </button>
          </form>
        )}
      </section>
    </main>
  );
};

// ============================================================================
// Room View (`/r/:code`) — Reconnect, Join Card, Waiting Room, and Live Game
// ============================================================================

interface RoomViewProps {
  rawCode: string;
  initialSeat: InitialSeatBootstrap | null;
  onNavigate: (path: string, initialSeat?: InitialSeatBootstrap | null) => void;
  onToast: (msg: string) => void;
}

interface PendingOptimisticMove {
  moveIndex: number;
  uci: string;
}

const RoomView: React.FC<RoomViewProps> = ({ rawCode, initialSeat, onNavigate, onToast }) => {
  const roomCode = useMemo(() => normalizeRoomCode(rawCode), [rawCode]);
  const isAndroid = useMemo(() => isAndroidBrowser(), []);
  const [androidBannerDismissed, setAndroidBannerDismissed] = useState(false);

  // Active player session token (from create handoff, sessionStorage, or join response)
  const [playerToken, setPlayerToken] = useState<string | null>(() => {
    if (!roomCode) return null;
    if (initialSeat && initialSeat.roomCode === roomCode) return initialSeat.playerToken;
    return loadRoomSession(roomCode)?.playerToken ?? null;
  });

  // Preview state when user does not yet hold a seat token
  const [roomInfo, setRoomInfo] = useState<RoomInfoResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [guestName, setGuestName] = useState<string>(() => loadSavedDisplayName());
  const [joining, setJoining] = useState<boolean>(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // Live WS state
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('connecting');
  const [assignedColor, setAssignedColor] = useState<PlayerColor | null>(() =>
    initialSeat && initialSeat.roomCode === roomCode ? initialSeat.assignedColor : null,
  );
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(() =>
    initialSeat && initialSeat.roomCode === roomCode ? initialSeat.snapshot : null,
  );
  const [snapshotReceivedAtMs, setSnapshotReceivedAtMs] = useState<number>(() =>
    initialSeat && initialSeat.roomCode === roomCode ? initialSeat.receivedAtLocalMs : Date.now(),
  );
  const [pendingMove, setPendingMove] = useState<PendingOptimisticMove | null>(null);

  // UI state
  const [manualFlip, setManualFlip] = useState(false);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [muted, setMuted] = useState<boolean>(() => soundEngine.isMuted());
  const [showResignConfirm, setShowResignConfirm] = useState(false);
  const [gameOverDismissedForKey, setGameOverDismissedForKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const socketRef = useRef<OnlineRoomSocket | null>(null);
  const moveStripRef = useRef<HTMLDivElement | null>(null);
  const desktopMovesRef = useRef<HTMLDivElement | null>(null);
  const assignedColorRef = useRef<PlayerColor | null>(
    initialSeat && initialSeat.roomCode === roomCode ? initialSeat.assignedColor : null,
  );

  // Refs for sound transitions
  const prevStateRef = useRef<{
    status: RoomSnapshot['status'] | null;
    moveCount: number;
    gameNumber: number;
  }>({
    status: initialSeat?.snapshot.status ?? null,
    moveCount: initialSeat?.snapshot.uciMoves.length ?? 0,
    gameNumber: initialSeat?.snapshot.gameNumber ?? 1,
  });

  // Load room preview when no playerToken is held
  useEffect(() => {
    if (!roomCode || playerToken) return;
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    setRoomInfo(null);

    getRoomInfo(roomCode)
      .then((info) => {
        if (!cancelled) {
          setRoomInfo(info);
          setPreviewLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : 'Room not found or expired.');
          setPreviewLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [roomCode, playerToken]);

  // Connect WebSocket whenever we hold a playerToken
  useEffect(() => {
    if (!roomCode || !playerToken) return;

    const socket = new OnlineRoomSocket(roomCode, playerToken, {
      onStatusChange: (status) => {
        setConnStatus(status);
        if (status === 'disconnected') {
          setPendingMove(null);
        } else if (status === 'unauthorized') {
          clearRoomSession(roomCode);
          setPlayerToken(null);
          setSnapshot(null);
          setAssignedColor(null);
          setPendingMove(null);
        }
      },
      onWelcome: (color, nextSnap, receivedAt) => {
        const prevColor = assignedColorRef.current;
        assignedColorRef.current = color;
        setAssignedColor(color);
        if (prevColor && nextSnap.gameNumber > prevStateRef.current.gameNumber) {
          onToast(`Rematch started! You play ${color === 'WHITE' ? 'White' : 'Black'}`);
          setManualFlip(false);
          setViewPly(null);
          setGameOverDismissedForKey(null);
        }
        setSnapshot(nextSnap);
        setSnapshotReceivedAtMs(receivedAt);
        setPendingMove((pm) => {
          if (!pm) return null;
          if (
            nextSnap.status !== 'PLAYING' ||
            nextSnap.gameNumber !== prevStateRef.current.gameNumber ||
            nextSnap.uciMoves.length > pm.moveIndex
          ) {
            return null;
          }
          // Only retain pendingMove across welcome if the socket actually has it queued to flush now
          return socket.hasQueuedMove(pm.moveIndex) ? pm : null;
        });
      },
      onState: (nextSnap, receivedAt) => {
        setSnapshot(nextSnap);
        setSnapshotReceivedAtMs(receivedAt);
        setPendingMove((pm) => {
          if (!pm) return null;
          if (
            nextSnap.status !== 'PLAYING' ||
            nextSnap.gameNumber !== prevStateRef.current.gameNumber ||
            nextSnap.uciMoves.length > pm.moveIndex
          ) {
            return null;
          }
          return pm;
        });
      },
      onServerError: (code, message) => {
        if (code === 'ILLEGAL_MOVE' || code === 'NOT_YOUR_TURN' || code === 'GAME_NOT_ACTIVE') {
          setPendingMove(null);
        }
        if (code !== 'UNAUTHORIZED') {
          onToast(message);
        }
      },
    });

    socketRef.current = socket;
    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [roomCode, playerToken, onToast]);

  // Smooth 100ms local clock + disconnect timer interpolation
  useEffect(() => {
    if (!snapshot || snapshot.status !== 'PLAYING') return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => window.clearInterval(id);
  }, [snapshot?.status, snapshot?.clockRunning, snapshot?.clockUpdatedAtMs, snapshot?.turn]);

  // Build authoritative (+ optional optimistic) ply timeline
  const effectiveUciMoves = useMemo(() => {
    if (!snapshot) return [];
    if (
      pendingMove &&
      snapshot.status === 'PLAYING' &&
      pendingMove.moveIndex === snapshot.uciMoves.length
    ) {
      return [...snapshot.uciMoves, pendingMove.uci];
    }
    return snapshot.uciMoves;
  }, [snapshot, pendingMove]);

  const timeline = useMemo<PlyFrame[]>(() => buildPlyTimeline(effectiveUciMoves), [effectiveUciMoves]);

  // Clamp viewPly if a rematch resets move count
  useEffect(() => {
    if (viewPly !== null && viewPly >= timeline.length) {
      setViewPly(null);
    }
  }, [timeline.length, viewPly]);

  // Auto-scroll move strips to latest ply when live
  useEffect(() => {
    if (viewPly !== null) return;
    if (moveStripRef.current) {
      moveStripRef.current.scrollLeft = moveStripRef.current.scrollWidth;
    }
    if (desktopMovesRef.current) {
      desktopMovesRef.current.scrollTop = desktopMovesRef.current.scrollHeight;
    }
  }, [timeline.length, viewPly]);

  // Synthesized sound triggers on transitions
  useEffect(() => {
    if (!snapshot) return;
    const prev = prevStateRef.current;

    // Game start or rematch start
    if (
      (prev.status === 'WAITING' && snapshot.status === 'PLAYING') ||
      snapshot.gameNumber > prev.gameNumber
    ) {
      soundEngine.playGameStart();
      setShowResignConfirm(false);
    }

    // New move sound
    if (timeline.length - 1 > prev.moveCount) {
      const latest = timeline[timeline.length - 1];
      if (latest.isCheck) soundEngine.playCheck();
      else if (latest.isCapture) soundEngine.playCapture();
      else if (latest.isCastle) soundEngine.playCastle();
      else soundEngine.playMove();
    }

    // Game finished sound
    if (prev.status === 'PLAYING' && snapshot.status === 'FINISHED' && snapshot.outcome) {
      setShowResignConfirm(false);
      if (snapshot.outcome.winner === null) {
        soundEngine.playGameEnd('draw');
      } else if (assignedColor && snapshot.outcome.winner === assignedColor) {
        soundEngine.playGameEnd('win');
      } else {
        soundEngine.playGameEnd('loss');
      }
    }

    prevStateRef.current = {
      status: snapshot.status,
      moveCount: timeline.length - 1,
      gameNumber: snapshot.gameNumber,
    };
  }, [snapshot, timeline, assignedColor]);

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomCode || joining) return;
    soundEngine.unlock();
    setJoinError(null);
    setJoining(true);

    const playerName = sanitizeDisplayName(guestName, 'Guest');
    if (guestName.trim()) {
      saveDisplayName(playerName);
    }

    try {
      const res = await joinRoom(roomCode, { playerName });
      saveRoomSession({
        roomCode: res.roomCode,
        playerToken: res.playerToken,
        playerName,
      });
      setAssignedColor(res.assignedColor);
      assignedColorRef.current = res.assignedColor;
      setSnapshot(res.snapshot);
      setSnapshotReceivedAtMs(Date.now());
      setPlayerToken(res.playerToken);
      setJoining(false);
    } catch (err) {
      setJoinError(err instanceof ApiError ? err.message : 'Unable to join game.');
      setJoining(false);
    }
  };

  const handleBoardMove = useCallback(
    (uci: string) => {
      if (!snapshot || !socketRef.current || snapshot.status !== 'PLAYING') return;
      soundEngine.unlock();
      const moveIndex = snapshot.uciMoves.length;
      setPendingMove({ moveIndex, uci });
      socketRef.current.sendMove(uci, moveIndex);
    },
    [snapshot],
  );

  const shareUrl = roomCode ? buildShareUrl(roomCode, window.location.origin) : '';

  const handleShareLink = useCallback(async () => {
    if (!roomCode) return;
    const formatted = formatRoomCode(roomCode);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Apex Chess — Play with me',
          text: `Join my live Apex Chess match (Code: ${formatted})`,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }
    const copied = await copyText(shareUrl);
    onToast(copied ? 'Invite link copied!' : 'Copy failed — share the URL bar');
  }, [roomCode, shareUrl, onToast]);

  const handleCopyCode = useCallback(async () => {
    if (!roomCode) return;
    const copied = await copyText(formatRoomCode(roomCode));
    onToast(copied ? 'Room code copied!' : 'Copy failed');
  }, [roomCode, onToast]);

  const handleCopyPgn = useCallback(async () => {
    if (!snapshot) return;
    const pgn = buildPgnFromSnapshot(snapshot);
    const copied = await copyText(pgn);
    onToast(copied ? 'PGN copied to clipboard!' : 'Copy failed');
  }, [snapshot, onToast]);

  const handleCancelWaitingRoom = useCallback(() => {
    socketRef.current?.abort();
    if (roomCode) clearRoomSession(roomCode);
    onNavigate('/');
  }, [roomCode, onNavigate]);

  const handleToggleMute = useCallback(() => {
    const next = !muted;
    soundEngine.setMuted(next);
    if (!next) soundEngine.unlock();
    setMuted(next);
  }, [muted]);

  const handleReconnectNow = useCallback(() => {
    socketRef.current?.reconnectNow();
  }, []);

  // --------------------------------------------------------------------------
  // Invalid room code in URL
  // --------------------------------------------------------------------------
  if (!roomCode) {
    return (
      <main className="page-center">
        <div className="card" style={{ textAlign: 'center' }}>
          <h2 className="modal-title">Invalid Room Code</h2>
          <p className="invite-meta">
            Room codes are 6 characters like <strong>K7M-4NP</strong>.
          </p>
          <button type="button" className="btn btn--primary" onClick={() => onNavigate('/')}>
            Create or Join a Game
          </button>
        </div>
      </main>
    );
  }

  const androidBanner =
    isAndroid && !androidBannerDismissed ? (
      <div className={`app-banner${snapshot && snapshot.status !== 'WAITING' ? ' app-banner--inline' : ''}`}>
        <span>Have Apex Chess?</span>
        <div className="app-banner-actions">
          <a className="app-banner-link" href={buildDeepLinkUrl(roomCode)}>
            Open in App
          </a>
          <button
            type="button"
            className="app-banner-dismiss"
            aria-label="Dismiss"
            onClick={() => setAndroidBannerDismissed(true)}
          >
            ×
          </button>
        </div>
      </div>
    ) : null;

  // --------------------------------------------------------------------------
  // Guest Join Card (No session token yet)
  // --------------------------------------------------------------------------
  if (!playerToken) {
    const tc = roomInfo ? getTimeControl(roomInfo.timeControlId) : null;
    const guestColorLabel = roomInfo ? (roomInfo.guestColor === 'WHITE' ? 'White' : 'Black') : '';

    return (
      <main className="page-center">
        {androidBanner}

        <div className="brand-header">
          <div className="brand-logo-row">
            <div className="brand-badge">
              <CrownIcon size={24} />
            </div>
            <h1 className="brand-title">Apex Chess</h1>
          </div>
        </div>

        <section className="card">
          {previewLoading ? (
            <div className="invite-hero">
              <div className="spinner" />
              <p className="invite-meta">Checking room {formatRoomCode(roomCode)}...</p>
            </div>
          ) : previewError ? (
            <div className="invite-hero">
              <h2 className="modal-title">Room Unavailable</h2>
              <p className="invite-meta">{previewError}</p>
              <button
                type="button"
                className="btn btn--primary"
                style={{ width: '100%', marginTop: 6 }}
                onClick={() => onNavigate('/')}
              >
                Create a New Game
              </button>
            </div>
          ) : roomInfo && roomInfo.canJoin ? (
            <>
              <div className="invite-hero">
                <div className="room-code-display" onClick={handleCopyCode} title="Tap to copy code">
                  {formatRoomCode(roomInfo.roomCode)}
                </div>
                <p className="invite-meta">
                  <strong>{roomInfo.hostName}</strong> invited you · <strong>{tc?.label}</strong> ·
                  You play <strong>{guestColorLabel}</strong>
                </p>
              </div>

              <form onSubmit={handleJoinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <label className="field">
                  <span className="field-label">Your Display Name</span>
                  <input
                    className="text-input"
                    type="text"
                    maxLength={24}
                    placeholder="Guest"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    autoComplete="nickname"
                    autoFocus
                  />
                </label>

                {joinError && <div className="form-error">{joinError}</div>}

                <button type="submit" className="btn btn--primary" disabled={joining}>
                  {joining ? 'Joining...' : 'Join Game'}
                </button>
              </form>
            </>
          ) : (
            <div className="invite-hero">
              <h2 className="modal-title">
                {roomInfo?.status === 'PLAYING' ? 'Game Already Full' : 'Game Has Ended'}
              </h2>
              <p className="invite-meta">
                {roomInfo?.status === 'PLAYING'
                  ? 'This room already has two players playing live.'
                  : 'This invite room is no longer active.'}
              </p>
              <button
                type="button"
                className="btn btn--primary"
                style={{ width: '100%', marginTop: 6 }}
                onClick={() => onNavigate('/')}
              >
                Create a New Game
              </button>
            </div>
          )}
        </section>
      </main>
    );
  }

  // --------------------------------------------------------------------------
  // Reconnecting / Loading initial WS welcome snapshot
  // --------------------------------------------------------------------------
  if (!snapshot || !assignedColor) {
    return (
      <main className="page-center">
        {androidBanner}
        <section className="card" style={{ textAlign: 'center' }}>
          {connStatus === 'disconnected' ? (
            <>
              <h2 className="modal-title">Disconnected</h2>
              <p className="invite-meta">Connection to room {formatRoomCode(roomCode)} was paused.</p>
              <button type="button" className="btn btn--primary" onClick={handleReconnectNow}>
                Reconnect
              </button>
              <button type="button" className="btn btn--secondary" onClick={() => onNavigate('/')}>
                Back Home
              </button>
            </>
          ) : (
            <>
              <div className="spinner" />
              <p className="invite-meta">Connecting to room {formatRoomCode(roomCode)}...</p>
              <button type="button" className="btn btn--secondary" onClick={() => onNavigate('/')}>
                Cancel
              </button>
            </>
          )}
        </section>
      </main>
    );
  }

  // --------------------------------------------------------------------------
  // Waiting Room (`status === 'WAITING'`)
  // --------------------------------------------------------------------------
  if (snapshot.status === 'WAITING') {
    const tc = getTimeControl(snapshot.timeControlId);
    return (
      <main className="page-center">
        {androidBanner}

        <div className="brand-header">
          <div className="brand-logo-row">
            <div className="brand-badge">
              <CrownIcon size={24} />
            </div>
            <h1 className="brand-title">Apex Chess</h1>
          </div>
        </div>

        <section className="card">
          <div className="invite-hero">
            <span className="field-label">Share Room Code</span>
            <button
              type="button"
              className="room-code-display"
              onClick={handleCopyCode}
              title="Tap to copy room code"
            >
              {formatRoomCode(snapshot.roomCode)}
            </button>
            <p className="invite-meta">
              <strong>{tc.label}</strong> · You play{' '}
              <strong>{assignedColor === 'WHITE' ? 'White' : 'Black'}</strong>
            </p>
            <div className="waiting-pulse-row">
              <span className="pulse-dot" />
              {connStatus === 'disconnected'
                ? 'Disconnected from room'
                : connStatus === 'connected'
                  ? 'Waiting for friend to join...'
                  : 'Reconnecting...'}
            </div>
            {connStatus !== 'connected' && (
              <button type="button" className="btn btn--secondary btn--sm" onClick={handleReconnectNow}>
                Reconnect Now
              </button>
            )}
          </div>

          <button type="button" className="btn btn--primary" onClick={handleShareLink}>
            Share Invite Link
          </button>

          <div className="btn-row">
            <button type="button" className="btn btn--secondary" onClick={handleCopyCode}>
              Copy Code
            </button>
            <button type="button" className="btn btn--ghost-danger" onClick={handleCancelWaitingRoom}>
              Cancel Game
            </button>
          </div>
        </section>
      </main>
    );
  }

  // --------------------------------------------------------------------------
  // Live Game View (`PLAYING`, `FINISHED`, `ABORTED`)
  // --------------------------------------------------------------------------
  const myColor: PlayerColor = assignedColor;
  const opponentColor: PlayerColor = myColor === 'WHITE' ? 'BLACK' : 'WHITE';
  const orientation: PlayerColor = manualFlip ? opponentColor : myColor;

  const isLiveView = viewPly === null;
  const activeFrame = timeline[isLiveView ? timeline.length - 1 : viewPly] ?? timeline[timeline.length - 1];

  const isUnlimited = snapshot.initialMs <= 0;
  const clocks = computeDisplayClocks(snapshot, snapshotReceivedAtMs, nowMs);

  const topColor: PlayerColor = orientation === 'WHITE' ? 'BLACK' : 'WHITE';
  const bottomColor: PlayerColor = orientation;

  const opponentSeat = opponentColor === 'WHITE' ? snapshot.white : snapshot.black;
  const opponentDisconnectSec =
    snapshot.status === 'PLAYING' && opponentSeat && !opponentSeat.connected
      ? computeRemainingDisconnectSeconds(
          opponentSeat.disconnectDeadlineMs,
          snapshot.serverNowMs,
          snapshotReceivedAtMs,
          nowMs,
        )
      : null;

  const hasIncomingDrawOffer =
    snapshot.status === 'PLAYING' && snapshot.drawOfferBy === opponentColor;
  const hasOutgoingDrawOffer =
    snapshot.status === 'PLAYING' && snapshot.drawOfferBy === myColor;

  const canAbort = snapshot.status === 'PLAYING' && snapshot.uciMoves.length < 2;
  const canInteractBoard =
    isLiveView && snapshot.status === 'PLAYING' && connStatus !== 'disconnected' && !pendingMove;

  const isTerminal = snapshot.status === 'FINISHED' || snapshot.status === 'ABORTED';
  const gameOverKey = `${snapshot.gameNumber}-${snapshot.status}`;
  const showGameOverModal = isTerminal && gameOverDismissedForKey !== gameOverKey;

  const tc = getTimeControl(snapshot.timeControlId);

  const renderPlayerStrip = (color: PlayerColor) => {
    const seat = color === 'WHITE' ? snapshot.white : snapshot.black;
    const isMe = color === myColor;
    const name = seat?.name ?? (color === 'WHITE' ? 'White' : 'Black');
    const timeMs = color === 'WHITE' ? clocks.whiteMs : clocks.blackMs;
    const isClockTurn = snapshot.status === 'PLAYING' && snapshot.turn === color;
    const isClockActive = isClockTurn && (isUnlimited || snapshot.clockRunning);
    const isClockLow = !isUnlimited && isClockActive && timeMs < 20_000;

    const captured: PieceType[] =
      color === 'WHITE' ? activeFrame.capturedByWhite : activeFrame.capturedByBlack;
    const capturedPieceColor = color === 'WHITE' ? 'b' : 'w';
    const materialAdv =
      color === 'WHITE'
        ? activeFrame.whiteMaterialAdvantage
        : -activeFrame.whiteMaterialAdvantage;

    return (
      <div className="player-strip">
        <div className="player-info">
          <div className={`player-avatar ${color === 'WHITE' ? 'player-avatar--white' : 'player-avatar--black'}`}>
            {name.slice(0, 1).toUpperCase()}
          </div>
          <div className="player-meta">
            <div className="player-name-row">
              <span className="player-name">{name}</span>
              {isMe && <span className="player-tag">YOU</span>}
              {seat && !seat.connected && snapshot.status === 'PLAYING' && (
                <span className="offline-dot" title="Reconnecting" />
              )}
            </div>
            <div className="captured-row">
              {captured.map((pt, idx) => (
                <ChessPieceSvg
                  key={`${pt}-${idx}`}
                  color={capturedPieceColor}
                  type={pt}
                  className="captured-icon"
                />
              ))}
              {materialAdv > 0 && <span className="material-adv">+{materialAdv}</span>}
            </div>
          </div>
        </div>

        <div
          className={[
            'clock-pill',
            isUnlimited ? 'clock-pill--unlimited' : '',
            isClockLow ? 'clock-pill--low' : isClockActive ? 'clock-pill--active' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {formatClockMs(timeMs, isUnlimited)}
        </div>
      </div>
    );
  };

  // Build move pairs for desktop table
  const movePairs: Array<{ moveNumber: number; white?: PlyFrame; black?: PlyFrame }> = [];
  for (let i = 1; i < timeline.length; i += 2) {
    movePairs.push({
      moveNumber: Math.floor((i - 1) / 2) + 1,
      white: timeline[i],
      black: timeline[i + 1],
    });
  }

  const actionBar = (
    <div className="action-bar">
      <button type="button" className="action-btn" onClick={() => setManualFlip((f) => !f)}>
        <FlipIcon />
        <span>Flip</span>
      </button>

      <button
        type="button"
        className={`action-btn${hasIncomingDrawOffer ? ' action-btn--highlight' : ''}`}
        disabled={snapshot.status !== 'PLAYING' || hasOutgoingDrawOffer}
        onClick={() => {
          if (hasIncomingDrawOffer) {
            socketRef.current?.respondDraw(true);
          } else {
            socketRef.current?.offerDraw();
            onToast('Draw offer sent');
          }
        }}
      >
        <DrawIcon />
        <span>{hasIncomingDrawOffer ? 'Accept' : hasOutgoingDrawOffer ? 'Offered' : 'Draw'}</span>
      </button>

      <button
        type="button"
        className="action-btn action-btn--danger"
        disabled={snapshot.status !== 'PLAYING'}
        onClick={() => {
          if (canAbort) {
            socketRef.current?.abort();
          } else {
            setShowResignConfirm(true);
          }
        }}
      >
        <FlagIcon />
        <span>{canAbort ? 'Abort' : 'Resign'}</span>
      </button>

      <button type="button" className="action-btn" onClick={handleToggleMute}>
        <SoundIcon muted={muted} />
        <span>{muted ? 'Muted' : 'Sound'}</span>
      </button>
    </div>
  );

  // Outcome modal text
  let outcomeHeadline = 'Game Over';
  let outcomeTone: 'win' | 'loss' | 'draw' = 'draw';
  if (snapshot.status === 'ABORTED' || snapshot.outcome?.termination === 'ABORTED') {
    outcomeHeadline = 'Game Aborted';
    outcomeTone = 'draw';
  } else if (snapshot.outcome?.winner === myColor) {
    outcomeHeadline = 'You Won!';
    outcomeTone = 'win';
  } else if (snapshot.outcome?.winner === opponentColor) {
    outcomeHeadline = 'You Lost';
    outcomeTone = 'loss';
  } else {
    outcomeHeadline = 'Draw';
    outcomeTone = 'draw';
  }

  const canRematch =
    snapshot.status === 'FINISHED' && Boolean(snapshot.white) && Boolean(snapshot.black);

  return (
    <div className="game-viewport">
      {androidBanner}

      <header className="top-bar">
        <div className="top-bar-left">
          <button
            type="button"
            className="top-brand-btn"
            onClick={() => onNavigate('/')}
            title="Apex Chess Home"
          >
            <CrownIcon size={18} />
            <span>Apex</span>
          </button>
          <button
            type="button"
            className="room-chip"
            onClick={handleShareLink}
            title="Tap to copy invite link"
          >
            {formatRoomCode(snapshot.roomCode)}
          </button>
        </div>

        <div className="top-bar-right">
          {isTerminal && !showGameOverModal && (
            <button
              type="button"
              className="result-reopen-btn"
              onClick={() => setGameOverDismissedForKey(null)}
            >
              Result
            </button>
          )}
          {connStatus === 'connected' ? (
            <div className="conn-pill conn-pill--live">
              <span className="conn-dot" />
              {tc.label}
            </div>
          ) : (
            <button
              type="button"
              className="conn-pill conn-pill--warn conn-pill--clickable"
              onClick={handleReconnectNow}
              title="Tap to reconnect"
              aria-label="Reconnect to room"
            >
              <span className="conn-dot" />
              {connStatus === 'disconnected' ? 'Disconnected' : 'Reconnecting...'}
            </button>
          )}
        </div>
      </header>

      {/* Contextual banners */}
      {connStatus === 'disconnected' && (
        <div className="status-banner status-banner--disconnect" role="alert">
          <span>Disconnected from room</span>
          <div className="banner-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={handleReconnectNow}
            >
              Reconnect
            </button>
          </div>
        </div>
      )}
      {hasIncomingDrawOffer && (
        <div className="status-banner status-banner--draw" role="alert">
          <span>{opponentSeat?.name ?? 'Opponent'} offered a draw</span>
          <div className="banner-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => socketRef.current?.respondDraw(true)}
            >
              Accept
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => socketRef.current?.respondDraw(false)}
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {opponentDisconnectSec !== null && (
        <div className="status-banner status-banner--disconnect" role="status">
          <span>
            {opponentSeat?.name ?? 'Opponent'} disconnected · Auto-win in {opponentDisconnectSec}s
          </span>
        </div>
      )}

      {hasOutgoingDrawOffer && !hasIncomingDrawOffer && (
        <div className="status-banner status-banner--info">Draw offer sent — waiting for reply</div>
      )}

      <main className="game-main">
        <div className="board-column">
          {renderPlayerStrip(topColor)}

          <div className="board-stage">
            <ChessBoard
              fen={activeFrame.fen}
              orientation={orientation}
              myColor={myColor}
              canInteract={canInteractBoard}
              lastMoveFrom={activeFrame.from}
              lastMoveTo={activeFrame.to}
              checkKingSquare={activeFrame.checkKingSquare}
              onMove={handleBoardMove}
            />
          </div>

          {renderPlayerStrip(bottomColor)}

          {/* Mobile compact move strip */}
          <div className="move-strip-bar">
            <div ref={moveStripRef} className="move-strip-scroll">
              {timeline.length <= 1 ? (
                <span className="move-strip-empty">
                  {snapshot.turn === myColor ? 'Your move' : 'Waiting for opponent move...'}
                </span>
              ) : (
                timeline.slice(1).map((frame) => {
                  const isSelected = activeFrame.ply === frame.ply;
                  return (
                    <React.Fragment key={frame.ply}>
                      {frame.ply % 2 === 1 && (
                        <span className="move-num">{Math.floor((frame.ply + 1) / 2)}.</span>
                      )}
                      <button
                        type="button"
                        className={`move-pill${isSelected ? ' move-pill--active' : ''}`}
                        onClick={() =>
                          setViewPly(frame.ply === timeline.length - 1 ? null : frame.ply)
                        }
                      >
                        {frame.san}
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>
            {!isLiveView && (
              <button
                type="button"
                className="live-return-btn"
                onClick={() => setViewPly(null)}
              >
                Live ▸
              </button>
            )}
          </div>

          {actionBar}
        </div>

        {/* Desktop Sidebar */}
        <aside className="desktop-sidebar">
          <div className="sidebar-header">
            <div>
              <div className="sidebar-title">
                Friend Match · Game #{snapshot.gameNumber}
              </div>
              <div className="sidebar-subtitle">
                {tc.label} · Room {formatRoomCode(snapshot.roomCode)}
              </div>
            </div>
            <button type="button" className="btn btn--secondary btn--sm" onClick={handleShareLink}>
              Share
            </button>
          </div>

          <div ref={desktopMovesRef} className="sidebar-moves">
            {movePairs.length === 0 ? (
              <p className="invite-meta" style={{ textAlign: 'center', marginTop: 24 }}>
                {snapshot.turn === myColor ? 'Your turn to make the first move.' : 'Waiting for first move...'}
              </p>
            ) : (
              movePairs.map((pair) => (
                <div key={pair.moveNumber} className="move-table-row">
                  <span className="move-table-num">{pair.moveNumber}.</span>
                  {pair.white && (
                    <button
                      type="button"
                      className={`move-table-cell${activeFrame.ply === pair.white.ply ? ' move-table-cell--active' : ''}`}
                      onClick={() =>
                        setViewPly(pair.white!.ply === timeline.length - 1 ? null : pair.white!.ply)
                      }
                    >
                      {pair.white.san}
                    </button>
                  )}
                  {pair.black ? (
                    <button
                      type="button"
                      className={`move-table-cell${activeFrame.ply === pair.black.ply ? ' move-table-cell--active' : ''}`}
                      onClick={() =>
                        setViewPly(pair.black!.ply === timeline.length - 1 ? null : pair.black!.ply)
                      }
                    >
                      {pair.black.san}
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              ))
            )}
          </div>

          <div className="ply-nav">
            <button
              type="button"
              className="ply-nav-btn"
              disabled={activeFrame.ply === 0}
              onClick={() => setViewPly(0)}
              aria-label="Start position"
            >
              |&lt;
            </button>
            <button
              type="button"
              className="ply-nav-btn"
              disabled={activeFrame.ply === 0}
              onClick={() => setViewPly(Math.max(0, activeFrame.ply - 1))}
              aria-label="Previous move"
            >
              &lt;
            </button>
            <button
              type="button"
              className="ply-nav-btn"
              disabled={isLiveView}
              onClick={() => {
                const next = activeFrame.ply + 1;
                setViewPly(next >= timeline.length - 1 ? null : next);
              }}
              aria-label="Next move"
            >
              &gt;
            </button>
            <button
              type="button"
              className="ply-nav-btn"
              disabled={isLiveView}
              onClick={() => setViewPly(null)}
              aria-label="Live position"
            >
              &gt;|
            </button>
          </div>

          {actionBar}
        </aside>
      </main>

      {/* Resign Confirmation Modal */}
      {showResignConfirm && snapshot.status === 'PLAYING' && (
        <div className="modal-backdrop" onClick={() => setShowResignConfirm(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h2 className="modal-title">Resign Game?</h2>
            <p className="modal-subtitle">
              Your opponent ({opponentSeat?.name ?? 'Opponent'}) will win this match.
            </p>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => setShowResignConfirm(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  setShowResignConfirm(false);
                  socketRef.current?.resign();
                }}
              >
                Resign
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Game Over Modal */}
      {showGameOverModal && (
        <div
          className="modal-backdrop"
          onClick={() => setGameOverDismissedForKey(gameOverKey)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <button
              type="button"
              className="modal-close"
              aria-label="Inspect board"
              onClick={() => setGameOverDismissedForKey(gameOverKey)}
            >
              ×
            </button>

            <div className={`outcome-badge outcome-badge--${outcomeTone}`}>
              {outcomeTone === 'win' ? '♔' : outcomeTone === 'loss' ? '♚' : '½'}
            </div>

            <h2 className="modal-title">{outcomeHeadline}</h2>
            <p className="modal-subtitle">
              {snapshot.outcome ? terminationLabel(snapshot.outcome.termination) : 'Match ended'}
            </p>

            <div className="modal-matchup">
              <span>⬜ {snapshot.white?.name ?? 'White'}</span>
              <span>vs</span>
              <span>⬛ {snapshot.black?.name ?? 'Black'}</span>
            </div>

            <div className="modal-actions">
              {canRematch && snapshot.rematchOfferBy === opponentColor ? (
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => socketRef.current?.respondRematch(true)}
                  >
                    Accept Rematch
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => socketRef.current?.respondRematch(false)}
                  >
                    Decline
                  </button>
                </div>
              ) : canRematch && snapshot.rematchOfferBy === myColor ? (
                <button type="button" className="btn btn--secondary" disabled>
                  Rematch requested...
                </button>
              ) : canRematch ? (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => socketRef.current?.offerRematch()}
                >
                  Rematch
                </button>
              ) : null}

              <div className="btn-row">
                <button type="button" className="btn btn--secondary" onClick={handleCopyPgn}>
                  Copy PGN
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => {
                    clearRoomSession(roomCode);
                    onNavigate('/');
                  }}
                >
                  New Game
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
