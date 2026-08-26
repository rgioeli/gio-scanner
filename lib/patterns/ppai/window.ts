import { PPAI_ANALYSIS_LOOKBACK, PPAI_RECENCY_BARS, PPAI_SCAN_LOOKBACK } from "@/lib/timeframes";
import { sanitizeCandles, splitForming } from "@/lib/patterns/sanitize";
import type { Candle, Timeframe } from "@/lib/types";
import type { DetectedPattern } from "@/lib/patterns/types";

export function currentAnalysisWindow(candles: Candle[], timeframe: Timeframe): Candle[] {
  const clean = sanitizeCandles(candles);
  return clean.slice(-PPAI_ANALYSIS_LOOKBACK[timeframe]);
}

export function closedAndForming(candles: Candle[]) {
  return splitForming(sanitizeCandles(candles));
}

export function lastOwnedTime(pattern: DetectedPattern): number {
  return (
    pattern.lastObservedPatternTime ??
    pattern.endTime ??
    Math.max(0, ...pattern.pivots.map((p) => p.time))
  );
}

export function latestPivotBarsAgo(pattern: DetectedPattern, closed: Candle[]): number {
  const last = closed[closed.length - 1];
  if (!last || !pattern.pivots.length) return Number.POSITIVE_INFINITY;
  const owned = lastOwnedTime(pattern);
  if (owned >= last.time) return 0;
  let idx = -1;
  for (let i = closed.length - 1; i >= 0; i--) {
    if (closed[i]!.time <= owned) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return Number.POSITIVE_INFINITY;
  return closed.length - 1 - idx;
}

function stillInTradePath(pattern: DetectedPattern, last: Candle): boolean {
  const stop = pattern.invalidationPrice;
  const target = pattern.patternTarget;
  if (stop == null || target == null) return false;
  const lo = Math.min(stop, target);
  const hi = Math.max(stop, target);
  return last.close >= lo && last.close <= hi;
}

export function isCurrent(pattern: DetectedPattern, closed: Candle[], timeframe: Timeframe): boolean {
  if (pattern.formation === "INVALIDATED" || pattern.formation === "EXPIRED" || pattern.formation === "SUPERSEDED") {
    return false;
  }
  const last = closed.at(-1);
  if (!last || !closed.length) return false;
  const age = latestPivotBarsAgo(pattern, closed);
  const edge = PPAI_RECENCY_BARS[timeframe];
  if (pattern.confirmation === "CONFIRMED") {
    if (stillInTradePath(pattern, last)) return age <= PPAI_SCAN_LOOKBACK;
    return Number.isFinite(age) && age <= Math.max(edge * 2, 12);
  }
  if (pattern.confirmation === "AWAITING_CONFIRMATION" || pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION" || pattern.formation === "CANDIDATE") {
    const stop = pattern.invalidationPrice;
    const confirm = pattern.confirmationPrice;
    if (stop != null && confirm != null) {
      const lo = Math.min(stop, confirm);
      const hi = Math.max(stop, confirm);
      if (last.close >= lo && last.close <= hi && age <= 16) return true;
    }
    return Number.isFinite(age) && age <= edge;
  }
  return Number.isFinite(age) && age <= edge;
}

export function isCurrentCandidate(pattern: DetectedPattern, closed: Candle[], timeframe: Timeframe): boolean {
  return isCurrent(pattern, closed, timeframe);
}

export function dataQualityOk(candles: Candle[]): string | null {
  const clean = sanitizeCandles(candles);
  if (clean.length < 24) return "Market data temporarily insufficient for pattern analysis.";
  for (let i = 1; i < Math.min(clean.length, 40); i++) {
    if (clean[i]!.time <= clean[i - 1]!.time) return "Market data temporarily insufficient for pattern analysis.";
  }
  return null;
}
