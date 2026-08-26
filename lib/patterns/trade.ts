import { isPpaiFormation } from "./lifecycle";
import { liveScore } from "./score";
import type { DetectedPattern } from "./types";

export type TradeView = { lastPrice: number; viewFrom: number; viewTo: number };

export function rewardRisk(pattern: DetectedPattern, lastPrice: number): number | null {
  if (pattern.direction === "neutral") return null;
  const sl = pattern.invalidationPrice;
  const tp = pattern.patternTarget;
  const entry = pattern.confirmationPrice ?? lastPrice;
  if (sl == null || tp == null || !entry) return null;
  if (pattern.direction === "bullish") {
    const risk = entry - sl;
    const reward = tp - entry;
    if (risk <= 0) return null;
    return reward / risk;
  }
  const risk = sl - entry;
  const reward = entry - tp;
  if (risk <= 0) return null;
  return reward / risk;
}

export function isTradeable(pattern: DetectedPattern, lastPrice: number, viewFrom: number, viewTo: number): boolean {
  if (["INVALIDATED", "EXPIRED", "SUPERSEDED"].includes(pattern.formation)) return false;
  if (pattern.confirmation === "FAILED") return false;
  const bodyStart = Math.min(pattern.startTime, ...pattern.pivots.map((p) => p.time));
  const bodyEnd = Math.max(pattern.endTime, ...pattern.pivots.map((p) => p.time));
  if (bodyEnd < viewFrom || bodyStart > viewTo) return false;
  const viewSpan = Math.max(viewTo - viewFrom, 1);
  const overlap = Math.min(bodyEnd, viewTo) - Math.max(bodyStart, viewFrom);
  if (overlap <= 0) return false;
  const bodySpan = Math.max(bodyEnd - bodyStart, 1);
  if (overlap / bodySpan < 0.28 && overlap / viewSpan < 0.12) return false;
  if (isPpaiFormation(pattern.formation) && bodyEnd < viewFrom + viewSpan * 0.42) return false;
  if (bodySpan > viewSpan * 0.92 && bodyEnd < viewTo - viewSpan * 0.08) return false;
  if (isPpaiFormation(pattern.formation) && pattern.quality < 48 && pattern.formationProgress < 38) return false;
  const u1 = pattern.pivots.find((p) => p.label === "U1");
  const u2 = pattern.pivots.find((p) => p.label === "U2");
  const l1 = pattern.pivots.find((p) => p.label === "L1");
  const l2 = pattern.pivots.find((p) => p.label === "L2");
  if (u1 && u2 && u2.time < u1.time) return false;
  if (l1 && l2 && l2.time < l1.time) return false;
  const tp = pattern.patternTarget;
  const sl = pattern.invalidationPrice;
  if (pattern.direction === "bullish") {
    if (sl != null && lastPrice > 0 && lastPrice <= sl) return false;
    if (pattern.confirmation === "CONFIRMED" && tp != null && lastPrice >= tp) return false;
  } else if (pattern.direction === "bearish") {
    if (sl != null && lastPrice > 0 && lastPrice >= sl) return false;
    if (pattern.confirmation === "CONFIRMED" && tp != null && lastPrice <= tp) return false;
  }
  if (pattern.confirmation === "CONFIRMED" && !isPpaiFormation(pattern.formation)) {
    const span = Math.max(viewTo - viewFrom, 1);
    if (viewTo - pattern.endTime > span * 0.35) return false;
  }
  return true;
}

export function tradeScore(pattern: DetectedPattern, lastPrice: number, viewFrom: number, viewTo: number): number {
  if (!isTradeable(pattern, lastPrice, viewFrom, viewTo)) return -1_000;
  const span = Math.max(viewTo - viewFrom, 1);
  const recency = Math.min(1, Math.max(0, 1 - (viewTo - pattern.endTime) / span));
  const rightEdge = Math.min(1, Math.max(0, (Math.min(pattern.endTime, viewTo) - viewFrom) / span));
  const forming =
    isPpaiFormation(pattern.formation) ? 90 :
    pattern.confirmation === "AWAITING_CONFIRMATION" || pattern.confirmation === "APPROACHING" ? 55 : 0;
  const confirmedPenalty = pattern.confirmation === "CONFIRMED" ? -110 : 0;
  const rr = rewardRisk(pattern, lastPrice);
  const rrBonus = rr == null ? 0 : Math.min(48, Math.max(0, rr) * 16);
  return liveScore(pattern) + forming + confirmedPenalty + recency * 70 + rightEdge * 24 + rrBonus;
}
