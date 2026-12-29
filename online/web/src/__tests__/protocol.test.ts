import { describe, expect, it } from 'vitest';
import {
  TIME_CONTROLS,
  TIME_CONTROL_MAP,
  buildDeepLinkUrl,
  buildPgnFromSnapshot,
  buildPlyTimeline,
  buildShareUrl,
  computeDisplayClocks,
  computeRemainingDisconnectSeconds,
  formatClockMs,
  formatRoomCode,
  normalizeRoomCode,
  terminationLabel,
} from '../protocol';

describe('Room Code Normalization & Formatting (Section 5.1)', () => {
  it('normalizes plain, lowercase, and hyphenated room codes', () => {
    expect(normalizeRoomCode('K7M4NP')).toBe('K7M4NP');
    expect(normalizeRoomCode('k7m-4np')).toBe('K7M4NP');
    expect(normalizeRoomCode('  k7m 4np  ')).toBe('K7M4NP');
  });

  it('extracts and normalizes room codes from HTTPS share URLs', () => {
    expect(normalizeRoomCode('https://apex-chess-online.workers.dev/r/k7m-4np')).toBe('K7M4NP');
    expect(normalizeRoomCode('https://apex-chess-online.workers.dev/r/K7M4NP?ref=share')).toBe('K7M4NP');
    expect(normalizeRoomCode('http://127.0.0.1:8787/r/ab23cd#top')).toBe('AB23CD');
    expect(normalizeRoomCode('/r/k7m-4np')).toBe('K7M4NP');
  });

  it('extracts and normalizes room codes from apexchess:// deep links', () => {
    expect(normalizeRoomCode('apexchess://room/k7m4np')).toBe('K7M4NP');
    expect(normalizeRoomCode('APEXCHESS://room/k7m-4np?utm=1')).toBe('K7M4NP');
  });

  it('rejects ambiguous characters (0, O, 1, I) and invalid lengths', () => {
    expect(normalizeRoomCode('K7M0NP')).toBeNull();
    expect(normalizeRoomCode('K7MONP')).toBeNull();
    expect(normalizeRoomCode('K7M1NP')).toBeNull();
    expect(normalizeRoomCode('K7MINP')).toBeNull();
    expect(normalizeRoomCode('K7M4N')).toBeNull();
    expect(normalizeRoomCode('K7M4NP9')).toBeNull();
    expect(normalizeRoomCode('')).toBeNull();
  });

  it('formats room codes with XXX-XXX hyphenation and builds canonical URLs', () => {
    expect(formatRoomCode('k7m4np')).toBe('K7M-4NP');
    expect(buildShareUrl('K7M4NP', 'https://apex-chess-online.workers.dev/')).toBe(
      'https://apex-chess-online.workers.dev/r/K7M4NP',
    );
    expect(buildDeepLinkUrl('K7M4NP')).toBe('apexchess://room/K7M4NP');
  });
});

describe('Time Controls Metadata (Section 5.2)', () => {
  it('defines all 7 canonical time controls with exact ms values', () => {
    expect(TIME_CONTROLS).toHaveLength(7);
    expect(TIME_CONTROL_MAP.UNLIMITED).toMatchObject({ label: 'Unlimited', initialMs: 0, incrementMs: 0 });
    expect(TIME_CONTROL_MAP.BULLET_1_0).toMatchObject({ label: '1 min', initialMs: 60_000, incrementMs: 0 });
    expect(TIME_CONTROL_MAP.BULLET_2_1).toMatchObject({ label: '2 | 1', initialMs: 120_000, incrementMs: 1_000 });
    expect(TIME_CONTROL_MAP.BLITZ_3_2).toMatchObject({ label: '3 | 2', initialMs: 180_000, incrementMs: 2_000 });
    expect(TIME_CONTROL_MAP.BLITZ_5_0).toMatchObject({ label: '5 min', initialMs: 300_000, incrementMs: 0 });
    expect(TIME_CONTROL_MAP.RAPID_10_0).toMatchObject({ label: '10 min', initialMs: 600_000, incrementMs: 0 });
    expect(TIME_CONTROL_MAP.RAPID_15_10).toMatchObject({
      label: '15 | 10',
      initialMs: 900_000,
      incrementMs: 10_000,
    });
  });
});

describe('Clock Interpolation & Formatting', () => {
  it('does not tick clocks when clockRunning is false or game is unlimited', () => {
    const paused = computeDisplayClocks(
      {
        status: 'PLAYING',
        initialMs: 600_000,
        clockRunning: false,
        turn: 'WHITE',
        whiteTimeMs: 600_000,
        blackTimeMs: 600_000,
        clockUpdatedAtMs: 1_000_000,
        serverNowMs: 1_005_000,
      },
      2_000_000,
      2_010_000,
    );
    expect(paused).toEqual({ whiteMs: 600_000, blackMs: 600_000 });

    const unlimited = computeDisplayClocks(
      {
        status: 'PLAYING',
        initialMs: 0,
        clockRunning: true,
        turn: 'BLACK',
        whiteTimeMs: 0,
        blackTimeMs: 0,
        clockUpdatedAtMs: 1_000_000,
        serverNowMs: 1_005_000,
      },
      2_000_000,
      2_010_000,
    );
    expect(unlimited).toEqual({ whiteMs: 0, blackMs: 0 });
  });

  it('interpolates active side clock compensating for large client-server clock skew', () => {
    // Server says clockUpdatedAt=1_000_000, serverNow=1_002_000 (2s already elapsed).
    // Client local clock is 300s ahead (receivedAt=1_302_000, now=1_305_500 -> +3.5s local delta).
    // Total elapsed for active Black player must be 2000 + 3500 = 5500ms.
    const clocks = computeDisplayClocks(
      {
        status: 'PLAYING',
        initialMs: 300_000,
        clockRunning: true,
        turn: 'BLACK',
        whiteTimeMs: 295_000,
        blackTimeMs: 300_000,
        clockUpdatedAtMs: 1_000_000,
        serverNowMs: 1_002_000,
      },
      1_302_000,
      1_305_500,
    );
    expect(clocks.whiteMs).toBe(295_000);
    expect(clocks.blackMs).toBe(294_500);
  });

  it('clamps active clock cleanly at 0ms', () => {
    const clocks = computeDisplayClocks(
      {
        status: 'PLAYING',
        initialMs: 60_000,
        clockRunning: true,
        turn: 'WHITE',
        whiteTimeMs: 2_000,
        blackTimeMs: 50_000,
        clockUpdatedAtMs: 1_000_000,
        serverNowMs: 1_000_000,
      },
      500_000,
      505_000,
    );
    expect(clocks.whiteMs).toBe(0);
    expect(clocks.blackMs).toBe(50_000);
  });

  it('computes disconnect countdown accurately without client clock skew', () => {
    expect(computeRemainingDisconnectSeconds(1_060_000, 1_010_000, 5_000, 15_200)).toBe(40);
    expect(computeRemainingDisconnectSeconds(1_060_000, 1_070_000, 5_000, 6_000)).toBe(0);
    expect(computeRemainingDisconnectSeconds(null, 1_010_000, 5_000, 6_000)).toBeNull();
  });

  it('formats clocks including sub-10s tenths and unlimited infinity', () => {
    expect(formatClockMs(0, true)).toBe('∞');
    expect(formatClockMs(600_000)).toBe('10:00');
    expect(formatClockMs(599_000)).toBe('9:59');
    expect(formatClockMs(10_000)).toBe('0:10');
    expect(formatClockMs(9_950)).toBe('0:09.9');
    expect(formatClockMs(420)).toBe('0:00.4');
    expect(formatClockMs(0)).toBe('0:00.0');
  });
});

describe('PGN Export & Ply Timeline', () => {
  it('exports valid standard PGN with headers, SAN moves, and checkmate result', () => {
    const pgn = buildPgnFromSnapshot(
      {
        white: { name: 'Ishara', connected: true, disconnectDeadlineMs: null },
        black: { name: 'Alex', connected: true, disconnectDeadlineMs: null },
        timeControlId: 'BLITZ_3_2',
        initialMs: 180_000,
        incrementMs: 2_000,
        uciMoves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'],
        outcome: { termination: 'CHECKMATE', winner: 'BLACK' },
        gameNumber: 2,
      },
      new Date('2026-12-29T12:00:00Z'),
    );

    expect(pgn).toContain('[Event "Apex Chess Friend Game"]');
    expect(pgn).toContain('[Date "2026.12.29"]');
    expect(pgn).toContain('[Round "2"]');
    expect(pgn).toContain('[White "Ishara"]');
    expect(pgn).toContain('[Black "Alex"]');
    expect(pgn).toContain('[Result "0-1"]');
    expect(pgn).toContain('[TimeControl "180+2"]');
    expect(pgn).toContain('[Termination "Checkmate"]');
    expect(pgn.endsWith('1. f3 e5 2. g4 Qh4# 0-1')).toBe(true);
  });

  it('computes captured pieces, material advantage, and check king square across plies', () => {
    const timeline = buildPlyTimeline(['e2e4', 'd7d5', 'e4d5', 'd8d5']);
    expect(timeline).toHaveLength(5);
    expect(timeline[3].capturedByWhite).toEqual(['p']);
    expect(timeline[3].whiteMaterialAdvantage).toBe(1);
    expect(timeline[4].capturedByBlack).toEqual(['p']);
    expect(timeline[4].whiteMaterialAdvantage).toBe(0);

    const mateTimeline = buildPlyTimeline(['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    expect(mateTimeline[4].isCheck).toBe(true);
    expect(mateTimeline[4].checkKingSquare).toBe('e1');
    expect(terminationLabel('ABANDONED')).toBe('Opponent abandoned');
  });
});
