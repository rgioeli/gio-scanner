import type { DetectedPattern } from "@/lib/patterns/types";
import type { PpaiLifecycle } from "./types";

export function lifecycleFromPattern(pattern: DetectedPattern, inPlay: boolean): PpaiLifecycle {
  if (pattern.formation === "INVALIDATED") return "INVALIDATED";
  if (pattern.formation === "EXPIRED") return "EXPIRED";
  if (pattern.formation === "SUPERSEDED") return "SUPERSEDED";
  if (inPlay) return "IN_PLAY";
  if (pattern.formation === "VALIDATED" && pattern.confirmation === "CONFIRMED") return "VALIDATED";
  if (pattern.formation === "VALIDATED") return "AWAITING_CONFIRMATION";
  if (pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION") return "FORMING";
  if (pattern.formation === "CANDIDATE") return "CANDIDATE";
  return "SCANNING";
}

export function isTerminal(state: PpaiLifecycle): boolean {
  return state === "TARGET_HIT" || state === "INVALIDATED" || state === "EXPIRED" || state === "SUPERSEDED";
}

export function resolveAgainstPrice(pattern: DetectedPattern, close: number): PpaiLifecycle | null {
  const long = pattern.direction === "bullish";
  if (pattern.patternTarget != null && (long ? close >= pattern.patternTarget : close <= pattern.patternTarget)) return "TARGET_HIT";
  if (pattern.invalidationPrice != null && (long ? close <= pattern.invalidationPrice : close >= pattern.invalidationPrice)) return "INVALIDATED";
  return null;
}

export function resolveAgainstPath(
  pattern: DetectedPattern,
  candles: { time: number; open: number; high: number; low: number; close: number }[],
  fromTime: number,
): PpaiLifecycle | null {
  const long = pattern.direction === "bullish";
  const target = pattern.patternTarget;
  const stop = pattern.invalidationPrice;
  for (const c of candles) {
    if (c.time <= fromTime) continue;
    const hitStop = stop != null && (long ? c.low <= stop : c.high >= stop);
    const hitTarget = target != null && (long ? c.high >= target : c.low <= target);
    if (hitStop && hitTarget) return "INVALIDATED";
    if (hitStop) return "INVALIDATED";
    if (hitTarget) return "TARGET_HIT";
  }
  return null;
}
