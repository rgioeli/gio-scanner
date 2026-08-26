import { pivot, weightedMatch } from "../copy";
import { anchorFromPivot, channelPolygon, finiteLevel, levelLine, logicalTimestamp, sealGeometry, slopedSpan } from "../drawing";
import { structureId } from "../identity";
import { familyMaxBars } from "../specs";
import type { DetectedPattern, DetectorContext, GeometryLine, PatternType, Pivot } from "../types";

type CompressionKind = "ascending" | "descending" | "sym" | "rising_wedge" | "falling_wedge";

function slopePerBar(a: Pivot, b: Pivot): number {
  const bars = Math.max(1, b.index - a.index);
  return (b.price - a.price) / bars;
}

function displayPrice(price: number) {
  const digits = price < 10 ? 4 : 2;
  return price.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function alternatingOwns(upper: { a: Pivot; b: Pivot }, lower: { a: Pivot; b: Pivot }): boolean {
  const seq = [upper.a, upper.b, lower.a, lower.b].sort((a, b) => a.index - b.index);
  for (let i = 1; i < seq.length; i++) {
    if (seq[i]!.kind === seq[i - 1]!.kind) return false;
  }
  return true;
}

function apexIndexOf(upperA: Pivot, lowerA: Pivot, upperSlope: number, lowerSlope: number): number | null {
  const den = upperSlope - lowerSlope;
  if (Math.abs(den) < 1e-12) return null;
  return Math.round((lowerA.price - upperA.price + upperSlope * upperA.index - lowerSlope * lowerA.index) / den);
}

function pairings(pivots: Pivot[]): { a: Pivot; b: Pivot }[] {
  const out: { a: Pivot; b: Pivot }[] = [];
  for (let i = pivots.length - 1; i >= 1; i--) {
    for (let j = i - 1; j >= 0; j--) {
      const b = pivots[i]!;
      const a = pivots[j]!;
      if (b.index - a.index >= 4) out.push({ a, b });
      if (out.length >= 8) return out;
    }
  }
  return out;
}

function classify(
  kind: CompressionKind,
  upper: { a: Pivot; b: Pivot },
  lower: { a: Pivot; b: Pivot },
  vol: number,
): { ok: boolean; reason: string; upperSlope: number; lowerSlope: number; contraction: number } {
  const upperSlope = slopePerBar(upper.a, upper.b);
  const lowerSlope = slopePerBar(lower.a, lower.b);
  const startW = Math.abs(upper.a.price - lower.a.price);
  const endW = Math.abs(upper.b.price - lower.b.price);
  const upperMove = upper.b.price - upper.a.price;
  const lowerMove = lower.b.price - lower.a.price;
  const contraction = startW > 0 ? endW / startW : 1;
  const rising = (move: number) => move > vol * 0.22;
  const falling = (move: number) => move < -vol * 0.22;
  const flat = (move: number) => Math.abs(move) <= vol * 0.5;
  const contracting = contraction <= 0.75 || (kind.includes("triangle") && contraction < 0.92 && endW < startW);

  if (kind === "rising_wedge") {
    if (!rising(upperMove) || !rising(lowerMove)) return { ok: false, reason: "both boundaries must rise", upperSlope, lowerSlope, contraction };
    if (!(lowerSlope > upperSlope) || !(endW < startW)) return { ok: false, reason: "wedge must converge with lower slope steeper", upperSlope, lowerSlope, contraction };
    return { ok: true, reason: "PASS", upperSlope, lowerSlope, contraction };
  }
  if (kind === "falling_wedge") {
    if (!falling(upperMove) || !falling(lowerMove)) return { ok: false, reason: "both boundaries must fall", upperSlope, lowerSlope, contraction };
    if (!(upperSlope < lowerSlope) || !(endW < startW)) return { ok: false, reason: "wedge must converge with upper slope steeper down", upperSlope, lowerSlope, contraction };
    return { ok: true, reason: "PASS", upperSlope, lowerSlope, contraction };
  }
  if (kind === "sym") {
    if (!falling(upperMove) || !rising(lowerMove) || !(endW < startW * 0.75)) {
      return { ok: false, reason: "need falling resistance and rising support", upperSlope, lowerSlope, contraction };
    }
    return { ok: true, reason: "PASS", upperSlope, lowerSlope, contraction };
  }
  if (kind === "ascending") {
    if (!flat(upperMove) || !rising(lowerMove) || !contracting) return { ok: false, reason: "need flat resistance and rising support", upperSlope, lowerSlope, contraction };
    return { ok: true, reason: "PASS", upperSlope, lowerSlope, contraction };
  }
  if (kind === "descending") {
    if (!falling(upperMove) || !flat(lowerMove) || !contracting) return { ok: false, reason: "need falling resistance and flat support", upperSlope, lowerSlope, contraction };
    return { ok: true, reason: "PASS", upperSlope, lowerSlope, contraction };
  }
  if (!falling(upperMove) || !rising(lowerMove) || !contracting) {
    return { ok: false, reason: "need falling resistance and rising support", upperSlope, lowerSlope, contraction };
  }
  return { ok: true, reason: "PASS", upperSlope, lowerSlope, contraction };
}

function build(
  ctx: DetectorContext,
  type: PatternType,
  kind: CompressionKind,
): DetectedPattern | null {
  const { closed, symbol, timeframe, config, atr: vol } = ctx;
  if (closed.length < 20) return null;
  const maxBars = Math.max(familyMaxBars(type, timeframe), ctx.windowBars ?? 0);
  const from = Math.max(0, closed.length - 1 - maxBars);
  const highs = ctx.pivots.filter((p) => p.kind === "high" && p.index >= from);
  const lows = ctx.pivots.filter((p) => p.kind === "low" && p.index >= from);
  let picked: { upper: { a: Pivot; b: Pivot }; lower: { a: Pivot; b: Pivot }; geo: ReturnType<typeof classify>; start: number; span: number } | null = null;
  for (const upper of pairings(highs)) {
    for (const lower of pairings(lows)) {
      const spanBars = Math.max(upper.b.index, lower.b.index) - Math.min(upper.a.index, lower.a.index);
      if (spanBars < 8 || spanBars > maxBars) continue;
      const latest = Math.max(upper.b.index, lower.b.index);
      const start = Math.min(upper.a.index, lower.a.index);
      const end = latest;
      const span = end - start;
      if (closed.length - 1 - latest > Math.max(10, Math.round(maxBars * 0.35))) continue;
      if (start < closed.length - Math.min(maxBars, ctx.windowBars ?? maxBars)) continue;
      const geo = classify(kind, upper, lower, vol || 1);
      if (!geo.ok) continue;
      if (Math.abs(upper.a.index - lower.a.index) > Math.max(16, Math.round(span * 0.4))) continue;
      if (!alternatingOwns(upper, lower)) continue;
      const apexAt = apexIndexOf(upper.a, lower.a, geo.upperSlope, geo.lowerSlope);
      if (apexAt == null || apexAt <= latest) continue;
      const better =
        !picked ||
        start > picked.start ||
        (start === picked.start && span < picked.span) ||
        (start === picked.start && span === picked.span && geo.contraction < picked.geo.contraction);
      if (better) picked = { upper, lower, geo, start, span };
    }
  }
  if (!picked) return null;
  const { upper, lower, geo } = picked;

  const last = closed[closed.length - 1]!;
  const p1 = { ...upper.a, label: "U1" };
  const p2a = { ...upper.b, label: "U2" };
  const p3 = { ...lower.a, label: "L1" };
  const p4a = { ...lower.b, label: "L2" };
  const patternStartIndex = Math.min(p1.index, p3.index);
  const lastStructureIndex = Math.max(p2a.index, p4a.index);
  const lastObservedPatternIndex = closed.length - 1;
  const patternStartTime = closed[patternStartIndex]?.time ?? Math.min(p1.time, p3.time);
  const lastObservedPatternTime = last.time;

  const upperAt = (index: number) => p1.price + geo.upperSlope * (index - p1.index);
  const lowerAt = (index: number) => p3.price + geo.lowerSlope * (index - p3.index);
  const bothExist = Math.max(p1.index, p3.index);
  const widthAtStart = Math.abs(upperAt(bothExist) - lowerAt(bothExist));
  if (widthAtStart < (vol || 1) * (kind.includes("wedge") ? 0.7 : 1.35)) return null;
  const widthAtEnd = Math.abs(upperAt(lastStructureIndex) - lowerAt(lastStructureIndex));
  if (!(widthAtEnd < widthAtStart)) return null;

  const buffer = (vol || 1) * 0.05;
  let bullBreakIndex: number | null = null;
  let bearBreakIndex: number | null = null;
  for (let i = lastStructureIndex; i < closed.length; i++) {
    const bar = closed[i]!;
    const up = upperAt(i);
    const lo = lowerAt(i);
    if (bar.close > up + buffer) {
      bullBreakIndex = i;
      break;
    }
    if (bar.close < lo - buffer) {
      bearBreakIndex = i;
      break;
    }
  }
  const inherentBearish = kind === "descending" || kind === "rising_wedge";
  const twoSided = kind === "sym";
  let dir: DetectedPattern["direction"] = twoSided ? "neutral" : inherentBearish ? "bearish" : "bullish";
  let breakIndex: number | null = null;
  if (twoSided) {
    if (bullBreakIndex != null) {
      dir = "bullish";
      breakIndex = bullBreakIndex;
    } else if (bearBreakIndex != null) {
      dir = "bearish";
      breakIndex = bearBreakIndex;
    }
  } else if (inherentBearish) {
    if (bearBreakIndex != null) {
      dir = "bearish";
      breakIndex = bearBreakIndex;
    }
  } else if (bullBreakIndex != null) {
    dir = "bullish";
    breakIndex = bullBreakIndex;
  }

  const closedBreak = breakIndex != null;
  const testingLower = !closedBreak && last.low < lowerAt(lastObservedPatternIndex) - buffer && last.close >= lowerAt(lastObservedPatternIndex) - buffer;
  const testingUpper = !closedBreak && last.high > upperAt(lastObservedPatternIndex) + buffer && last.close <= upperAt(lastObservedPatternIndex) + buffer;
  const formation = closedBreak ? "VALIDATED" : geo.contraction < 0.7 ? "NEAR_COMPLETION" : "FORMING";
  const confirmation = closedBreak ? "CONFIRMED" : testingLower || testingUpper ? "APPROACHING" : "AWAITING_CONFIRMATION";
  const quality = weightedMatch([
    { name: "Boundary slope", score: 86, note: `${geo.upperSlope.toFixed(6)} / ${geo.lowerSlope.toFixed(6)} per bar` },
    { name: "Contraction", score: Math.round((1 - geo.contraction) * 100), note: `${((1 - geo.contraction) * 100).toFixed(0)}%` },
    { name: "Pivot ownership", score: 82, note: `U${p1.index}-${p2a.index} L${p3.index}-${p4a.index}` },
    { name: "Integrity", score: 75, note: "local formation" },
  ]);
  if (quality < config.minCandidateQuality) return null;

  const targetMethodology = kind.includes("wedge")
    ? "Wedge height at first bar both boundaries exist, projected from breakdown/breakout of the opposite boundary. Not a flagpole measured move."
    : "Triangle height at first bar both boundaries exist, projected from the break of the opposite boundary.";

  const rawApex = apexIndexOf(p1, p3, geo.upperSlope, geo.lowerSlope);
  if (rawApex == null || rawApex <= lastStructureIndex) return null;
  const apexIndex = rawApex;
  const maxRemain = Math.max(6, Math.round(familyMaxBars(type, timeframe) * 0.45));
  const projectionEndIndex = closedBreak
    ? lastObservedPatternIndex
    : Math.min(apexIndex, lastObservedPatternIndex + maxRemain);
  const timeAt = (i: number) => logicalTimestamp(closed, i);
  const projectionEndTime = timeAt(projectionEndIndex);
  const apexTime = timeAt(apexIndex);
  const apexPrice = (upperAt(apexIndex) + lowerAt(apexIndex)) / 2;
  const currentUpper = upperAt(lastObservedPatternIndex);
  const currentLower = lowerAt(lastObservedPatternIndex);

  const breakPrice =
    breakIndex != null ? (dir === "bullish" ? upperAt(breakIndex) : lowerAt(breakIndex)) : null;
  const target =
    closedBreak && breakPrice != null ? (dir === "bearish" ? breakPrice - widthAtStart : breakPrice + widthAtStart) : null;
  const inv =
    closedBreak && dir === "bullish" && breakIndex != null
      ? lowerAt(breakIndex)
      : closedBreak && dir === "bearish" && breakIndex != null
        ? upperAt(breakIndex)
        : null;

  const helperFrom = Math.max(lastStructureIndex, lastObservedPatternIndex - 2);
  const helperTo = Math.max(helperFrom + 1, projectionEndIndex);

  const actualFill = channelPolygon(bothExist, lastObservedPatternIndex, upperAt, lowerAt, timeAt);
  const projectedFill =
    !closedBreak && projectionEndIndex > lastObservedPatternIndex
      ? channelPolygon(lastObservedPatternIndex, Math.min(projectionEndIndex, apexIndex), upperAt, lowerAt, timeAt)
      : [];
  const resHighs = [p1.price, p2a.price];
  const supLows = [p3.price, p4a.price];
  const resistanceZone =
    kind === "ascending"
      ? { low: Math.min(...resHighs), high: Math.max(...resHighs), fromTime: p1.time, toTime: p2a.time, fromIndex: p1.index, toIndex: p2a.index, role: "resistance" as const, style: "solid" as const }
      : null;
  const supportZone =
    kind === "descending"
      ? { low: Math.min(...supLows), high: Math.max(...supLows), fromTime: p3.time, toTime: p4a.time, fromIndex: p3.index, toIndex: p4a.index, role: "support" as const, style: "solid" as const }
      : null;

  const lines: GeometryLine[] = [];
  const upperFrom = kind === "ascending" ? p1.index : p1.index;
  const lowerFrom = kind === "descending" ? p3.index : p3.index;
  if (kind === "ascending") {
    const mid = (Math.min(...resHighs) + Math.max(...resHighs)) / 2;
    lines.push({
      from: { ...p1, price: mid, label: "RES" },
      to: { ...p2a, price: mid, index: lastObservedPatternIndex, time: timeAt(lastObservedPatternIndex), label: "RES" },
      style: "solid",
      role: "structure",
      tone: "structure",
    });
  } else {
    lines.push(
      slopedSpan(upperFrom, lastObservedPatternIndex, upperAt, timeAt, "high", {
        style: "solid",
        role: "structure",
        tone: "structure",
        fromLabel: "U1",
        toLabel: "U2",
        slopePricePerBar: geo.upperSlope,
        slopeAtrPerBar: geo.upperSlope / (vol || 1),
        tag: "triangle-upper",
      }),
    );
  }
  if (kind === "descending") {
    const mid = (Math.min(...supLows) + Math.max(...supLows)) / 2;
    lines.push({
      from: { ...p3, price: mid, label: "SUP" },
      to: { ...p4a, price: mid, index: lastObservedPatternIndex, time: timeAt(lastObservedPatternIndex), label: "SUP" },
      style: "solid",
      role: "structure",
      tone: "structure",
    });
  } else {
    lines.push(
      slopedSpan(lowerFrom, lastObservedPatternIndex, lowerAt, timeAt, "low", {
        style: "solid",
        role: "structure",
        tone: "structure",
        fromLabel: "L1",
        toLabel: "L2",
        slopePricePerBar: geo.lowerSlope,
        slopeAtrPerBar: geo.lowerSlope / (vol || 1),
        tag: "triangle-lower",
      }),
    );
  }
  if (!closedBreak && projectionEndIndex > lastObservedPatternIndex) {
    lines.push(
      slopedSpan(lastObservedPatternIndex, Math.min(projectionEndIndex, apexIndex), upperAt, timeAt, "high", {
        style: "dashed",
        role: "projection",
        tone: "projection",
        fromLabel: "U2",
        toLabel: "apex",
        tag: twoSided ? `Potential bullish confirmation ${displayPrice(currentUpper)}` : `Potential confirmation ${displayPrice(currentUpper)}`,
      }),
      slopedSpan(lastObservedPatternIndex, Math.min(projectionEndIndex, apexIndex), lowerAt, timeAt, "low", {
        style: "dashed",
        role: "projection",
        tone: "projection",
        fromLabel: "L2",
        toLabel: "apex",
        tag: twoSided ? `Potential bearish confirmation ${displayPrice(currentLower)}` : `Potential confirmation ${displayPrice(currentLower)}`,
      }),
    );
  }

  let confirmGeo = finiteLevel(
    "confirmation",
    currentUpper,
    twoSided ? "close above sloped upper boundary at that bar" : inherentBearish ? "close below sloped lower boundary at that bar" : "close above sloped upper boundary at that bar",
    helperFrom,
    helperTo,
    timeAt,
  );
  let invGeo = inv != null
    ? finiteLevel("invalidation", inv, dir === "bullish" ? "failed bullish breakout / reclaim of lower boundary" : "failed bearish breakdown / reclaim of upper boundary", Math.max(patternStartIndex, (breakIndex ?? lastObservedPatternIndex) - 1), lastObservedPatternIndex, timeAt)
    : undefined;
  let tgtGeo = target != null
    ? finiteLevel("target", target, targetMethodology, Math.max(patternStartIndex, breakIndex ?? lastObservedPatternIndex), Math.min(apexIndex, (breakIndex ?? lastObservedPatternIndex) + 16), timeAt)
    : undefined;
  if (closedBreak && tgtGeo && invGeo) {
    lines.push(
      levelLine(tgtGeo, dir === "bearish" ? "low" : "high", "target", dir === "bearish" ? `Bearish target ${displayPrice(target!)}` : `Bullish target ${displayPrice(target!)}`),
      levelLine(invGeo, dir === "bearish" ? "high" : "low", "invalidation", `Invalidation ${displayPrice(inv!)}`),
    );
    confirmGeo = finiteLevel(
      "confirmation",
      breakPrice ?? currentUpper,
      dir === "bearish" ? "closed below lower boundary" : "closed above upper boundary",
      Math.max(patternStartIndex, (breakIndex ?? lastObservedPatternIndex) - 1),
      breakIndex ?? lastObservedPatternIndex,
      timeAt,
    );
  }

  if (process.env.PPAI_DEBUG === "1") {
    console.debug("[ppai-ownership]", type, {
      patternStartIndex,
      patternStartTime,
      lastObservedPatternIndex,
      lastObservedPatternTime,
      projectionEndIndex,
      projectionEndTime,
      U1: { index: p1.index, time: p1.time, price: p1.price },
      U2: { index: p2a.index, time: p2a.time, price: p2a.price },
      L1: { index: p3.index, time: p3.time, price: p3.price },
      L2: { index: p4a.index, time: p4a.time, price: p4a.price },
      upperSlope: geo.upperSlope,
      lowerSlope: geo.lowerSlope,
      targetMethodology,
      widthAtStart,
      currentUpper,
      currentLower,
      apexIndex,
      target,
      direction: dir,
    });
  }

  const spanW = lastStructureIndex - bothExist;
  const widthNote = [0, 0.25, 0.5, 0.75, 1]
    .map((frac) => Math.abs(upperAt(bothExist + Math.round(spanW * frac)) - lowerAt(bothExist + Math.round(spanW * frac))).toFixed(2))
    .join(" / ");

  return {
    id: structureId(type, [p1, p3, p2a, p4a]),
    symbol,
    timeframe,
    type,
    category: kind.includes("wedge") ? "reversal" : "continuation",
    direction: dir,
    formation,
    confirmation,
    quality,
    formationProgress: closedBreak ? 100 : 70,
    startTime: patternStartTime,
    endTime: lastObservedPatternTime,
    patternStartIndex,
    patternStartTime,
    lastObservedPatternIndex,
    lastObservedPatternTime,
    projectionEndIndex,
    projectionEndTime,
    targetMethodology,
    pivots: [p1, p2a, p3, p4a],
    confirmationPrice: breakPrice,
    breakoutPrice: closedBreak && breakIndex != null ? closed[breakIndex]!.close : null,
    invalidationPrice: inv,
    patternTarget: target,
    patternTargetLow: target != null ? target * 0.997 : null,
    patternTargetHigh: target != null ? target * 1.003 : null,
    nearbyResistance: dir === "bullish" ? Math.max(p1.price, p2a.price) : null,
    nearbySupport: dir === "bearish" ? Math.min(...closed.slice(Math.max(0, patternStartIndex - 24), lastObservedPatternIndex + 1).map((c) => c.low)) : null,
    przLow: null,
    przHigh: null,
    potentialEntryLow: breakPrice ?? currentLower,
    potentialEntryHigh: breakPrice ?? currentUpper,
    explanation: twoSided
      ? `Symmetrical triangle is direction-neutral until a closed break of a sloped boundary. Owned ${patternStartIndex}→${lastObservedPatternIndex}, apex ${apexIndex}.`
      : `${kind.replace(/_/g, " ")} owned by U1/U2/L1/L2. Geometry is finite from the first owned pivot to the latest observed pivot.`,
    whyDetected: [
      `Owned ${patternStartIndex}→${lastObservedPatternIndex}`,
      `Upper ${p1.index}→${p2a.index} slope ${geo.upperSlope.toFixed(6)}/bar`,
      `Lower ${p3.index}→${p4a.index} slope ${geo.lowerSlope.toFixed(6)}/bar`,
      `Apex ${apexIndex} · width ${widthNote}`,
      `Closed breakout above: ${bullBreakIndex != null ? "YES" : "NO"} · Closed breakdown below: ${bearBreakIndex != null ? "YES" : "NO"}`,
      targetMethodology,
    ],
    whatNeedsToHappen: closedBreak
      ? dir === "bearish"
        ? `Bearish breakdown confirmed. Manage from ${displayPrice(breakPrice ?? last.close)} toward ${displayPrice(target ?? last.close)}.`
        : `Bullish breakout confirmed. Manage from ${displayPrice(breakPrice ?? last.close)} toward ${displayPrice(target ?? last.close)}.`
      : testingLower
        ? `Testing lower boundary near ${displayPrice(currentLower)}. Needs a ${timeframe} close below for bearish confirmation, or hold inside for continuation.`
        : testingUpper
          ? `Testing upper boundary near ${displayPrice(currentUpper)}. Needs a ${timeframe} close above for bullish confirmation.`
          : twoSided
            ? `Direction pending. Bullish confirmation = ${timeframe} close above ${displayPrice(currentUpper)}. Bearish confirmation = ${timeframe} close below ${displayPrice(currentLower)}.`
            : `Needs a ${timeframe} close beyond the opposing boundary.`,
    whatWouldInvalidate: closedBreak
      ? dir === "bullish"
        ? ["Close back below the lower triangle boundary after the breakout", "Boundaries stop converging"]
        : ["Close back above the upper triangle boundary after the breakdown", "Boundaries stop converging"]
      : ["Boundaries stop converging", "Structure is materially violated before a closed break"],
    confirmationRequirement: twoSided && !closedBreak
      ? `Two-sided: close above ${displayPrice(currentUpper)} or below ${displayPrice(currentLower)} on ${timeframe}.`
      : closedBreak
        ? `Confirmed on a closed ${timeframe} ${dir === "bearish" ? "breakdown" : "breakout"}.`
        : `Waiting for a ${timeframe} close beyond the confirmation boundary.`,
    breakdown: [
      { name: "Geometry", score: quality, note: kind },
      { name: "Upper slope", score: risingScore(geo.upperSlope), note: `${geo.upperSlope} px/bar · ${(geo.upperSlope / (vol || 1)).toFixed(4)} ATR/bar` },
      { name: "Lower slope", score: risingScore(geo.lowerSlope), note: `${geo.lowerSlope} px/bar · ${(geo.lowerSlope / (vol || 1)).toFixed(4)} ATR/bar` },
      { name: "Ownership", score: 90, note: `start ${patternStartIndex} last ${lastObservedPatternIndex} apex ${apexIndex}` },
      { name: "Width", score: Math.round((1 - geo.contraction) * 100), note: widthNote },
      { name: "Direction", score: closedBreak ? 90 : 50, note: dir },
    ],
    geometry: sealGeometry({
      drawingComplete: true,
      patternStartIndex,
      latestObservedIndex: lastObservedPatternIndex,
      projectionEndIndex,
      apexIndex,
      apexTime,
      apexPrice,
      anchors: [
        anchorFromPivot(p1, "UPPER_1"),
        anchorFromPivot(p2a, "UPPER_2"),
        anchorFromPivot(p3, "LOWER_1"),
        anchorFromPivot(p4a, "LOWER_2"),
      ],
      lines,
      actualFillPolygon: actualFill,
      projectedFillPolygon: projectedFill,
      zones: [resistanceZone, supportZone].filter((z): z is NonNullable<typeof z> => Boolean(z)),
      confirmationGeometry: confirmGeo,
      invalidationGeometry: invGeo,
      targetGeometry: tgtGeo,
    }),
    stage: closedBreak ? 7 : 5,
    stageCount: 7,
    detectedAt: p1.time,
    events: closedBreak && breakIndex != null
      ? [{ at: closed[breakIndex]!.time, formation: "VALIDATED", confirmation: "CONFIRMED", note: dir === "bearish" ? "Bearish breakdown" : "Bullish breakout" }]
      : [],
  };
}

function risingScore(slope: number) {
  return Math.max(0, Math.min(100, 50 + slope * 8000));
}

export function compressionGeometry(pattern: DetectedPattern) {
  const u1 = pattern.pivots.find((p) => p.label === "U1");
  const u2 = pattern.pivots.find((p) => p.label === "U2");
  const l1 = pattern.pivots.find((p) => p.label === "L1");
  const l2 = pattern.pivots.find((p) => p.label === "L2");
  if (!u1 || !u2 || !l1 || !l2) return null;
  const upperSlope = slopePerBar(u1, u2);
  const lowerSlope = slopePerBar(l1, l2);
  const startW = Math.abs(u1.price - l1.price);
  const endW = Math.abs(u2.price - l2.price);
  return {
    upperAnchors: [u1, u2],
    lowerAnchors: [l1, l2],
    upperSlope,
    lowerSlope,
    converging: endW < startW,
  };
}

function one(ctx: DetectorContext, type: PatternType, kind: CompressionKind): DetectedPattern[] {
  const item = build(ctx, type, kind);
  return item ? [item] : [];
}

export const findAscendingTriangle = (ctx: DetectorContext) => one(ctx, "ascending_triangle", "ascending");
export const findDescendingTriangle = (ctx: DetectorContext) => one(ctx, "descending_triangle", "descending");
export const findSymmetricalTriangle = (ctx: DetectorContext) => one(ctx, "symmetrical_triangle", "sym");
export { findRisingWedge, findFallingWedge } from "./wedges";
export { pivot };
