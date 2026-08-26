import { patternName, weightedMatch } from "../copy";
import {
  anchorFromPivot,
  channelContainment,
  channelPolygon,
  distinctPivots,
  earliestHonestStart,
  finiteLevel,
  levelLine,
  logicalTimestamp,
  continuationRail,
  trailingRail,
  extremeBoundaryPair,
  sealGeometry,
  slopedSpan,
  slopingLevelLine,
} from "../drawing";
import { structureId } from "../identity";
import { snapPivot } from "../snap";
import type { Candle } from "@/lib/types";
import type { DetectedPattern, DetectorContext, GeometryLine, PatternType, Pivot } from "../types";

export const PRODUCTION_FLAG_DETECTORS = ["findBullFlag", "findBearFlag"] as const;

function pathEfficiency(bars: Candle[], bullish: boolean) {
  let path = 0;
  for (const bar of bars) path += Math.abs(bar.close - bar.open);
  const net = bars[bars.length - 1]!.close - bars[0]!.open;
  if (path <= 0) return 0;
  return (bullish ? net : -net) / path;
}

type Impulse = {
  start: Pivot;
  end: Pivot;
  bars: number;
  magnitude: number;
  magnitudeAtr: number;
  efficiency: number;
};

function localExtreme(closed: Candle[], index: number, kind: "high" | "low", strength = 2): boolean {
  const bar = closed[index];
  if (!bar) return false;
  for (let j = 1; j <= strength; j++) {
    const left = closed[index - j];
    const right = closed[index + j];
    if (kind === "high") {
      if (left && left.high > bar.high) return false;
      if (right && right.high > bar.high) return false;
    } else {
      if (left && left.low < bar.low) return false;
      if (right && right.low < bar.low) return false;
    }
  }
  return true;
}

function findImpulses(ctx: DetectorContext, bullish: boolean): Impulse[] {
  const closed = ctx.closed;
  const vol = ctx.atr || 1;
  const look = Math.max(ctx.windowBars ?? 96, 48);
  const from = Math.max(2, closed.length - look);
  const maxImpulse = 35;
  const minEff = 0.28;
  const minAtr = 2.5;
  const out: Impulse[] = [];
  const seen = new Set<string>();
  for (let end = from + 4; end < closed.length - 2; end++) {
    if (bullish && !localExtreme(closed, end, "high", 1)) continue;
    if (!bullish && !localExtreme(closed, end, "low", 1)) continue;
    let origin = end - 4;
    const lo = Math.max(0, end - maxImpulse);
    for (let i = end - 5; i >= lo; i--) {
      const bar = closed[i]!;
      const mag = bullish ? closed[end]!.high - closed[i]!.low : closed[i]!.high - closed[end]!.low;
      const body = Math.abs(bar.close - bar.open);
      const stillExpanding = mag > (bullish ? closed[end]!.high - closed[origin]!.low : closed[origin]!.high - closed[end]!.low) + vol * 0.08;
      if (body < vol * 0.12 && mag >= vol * minAtr) break;
      if (!stillExpanding && mag >= vol * minAtr) break;
      if (pathEfficiency(closed.slice(i, end + 1), bullish) < minEff) break;
      origin = i;
    }
    if (origin === end) continue;
    const start = snapPivot(closed, origin, bullish ? "low" : "high", "impulseStart");
    const stop = snapPivot(closed, end, bullish ? "high" : "low", "impulseEnd");
    const key = `${start.index}:${stop.index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bars = stop.index - start.index;
    if (bars < 4 || bars > maxImpulse) continue;
    const slice = closed.slice(start.index, stop.index + 1);
    const magnitude = Math.abs(stop.price - start.price);
    const directed = bullish ? stop.price - start.price : start.price - stop.price;
    if (directed < vol * minAtr || magnitude < vol * 2.2) continue;
    const efficiency = pathEfficiency(slice, bullish);
    if (efficiency < minEff) continue;
    out.push({ start, end: stop, bars, magnitude, magnitudeAtr: magnitude / vol, efficiency });
  }
  return out;
}

function firstClosedBreak(
  closed: Candle[],
  fromIndex: number,
  bullish: boolean,
  levelAt: (index: number) => number,
): Candle | null {
  for (let i = Math.max(0, fromIndex); i < closed.length; i++) {
    const bar = closed[i]!;
    const level = levelAt(i);
    if (bullish ? bar.close > level : bar.close < level) return bar;
  }
  return null;
}

function displayPrice(price: number) {
  const digits = price < 10 ? 4 : 2;
  return price.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function envelopePivots(closed: Candle[], from: number, to: number, kind: "high" | "low", exclude: number[] = []): Pivot[] {
  const span = to - from + 1;
  if (span < 6) return [];
  const third = Math.max(2, Math.floor(span / 3));
  const windows: Array<[number, number]> = [
    [from, from + third],
    [Math.max(from + third, to - third), to],
  ];
  const skip = new Set(exclude);
  const out: Pivot[] = [];
  for (const [a, b] of windows) {
    let best: number | null = null;
    for (let i = a; i <= b; i++) {
      if (skip.has(i)) continue;
      const bar = closed[i];
      if (!bar) continue;
      if (best == null) {
        best = i;
        continue;
      }
      const cur = closed[best]!;
      if (kind === "high" ? bar.high >= cur.high : bar.low <= cur.low) best = i;
    }
    if (best != null) out.push(snapPivot(closed, best, kind, kind === "high" ? "U" : "L"));
  }
  return out;
}

function retraceScore(depth: number) {
  if (depth >= 0.2 && depth <= 0.45) return 90;
  if (depth >= 0.15 && depth <= 0.55) return 74;
  if (depth > 0.55 && depth <= 0.65) return 52;
  return 20;
}

function buildContinuation(
  ctx: DetectorContext,
  type: PatternType,
  bullish: boolean,
  pennant: boolean,
  impulse: Impulse,
): DetectedPattern | null {
  const { closed, atr: vol, symbol, timeframe, config } = ctx;
  const flagStart = impulse.end.index + 1;
  if (flagStart >= closed.length - 1) return null;
  const maxFlag = Math.min(pennant ? 18 : config.maxFlagBars || 48, Math.max(8, Math.round(impulse.bars * 1.35)));
  let flagEnd = Math.min(closed.length - 1, flagStart + maxFlag - 1);
  for (let i = flagStart; i <= flagEnd; i++) {
    const bar = closed[i]!;
    if (bullish ? bar.close > impulse.end.price : bar.close < impulse.end.price) {
      flagEnd = Math.max(flagStart + 2, i - 1);
      break;
    }
  }
  const flag = closed.slice(flagStart, flagEnd + 1);
  if (flag.length < 3) return null;
  const durationRatio = flag.length / impulse.bars;
  if (durationRatio < 0.12) return null;
  if (durationRatio > 1.8 && !pennant) return null;

  const tip = impulse.end.price;
  const poleHeight = impulse.magnitude;
  const flagHigh = Math.max(...flag.map((c) => c.high));
  const flagLow = Math.min(...flag.map((c) => c.low));
  const depthFromTip = bullish ? (tip - flagLow) / poleHeight : (flagHigh - tip) / poleHeight;
  if (depthFromTip > config.flagRetraceMax) return null;
  if (depthFromTip < 0.05) return null;

  const minSep = config.minAnchorSeparationBars ?? 3;
  const pivotLimit = Math.min(flagEnd, Math.max(flagStart, closed.length - 3));
  const fromPivots = ctx.pivots.filter((p) => p.index >= flagStart && p.index <= pivotLimit);
  const local: Pivot[] = [];
  for (let i = flagStart; i <= pivotLimit; i++) {
    if (localExtreme(closed, i, "high", 2)) local.push(snapPivot(closed, i, "high", "U"));
    if (localExtreme(closed, i, "low", 2)) local.push(snapPivot(closed, i, "low", "L"));
  }
  const snapped = [...fromPivots, ...local].map((p) => snapPivot(closed, p.index, p.kind, p.kind === "high" ? "U" : "L"));
  let highs = distinctPivots(
    [...snapped.filter((p) => p.kind === "high"), ...envelopePivots(closed, flagStart, pivotLimit, "high")],
    minSep,
  );
  let lows = distinctPivots(
    [...snapped.filter((p) => p.kind === "low"), ...envelopePivots(closed, flagStart, pivotLimit, "low")],
    minSep,
  );
  const upperReady = highs.length >= 1;
  const lowerReady = lows.length >= 2 && lows[0]!.index !== lows[lows.length - 1]!.index;
  const bothReady = upperReady && lowerReady;
  const correctionBegun = flag.length >= 3 && depthFromTip >= 0.05;
  const possible = correctionBegun && (highs.length + lows.length >= 1 || flag.length >= Math.max(6, Math.round(impulse.bars * 0.22)));

  if (!possible) return null;
  if (pennant && !bothReady) return null;

  const pStart = snapPivot(closed, impulse.start.index, impulse.start.kind, "IMPULSE_START");
  const pEnd = snapPivot(closed, impulse.end.index, impulse.end.kind, "IMPULSE_END");
  const fitRails = (hs: Pivot[], ls: Pivot[]) => {
    const upper = pennant
      ? (hs.length >= 2 ? extremeBoundaryPair(hs, minSep) : null)
      : bullish
        ? continuationRail(pEnd, hs, minSep, "down", vol * 0.35)
        : trailingRail(hs, minSep, "lowest", "up");
    const lower = pennant
      ? (ls.length >= 2 ? extremeBoundaryPair(ls, minSep, upper ? [upper.a.index, upper.b.index] : []) ?? extremeBoundaryPair(ls, minSep) : null)
      : bullish
        ? trailingRail(ls, minSep, "highest", "down")
        : continuationRail(pEnd, ls, minSep, "up", vol * 0.35);
    return { upper, lower };
  };
  let { upper: upperBound, lower: lowerBound } = fitRails(highs, lows);
  let u1 = upperBound?.a;
  let u2 = upperBound?.b;
  let l1 = lowerBound?.a;
  let l2 = lowerBound?.b;
  let distinctUpper = Boolean(u1 && u2 && u1.index !== u2.index && u2.index - u1.index >= minSep);
  let distinctLower = Boolean(l1 && l2 && l1.index !== l2.index && l2.index - l1.index >= minSep);
  let boundariesReady = distinctUpper && distinctLower && Boolean(upperBound && lowerBound);
  if (boundariesReady && upperBound && lowerBound) {
    for (let i = Math.max(u2!.index, l2!.index, flagStart + 3); i <= flagEnd; i++) {
      const bar = closed[i]!;
      const beyond = bullish ? bar.close > upperBound.at(i) : bar.close < lowerBound.at(i);
      if (beyond) {
        flagEnd = Math.max(flagStart + 2, i - 1);
        break;
      }
    }
    highs = distinctPivots(highs.filter((p) => p.index <= flagEnd), minSep);
    lows = distinctPivots(lows.filter((p) => p.index <= flagEnd), minSep);
    ({ upper: upperBound, lower: lowerBound } = fitRails(highs, lows));
    u1 = upperBound?.a;
    u2 = upperBound?.b;
    l1 = lowerBound?.a;
    l2 = lowerBound?.b;
    distinctUpper = Boolean(u1 && u2 && u1.index !== u2.index && u2.index - u1.index >= minSep);
    distinctLower = Boolean(l1 && l2 && l1.index !== l2.index && l2.index - l1.index >= minSep);
    boundariesReady = distinctUpper && distinctLower && Boolean(upperBound && lowerBound);
  }
  const upperSlope = upperBound?.slope ?? 0;
  const lowerSlope = lowerBound?.slope ?? 0;
  const expanding = boundariesReady && Math.abs(u2!.price - l2!.price) > Math.abs(u1!.price - l1!.price) * 1.18;
  const withImpulse = bullish ? upperSlope <= vol * 0.08 && lowerSlope <= vol * 0.12 : upperSlope >= -vol * 0.12 && lowerSlope >= -vol * 0.08;
  const channelOk = boundariesReady && !expanding && (pennant || withImpulse);
  const converging = boundariesReady && Math.abs(u2!.price - l2!.price) < Math.abs(u1!.price - l1!.price) * 0.92;
  if (pennant && !converging) return null;

  const patternStartIndex = pStart.index;
  const lastClosedIdx = closed.length - 1;
  let lastObservedPatternIndex = Math.min(flagEnd, lastClosedIdx);
  if (channelOk && upperBound && lowerBound) {
    const floor = Math.max(u2!.index, l2!.index, flagStart + 2);
    let lastOk = floor;
    for (let i = floor; i <= lastObservedPatternIndex; i++) {
      const bar = closed[i];
      if (!bar) break;
      const u = upperBound.at(i);
      const l = lowerBound.at(i);
      const hi = Math.max(u, l);
      const lo = Math.min(u, l);
      if (bar.close <= hi + vol * 0.22 && bar.close >= lo - vol * 0.22) lastOk = i;
      else break;
    }
    lastObservedPatternIndex = lastOk;
  }
  const timeAt = (i: number) => logicalTimestamp(closed, i);
  const upperAt = (i: number) => upperBound!.at(i);
  const lowerAt = (i: number) => lowerBound!.at(i);
  const lastMarket = closed[closed.length - 1]!;
  const structureValidated = channelOk && depthFromTip >= config.flagRetraceMin && depthFromTip <= config.flagRetraceMax;
  const confirmPx = boundariesReady
    ? bullish
      ? upperAt(lastObservedPatternIndex)
      : lowerAt(lastObservedPatternIndex)
    : bullish
      ? flagHigh
      : flagLow;
  const invalidation = bullish
    ? (lowerBound ? Math.min(...lows.map((p) => p.price)) - vol * 0.15 : flagLow)
    : upperBound
      ? Math.max(...highs.map((p) => p.price)) + vol * 0.15
      : flagHigh;
  const breakBar = firstClosedBreak(closed, lastObservedPatternIndex + 1, bullish, (i) =>
    channelOk ? (bullish ? upperAt(i) : lowerAt(i)) : bullish ? flagHigh : flagLow,
  );
  const closedBreak = Boolean(breakBar);
  let formation: DetectedPattern["formation"] = structureValidated ? "VALIDATED" : channelOk ? "FORMING" : "CANDIDATE";
  let confirmation: DetectedPattern["confirmation"] = structureValidated ? "AWAITING_CONFIRMATION" : "NONE";
  if (closedBreak && channelOk) {
    formation = "VALIDATED";
    confirmation = "CONFIRMED";
  }
  const last = closed[lastObservedPatternIndex]!;

  const correctionStartIndex = flagStart;
  const remainingLife = Math.max(0, maxFlag - flag.length);
  const canProject = confirmation !== "CONFIRMED" && Boolean((upperBound && u1 && u2) || (lowerBound && l1 && l2));
  let projectionEndIndex = lastObservedPatternIndex;
  if (canProject) {
    const ahead = Math.max(16, Math.round(flag.length * 0.55), Math.round(impulse.bars * 0.4), remainingLife || 0);
    if (pennant && upperBound && lowerBound) {
      const gap = upperAt(lastObservedPatternIndex) - lowerAt(lastObservedPatternIndex);
      const slopeDiff = upperSlope - lowerSlope;
      if (Math.abs(slopeDiff) > 1e-12) {
        const apexOff = Math.max(16, Math.round(Math.abs(gap / slopeDiff)));
        projectionEndIndex = lastObservedPatternIndex + Math.min(apexOff, Math.max(ahead, 16));
      } else {
        projectionEndIndex = lastObservedPatternIndex + ahead;
      }
    } else {
      projectionEndIndex = lastObservedPatternIndex + ahead;
    }
  }
  const continuationStage =
    confirmation === "CONFIRMED" ? "CONFIRMED" :
    structureValidated ? (bullish ? "BULL_FLAG_VALIDATED" : "BEAR_FLAG_VALIDATED") :
    channelOk ? (bullish ? "BULL_FLAG_FORMING" : "BEAR_FLAG_FORMING") :
    boundariesReady ? (bullish ? "POSSIBLE_BULL_FLAG" : "POSSIBLE_BEAR_FLAG") :
    (bullish ? "POST_IMPULSE_PULLBACK" : "POST_IMPULSE_BOUNCE");

  const firstAnchor = boundariesReady
    ? Math.min(
        ...[u1, u2, l1, l2]
          .filter((p): p is NonNullable<typeof u1> => Boolean(p) && p!.index >= correctionStartIndex)
          .map((p) => p!.index),
        lastObservedPatternIndex,
      )
    : lastObservedPatternIndex;
  const contained = boundariesReady
    ? channelContainment(closed, correctionStartIndex, lastObservedPatternIndex, upperAt, lowerAt, vol)
    : { ratio: 0, violations: 0 };
  const actualGeometryStartIndex = boundariesReady
    ? Math.max(
        correctionStartIndex,
        earliestHonestStart(closed, correctionStartIndex, lastObservedPatternIndex, firstAnchor, upperAt, lowerAt, vol),
      )
    : correctionStartIndex;
  const actualGeometryEndIndex = lastObservedPatternIndex;
  const projectForward = canProject && projectionEndIndex > lastObservedPatternIndex;
  const geometryReadiness: DetectedPattern["geometry"]["geometryReadiness"] = !boundariesReady
    ? "PARTIAL"
    : projectForward
      ? "PROJECTABLE"
      : channelOk
        ? "COMPLETE"
        : "BOUNDARIES_READY";
  const drawFill = Boolean(boundariesReady && upperBound && lowerBound);
  const actualPts = drawFill ? (actualGeometryEndIndex - actualGeometryStartIndex + 1) * 2 : 0;
  const projPts = projectForward ? (projectionEndIndex - lastObservedPatternIndex + 1) * 2 : 0;

  const retracePts = retraceScore(depthFromTip);
  const breakdown = [
    { name: "Continuation stage", score: boundariesReady ? 80 : 64, note: continuationStage },
    { name: "Impulse cleanliness", score: Math.min(100, impulse.efficiency * 100), note: `efficiency ${impulse.efficiency.toFixed(2)}` },
    { name: "Retracement depth", score: retracePts, note: `${(depthFromTip * 100).toFixed(0)}% of true pole` },
    { name: "Corrective pivots", score: boundariesReady ? 86 : possible ? 58 : 30, note: `${highs.length} upper / ${lows.length} lower` },
    { name: pennant ? "Contraction" : "Flag geometry", score: pennant ? (converging ? 84 : 40) : channelOk ? 80 : 60, note: channelOk ? "owned corrective boundaries" : "early post-impulse pullback — channel still developing" },
    {
      name: "Flag drawing",
      score: channelOk ? 88 : 60,
      note: `impulse ${pStart.index}/${pStart.price.toFixed(2)}→${pEnd.index}/${pEnd.price.toFixed(2)} correction ${correctionStartIndex}→${lastObservedPatternIndex} actual ${actualGeometryStartIndex} proj ${projectionEndIndex} U ${u1?.index ?? "-"}/${u2?.index ?? "-"} L ${l1?.index ?? "-"}/${l2?.index ?? "-"} actualPts ${actualPts} projPts ${projPts} ${geometryReadiness} ${formation}/${confirmation}`,
    },
  ];
  const quality = weightedMatch(breakdown);
  if (quality < config.minCandidateQuality) return null;

  const target = bullish ? confirmPx + poleHeight : confirmPx - poleHeight;
  const projectionEndTime = timeAt(projectionEndIndex);

  const lines: GeometryLine[] = [{ from: pStart, to: pEnd, style: "solid", role: "structure", tone: "structure", tag: "impulse" }];
  if (upperBound && u1 && u2) {
    lines.push(
      slopedSpan(u1.index, actualGeometryEndIndex, upperAt, timeAt, "high", {
        style: "solid",
        role: "structure",
        tone: "structure",
        fromLabel: "U1",
        toLabel: "U2",
        slopePricePerBar: upperSlope,
        slopeAtrPerBar: upperSlope / vol,
        tag: pennant ? "pennant-upper" : "flag-upper",
      }),
    );
  }
  if (lowerBound && l1 && l2) {
    lines.push(
      slopedSpan(l1.index, actualGeometryEndIndex, lowerAt, timeAt, "low", {
        style: "solid",
        role: "structure",
        tone: "structure",
        fromLabel: "L1",
        toLabel: "L2",
        slopePricePerBar: lowerSlope,
        slopeAtrPerBar: lowerSlope / vol,
        tag: pennant ? "pennant-lower" : "flag-lower",
      }),
    );
  }
  if (projectForward && upperBound && u1 && u2) {
    lines.push(
      slopedSpan(lastObservedPatternIndex, projectionEndIndex, upperAt, timeAt, "high", {
        style: "dashed",
        role: "projection",
        tone: "projection",
        fromLabel: "U2",
        toLabel: "U-proj",
        slopePricePerBar: upperSlope,
        slopeAtrPerBar: upperSlope / vol,
        tag: pennant ? "pennant-upper-projected" : "flag-upper-projected",
      }),
    );
  }
  if (projectForward && lowerBound && l1 && l2) {
    lines.push(
      slopedSpan(lastObservedPatternIndex, projectionEndIndex, lowerAt, timeAt, "low", {
        style: "dashed",
        role: "projection",
        tone: "projection",
        fromLabel: "L2",
        toLabel: "L-proj",
        slopePricePerBar: lowerSlope,
        slopeAtrPerBar: lowerSlope / vol,
        tag: pennant ? "pennant-lower-projected" : "flag-lower-projected",
      }),
    );
  }
  const actualFill = drawFill
    ? channelPolygon(actualGeometryStartIndex, actualGeometryEndIndex, upperAt, lowerAt, timeAt)
    : [];
  const projectedFill = projectForward && drawFill
    ? channelPolygon(lastObservedPatternIndex, projectionEndIndex, upperAt, lowerAt, timeAt)
    : [];
  const inPlay = confirmation === "CONFIRMED";
  const confirmGeo = finiteLevel(
    "confirmation",
    confirmPx,
    bullish ? "close above upper flag boundary at the relevant bar" : "close below lower flag boundary at the relevant bar",
    lastObservedPatternIndex,
    Math.max(lastObservedPatternIndex + 2, Math.min(projectionEndIndex, lastObservedPatternIndex + 4)),
    timeAt,
  );
  const invGeo = finiteLevel("invalidation", invalidation, "structural corrective extreme plus ATR buffer", lastObservedPatternIndex - 1, lastObservedPatternIndex + 1, timeAt);
  const tgtGeo = finiteLevel("target", target, "true flagpole height from owned boundary break", lastObservedPatternIndex, Math.max(projectionEndIndex, lastObservedPatternIndex + 2), timeAt);
  if (channelOk) {
    lines.push(
      slopingLevelLine(
        confirmGeo.startIndex,
        confirmGeo.endIndex,
        bullish ? upperAt : lowerAt,
        timeAt,
        bullish ? "high" : "low",
        "confirmation",
        "breakout",
        inPlay
          ? `${bullish ? "Breakout" : "Breakdown"} confirmed ${displayPrice(confirmPx)}`
          : `Potential confirmation ${displayPrice(confirmPx)}`,
      ),
      levelLine(invGeo, bullish ? "low" : "high", "invalidation", inPlay ? `Stop loss ${displayPrice(invalidation)}` : `Structural invalidation ${displayPrice(invalidation)}`),
      levelLine(tgtGeo, bullish ? "high" : "low", "target", inPlay ? `Take profit ${displayPrice(target)}` : `Potential target ${displayPrice(target)}`),
    );
  }

  const drawingComplete = drawFill;
  const name = patternName(type);
  const caption =
    confirmation === "CONFIRMED"
      ? `${name} · Confirmed`
      : geometryReadiness === "PARTIAL"
        ? `Possible ${name} — correction developing`
        : projectForward
          ? `${name} · Forming`
          : `${name} · Awaiting Breakout`;

  if (process.env.PPAI_DEBUG === "1") {
    console.debug("[ppai-flag]", type, {
      impulseStartIndex: pStart.index,
      impulseStartPrice: pStart.price,
      impulseEndIndex: pEnd.index,
      impulseEndPrice: pEnd.price,
      correctionStartIndex,
      latestObservedIndex: lastObservedPatternIndex,
      projectionEndIndex,
      upperBoundaryAnchors: [u1?.index, u2?.index],
      lowerBoundaryAnchors: [l1?.index, l2?.index],
      actualPolygonPointCount: actualFill.length,
      projectedPolygonPointCount: projectedFill.length,
      lifecycle: `${formation}/${confirmation}`,
      projectedGeometryEnabled: projectForward,
    });
  }

  return {
    id: structureId(type, [pStart, pEnd]),
    symbol,
    timeframe,
    type,
    category: "continuation",
    direction: bullish ? "bullish" : "bearish",
    formation,
    confirmation,
    quality,
    formationProgress: structureValidated ? (closedBreak ? 100 : 82) : channelOk ? 64 : 42,
    startTime: pStart.time,
    endTime: last.time,
    patternStartIndex,
    patternStartTime: pStart.time,
    lastObservedPatternIndex,
    lastObservedPatternTime: last.time,
    correctionStartIndex,
    projectionEndIndex,
    projectionEndTime,
    targetMethodology: "True flagpole height (impulse start snap to impulse end snap) projected from the owned flag boundary break.",
    pivots: [pStart, pEnd, ...highs.slice(0, 2).map((p, i) => ({ ...p, label: `U${i + 1}` })), ...lows.slice(0, 2).map((p, i) => ({ ...p, label: `L${i + 1}` }))],
    confirmationPrice: confirmPx,
    breakoutPrice: breakBar?.close ?? (closedBreak ? lastMarket.close : null),
    invalidationPrice: invalidation,
    patternTarget: target,
    patternTargetLow: target,
    patternTargetHigh: target,
    nearbyResistance: bullish ? confirmPx : null,
    nearbySupport: bullish ? null : confirmPx,
    przLow: null,
    przHigh: null,
    potentialEntryLow: confirmPx,
    potentialEntryHigh: confirmPx,
    explanation: `${patternName(type)} requires a true impulse then a corrective pause owned by post-impulse pivots. Channel lines exist only after both boundaries have two touches.`,
    whyDetected: [
      `stage ${continuationStage}`,
      `impulse ${impulse.bars} bars ${impulse.magnitudeAtr.toFixed(1)}× ATR efficiency ${impulse.efficiency.toFixed(2)}`,
      `retrace ${(depthFromTip * 100).toFixed(0)}% of pole · duration ${flag.length} bars (${durationRatio.toFixed(2)}× impulse)`,
      boundariesReady ? `${highs.length} upper and ${lows.length} lower corrective touches` : `upper ${highs.length} · lower ${lows.length} — early continuation candidate`,
      `draw correction ${correctionStartIndex}→${lastObservedPatternIndex} fill ${actualFill.length} proj ${projectedFill.length}`,
    ],
    whatNeedsToHappen: confirmation === "CONFIRMED"
      ? "Breakout already confirmed on a closed candle."
      : structureValidated
      ? `Needs a ${timeframe} close ${bullish ? "above" : "below"} ${confirmPx}.`
      : "Needs additional corrective pivots to establish both flag boundaries.",
    whatWouldInvalidate: [`${timeframe} close ${bullish ? "below" : "above"} ${invalidation}`, "retracement beyond 65% of the true pole"],
    confirmationRequirement: confirmation === "CONFIRMED"
      ? `${timeframe} close ${bullish ? "above" : "below"} ${displayPrice(confirmPx)} already occurred.`
      : `Waiting for a ${timeframe} close ${bullish ? "above" : "below"} ${confirmPx}.`,
    breakdown,
    geometry: sealGeometry({
      drawingComplete,
      geometryReadiness,
      patternStartIndex,
      latestObservedIndex: lastObservedPatternIndex,
      projectionEndIndex,
      projectionStartIndex: projectForward ? lastObservedPatternIndex : undefined,
      correctionStartIndex,
      actualGeometryStartIndex,
      actualGeometryEndIndex,
      impulseStartIndex: pStart.index,
      impulseEndIndex: pEnd.index,
      containmentRatio: contained.ratio,
      boundaryViolationCount: contained.violations,
      anchors: [
        anchorFromPivot(pStart, "IMPULSE_START"),
        anchorFromPivot(pEnd, "IMPULSE_END"),
        ...(u1 ? [anchorFromPivot({ ...u1, label: "U1" }, "UPPER_1")] : []),
        ...(u2 ? [anchorFromPivot({ ...u2, label: "U2" }, "UPPER_2")] : []),
        ...(l1 ? [anchorFromPivot({ ...l1, label: "L1" }, "LOWER_1")] : []),
        ...(l2 ? [anchorFromPivot({ ...l2, label: "L2" }, "LOWER_2")] : []),
      ],
      lines,
      actualFillPolygon: actualFill,
      projectedFillPolygon: projectedFill,
      zones: [],
      captions: !drawFill
        ? [{ time: last.time, price: last.close, text: caption }]
        : [
            { time: timeAt(correctionStartIndex), price: (upperAt(correctionStartIndex) + lowerAt(correctionStartIndex)) / 2, text: `${name} Correction ${flag.length} bars` },
            { time: last.time, price: last.close, text: caption },
          ],
      confirmationGeometry: drawFill ? confirmGeo : undefined,
      invalidationGeometry: drawFill ? invGeo : undefined,
      targetGeometry: drawFill ? tgtGeo : undefined,
    }),
    stage: confirmation === "CONFIRMED" ? 8 : structureValidated ? 7 : channelOk ? 5 : 3,
    stageCount: 8,
    detectedAt: pStart.time,
    events: breakBar
      ? [{ at: breakBar.time, formation: "VALIDATED", confirmation: "CONFIRMED", note: "Closed breakout beyond the flag boundary" }]
      : [],
  };
}

function enumerate(ctx: DetectorContext, type: PatternType, bullish: boolean, pennant: boolean): DetectedPattern[] {
  const hits: DetectedPattern[] = [];
  for (const impulse of findImpulses(ctx, bullish)) {
    const item = buildContinuation(ctx, type, bullish, pennant, impulse);
    if (item) hits.push(item);
  }
  hits.sort((a, b) => {
    const ready = (p: DetectedPattern) => {
      const r = p.geometry.geometryReadiness;
      if (r === "PROJECTABLE") return 4;
      if (r === "COMPLETE") return 3;
      if (r === "BOUNDARIES_READY") return 2;
      return 0;
    };
    return ready(b) - ready(a) || b.quality - a.quality || (a.geometry.impulseEndIndex ?? 0) - (b.geometry.impulseEndIndex ?? 0);
  });
  const top = hits[0];
  return top ? [top] : [];
}

export function findBullFlag(ctx: DetectorContext) {
  return enumerate(ctx, "bull_flag", true, false);
}
export function findBearFlag(ctx: DetectorContext) {
  return enumerate(ctx, "bear_flag", false, false);
}
export function findBullPennant(ctx: DetectorContext) {
  return enumerate(ctx, "bull_pennant", true, true);
}
export function findBearPennant(ctx: DetectorContext) {
  return enumerate(ctx, "bear_pennant", false, true);
}
