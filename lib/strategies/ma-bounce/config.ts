import type { MaStrategyState } from "@/lib/strategies/ma/types";

export const BOUNCE_ENTRY_TF = "1m" as const;
export const BOUNCE_CONTEXT_TFS = ["5m", "15m", "30m"] as const;

/** Two MAs cluster when |a-b| / ATR <= this. */
export const BOUNCE_CLUSTER_ATR = 0.22;

/** Armed when distance to zone <= this ATR and approaching. */
export const BOUNCE_ARMED_ATR = 0.35;

/** Testing when candle interacts within this ATR of zone edges. */
export const BOUNCE_TOUCH_ATR = 0.08;

/** Wick must be at least this fraction of ATR (or of body) for rejection. */
export const BOUNCE_WICK_MIN_ATR = 0.18;
export const BOUNCE_WICK_BODY_RATIO = 0.55;

/** After confirmation, mark EXTENDED beyond this ATR from zone center. */
export const BOUNCE_EXTENDED_ATR = 0.85;

/** Decisive break through zone (invalidation) in ATR. */
export const BOUNCE_BREAK_ATR = 0.25;

export const BOUNCE_RECENCY = {
  now: 0,
  fresh: 2,
  recent: 4,
} as const;

/** HTF state weights for context scoring. */
export const BOUNCE_HTF_WEIGHT: Partial<Record<MaStrategyState, number>> = {
  PERFECT_BULLISH_STACK: 1,
  PERFECT_BEARISH_STACK: 1,
  BULLISH_200_ALIGNMENT: 0.78,
  BEARISH_200_ALIGNMENT: 0.78,
  BULLISH_SHIFT: 0.62,
  BEARISH_SHIFT: 0.62,
  BULLISH_RECOVERY: 0.68,
  BEARISH_RECOVERY: 0.68,
  MIXED: 0.15,
  NEUTRAL: 0,
  INSUFFICIENT_DATA: 0,
};

export const BOUNCE_BULLISH_STATES = new Set<MaStrategyState>([
  "PERFECT_BULLISH_STACK",
  "BULLISH_200_ALIGNMENT",
  "BULLISH_SHIFT",
  "BULLISH_RECOVERY",
]);

export const BOUNCE_BEARISH_STATES = new Set<MaStrategyState>([
  "PERFECT_BEARISH_STACK",
  "BEARISH_200_ALIGNMENT",
  "BEARISH_SHIFT",
  "BEARISH_RECOVERY",
]);
