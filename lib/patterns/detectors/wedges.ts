import { wedgeRules } from "../config";
import { weightedMatch } from "../copy";
import { anchorFromPivot, channelPolygon, finiteLevel, levelLine, logicalTimestamp, sealGeometry, slopedSpan } from "../drawing";
import { structureId } from "../identity";
import { familyMaxBars } from "../specs";
import type { Candle } from "@/lib/types";
import type { DetectedPattern, DetectorContext, GeometryLine, PatternType, Pivot } from "../types";

function alternate(pivots: Pivot[]): Pivot[] {
  const sorted = [...pivots].sort((a, b) => a.index - b.index);
  const out: Pivot[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (!last) {
      out.push(p);
      continue;
    }
    if (p.kind === last.kind) {
      const better = p.kind === "high" ? p.price > last.price : p.price < last.price;
      if (better) out[out.length - 1] = p;
      continue;
    }
    out.push(p);
  }
  return out;
}

function edgeFit(points: Pivot[]): { slope: number; intercept: number; fitError: number } {
  if (points.length < 2) return { slope: 0, intercept: points[0]?.price ?? 0, fitError: 0 };
  const a = points[0]!;
  const b = points[points.length - 1]!;
  const slope = (b.price - a.price) / Math.max(1, b.index - a.index);
  const intercept = a.price - slope * a.index;
  const fitError = Math.sqrt(points.reduce((s, p) => s + (p.price - (intercept + slope * p.index)) ** 2, 0) / points.length);
  return { slope, intercept, fitError };
}

function widthsAt(upperAt: (i: number) => number, lowerAt: (i: number) => number, start: number, end: number) {
  const span = Math.max(1, end - start);
  const at = (frac: number) => Math.abs(upperAt(start + Math.round(span * frac)) - lowerAt(start + Math.round(span * frac)));
  return {
    widthStart: at(0),
    width25: at(0.25),
    width50: at(0.5),
    width75: at(0.75),
    widthEnd: at(1),
  };
}

function evaluateSequence(
  seq: Pivot[],
  closed: Candle[],
  vol: number,
  rising: boolean,
  lastObservedLimit: number,
  maxApexBars: number,
): { ok: boolean; reason: string; debug: Record<string, string | number>; upper: ReturnType<typeof edgeFit>; lower: ReturnType<typeof edgeFit>; highs: Pivot[]; lows: Pivot[] } | null {
  const highs = seq.filter((p) => p.kind === "high");
  const lows = seq.filter((p) => p.kind === "low");
  if (highs.length < 2 || lows.length < 2) {
    return { ok: false, reason: "Need at least two upper and two lower alternating interactions.", debug: {}, upper: edgeFit(highs), lower: edgeFit(lows), highs, lows };
  }
  const alt = seq.every((p, i) => i === 0 || p.kind !== seq[i - 1]!.kind);
  if (!alt) {
    return { ok: false, reason: "Pivot sequence is not alternating.", debug: { Alternation: "FAIL" }, upper: edgeFit(highs), lower: edgeFit(lows), highs, lows };
  }
  const start = seq[0]!.index;
  const lastObs = Math.min(lastObservedLimit, seq[seq.length - 1]!.index);
  const duration = Math.max(1, lastObs - start);
  const apexHorizon = Math.min(Math.max(48, Math.round(maxApexBars)), Math.max(40, Math.round(duration * 4)));
  const maxGap = seq.slice(1).reduce((m, p, i) => Math.max(m, p.index - seq[i]!.index), 0);
  if (maxGap > Math.max(18, duration * wedgeRules.maxUntouchedFrac)) {
    return { ok: false, reason: `Touch distribution failed — ${maxGap}-bar gap without a supporting interaction.`, debug: { Alternation: "PASS", "Maximum untouched gap": maxGap }, upper: edgeFit(highs), lower: edgeFit(lows), highs, lows };
  }
  const mid = start + duration / 2;
  const hasMid = seq.some((p) => Math.abs(p.index - mid) <= duration * 0.28);
  if (!hasMid && seq.length <= 4) {
    return { ok: false, reason: "Touches clustered at the ends with an empty mid-structure.", debug: { Alternation: "PASS", "Maximum untouched gap": maxGap }, upper: edgeFit(highs), lower: edgeFit(lows), highs, lows };
  }

  const upper = edgeFit(highs);
  const lower = edgeFit(lows);
  const upperAt = (i: number) => upper.intercept + upper.slope * i;
  const lowerAt = (i: number) => lower.intercept + lower.slope * i;
  const w = widthsAt(upperAt, lowerAt, start, lastObs);
  const debug: Record<string, string | number> = {
    Alternation: "PASS",
    "Upper slope": upper.slope,
    "Lower slope": lower.slope,
    "Maximum untouched gap": maxGap,
    widthStart: w.widthStart,
    width25: w.width25,
    width50: w.width50,
    width75: w.width75,
    widthEnd: w.widthEnd,
  };

  if (rising) {
    if (!(upper.slope > 0 && lower.slope > 0)) return { ok: false, reason: "Rising wedge requires both boundaries to rise.", debug, upper, lower, highs, lows };
    if (!(lower.slope > upper.slope)) return { ok: false, reason: "Rising wedge lower slope must be steeper than upper.", debug, upper, lower, highs, lows };
    const highProg = highs.slice(1).filter((p, i) => p.price + vol * 0.35 < highs[i]!.price).length;
    const lowProg = lows.slice(1).filter((p, i) => p.price + vol * 0.35 < lows[i]!.price).length;
    if (highProg > 1 || lowProg > 1) return { ok: false, reason: "Upper/lower pivots are not monotonically progressing upward.", debug, upper, lower, highs, lows };
  } else {
    if (!(upper.slope < 0 && lower.slope < 0)) return { ok: false, reason: "Falling wedge requires both boundaries to fall.", debug, upper, lower, highs, lows };
    if (!(upper.slope < lower.slope)) return { ok: false, reason: "Falling wedge upper slope must be steeper down.", debug, upper, lower, highs, lows };
    const highProg = highs.slice(1).filter((p, i) => p.price - vol * 0.35 > highs[i]!.price).length;
    const lowProg = lows.slice(1).filter((p, i) => p.price - vol * 0.35 > lows[i]!.price).length;
    if (highProg > 1 || lowProg > 1) return { ok: false, reason: "Upper/lower pivots are not monotonically progressing downward.", debug, upper, lower, highs, lows };
  }

  if (w.widthEnd >= w.widthStart * wedgeRules.minWidthShrink) {
    return { ok: false, reason: "Range contraction is not material from start to end.", debug, upper, lower, highs, lows };
  }
  if (w.width50 > w.widthStart * wedgeRules.maxExpandMid || w.width25 > w.widthStart * 1.12) {
    return { ok: false, reason: "Width expands through most of the formation before a late squeeze.", debug, upper, lower, highs, lows };
  }
  const path = [w.widthStart, w.width25, w.width50, w.width75, w.widthEnd];
  const contracting = path.slice(1).filter((x, i) => x <= path[i]! * 1.04).length;
  if (contracting < wedgeRules.minContractingSegments) {
    return { ok: false, reason: "Contraction path is not reasonably consistent.", debug, upper, lower, highs, lows };
  }

  const span = duration;
  const slopeDiff = Math.abs(upper.slope - lower.slope);
  const convergenceAtr = (slopeDiff * span) / Math.max(vol, 1e-9);
  debug["Slope difference"] = slopeDiff;
  debug["Convergence ATR"] = convergenceAtr;
  if (convergenceAtr < wedgeRules.minConvergenceAtr) {
    return { ok: false, reason: "Slope difference is a channel/trend, not material wedge convergence.", debug, upper, lower, highs, lows };
  }
  const meanSlope = (upper.slope + lower.slope) / 2;
  const channelErr =
    (highs.reduce((s, p) => s + Math.abs(p.price - (upper.intercept + meanSlope * p.index)), 0) +
      lows.reduce((s, p) => s + Math.abs(p.price - (lower.intercept + meanSlope * p.index)), 0)) /
    (highs.length + lows.length);
  const wedgeErr = (upper.fitError + lower.fitError) / 2;
  const advantage = (channelErr - wedgeErr) / Math.max(vol, 1e-9);
  debug["Channel-model fit"] = channelErr;
  debug["Wedge-model fit"] = wedgeErr;
  debug["Convergence advantage"] = advantage;
  if (advantage < 0.08 && convergenceAtr < wedgeRules.minConvergenceAtr * 1.6) {
    return { ok: false, reason: "Channel model fits as well as the wedge; prefer NO_PATTERN / trend.", debug, upper, lower, highs, lows };
  }

  const denom = upper.slope - lower.slope;
  const apexIndex = Math.abs(denom) < 1e-12 ? lastObs + 999 : (lower.intercept - upper.intercept) / denom;
  const apexPrice = upperAt(apexIndex);
  const barsAhead = apexIndex - lastObs;
  debug.apexIndex = apexIndex;
  debug["Apex bars ahead"] = barsAhead;
  debug.apexPrice = apexPrice;
  if (!(apexIndex > lastObs + 1.5)) {
    return { ok: false, reason: "Apex is already behind or at the current structure.", debug, upper, lower, highs, lows };
  }
  if (seq.length < 6 && barsAhead < 3) {
    return { ok: false, reason: "Apex is effectively at the current candle while the wedge is immature.", debug, upper, lower, highs, lows };
  }
  if (barsAhead > apexHorizon) {
    return { ok: false, reason: `Apex is unrealistically far (${barsAhead.toFixed(0)} bars).`, debug, upper, lower, highs, lows };
  }

  const tol = vol * wedgeRules.touchTolAtr;
  let closeHits = 0;
  let wickHits = 0;
  for (let i = start; i <= lastObs; i++) {
    const c = closed[i];
    if (!c) continue;
    const u = upperAt(i);
    const l = lowerAt(i);
    const hi = Math.max(u, l);
    const lo = Math.min(u, l);
    if (c.close > hi + tol || c.close < lo - tol) closeHits += 1;
    if (c.high > hi + tol || c.low < lo - tol) wickHits += 1;
  }
  debug["Boundary violations wick"] = wickHits;
  debug["Boundary violations close"] = closeHits;
  if (closeHits > wedgeRules.maxCloseViolations || closeHits / duration > 0.12) {
    return { ok: false, reason: `Major closes outside the supposed wedge (${closeHits}).`, debug, upper, lower, highs, lows };
  }

  debug.Eligibility = "PASS";
  debug["Boundary touches"] = seq.length;
  return { ok: true, reason: "PASS", debug, upper, lower, highs, lows };
}

function buildWedge(ctx: DetectorContext, type: PatternType, rising: boolean): DetectedPattern | null {
  const { closed, symbol, timeframe, config, atr: vol } = ctx;
  if (closed.length < 20) return null;
  const maxBars = Math.max(familyMaxBars(type, timeframe), ctx.windowBars ?? 0);
  const from = Math.max(0, closed.length - 1 - maxBars);
  const swings = alternate(ctx.pivots.filter((p) => p.index >= from));
  if (swings.length < wedgeRules.minPivots) return null;
  const maxApexBars = Math.max(48, Math.round(maxBars * 2.2));
  const lastIdx = closed.length - 1;
  let best: {
    seq: Pivot[];
    eval: NonNullable<ReturnType<typeof evaluateSequence>>;
    start: number;
  } | null = null;

  for (let n = Math.min(8, swings.length); n >= wedgeRules.minPivots; n--) {
    for (let i = swings.length - n; i >= 0; i--) {
      const seq = swings.slice(i, i + n);
      const start = seq[0]!.index;
      const latest = seq[seq.length - 1]!.index;
      if (lastIdx - latest > Math.max(10, Math.round(maxBars * 0.35))) continue;
      if (start < lastIdx - Math.min(maxBars, ctx.windowBars ?? maxBars)) continue;
      const evaluated = evaluateSequence(seq, closed, vol || 1, rising, lastIdx, maxApexBars);
      if (!evaluated?.ok) continue;
      const better =
        !best ||
        seq.length > best.seq.length ||
        (seq.length === best.seq.length && start > best.start);
      if (better) best = { seq, eval: evaluated, start };
    }
  }
  if (!best) return null;

  const { seq, eval: geo } = best;
  const highs = geo.highs;
  const lows = geo.lows;
  const p1 = { ...highs[0]!, label: "U1" };
  const p2a = { ...highs[highs.length - 1]!, label: "U2" };
  const p3 = { ...lows[0]!, label: "L1" };
  const p4a = { ...lows[lows.length - 1]!, label: "L2" };
  const labeled = seq.map((p, idx) => {
    const n = seq.slice(0, idx + 1).filter((x) => x.kind === p.kind).length;
    return { ...p, label: p.kind === "high" ? `U${n}` : `L${n}` };
  });
  const last = closed[closed.length - 1]!;
  const patternStartIndex = seq[0]!.index;
  const lastStructureIndex = seq[seq.length - 1]!.index;
  const lastObservedPatternIndex = lastStructureIndex;
  const patternStartTime = closed[patternStartIndex]?.time ?? seq[0]!.time;
  const lastObservedPatternTime = closed[lastObservedPatternIndex]?.time ?? seq[seq.length - 1]!.time;
  const upperAt = (index: number) => geo.upper.intercept + geo.upper.slope * index;
  const lowerAt = (index: number) => geo.lower.intercept + geo.lower.slope * index;
  const bothExist = Math.max(p1.index, p3.index);
  const widthAtStart = Math.abs(upperAt(bothExist) - lowerAt(bothExist));
  if (widthAtStart < (vol || 1) * 0.7) return null;

  const bearish = rising;
  const buffer = (vol || 1) * 0.05;
  let closedBreak = false;
  for (let i = lastStructureIndex; i < closed.length; i++) {
    const bar = closed[i]!;
    if (bearish ? bar.close < lowerAt(i) - buffer : bar.close > upperAt(i) + buffer) {
      closedBreak = true;
      break;
    }
  }
  const breakLevel = bearish ? lowerAt(lastObservedPatternIndex) : upperAt(lastObservedPatternIndex);
  const formation = closedBreak ? "VALIDATED" : seq.length >= 6 ? "NEAR_COMPLETION" : seq.length >= 5 ? "FORMING" : "CANDIDATE";
  const wStart = Number(geo.debug.widthStart);
  const wEnd = Number(geo.debug.widthEnd);
  const contraction = wStart > 0 ? wEnd / wStart : 1;
  const conv = Number(geo.debug["Convergence ATR"]) || 0;
  const qualityRaw = weightedMatch([
    { name: "Boundary fit", score: Math.max(40, 92 - geo.upper.fitError * 40 - geo.lower.fitError * 40), note: "linreg ATR residuals" },
    { name: "Interactions", score: Math.min(100, 40 + seq.length * 10), note: `${seq.length} alternating pivots` },
    { name: "Contraction", score: Math.round((1 - contraction) * 110), note: `${((1 - contraction) * 100).toFixed(0)}%` },
    { name: "Convergence", score: Math.min(100, conv * 90), note: `${conv.toFixed(2)} ATR over structure` },
    { name: "Distribution", score: Math.max(40, 100 - Number(geo.debug["Maximum untouched gap"]) * 2), note: `max gap ${geo.debug["Maximum untouched gap"]}` },
    { name: "Apex", score: Math.min(90, 50 + Number(geo.debug["Apex bars ahead"])), note: `${Number(geo.debug["Apex bars ahead"]).toFixed(1)} bars ahead` },
    { name: "Boundary respect", score: Math.max(30, 90 - Number(geo.debug["Boundary violations close"]) * 18), note: `closes ${geo.debug["Boundary violations close"]}` },
  ]);
  const quality =
    seq.length <= 4
      ? Math.min(wedgeRules.fourTouchQualityCap, Math.max(55, Math.round(qualityRaw * 0.7)))
      : qualityRaw;
  if (quality < config.minCandidateQuality && seq.length > 4) return null;

  const target = bearish ? breakLevel - widthAtStart : breakLevel + widthAtStart;
  const dir = bearish ? "bearish" : "bullish";
  const apexIndex = Math.round(Number(geo.debug.apexIndex));
  const apexOffset = Math.max(4, Math.round(Number(geo.debug["Apex bars ahead"])));
  const maxRemain = Math.max(6, Math.round(familyMaxBars(type, timeframe) * 0.45));
  const projectionEndIndex = closedBreak
    ? lastObservedPatternIndex
    : Math.min(Number.isFinite(apexIndex) ? apexIndex : lastObservedPatternIndex + apexOffset, lastObservedPatternIndex + Math.min(apexOffset, maxRemain));
  const timeAt = (i: number) => logicalTimestamp(closed, i);
  const projectionEndTime = timeAt(projectionEndIndex);
  const fillStart = bothExist;
  const actualFill = channelPolygon(fillStart, lastObservedPatternIndex, upperAt, lowerAt, timeAt);
  const projectedFill =
    !closedBreak && projectionEndIndex > lastObservedPatternIndex
      ? channelPolygon(lastObservedPatternIndex, projectionEndIndex, upperAt, lowerAt, timeAt)
      : [];
  const lines: GeometryLine[] = [
    slopedSpan(p1.index, Math.max(p2a.index, lastObservedPatternIndex), upperAt, timeAt, "high", {
      style: "solid",
      role: "structure",
      tone: "structure",
      fromLabel: "U1",
      toLabel: "U2",
      slopePricePerBar: geo.upper.slope,
      slopeAtrPerBar: geo.upper.slope / (vol || 1),
      tag: "wedge-upper",
    }),
    slopedSpan(p3.index, Math.max(p4a.index, lastObservedPatternIndex), lowerAt, timeAt, "low", {
      style: "solid",
      role: "structure",
      tone: "structure",
      fromLabel: "L1",
      toLabel: "L2",
      slopePricePerBar: geo.lower.slope,
      slopeAtrPerBar: geo.lower.slope / (vol || 1),
      tag: "wedge-lower",
    }),
  ];
  if (!closedBreak && projectionEndIndex > lastObservedPatternIndex) {
    lines.push(
      slopedSpan(lastObservedPatternIndex, projectionEndIndex, upperAt, timeAt, "high", {
        style: "dashed",
        role: "projection",
        tone: "projection",
        tag: "wedge-upper-projected",
      }),
      slopedSpan(lastObservedPatternIndex, projectionEndIndex, lowerAt, timeAt, "low", {
        style: "dashed",
        role: "projection",
        tone: "projection",
        tag: "wedge-lower-projected",
      }),
    );
  }
  const inv = dir === "bullish" ? Math.min(...lows.map((p) => p.price)) : Math.max(...highs.map((p) => p.price));
  const helperFrom = Math.max(fillStart, lastObservedPatternIndex - 1);
  const confirmGeo = finiteLevel("confirmation", breakLevel, "close beyond the opposing owned wedge boundary", helperFrom, Math.min(projectionEndIndex, lastObservedPatternIndex + 3), timeAt);
  const invGeo = finiteLevel("invalidation", inv, "structural extreme of the opposing side", helperFrom, lastObservedPatternIndex, timeAt);
  const tgtGeo = finiteLevel("target", target, "wedge height at first bar both boundaries exist", lastObservedPatternIndex, Math.min(projectionEndIndex, lastObservedPatternIndex + 12), timeAt);
  if (closedBreak) {
    lines.push(
      levelLine(invGeo, bearish ? "high" : "low", "invalidation", `Structural invalidation ${inv.toFixed(4)}`),
      levelLine(tgtGeo, bearish ? "low" : "high", "target", `Theoretical pattern target ${target.toFixed(4)}`),
    );
  }

  const seqNote = labeled.map((p) => `${p.label} ${p.index}/${p.price}`).join(" → ");
  const debugRows = Object.entries(geo.debug).map(([name, note]) => ({
    name,
    score: name === "Eligibility" ? 100 : 70,
    note: String(note),
  }));

  if (process.env.PPAI_DEBUG === "1") {
    console.debug("[ppai-wedge]", type, { seq: seqNote, ...geo.debug, reason: geo.reason });
  }

  return {
    id: structureId(type, labeled),
    symbol,
    timeframe,
    type,
    category: "reversal",
    direction: dir,
    formation,
    confirmation: closedBreak ? "CONFIRMED" : formation === "CANDIDATE" ? "NONE" : "AWAITING_CONFIRMATION",
    quality,
    formationProgress: closedBreak ? 100 : seq.length >= 6 ? 78 : seq.length >= 5 ? 64 : 48,
    startTime: patternStartTime,
    endTime: lastObservedPatternTime,
    patternStartIndex,
    patternStartTime,
    lastObservedPatternIndex,
    lastObservedPatternTime,
    projectionEndIndex,
    projectionEndTime,
    targetMethodology: "Wedge height at first bar both boundaries exist, projected from breakdown/breakout of the opposite boundary. Not a flagpole measured move.",
    pivots: labeled,
    confirmationPrice: breakLevel,
    breakoutPrice: closedBreak ? last.close : null,
    invalidationPrice: inv,
    patternTarget: target,
    patternTargetLow: target * 0.997,
    patternTargetHigh: target * 1.003,
    nearbyResistance: dir === "bullish" ? Math.max(...highs.map((p) => p.price)) : null,
    nearbySupport: dir === "bearish" ? Math.min(...lows.map((p) => p.price)) : null,
    przLow: null,
    przHigh: null,
    potentialEntryLow: breakLevel,
    potentialEntryHigh: breakLevel,
    explanation: `${type.replace(/_/g, " ")} owned by alternating ${seqNote}. Geometry is finite from the first oscillation pivot.`,
    whyDetected: [
      `Pivot sequence: ${seqNote}`,
      `Alternation: ${geo.debug.Alternation}`,
      `Convergence ${conv.toFixed(2)} ATR · apex ${Number(geo.debug["Apex bars ahead"]).toFixed(1)} bars ahead`,
      `Owned ${patternStartIndex}→${lastObservedPatternIndex}`,
    ],
    whatNeedsToHappen: `Needs a ${timeframe} close beyond ${breakLevel.toFixed(4)}.`,
    whatWouldInvalidate: ["Close through the opposite boundary", "Boundaries stop converging", "Major closes outside the wedge"],
    confirmationRequirement: `Waiting for a ${timeframe} close beyond ${breakLevel.toFixed(4)}.`,
    breakdown: [{ name: "Eligibility", score: 100, note: "PASS" }, { name: "Pivot sequence", score: 80, note: seqNote }, ...debugRows],
    geometry: sealGeometry({
      drawingComplete: seq.length >= 4 && highs.length >= 2 && lows.length >= 2,
      patternStartIndex,
      latestObservedIndex: lastObservedPatternIndex,
      projectionEndIndex,
      apexIndex: Number.isFinite(apexIndex) ? apexIndex : undefined,
      anchors: labeled.map((p) => anchorFromPivot(p, p.label ?? (p.kind === "high" ? "U" : "L"))),
      lines,
      actualFillPolygon: actualFill,
      projectedFillPolygon: projectedFill,
      zones: [],
      confirmationGeometry: confirmGeo,
      invalidationGeometry: invGeo,
      targetGeometry: tgtGeo,
    }),
    stage: closedBreak ? 7 : seq.length >= 5 ? 5 : 3,
    stageCount: 7,
    detectedAt: patternStartTime,
    events: [],
  };
}

export function findRisingWedge(ctx: DetectorContext) {
  const item = buildWedge(ctx, "rising_wedge", true);
  return item ? [item] : [];
}

export function findFallingWedge(ctx: DetectorContext) {
  const item = buildWedge(ctx, "falling_wedge", false);
  return item ? [item] : [];
}
