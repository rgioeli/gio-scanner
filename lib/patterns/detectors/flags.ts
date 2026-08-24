import { patternName, pivot, weightedMatch } from "../copy";
import { structureId } from "../identity";
import type { Candle } from "@/lib/types";
import type { DetectedPattern, DetectorContext, PatternType, Pivot } from "../types";

function linReg(values: number[]) {
  const n = values.length;
  let sx = 0;
  let sy = 0;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += values[i]!;
    sxy += i * values[i]!;
    sxx += i * i;
  }
  const den = n * sxx - sx * sx || 1;
  const slope = (n * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / n;
  return { slope, intercept, at: (i: number) => intercept + slope * i };
}

function pathEfficiency(bars: Candle[], bullish: boolean) {
  let path = 0;
  for (const bar of bars) path += Math.abs(bar.close - bar.open);
  const net = bars[bars.length - 1]!.close - bars[0]!.open;
  if (path <= 0) return 0;
  return (bullish ? net : -net) / path;
}

function strongCloseShare(bars: Candle[], bullish: boolean) {
  let hits = 0;
  for (const bar of bars) {
    const range = bar.high - bar.low || 1;
    const pos = (bar.close - bar.low) / range;
    if (bullish ? pos >= 0.55 : pos <= 0.45) hits += 1;
  }
  return hits / bars.length;
}

function avgRange(bars: Candle[]) {
  return bars.reduce((sum, bar) => sum + (bar.high - bar.low), 0) / bars.length;
}

function buildFlag(
  ctx: DetectorContext,
  type: PatternType,
  bullish: boolean,
  pennant: boolean,
  poleStart: number,
  poleEnd: number,
  flagStart: number,
  flagEnd: number,
): DetectedPattern | null {
  const { closed, atr: vol, config, symbol, timeframe } = ctx;
  const pole = closed.slice(poleStart, poleEnd + 1);
  const flag = closed.slice(flagStart, flagEnd + 1);
  if (pole.length < 5 || flag.length < 4) return null;

  const poleMove = pole[pole.length - 1]!.close - pole[0]!.open;
  const poleLow = Math.min(...pole.map((c) => c.low));
  const poleHigh = Math.max(...pole.map((c) => c.high));
  const poleHeight = poleHigh - poleLow;
  const impulseOk = (bullish ? poleMove : -poleMove) >= vol * 1.8 && poleHeight >= vol * 2;
  if (!impulseOk) return null;

  const flagHigh = Math.max(...flag.map((c) => c.high));
  const flagLow = Math.min(...flag.map((c) => c.low));
  const tip = bullish ? poleHigh : poleLow;
  const depthFromTip = bullish ? (tip - flagLow) / (poleHeight || 1) : (flagHigh - tip) / (poleHeight || 1);
  const rangeRetrace = (flagHigh - flagLow) / (poleHeight || 1);
  if (depthFromTip > config.flagRetraceMax + 0.08) return null;
  if (rangeRetrace < 0.05 || rangeRetrace > config.flagRetraceMax + 0.06) return null;

  const hi = linReg(flag.map((c) => c.high));
  const lo = linReg(flag.map((c) => c.low));
  const n = flag.length;
  const upperStart = hi.at(0);
  const upperEnd = hi.at(n - 1);
  const lowerStart = lo.at(0);
  const lowerEnd = lo.at(n - 1);
  const startWidth = Math.max(1e-9, upperStart - lowerStart);
  const endWidth = Math.max(1e-9, upperEnd - lowerEnd);
  const midSlope = (hi.slope + lo.slope) / 2;
  if (bullish ? midSlope > poleHeight * 0.12 / n : midSlope < -poleHeight * 0.12 / n) return null;
  const countertrend = bullish ? midSlope <= vol * 0.05 : midSlope >= -vol * 0.05;
  const parallel = Math.abs(hi.slope - lo.slope) <= Math.abs(startWidth) * 0.18 / n + vol * 0.03;
  const converging = endWidth < startWidth * 0.92;
  if (pennant && !converging) return null;
  if (!pennant && !parallel && !converging && !countertrend) return null;

  const contracted = avgRange(flag) <= avgRange(pole) * 1.08;
  const last = flag[n - 1]!;
  if (bullish ? last.close <= flagLow - vol * 0.15 : last.close >= flagHigh + vol * 0.15) return null;

  const confirmPx = bullish ? Math.max(upperEnd, flagHigh * 0.999) : Math.min(lowerEnd, flagLow * 1.001);
  const invalidation = bullish ? Math.min(lowerEnd, flagLow) : Math.max(upperEnd, flagHigh);
  const after = closed.slice(flagEnd + 1);
  const closedBreak = after.some((c) => (bullish ? c.close > confirmPx : c.close < confirmPx));
  const approaching = bullish ? last.high > confirmPx * 0.998 : last.low < confirmPx * 1.002;
  const structurallyValid = impulseOk && countertrend && contracted && (pennant ? converging : parallel || converging);

  let stage = 2;
  if (impulseOk) stage = 3;
  if (countertrend) stage = 4;
  if (rangeRetrace >= config.flagRetraceMin) stage = 5;
  if (contracted && (parallel || converging)) stage = 6;
  if (structurallyValid) stage = 7;

  const breakdown = [
    { name: "Impulse strength", score: Math.min(100, (poleHeight / (vol || 1)) * 22), note: impulseOk ? "Strong pole" : "Weak pole" },
    { name: "Impulse cleanliness", score: Math.min(100, pathEfficiency(pole, bullish) * 100), note: "Close-to-close efficiency" },
    { name: "Retracement depth", score: rangeRetrace >= config.flagRetraceMin && rangeRetrace <= config.flagRetraceMax ? 88 : 45, note: `${(rangeRetrace * 100).toFixed(0)}% of pole` },
    { name: "Countertrend slope", score: countertrend ? 82 : 30, note: countertrend ? "Pause against the pole" : "Drifting with the pole" },
    { name: pennant ? "Contraction" : "Parallel channel", score: pennant ? (converging ? 84 : 40) : parallel ? 84 : converging ? 70 : 40, note: pennant ? "Pennant squeeze" : "Flag channel" },
    { name: "Range contraction", score: contracted ? 80 : 48, note: "Flag bars vs pole bars" },
    { name: "Structure", score: 80, note: "Pause intact" },
  ];
  const quality = weightedMatch(breakdown);
  if (quality < config.minCandidateQuality) return null;

  const formation = structurallyValid ? "VALIDATED" : stage >= 6 ? "NEAR_COMPLETION" : stage >= 4 ? "FORMING" : "CANDIDATE";
  const confirmation = structurallyValid ? (closedBreak ? "CONFIRMED" : approaching ? "APPROACHING" : "AWAITING_CONFIRMATION") : "NONE";
  const target = bullish ? confirmPx + poleHeight : confirmPx - poleHeight;

  const p1 = pivot(pole[0]!.time, bullish ? pole[0]!.low : pole[0]!.high, bullish ? "low" : "high", poleStart, "P");
  const p2 = pivot(pole[pole.length - 1]!.time, tip, bullish ? "high" : "low", poleEnd, "T");
  const flagSpan = Math.max(last.time - flag[0]!.time, 1);
  const barSpan = flagSpan / Math.max(n - 1, 1);
  const extraBars = Math.max(2, Math.round(n * 0.18));
  const tExt = last.time + barSpan * extraBars;
  const iExt = n - 1 + extraBars;
  const channelSlope = pennant ? null : (hi.slope + lo.slope) / 2;
  const mid0 = (upperStart + lowerStart) / 2;
  const half0 = startWidth / 2;
  const uAt = (i: number) => (pennant || channelSlope == null ? hi.at(i) : mid0 + half0 + channelSlope * i);
  const lAt = (i: number) => (pennant || channelSlope == null ? lo.at(i) : mid0 - half0 + channelSlope * i);
  const uExt = uAt(iExt);
  const lExt = lAt(iExt);
  const u1: Pivot = pivot(flag[0]!.time, uAt(0), "high", flagStart, "U1");
  const u2: Pivot = pivot(tExt, uExt, "high", flagEnd, "U2");
  const l1: Pivot = pivot(flag[0]!.time, lAt(0), "low", flagStart, "L1");
  const l2: Pivot = pivot(tExt, lExt, "low", flagEnd, "L2");
  const z1 = tExt + barSpan * extraBars;
  const z2 = z1 + barSpan * extraBars;
  const z3 = z2 + barSpan * extraBars;
  const lift = poleHeight * 0.38;
  const path1 = pivot(tExt, bullish ? uExt : lExt, bullish ? "high" : "low", flagEnd, "Z1");
  const path2 = pivot(z1, bullish ? uExt + lift : lExt - lift, bullish ? "high" : "low", flagEnd, "Z2");
  const path3 = pivot(z2, confirmPx, bullish ? "low" : "high", flagEnd, "Z3");
  const path4 = pivot(z3, target, bullish ? "high" : "low", flagEnd, "Z4");
  const status =
    formation === "CANDIDATE" || formation === "FORMING" || formation === "NEAR_COMPLETION"
      ? "Pattern still developing — not confirmed yet."
      : closedBreak
        ? "Breakout in play"
        : "Breakout pending";

  return {
    id: structureId(type, [p1]),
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
    endTime: last.time,
    pivots: [p1, p2],
    confirmationPrice: confirmPx,
    breakoutPrice: closedBreak ? after.find((c) => (bullish ? c.close > confirmPx : c.close < confirmPx))?.close ?? null : null,
    invalidationPrice: invalidation,
    patternTarget: target,
    patternTargetLow: target * (bullish ? 0.998 : 1.002),
    patternTargetHigh: target * (bullish ? 1.004 : 0.996),
    nearbyResistance: bullish ? confirmPx : null,
    nearbySupport: bullish ? null : confirmPx,
    przLow: null,
    przHigh: null,
    potentialEntryLow: confirmPx,
    potentialEntryHigh: confirmPx,
    explanation: `A ${patternName(type)} is a continuation: a steep flagpole, then a short pause in a ${pennant ? "converging pennant" : "countertrend channel"}. The measured objective is the pole height projected from the breakout of that pause.`,
    whyDetected: [
      `pole of ${pole.length} bars (${(poleHeight / (vol || 1)).toFixed(1)}× ATR)`,
      `${flag.length}-bar ${pennant ? "pennant" : "flag"} retracing ${(rangeRetrace * 100).toFixed(0)}% of the pole`,
      countertrend ? "pause slopes against or across the impulse" : "pause slope is still developing",
    ],
    whatNeedsToHappen: structurallyValid
      ? closedBreak
        ? `${timeframe} close already beyond ${confirmPx.toFixed(4)}.`
        : `A ${timeframe} candle must close ${bullish ? "above" : "below"} ${confirmPx.toFixed(4)} to confirm the continuation.`
      : "Needs a tighter countertrend pause after the pole, then a closed break of the channel.",
    whatWouldInvalidate: [
      `${timeframe} close ${bullish ? "below" : "above"} ${invalidation.toFixed(4)}`,
      "pause retraces more than about 62% of the pole",
    ],
    confirmationRequirement: `Waiting for a ${timeframe} candle close ${bullish ? "above" : "below"} ${confirmPx.toFixed(4)}.`,
    breakdown,
    geometry: {
      lines: [
        { from: p1, to: p2, style: "solid", role: "structure", tone: "structure" },
        { from: u1, to: u2, style: "dashed", role: "structure", tone: "structure" },
        { from: l1, to: l2, style: "dashed", role: "structure", tone: "structure" },
        { from: path1, to: path2, style: "dashed", role: "projection", tone: "projection" },
        { from: path2, to: path3, style: "dashed", role: "projection", tone: "projection" },
        { from: path3, to: path4, style: "dashed", role: "projection", tone: "projection", arrow: true },
        {
          from: pivot(flag[0]!.time, confirmPx, "high", flagStart, "BO"),
          to: pivot(z1, confirmPx, "high", flagEnd, "BO"),
          style: "dashed",
          role: "confirmation",
          tone: "breakout",
          tag: `Breakout pending ${confirmPx.toFixed(2)}`,
        },
        {
          from: pivot(flag[0]!.time, target, bullish ? "high" : "low", flagStart, "TP"),
          to: pivot(z3, target, bullish ? "high" : "low", flagEnd, "TP"),
          style: "dashed",
          role: "target",
          tone: "target",
          tag: `Potential target ${target.toFixed(2)}`,
        },
        {
          from: pivot(flag[0]!.time, invalidation, bullish ? "low" : "high", flagStart, "INV"),
          to: pivot(z1, invalidation, bullish ? "low" : "high", flagEnd, "INV"),
          style: "dashed",
          role: "invalidation",
          tone: "invalidation",
          tag: `Invalidation ${invalidation.toFixed(2)}`,
        },
      ],
      zones: [],
      captions: [{ time: flag[Math.floor(n / 2)]!.time, price: (lAt(Math.floor(n / 2)) + uAt(Math.floor(n / 2))) / 2, text: status }],
    },
    stage,
    stageCount: 7,
    detectedAt: p1.time,
    events: [],
  };
}

function poleScore(pole: Candle[], bullish: boolean, vol: number) {
  const move = pole[pole.length - 1]!.close - pole[0]!.open;
  const height = Math.max(...pole.map((c) => c.high)) - Math.min(...pole.map((c) => c.low));
  const directed = bullish ? move : -move;
  if (directed < vol * 1.8 || height < vol * 2) return 0;
  const eff = pathEfficiency(pole, bullish);
  if (eff < 0.34) return 0;
  if (strongCloseShare(pole, bullish) < 0.32) return 0;
  const last = pole[pole.length - 1]!;
  const poleLow = Math.min(...pole.map((c) => c.low));
  const poleHigh = Math.max(...pole.map((c) => c.high));
  const held = bullish
    ? last.close >= poleLow + (poleHigh - poleLow) * 0.58
    : last.close <= poleHigh - (poleHigh - poleLow) * 0.58;
  if (!held) return 0;
  return directed * (0.45 + eff) * height;
}

function flagWindowEnd(closed: Candle[], poleEnd: number, minFlag: number, maxFlag: number, bullish: boolean, vol: number) {
  const flagStart = poleEnd + 1;
  let end = Math.min(closed.length - 1, flagStart + minFlag - 1);
  const last = Math.min(closed.length - 1, flagStart + maxFlag - 1);
  for (let i = flagStart + minFlag; i <= last; i++) {
    const slice = closed.slice(flagStart, i + 1);
    const hi = linReg(slice.map((c) => c.high));
    const lo = linReg(slice.map((c) => c.low));
    const bar = slice[slice.length - 1]!;
    const idx = slice.length - 1;
    const broke = bullish ? bar.close > hi.at(idx) + vol * 0.25 : bar.close < lo.at(idx) - vol * 0.25;
    if (broke) return Math.max(flagStart + minFlag - 1, i - 1);
    end = i;
  }
  return end;
}

function enumerateFlagLike(ctx: DetectorContext, type: PatternType, bullish: boolean, pennant: boolean): DetectedPattern[] {
  const closed = ctx.closed;
  const vol = ctx.atr;
  const minPole = 5;
  const maxPole = 28;
  const minFlag = 4;
  const maxFlag = Math.min(pennant ? 18 : 24, ctx.config.maxFlagBars || 48);
  const from = Math.max(minPole - 1, closed.length - 96);
  const hits: DetectedPattern[] = [];

  for (let poleEnd = from; poleEnd < closed.length - minFlag; poleEnd++) {
    let best: { start: number; score: number } | null = null;
    for (let len = minPole; len <= maxPole; len++) {
      const start = poleEnd - len + 1;
      if (start < 0) break;
      const pole = closed.slice(start, poleEnd + 1);
      const score = poleScore(pole, bullish, vol);
      if (score <= 0) continue;
      if (!best || score > best.score) best = { start, score };
    }
    if (!best) continue;
    const flagStart = poleEnd + 1;
    const flagEnd = flagWindowEnd(closed, poleEnd, minFlag, maxFlag, bullish, vol);
    if (flagEnd < flagStart + minFlag - 1) continue;
    const item = buildFlag(ctx, type, bullish, pennant, best.start, poleEnd, flagStart, flagEnd);
    if (!item) continue;
    hits.push(item);
  }

  hits.sort((a, b) => b.quality - a.quality || a.startTime - b.startTime || b.endTime - a.endTime);
  const top = hits[0];
  if (!top) return [];
  const band = hits.filter((item) => item.quality >= top.quality - 3);
  band.sort((a, b) => a.startTime - b.startTime || b.endTime - a.endTime);
  return [band[0]!];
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
