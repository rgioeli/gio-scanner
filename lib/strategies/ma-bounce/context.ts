import type { MaStrategyResult } from "@/lib/strategies/ma/types";
import { stateDirection } from "@/lib/strategies/ma/state";
import {
  BOUNCE_BEARISH_STATES,
  BOUNCE_BULLISH_STATES,
  BOUNCE_HTF_WEIGHT,
} from "./config";
import type { BounceDirection, BounceHtfContext, BounceHtfLeg } from "./types";

function weightFor(state: MaStrategyResult["state"]): number {
  return BOUNCE_HTF_WEIGHT[state] ?? 0;
}

export function buildHtfContext(
  results: Partial<Record<"5m" | "15m" | "30m", MaStrategyResult | null>>,
  direction: BounceDirection,
): BounceHtfContext {
  const order = ["5m", "15m", "30m"] as const;
  const legs: BounceHtfLeg[] = order.map((tf) => {
    const hit = results[tf];
    const state = hit?.state ?? "INSUFFICIENT_DATA";
    return {
      timeframe: tf,
      state,
      direction: hit ? stateDirection(hit.state) : "neutral",
      weight: weightFor(state),
    };
  });

  const wanted = direction === "long" ? "bullish" : "bearish";
  const opposite = direction === "long" ? "bearish" : "bullish";
  const primary = legs.filter((l) => l.timeframe === "5m" || l.timeframe === "15m");

  let score = 0;
  for (const leg of primary) {
    if (leg.direction === wanted) score += leg.weight;
    else if (leg.direction === opposite) score -= leg.weight * 0.9;
  }
  const thirty = legs.find((l) => l.timeframe === "30m");
  if (thirty?.direction === wanted) score += thirty.weight * 0.35;
  else if (thirty?.direction === opposite) score -= thirty.weight * 0.25;

  const five = legs.find((l) => l.timeframe === "5m")!;
  const fifteen = legs.find((l) => l.timeframe === "15m")!;
  const fiveOk = five.direction === wanted;
  const fifteenOk = fifteen.direction === wanted;
  const fiveOpp = five.direction === opposite;
  const fifteenOpp = fifteen.direction === opposite;

  const aligned = fiveOk && fifteenOk;
  const counterTrend = fiveOpp && fifteenOpp;
  const extremeConflict = (fiveOk && fifteenOpp) || (fiveOpp && fifteenOk);

  let label = "HTF mixed";
  if (counterTrend) label = "COUNTER-TREND";
  else if (aligned) label = "5m + 15m aligned";
  else if (fiveOk && fifteen.direction === "neutral") label = "5m aligned · 15m neutral";
  else if (fifteenOk && five.direction === "neutral") label = "15m aligned · 5m neutral";
  else if (extremeConflict) label = "5m/15m conflict";
  else if (fiveOk || fifteenOk) label = `${fiveOk ? "5m" : "15m"} soft align`;

  return { legs, score, aligned, counterTrend, label };
}

export function htfSupportsDirection(ctx: BounceHtfContext, direction: BounceDirection): boolean {
  if (ctx.counterTrend) return false;
  const wanted = direction === "long" ? "bullish" : "bearish";
  const primary = ctx.legs.filter((l) => l.timeframe === "5m" || l.timeframe === "15m");
  return primary.some((l) => l.direction === wanted) && ctx.score > 0.2;
}

export function isBullishMaState(state: MaStrategyResult["state"]): boolean {
  return BOUNCE_BULLISH_STATES.has(state);
}

export function isBearishMaState(state: MaStrategyResult["state"]): boolean {
  return BOUNCE_BEARISH_STATES.has(state);
}
