import { HORIZON_BY_TF } from "./config";
import type { PatternType } from "./types";
import type { Timeframe } from "@/lib/types";

/** Families certified for live PPAi. Others still exist as detectors but cannot become the current setup. */
export const ENABLED_PATTERN_FAMILIES: PatternType[] = ["bull_flag", "bear_flag"];

export const DISABLED_PATTERN_FAMILIES: PatternType[] = [
  "bull_pennant",
  "bear_pennant",
  "ascending_triangle",
  "descending_triangle",
  "symmetrical_triangle",
  "rising_wedge",
  "falling_wedge",
  "double_top",
  "double_bottom",
  "head_and_shoulders",
  "inverse_head_and_shoulders",
  "breakout",
  "breakdown",
  "breakout_retest",
  "breakdown_retest",
  "gartley",
  "cypher",
];

export const enabledFamilySet = new Set<PatternType>(ENABLED_PATTERN_FAMILIES);

export function familyMaxBars(type: PatternType, timeframe: Timeframe): number {
  const base = HORIZON_BY_TF[timeframe].defaultExpire;
  if (type.includes("flag") || type.includes("pennant")) return Math.max(28, Math.round(base * 0.9));
  if (type.includes("wedge") || type.includes("triangle")) return Math.max(32, Math.round(base * 1.15));
  if (type === "double_top" || type === "double_bottom") return Math.max(36, Math.round(base * 1.25));
  if (type === "gartley" || type === "cypher") return HORIZON_BY_TF[timeframe].harmonicMax;
  return base;
}

export const CANONICAL_SPECS: Record<string, string> = {
  rising_wedge:
    "Alternating significant pivots; both boundaries rise; material ATR-normalized convergence; future apex; progressive contraction; local oscillation ownership.",
  falling_wedge:
    "Alternating significant pivots; both boundaries fall; material ATR-normalized convergence; future apex; progressive contraction; local oscillation ownership.",
  ascending_triangle: "Upper boundary approximately flat; lower boundary rising; contracting range.",
  descending_triangle: "Lower boundary approximately flat; upper boundary falling; contracting range.",
  symmetrical_triangle: "Upper falling and lower rising; contracting range.",
  bull_flag: "Meaningful bullish impulse then controlled countertrend/sideways flag owned by that pole.",
  bear_flag: "Meaningful bearish impulse then controlled countertrend/sideways flag owned by that pole.",
  bull_pennant: "Bullish impulse then converging short consolidation owned by that pole.",
  bear_pennant: "Bearish impulse then converging short consolidation owned by that pole.",
  double_top: "Preceding uptrend, two significant highs, structural neckline, meaningful height and separation.",
  double_bottom: "Preceding downtrend, two significant lows, structural neckline, meaningful height and separation.",
  gartley: "XABCD with configured XA/AB/BC/CD/AD Fibonacci gates; D is projected then verified.",
  cypher: "XABCD with configured Cypher Fibonacci gates; D is projected then verified.",
};

export function isFamilyEnabled(type: PatternType): boolean {
  return enabledFamilySet.has(type);
}
