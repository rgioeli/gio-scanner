import { inBand, ratio } from "../fibonacci";
import { pivot, weightedMatch } from "../copy";
import { structureId } from "../identity";
import type { DetectedPattern, DetectorContext, HarmonicRatios, PatternType, Pivot } from "../types";

function legs(points: Pivot[]) {
  const [x, a, b, c] = points;
  if (!x || !a || !b || !c) return null;
  return {
    xa: a.price - x.price,
    ab: b.price - a.price,
    bc: c.price - b.price,
    xc: c.price - x.price,
  };
}

function projectedPrz(type: PatternType, seq: [Pivot, Pivot, Pivot, Pivot], ratios: HarmonicRatios) {
  const [x, a, , c] = seq;
  if (type === "gartley" && ratios.adXa) {
    const d = a.price - (a.price - x.price) * 0.786;
    return { przLow: d * 0.997, przHigh: d * 1.003 };
  }
  if (type === "cypher" && ratios.cdXc) {
    const d = c.price > x.price ? c.price - (c.price - x.price) * 0.786 : c.price + (x.price - c.price) * 0.786;
    return { przLow: d * 0.997, przHigh: d * 1.003 };
  }
  return { przLow: 0, przHigh: 0 };
}

function buildHarmonic(
  ctx: DetectorContext,
  type: PatternType,
  seq: [Pivot, Pivot, Pivot, Pivot],
  abXa: number,
  bcOk: boolean,
  stage: number,
): DetectedPattern | null {
  const [x, a, b, c] = seq;
  const { przLow, przHigh } = projectedPrz(type, seq, type === "gartley" ? ctx.config.gartley : ctx.config.cypher);
  const last = ctx.closed[ctx.closed.length - 1];
  if (!last) return null;
  const dIsLow = c.kind === "high";
  const dPivot = pivot(c.time, (przLow + przHigh) / 2, dIsLow ? "low" : "high", c.index, "D");
  const quality = weightedMatch([
    { name: "AB/XA", score: inBand(abXa, (type === "gartley" ? ctx.config.gartley : ctx.config.cypher).abXa) ? 90 : 60, note: abXa.toFixed(3) },
    { name: "BC relationship", score: bcOk ? 88 : 55, note: bcOk ? "within band" : "developing" },
    { name: "Projected D / PRZ", score: 70, note: `${przLow.toFixed(4)} – ${przHigh.toFixed(4)}` },
  ]);
  if (quality < ctx.config.minCandidateQuality) return null;
  const dir = (przLow + przHigh) / 2 < c.price ? "bullish" : "bearish";
  return {
    id: structureId(type, [x, a, b, c]),
    symbol: ctx.symbol,
    timeframe: ctx.timeframe,
    type,
    category: "harmonic",
    direction: dir,
    formation: stage >= 4 ? "FORMING" : "CANDIDATE",
    confirmation: "NONE",
    quality,
    formationProgress: Math.round((stage / 6) * 100),
    startTime: x.time,
    endTime: last.time,
    pivots: [
      { ...x, label: "X" },
      { ...a, label: "A" },
      { ...b, label: "B" },
      { ...c, label: "C" },
      { ...dPivot, label: "D" },
    ],
    confirmationPrice: null,
    breakoutPrice: null,
    invalidationPrice: dir === "bullish" ? przLow - ctx.atr : przHigh + ctx.atr,
    patternTarget: a.price,
    patternTargetLow: przLow,
    patternTargetHigh: przHigh,
    nearbyResistance: Math.max(...ctx.closed.slice(-30).map((row) => row.high)),
    nearbySupport: Math.min(...ctx.closed.slice(-30).map((row) => row.low)),
    przLow,
    przHigh,
    potentialEntryLow: przLow,
    potentialEntryHigh: przHigh,
    explanation:
      type === "gartley"
        ? "If this developing structure becomes a valid Gartley, D would need to form approximately within the projected PRZ. That is not a prediction that price will go there."
        : "If this developing structure becomes a valid Cypher, D would need to complete near the 0.786 XC retracement. That is not a prediction that price will go there.",
    whyDetected: ["alternating XABC swings", `AB/XA ${abXa.toFixed(3)}`, "projected D zone from canonical ratios"],
    whatNeedsToHappen:
      type === "gartley"
        ? "D must enter the projected PRZ while Gartley Fibonacci relationships remain valid."
        : "Needs projected D completion near the 0.786 XC retracement.",
    whatWouldInvalidate: [
      "D forms outside the PRZ",
      "required Fibonacci relationships break",
      "completion horizon passes",
      "newer structure supersedes the candidate",
    ],
    confirmationRequirement: `Projected D / PRZ ${przLow.toFixed(4)} – ${przHigh.toFixed(4)}`,
    breakdown: [
      { name: "AB/XA", score: inBand(abXa, (type === "gartley" ? ctx.config.gartley : ctx.config.cypher).abXa) ? 90 : 60, note: abXa.toFixed(3) },
      { name: "PRZ", score: 80, note: `${przLow.toFixed(4)}–${przHigh.toFixed(4)}` },
    ],
    geometry: {
      lines: [
        { from: x, to: a, style: "solid", role: "structure" },
        { from: a, to: b, style: "solid", role: "structure" },
        { from: b, to: c, style: "solid", role: "structure" },
        { from: c, to: dPivot, style: "dashed", role: "projection" },
      ],
      zones: [{ low: przLow, high: przHigh, fromTime: c.time, toTime: last.time, role: "prz", style: "dashed" }],
    },
    stage,
    stageCount: 6,
    detectedAt: x.time,
    events: [],
  };
}

export function enumerateHarmonics(ctx: DetectorContext, type: PatternType, ratios: HarmonicRatios): DetectedPattern[] {
  const highs = ctx.pivots.filter((p) => p.kind === "high");
  const lows = ctx.pivots.filter((p) => p.kind === "low");
  if (highs.length < 2 || lows.length < 2) return [];
  const all = [...ctx.pivots].sort((a, b) => a.index - b.index);
  const out: DetectedPattern[] = [];
  for (let i = 0; i < all.length - 3; i++) {
    const seq = all.slice(i, i + 4) as [Pivot, Pivot, Pivot, Pivot];
    if (seq[0].kind === seq[1].kind) continue;
    if (seq[1].kind === seq[2].kind) continue;
    if (seq[2].kind === seq[3].kind) continue;
    const L = legs(seq);
    if (!L) continue;
    const abXa = ratio(L.ab, L.xa);
    if (!inBand(abXa, ratios.abXa, ratios.tolerance)) continue;
    let stage = 3;
    let bcOk = true;
    if (ratios.bcAb) bcOk = inBand(ratio(L.bc, L.ab), ratios.bcAb, ratios.tolerance);
    if (ratios.bcXa) bcOk = inBand(ratio(L.bc, L.xa), ratios.bcXa, ratios.tolerance);
    if (bcOk) stage = 4;
    const pattern = buildHarmonic(ctx, type, seq, abXa, bcOk, stage);
    if (pattern) out.push(pattern);
  }
  return out;
}

export function findGartley(ctx: DetectorContext) {
  return enumerateHarmonics(ctx, "gartley", ctx.config.gartley);
}
export function findCypher(ctx: DetectorContext) {
  return enumerateHarmonics(ctx, "cypher", ctx.config.cypher);
}
