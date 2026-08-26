import type { Timeframe } from "@/lib/types";
import { MA_RECENCY_BARS, type RecencyBand } from "./config";
import type { CrossDirection, CrossStatus, MaCrossEvent, MaPairId } from "./types";

export function pairId(fast: number, slow: number): MaPairId {
  return `${fast}/${slow}` as MaPairId;
}

export function classifyRecency(barsAgo: number, timeframe: Timeframe): RecencyBand {
  const cfg = MA_RECENCY_BARS[timeframe];
  if (barsAgo <= cfg.just) return "JUST_CROSSED";
  if (barsAgo <= cfg.recent) return "RECENT";
  if (barsAgo <= cfg.established) return "ESTABLISHED";
  return "OLD";
}

/**
 * Confirmed cross on closed bars only.
 * Bullish: prev fast <= slow AND curr fast > slow
 * Bearish: prev fast >= slow AND curr fast < slow
 */
export function detectConfirmedCross(
  fast: (number | null)[],
  slow: (number | null)[],
  index: number,
): CrossDirection {
  if (index < 1) return "NONE";
  const f0 = fast[index - 1];
  const s0 = slow[index - 1];
  const f1 = fast[index];
  const s1 = slow[index];
  if (f0 == null || s0 == null || f1 == null || s1 == null) return "NONE";
  if (f0 <= s0 && f1 > s1) return "BULLISH";
  if (f0 >= s0 && f1 < s1) return "BEARISH";
  return "NONE";
}

/** Live/forming bar may show potential but is never confirmed. */
export function detectPotentialCross(
  fast: (number | null)[],
  slow: (number | null)[],
  lastClosedIndex: number,
  formingFast: number | null,
  formingSlow: number | null,
): CrossDirection {
  if (formingFast == null || formingSlow == null || lastClosedIndex < 0) return "NONE";
  const f0 = fast[lastClosedIndex];
  const s0 = slow[lastClosedIndex];
  if (f0 == null || s0 == null) return "NONE";
  if (f0 <= s0 && formingFast > formingSlow) return "BULLISH";
  if (f0 >= s0 && formingFast < formingSlow) return "BEARISH";
  return "NONE";
}

export function findLastConfirmedCross(
  fast: (number | null)[],
  slow: (number | null)[],
  lastClosedIndex: number,
): { direction: CrossDirection; index: number } | null {
  for (let i = lastClosedIndex; i >= 1; i--) {
    const dir = detectConfirmedCross(fast, slow, i);
    if (dir !== "NONE") return { direction: dir, index: i };
  }
  return null;
}

export function toCrossEvent(
  id: MaPairId,
  fastPeriod: number,
  slowPeriod: number,
  direction: CrossDirection,
  status: CrossStatus,
  index: number,
  timestamp: number,
  lastClosedIndex: number,
  timeframe: Timeframe,
): MaCrossEvent {
  const barsAgo = Math.max(0, lastClosedIndex - index);
  return {
    id,
    direction,
    status,
    index,
    timestamp,
    barsAgo,
    recency: classifyRecency(barsAgo, timeframe),
    fastPeriod,
    slowPeriod,
  };
}
