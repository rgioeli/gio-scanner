import { patternConfig } from "./config";
import { isPpaiFormation } from "./lifecycle";
import { liveScore } from "./score";
import { isTradeable, tradeScore, type TradeView } from "./trade";
import type { DetectedPattern } from "./types";

export { liveScore };

export function rankPatterns(items: DetectedPattern[]): DetectedPattern[] {
  return [...items].sort((a, b) => liveScore(b) - liveScore(a) || b.quality - a.quality);
}

export function selectPrimary(
  ranked: DetectedPattern[],
  previousPrimaryId?: string | null,
  view?: TradeView,
): DetectedPattern | null {
  const live = rankPatterns(
    ranked.filter((item) => !["INVALIDATED", "EXPIRED", "SUPERSEDED"].includes(item.formation) && item.confirmation !== "FAILED"),
  );
  const pool = view
    ? [...live].filter((item) => isTradeable(item, view.lastPrice, view.viewFrom, view.viewTo)).sort(
        (a, b) => tradeScore(b, view.lastPrice, view.viewFrom, view.viewTo) - tradeScore(a, view.lastPrice, view.viewFrom, view.viewTo),
      )
    : live;
  const candidates = pool.length ? pool : live;
  if (!candidates.length) return null;
  const best = candidates[0]!;
  if (!previousPrimaryId) return best;
  const previous = candidates.find((item) => item.id === previousPrimaryId);
  if (!previous) return best;
  if (best.id === previous.id) return best;
  const score = (item: DetectedPattern) =>
    view ? tradeScore(item, view.lastPrice, view.viewFrom, view.viewTo) : liveScore(item);
  const ahead = score(best) - score(previous);
  if (ahead < patternConfig.primarySwitchMargin && isPpaiFormation(previous.formation)) return previous;
  if (ahead < patternConfig.primarySwitchMargin && previous.formation === "VALIDATED" && !isPpaiFormation(best.formation)) {
    return previous;
  }
  if (
    best.quality < previous.quality + patternConfig.primarySwitchMargin &&
    isPpaiFormation(previous.formation) &&
    isPpaiFormation(best.formation)
  ) {
    return previous;
  }
  return best;
}
