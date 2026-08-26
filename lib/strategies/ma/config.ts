import type { Timeframe } from "@/lib/types";

export const MA_TYPE = "SMA" as const;

export const MA_PERIODS = [21, 50, 100, 200] as const;

export const PRIMARY_CROSS_PAIRS = [
  [21, 100],
  [50, 100],
  [21, 200],
  [50, 200],
  [100, 200],
] as const;

export const CONTEXT_CROSS_PAIRS = [[21, 50]] as const;

export const ALL_CROSS_PAIRS = [...PRIMARY_CROSS_PAIRS, ...CONTEXT_CROSS_PAIRS] as const;

/** Closed candles needed for 200 MA + slope + recent history. */
export const MA_HISTORY_BARS = 300;

export const MA_SLOPE_LOOKBACK = 5;

/** Approaching: distance must shrink over this many closed bars. */
export const MA_CONVERGENCE_BARS = 3;

export const MA_APPROACH_MAX_PCT = 0.45;
export const MA_APPROACH_MAX_ATR = 0.55;

export type RecencyBand = "JUST_CROSSED" | "RECENT" | "ESTABLISHED" | "OLD";

export const MA_RECENCY_BARS: Record<Timeframe, { just: number; recent: number; established: number }> = {
  "1m": { just: 2, recent: 8, established: 24 },
  "5m": { just: 2, recent: 6, established: 18 },
  "15m": { just: 2, recent: 6, established: 16 },
  "30m": { just: 2, recent: 5, established: 14 },
  "1h": { just: 2, recent: 5, established: 12 },
  "4h": { just: 1, recent: 4, established: 10 },
  "1d": { just: 1, recent: 3, established: 8 },
};

/** Higher TF weight when picking strongest event for scanner rows. */
export const MA_TF_WEIGHT: Record<Timeframe, number> = {
  "1m": 0.55,
  "5m": 0.75,
  "15m": 1,
  "30m": 1.1,
  "1h": 1.35,
  "4h": 1.7,
  "1d": 1.9,
};

/**
 * Scanner ranking: prefer fresh transitions over static old alignment.
 * Transitions score above stable 200 alignment.
 */
export const MA_EVENT_PRIORITY: Record<string, number> = {
  PERFECT_STACK: 100,
  BEARISH_SHIFT: 94,
  BULLISH_SHIFT: 92,
  BULLISH_RECOVERY: 90,
  BEARISH_RECOVERY: 88,
  CROSS_100_200_JUST: 80,
  APPROACHING_100_200: 62,
  BULLISH_200_ALIGNMENT: 52,
  BEARISH_200_ALIGNMENT: 52,
  OTHER_RECENT_CROSS: 48,
  APPROACHING_OTHER: 40,
  MIXED: 22,
  NEUTRAL: 0,
};
