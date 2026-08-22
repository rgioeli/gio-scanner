import { pivot, weightedMatch } from "../copy";
import { structureId } from "../identity";
import type { DetectedPattern, DetectorContext } from "../types";

export function findBreakoutRetest(ctx: DetectorContext): DetectedPattern[] {
  const { closed, atr: vol, config, symbol, timeframe } = ctx;
  if (closed.length < 20) return [];
  const byId = new Map<string, DetectedPattern>();
  for (let end = 19; end < closed.length; end += 2) {
    const from = end - 19;
    const window = closed.slice(from, end + 1);
    const prior = window.slice(0, -6);
    const recent = window.slice(-6);
    if (prior.length < 8) continue;
    const rangeHigh = Math.max(...prior.map((c) => c.high));
    const rangeLow = Math.min(...prior.map((c) => c.low));
    const last = recent[recent.length - 1]!;
    const brokeUp = recent.some((c) => c.close > rangeHigh);
    const brokeDown = recent.some((c) => c.close < rangeLow);
    if (!brokeUp && !brokeDown) continue;
    const bullish = brokeUp && !brokeDown;
    const level = bullish ? rangeHigh : rangeLow;
    const retest = recent.some((c) => Math.abs((bullish ? c.low : c.high) - level) < vol * 0.6);
    const hold = bullish ? last.close >= level : last.close <= level;
    const quality = weightedMatch([
      { name: "Range break", score: 80, note: "Closed through prior range" },
      { name: "Retest", score: retest ? 85 : 50, note: retest ? "Returned to level" : "No retest yet" },
      { name: "Hold", score: hold ? 80 : 35, note: "Close relative to level" },
    ]);
    if (quality < config.minCandidateQuality) continue;
    const type = bullish ? (retest ? "breakout_retest" : "breakout") : retest ? "breakdown_retest" : "breakdown";
    const left = pivot(prior[0]!.time, level, bullish ? "high" : "low", from, "level");
    const right = pivot(last.time, level, bullish ? "high" : "low", end, "break");
    const item: DetectedPattern = {
      id: structureId(type, [left, right]),
      symbol,
      timeframe,
      type,
      category: "structural",
      direction: bullish ? "bullish" : "bearish",
      formation: retest && hold ? "VALIDATED" : "FORMING",
      confirmation: retest && hold ? "CONFIRMED" : "AWAITING_CONFIRMATION",
      quality,
      formationProgress: retest ? 90 : 55,
      startTime: left.time,
      endTime: right.time,
      pivots: [left, right],
      confirmationPrice: level,
      breakoutPrice: last.close,
      invalidationPrice: bullish ? rangeLow : rangeHigh,
      patternTarget: bullish ? level + (rangeHigh - rangeLow) : level - (rangeHigh - rangeLow),
      patternTargetLow: null,
      patternTargetHigh: null,
      nearbyResistance: null,
      nearbySupport: null,
      przLow: null,
      przHigh: null,
      potentialEntryLow: level,
      potentialEntryHigh: level,
      explanation: "A breakout or breakdown of a recent range, optionally with a retest of that level.",
      whyDetected: ["prior range identified", bullish ? "close above range high" : "close below range low"],
      whatNeedsToHappen: retest ? "Retest hold on a closed candle." : "A retest of the broken level would complete the structural event.",
      whatWouldInvalidate: ["close back through the opposite side of the range"],
      confirmationRequirement: `Level ${level.toFixed(4)}`,
      breakdown: [{ name: "Break", score: 80, note: "Range" }],
      geometry: {
        lines: [{ from: left, to: right, style: "dashed", role: "confirmation" }],
        zones: [{ low: rangeLow, high: rangeHigh, fromTime: left.time, toTime: prior[prior.length - 1]!.time, role: "body", style: "dashed" }],
      },
      stage: retest ? 8 : 4,
      stageCount: 9,
      detectedAt: left.time,
      events: [],
    };
    const priorItem = byId.get(item.id);
    if (!priorItem || item.quality >= priorItem.quality) byId.set(item.id, item);
  }
  return [...byId.values()];
}
