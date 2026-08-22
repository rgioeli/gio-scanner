import { pivot, weightedMatch } from "../copy";
import { structureId } from "../identity";
import type { DetectedPattern, DetectorContext, PatternType, Pivot } from "../types";

function triangleWindow(
  ctx: DetectorContext,
  type: PatternType,
  kind: "ascending" | "descending" | "sym" | "rising_wedge" | "falling_wedge",
  from: number,
  to: number,
): DetectedPattern | null {
  const { closed, symbol, timeframe, config, atr: vol } = ctx;
  const window = closed.slice(from, to + 1);
  if (window.length < 16) return null;
  const highs = ctx.pivots.filter((p) => p.kind === "high" && p.index >= from && p.index <= to);
  const lows = ctx.pivots.filter((p) => p.kind === "low" && p.index >= from && p.index <= to);
  const useHighs = highs.length >= 2 ? highs : null;
  const useLows = lows.length >= 2 ? lows : null;
  const firstH = window.slice(0, Math.floor(window.length / 2)).map((c) => c.high);
  const lastH = window.slice(Math.floor(window.length / 2)).map((c) => c.high);
  const firstL = window.slice(0, Math.floor(window.length / 2)).map((c) => c.low);
  const lastL = window.slice(Math.floor(window.length / 2)).map((c) => c.low);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const highSlope = avg(lastH) - avg(firstH);
  const lowSlope = avg(lastL) - avg(firstL);
  const rangeNow = avg(lastH) - avg(lastL);
  const rangeThen = avg(firstH) - avg(firstL);
  const contracting = rangeNow < rangeThen * 0.92;

  let ok = false;
  if (kind === "ascending") ok = Math.abs(highSlope) < vol * 0.35 && lowSlope > vol * 0.05 && contracting;
  if (kind === "descending") ok = highSlope < -vol * 0.05 && Math.abs(lowSlope) < vol * 0.35 && contracting;
  if (kind === "sym") ok = highSlope < 0 && lowSlope > 0 && contracting;
  if (kind === "rising_wedge") ok = highSlope > 0 && lowSlope > 0 && contracting;
  if (kind === "falling_wedge") ok = highSlope < 0 && lowSlope < 0 && contracting;
  if (!ok) return null;

  const last = window[window.length - 1]!;
  const leftHigh: Pivot = useHighs?.[0] ?? pivot(window[0]!.time, avg(firstH), "high", from);
  const rightHigh: Pivot = useHighs?.at(-1) ?? pivot(last.time, Math.max(...lastH), "high", to);
  const leftLow: Pivot = useLows?.[0] ?? pivot(window[0]!.time, avg(firstL), "low", from);
  const rightLow: Pivot = useLows?.at(-1) ?? pivot(last.time, Math.min(...lastL), "low", to);
  const resist = rightHigh.price;
  const support = rightLow.price;
  const height = Math.abs(leftHigh.price - leftLow.price);
  const breakLevel = kind === "descending" || kind === "rising_wedge" ? support : resist;
  const after = closed.slice(to + 1);
  const closedBreak =
    kind === "descending" || kind === "rising_wedge"
      ? after.some((c) => c.close < support) || last.close < support
      : after.some((c) => c.close > resist) || last.close > resist;
  const stage = contracting ? (Math.abs(rangeNow / (rangeThen || 1)) < 0.55 ? 6 : 5) : 3;
  const formation = closedBreak ? "VALIDATED" : stage >= 6 ? "NEAR_COMPLETION" : "FORMING";
  const quality = weightedMatch([
    { name: "Boundary slope", score: ok ? 80 : 40, note: kind },
    { name: "Contraction", score: contracting ? 85 : 40, note: "Range tightening" },
    { name: "Duration", score: 70, note: "Window structure" },
    { name: "Integrity", score: last.close > support && last.close < resist ? 78 : 55, note: "Inside triangle" },
  ]);
  if (quality < config.minCandidateQuality) return null;

  const target = (kind === "descending" || kind === "rising_wedge") ? breakLevel - height : breakLevel + height;
  const dir = kind === "descending" || kind === "rising_wedge" ? "bearish" : "bullish";
  const p1 = { ...leftHigh, label: "upper-left" };
  const p2 = { ...rightHigh, label: "upper-right" };
  const p3 = { ...leftLow, label: "lower-left" };
  const p4 = { ...rightLow, label: "lower-right" };

  return {
    id: structureId(type, [p1, p3]),
    symbol,
    timeframe,
    type,
    category: "continuation",
    direction: dir,
    formation,
    confirmation: closedBreak ? "CONFIRMED" : "AWAITING_CONFIRMATION",
    quality,
    formationProgress: Math.round((stage / 7) * 100),
    startTime: Math.min(p1.time, p3.time),
    endTime: Math.max(p2.time, p4.time),
    pivots: [p1, p2, p3, p4],
    confirmationPrice: breakLevel,
    breakoutPrice: closedBreak ? last.close : null,
    invalidationPrice: dir === "bullish" ? support : resist,
    patternTarget: target,
    patternTargetLow: target * 0.997,
    patternTargetHigh: target * 1.003,
    nearbyResistance: dir === "bullish" ? resist : null,
    nearbySupport: dir === "bearish" ? support : null,
    przLow: null,
    przHigh: null,
    potentialEntryLow: breakLevel,
    potentialEntryHigh: breakLevel,
    explanation: `${kind.replace("_", " ")} structure with contracting range. Match is not a probability.`,
    whyDetected: ["contracting swing range", "trendline geometry developing"],
    whatNeedsToHappen: `Needs a ${timeframe} close beyond ${breakLevel.toFixed(4)}.`,
    whatWouldInvalidate: [`close through the opposite boundary`],
    confirmationRequirement: `Waiting for a ${timeframe} close beyond ${breakLevel.toFixed(4)}.`,
    breakdown: [{ name: "Geometry", score: quality, note: kind }],
    geometry: {
      lines: [
        { from: p1, to: p2, style: "dashed", role: "structure" },
        { from: p3, to: p4, style: "dashed", role: "structure" },
      ],
      zones: [],
    },
    stage,
    stageCount: 7,
    detectedAt: p1.time,
    events: [],
  };
}

function enumerateTriangles(
  ctx: DetectorContext,
  type: PatternType,
  kind: "ascending" | "descending" | "sym" | "rising_wedge" | "falling_wedge",
): DetectedPattern[] {
  const byId = new Map<string, DetectedPattern>();
  const len = 24;
  for (let to = len; to < ctx.closed.length; to += 3) {
    const from = to - len + 1;
    const item = triangleWindow(ctx, type, kind, from, to);
    if (!item) continue;
    const prior = byId.get(item.id);
    if (!prior || item.quality >= prior.quality) byId.set(item.id, item);
  }
  return [...byId.values()];
}

export const findAscendingTriangle = (ctx: DetectorContext) => enumerateTriangles(ctx, "ascending_triangle", "ascending");
export const findDescendingTriangle = (ctx: DetectorContext) => enumerateTriangles(ctx, "descending_triangle", "descending");
export const findSymmetricalTriangle = (ctx: DetectorContext) => enumerateTriangles(ctx, "symmetrical_triangle", "sym");
export const findRisingWedge = (ctx: DetectorContext) => enumerateTriangles(ctx, "rising_wedge", "rising_wedge");
export const findFallingWedge = (ctx: DetectorContext) => enumerateTriangles(ctx, "falling_wedge", "falling_wedge");
