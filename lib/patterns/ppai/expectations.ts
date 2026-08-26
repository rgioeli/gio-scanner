import { atr } from "@/lib/patterns/geometry";
import type { Candle } from "@/lib/types";
import type { DetectedPattern } from "@/lib/patterns/types";
import { ppaiConfig } from "./config";

export function expectedBehavior(pattern: DetectedPattern): string[] {
  if (pattern.type.includes("flag") || pattern.type.includes("pennant")) {
    return [
      "Price should remain inside the projected consolidation envelope",
      "Retracement should stay controlled versus the pole",
      "A later break of the confirmation level becomes possible",
    ];
  }
  if (pattern.type.includes("triangle") || pattern.type.includes("wedge")) {
    return ["Price should respect converging boundaries", "Range should compress toward the apex"];
  }
  if (pattern.type === "double_top") {
    return [
      "Second peak should fail to make a meaningful new high",
      "Price should weaken away from the second top",
      "A later close below the neckline confirms the breakdown",
    ];
  }
  if (pattern.type === "double_bottom") {
    return [
      "Second trough should respect the support region",
      "Price should strengthen away from the second low",
      "A later close above the neckline confirms the breakout",
    ];
  }
  if (pattern.type === "gartley" || pattern.type === "cypher") {
    return ["Price should complete toward the projected PRZ", "PRZ should attract a reaction, not an immediate trend continuation through it"];
  }
  return ["Price should respect the mapped structure until confirmation or invalidation"];
}

export function observedBehavior(pattern: DetectedPattern, closed: Candle[]): { notes: string[]; delta: number } {
  const last = closed[closed.length - 1];
  if (!last) return { notes: ["No closed bar to compare"], delta: 0 };
  const lo = Math.min(...pattern.pivots.map((p) => p.price));
  const hi = Math.max(...pattern.pivots.map((p) => p.price));
  const vol = atr(closed) || 1;
  const inside = last.close >= lo - vol * 0.15 && last.close <= hi + vol * 0.15;
  if (pattern.direction === "neutral") {
    return { notes: ["Pattern direction is pending a closed break"], delta: 0 };
  }
  const invalidated =
    pattern.direction === "bullish"
      ? pattern.invalidationPrice != null && last.close < pattern.invalidationPrice
      : pattern.invalidationPrice != null && last.close > pattern.invalidationPrice;
  if (invalidated) return { notes: ["Closed beyond structural invalidation"], delta: -18 };
  if (inside) return { notes: ["Latest close remains compatible with the envelope"], delta: 4 };
  return { notes: ["Latest close is drifting outside the expected envelope"], delta: -6 };
}

export function blendConfidence(closedScore: number, liveScore: number, allowLive: boolean): { displayed: number; live: number; closed: number } {
  const closed = clamp(closedScore);
  const live = clamp(liveScore);
  if (!allowLive) return { displayed: closed, live, closed };
  const displayed = clamp(closed * (1 - ppaiConfig.formingCloseWeight) + live * ppaiConfig.formingCloseWeight);
  return { displayed, live, closed };
}

export function canPromoteOnLive(from: string, to: string): boolean {
  const closedOnly = new Set(["VALIDATED", "AWAITING_CONFIRMATION", "IN_PLAY", "TARGET_HIT", "INVALIDATED"]);
  return !closedOnly.has(to) || from === to;
}

function clamp(n: number) {
  return Math.max(0, Math.min(100, Math.round(n)));
}
