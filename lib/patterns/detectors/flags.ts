import { patternName, pivot, weightedMatch } from "../copy";
import { structureId } from "../identity";
import type { Candle } from "@/lib/types";
import type { DetectedPattern, DetectorContext, PatternType, ScoreBreakdown } from "../types";

function bestPole(bars: Candle[], bullish: boolean) {
  if (bars.length < 8) return null;
  let poleStart = 0;
  let poleEnd = 6;
  let bestMove = 0;
  const from = 0;
  for (let i = from; i < bars.length - 5; i++) {
    for (let j = i + 5; j < bars.length; j++) {
      const move = bars[j]!.close - bars[i]!.open;
      const score = bullish ? move : -move;
      if (score > bestMove) {
        bestMove = score;
        poleStart = i;
        poleEnd = j;
      }
    }
  }
  return { poleStart, poleEnd, bestMove };
}

function flagAt(
  ctx: DetectorContext,
  type: PatternType,
  bullish: boolean,
  pennant: boolean,
  closed: Candle[],
  offset: number,
  flagStart: number,
  flagEnd: number,
): DetectedPattern | null {
  const { atr: vol, config, symbol, timeframe } = ctx;
  const flagLen = flagEnd - flagStart + 1;
  if (flagLen < 6) return null;
  const poleBars = closed.slice(Math.max(0, flagStart - 40), flagStart);
  const pole = bestPole(poleBars, bullish);
  if (!pole) return null;
  const impulse = poleBars.slice(pole.poleStart, pole.poleEnd + 1);
  if (impulse.length < 6) return null;
  const poleOpen = impulse[0]!.open;
  const poleClose = impulse[impulse.length - 1]!.close;
  const poleMove = poleClose - poleOpen;
  const impulseOk = bullish ? poleMove > vol * 2.2 : poleMove < -vol * 2.2;
  const flag = closed.slice(flagStart, flagEnd + 1);
  const flagHigh = Math.max(...flag.map((c) => c.high));
  const flagLow = Math.min(...flag.map((c) => c.low));
  const retrace = Math.abs(flagHigh - flagLow) / Math.abs(poleMove || 1);
  const last = flag[flag.length - 1]!;
  const firstFlag = flag[0]!;
  const slope = (last.close - firstFlag.open) / flag.length;
  const countertrend = bullish ? slope < 0 : slope > 0;
  const contracting = pennant
    ? flag.slice(-4).every((c, i, arr) => i === 0 || c.high - c.low <= (arr[i - 1]!.high - arr[i - 1]!.low) * 1.15)
    : true;
  const aboveInv = bullish ? last.low > flagLow - vol * 0.2 : last.high < flagHigh + vol * 0.2;
  if (!impulseOk && retrace > 0.9) return null;

  let stage = 1;
  if (impulseOk) stage = 2;
  if (impulseOk && (bullish ? last.close < poleClose : last.close > poleClose)) stage = 3;
  if (countertrend) stage = 4;
  if (retrace >= config.flagRetraceMin && retrace <= config.flagRetraceMax) stage = 5;
  if (countertrend && contracting) stage = 6;
  const structurallyValid =
    impulseOk &&
    retrace >= config.flagRetraceMin &&
    retrace <= config.flagRetraceMax &&
    countertrend &&
    aboveInv &&
    (pennant ? contracting : true);
  if (structurallyValid) stage = 7;

  const after = closed.slice(flagEnd + 1);
  const closedBreak = after.some((c) => (bullish ? c.close > flagHigh : c.close < flagLow));
  const approaching = bullish ? last.high > flagHigh * 0.998 : last.low < flagLow * 1.002;

  const breakdown: ScoreBreakdown[] = [
    { name: "Impulse strength", score: Math.min(100, (Math.abs(poleMove) / (vol || 1)) * 18), note: impulseOk ? "Strong" : "Weak" },
    { name: "Impulse cleanliness", score: impulseOk ? 82 : 40, note: impulseOk ? "Directional" : "Choppy" },
    { name: "Retracement depth", score: retrace >= config.flagRetraceMin && retrace <= config.flagRetraceMax ? 88 : 45, note: `${(retrace * 100).toFixed(0)}% of pole` },
    { name: "Countertrend slope", score: countertrend ? 80 : 35, note: countertrend ? "Controlled" : "Not countertrend" },
    { name: pennant ? "Contraction" : "Channel geometry", score: contracting ? 78 : 50, note: contracting ? "Contracting" : "Wide" },
    { name: "Volatility", score: Math.min(100, 40 + (1 - Math.min(1, (flagHigh - flagLow) / (vol * 4 || 1))) * 60), note: "Range vs ATR" },
    { name: "Volume behavior", score: 60, note: "Moderate" },
    { name: "Structure", score: aboveInv ? 80 : 30, note: aboveInv ? "Intact" : "Broken" },
  ];
  const quality = weightedMatch(breakdown);
  if (quality < config.minCandidateQuality) return null;
  if (!impulseOk && quality < config.minQuality) return null;

  const formation = !aboveInv
    ? "INVALIDATED"
    : structurallyValid
      ? "VALIDATED"
      : stage >= 6
        ? "NEAR_COMPLETION"
        : stage >= 4
          ? "FORMING"
          : "CANDIDATE";

  const confirmation = structurallyValid
    ? closedBreak
      ? "CONFIRMED"
      : approaching
        ? "APPROACHING"
        : "AWAITING_CONFIRMATION"
    : "NONE";

  const confirmationPrice = bullish ? flagHigh : flagLow;
  const invalidation = bullish ? flagLow : flagHigh;
  const target = bullish ? confirmationPrice + Math.abs(poleMove) : confirmationPrice - Math.abs(poleMove);
  const poleStartAbs = offset + Math.max(0, flagStart - 40) + pole.poleStart;
  const poleEndAbs = offset + Math.max(0, flagStart - 40) + pole.poleEnd;
  const p1 = pivot(impulse[0]!.time, poleOpen, bullish ? "low" : "high", poleStartAbs, "impulse");
  const p2 = pivot(impulse[impulse.length - 1]!.time, poleClose, bullish ? "high" : "low", poleEndAbs, "pole");
  const p3 = pivot(firstFlag.time, bullish ? firstFlag.high : firstFlag.low, bullish ? "high" : "low", offset + flagStart, "flag");
  const p4 = pivot(last.time, last.close, bullish ? "low" : "high", offset + flagEnd, "flag-end");

  return {
    id: structureId(type, [p1, p2]),
    symbol,
    timeframe,
    type,
    category: "continuation",
    direction: bullish ? "bullish" : "bearish",
    formation,
    confirmation,
    quality,
    formationProgress: Math.round((Math.min(stage, 7) / 7) * 100),
    startTime: p1.time,
    endTime: p4.time,
    pivots: [p1, p2, p3, p4],
    confirmationPrice,
    breakoutPrice: closedBreak ? after.find((c) => (bullish ? c.close > flagHigh : c.close < flagLow))?.close ?? null : null,
    invalidationPrice: invalidation,
    patternTarget: target,
    patternTargetLow: target * (bullish ? 0.998 : 1.002),
    patternTargetHigh: target * (bullish ? 1.004 : 0.996),
    nearbyResistance: bullish ? flagHigh : null,
    nearbySupport: bullish ? null : flagLow,
    przLow: null,
    przHigh: null,
    potentialEntryLow: confirmationPrice,
    potentialEntryHigh: confirmationPrice,
    explanation: `A ${patternName(type)} can form after a strong ${bullish ? "upward" : "downward"} impulse followed by a smaller controlled consolidation. Pattern match is structural similarity, not a probability.`,
    whyDetected: [
      impulseOk ? `strong preceding ${bullish ? "upward" : "downward"} impulse` : "impulse still developing",
      countertrend ? "controlled countertrend consolidation" : "pullback not yet clearly countertrend",
      "price remains near the consolidation",
    ],
    whatNeedsToHappen: structurallyValid
      ? closedBreak
        ? `${timeframe} close already beyond ${confirmationPrice.toFixed(4)}.`
        : `A ${timeframe} candle must close ${bullish ? "above" : "below"} ${confirmationPrice.toFixed(4)} before breakout is confirmed.`
      : pennant
        ? "Needs additional contraction and a valid boundary break on a closed candle."
        : "Needs the consolidation to stay controlled and then a closed-candle break of the boundary.",
    whatWouldInvalidate: [
      `${timeframe} close ${bullish ? "below" : "above"} ${invalidation.toFixed(4)}`,
      "retracement exceeds allowed structure",
      "lower/upper boundary fails",
    ],
    confirmationRequirement: `Waiting for a ${timeframe} candle close ${bullish ? "above" : "below"} ${confirmationPrice.toFixed(4)}.`,
    breakdown,
    geometry: {
      lines: [
        { from: p1, to: p2, style: "solid", role: "structure" },
        { from: p3, to: p4, style: formation === "VALIDATED" ? "solid" : "dashed", role: structurallyValid ? "structure" : "projection" },
      ],
      zones: [
        { low: flagLow, high: flagHigh, fromTime: firstFlag.time, toTime: last.time, role: "body", style: formation === "VALIDATED" ? "solid" : "dashed" },
      ],
    },
    stage,
    stageCount: 7,
    detectedAt: p1.time,
    events: [],
  };
}

function enumerateFlagLike(ctx: DetectorContext, type: PatternType, bullish: boolean, pennant: boolean): DetectedPattern[] {
  const closed = ctx.closed;
  const flagLen = pennant ? 10 : 12;
  const byId = new Map<string, DetectedPattern>();
  for (let flagEnd = flagLen + 8; flagEnd < closed.length; flagEnd += 2) {
    const flagStart = flagEnd - flagLen + 1;
    const item = flagAt(ctx, type, bullish, pennant, closed, 0, flagStart, flagEnd);
    if (!item || item.formation === "INVALIDATED") continue;
    const prior = byId.get(item.id);
    if (!prior || item.quality > prior.quality || item.endTime > prior.endTime) byId.set(item.id, item);
  }
  return [...byId.values()];
}

export function findBullFlag(ctx: DetectorContext) {
  return enumerateFlagLike(ctx, "bull_flag", true, false);
}
export function findBearFlag(ctx: DetectorContext) {
  return enumerateFlagLike(ctx, "bear_flag", false, false);
}
export function findBullPennant(ctx: DetectorContext) {
  return enumerateFlagLike(ctx, "bull_pennant", true, true);
}
export function findBearPennant(ctx: DetectorContext) {
  return enumerateFlagLike(ctx, "bear_pennant", false, true);
}
