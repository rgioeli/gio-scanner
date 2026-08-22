import { patternConfig } from "./config";
import type { DetectedPattern } from "./types";

export function rankPatterns(items: DetectedPattern[]): DetectedPattern[] {
  const weight = (item: DetectedPattern) => {
    const f =
      item.formation === "VALIDATED" ? 400 :
      item.formation === "NEAR_COMPLETION" ? 240 :
      item.formation === "FORMING" ? 140 :
      item.formation === "CANDIDATE" ? 60 : 0;
    const c = item.confirmation === "CONFIRMED" ? 80 : item.confirmation === "AWAITING_CONFIRMATION" ? 20 : 0;
    return f + c + item.quality;
  };
  return [...items].sort((a, b) => weight(b) - weight(a));
}

export function selectPrimary(ranked: DetectedPattern[], previousPrimaryId?: string | null): DetectedPattern | null {
  const ordered = rankPatterns(ranked);
  if (!ordered.length) return null;
  const best = ordered[0]!;
  if (!previousPrimaryId) return best;
  const previous = ordered.find((item) => item.id === previousPrimaryId);
  if (!previous) return best;
  if (best.id === previous.id) return best;
  if (best.quality < previous.quality + patternConfig.primarySwitchMargin && !["INVALIDATED", "EXPIRED", "SUPERSEDED"].includes(previous.formation)) {
    return previous;
  }
  return best;
}
