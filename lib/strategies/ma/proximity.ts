import { MA_APPROACH_MAX_ATR, MA_APPROACH_MAX_PCT, MA_CONVERGENCE_BARS } from "./config";
import type { CrossDirection } from "./types";

export function distanceMetrics(
  fast: number,
  slow: number,
  price: number,
  atr: number,
): { distancePrice: number; distancePct: number; distanceAtr: number } {
  const distancePrice = Math.abs(fast - slow);
  const distancePct = price > 0 ? (distancePrice / price) * 100 : 0;
  const distanceAtr = atr > 0 ? distancePrice / atr : Number.POSITIVE_INFINITY;
  return { distancePrice, distancePct, distanceAtr };
}

function signedGap(fast: number, slow: number) {
  return fast - slow;
}

/**
 * Approaching requires closeness + shrinking distance + relative slope convergence.
 * Distance alone is never enough.
 */
export function isApproachingCross(input: {
  fastNow: number;
  slowNow: number;
  fastSeries: (number | null)[];
  slowSeries: (number | null)[];
  endIndex: number;
  price: number;
  atr: number;
  direction: "bullish" | "bearish";
}): { approaching: boolean; converging: boolean } {
  const { fastNow, slowNow, fastSeries, slowSeries, endIndex, price, atr, direction } = input;
  const { distancePct, distanceAtr } = distanceMetrics(fastNow, slowNow, price, atr);
  const closeEnough = distancePct <= MA_APPROACH_MAX_PCT || distanceAtr <= MA_APPROACH_MAX_ATR;

  if (direction === "bullish" && !(fastNow < slowNow)) return { approaching: false, converging: false };
  if (direction === "bearish" && !(fastNow > slowNow)) return { approaching: false, converging: false };

  const gaps: number[] = [];
  for (let i = endIndex - MA_CONVERGENCE_BARS; i <= endIndex; i++) {
    const f = fastSeries[i];
    const s = slowSeries[i];
    if (f == null || s == null) return { approaching: false, converging: false };
    gaps.push(Math.abs(f - s));
  }
  const first = gaps[0]!;
  const last = gaps[gaps.length - 1]!;
  const converging = last < first * 0.98 && last <= gaps[Math.max(0, gaps.length - 2)]!;

  const relSlope = signedGap(fastNow, slowNow) - signedGap(fastSeries[endIndex - MA_CONVERGENCE_BARS]!, slowSeries[endIndex - MA_CONVERGENCE_BARS]!);
  const relativeOk = direction === "bullish" ? relSlope > 0 : relSlope < 0;

  return {
    converging,
    approaching: closeEnough && converging && relativeOk,
  };
}
