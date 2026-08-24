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
  const highsByTime = [...(useHighs ?? [])].sort((a, b) => a.time - b.time);
  const lowsByTime = [...(useLows ?? [])].sort((a, b) => a.time - b.time);
  const leftHigh: Pivot = highsByTime[0] ?? pivot(window[0]!.time, avg(firstH), "high", from);
  const rightHigh: Pivot = highsByTime.at(-1) ?? pivot(last.time, Math.max(...lastH), "high", to);
  const leftLow: Pivot = lowsByTime[0] ?? pivot(window[0]!.time, avg(firstL), "low", from);
  const rightLow: Pivot = lowsByTime.at(-1) ?? pivot(last.time, Math.min(...lastL), "low", to);
  if (rightHigh.time <= leftHigh.time || rightLow.time <= leftLow.time) return null;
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
  const p1 = { ...leftHigh, label: "U1" };
  const p3 = { ...leftLow, label: "L1" };
  const span = Math.max(rightHigh.time, rightLow.time) - Math.min(leftHigh.time, leftLow.time);
  if (span <= 0) return null;
  const tExt = Math.max(rightHigh.time, rightLow.time) + Math.max(span * 0.12, 1);
  const extend = (a: Pivot, b: Pivot, time: number): Pivot => {
    const t = (time - a.time) / Math.max(b.time - a.time, 1);
    return { ...b, time, price: a.price + (b.price - a.price) * t };
  };
  const p2 = { ...extend(p1, { ...rightHigh, label: "U2" }, tExt), label: "U2" };
  const p4 = { ...extend(p3, { ...rightLow, label: "L2" }, tExt), label: "L2" };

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
        { from: p1, to: p2, style: "dashed", role: "structure", tone: "structure" },
        { from: p3, to: p4, style: "dashed", role: "structure", tone: "structure" },
        {
          from: { ...p1, time: Math.min(p1.time, p3.time) + span * 0.55, price: breakLevel, label: "BO" },
          to: { ...p2, time: tExt, price: breakLevel, label: "BO" },
          style: "dashed",
          role: "confirmation",
          tone: "breakout",
          tag: `Breakout pending ${breakLevel.toFixed(2)}`,
        },
        {
          from: { ...p3, time: Math.min(p1.time, p3.time) + span * 0.55, price: target, label: "TP" },
          to: { ...p4, time: tExt, price: target, label: "TP" },
          style: "dashed",
          role: "target",
          tone: "target",
          tag: `Potential target ${target.toFixed(2)}`,
        },
      ],
      zones: [],
      captions: [{ time: last.time, price: (support + resist) / 2, text: closedBreak ? "Breakout in play" : "Pattern still developing — not confirmed yet." }],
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
  const startTo = Math.max(len, ctx.closed.length - 72);
  for (let to = startTo; to < ctx.closed.length; to += 2) {
    const from = to - len + 1;
    const item = triangleWindow(ctx, type, kind, from, to);
    if (!item) continue;
    const prior = byId.get(item.id);
    if (!prior || item.endTime >= prior.endTime) byId.set(item.id, item);
  }
  return [...byId.values()].sort((a, b) => b.endTime - a.endTime || b.quality - a.quality).slice(0, 1);
}

export const findAscendingTriangle = (ctx: DetectorContext) => enumerateTriangles(ctx, "ascending_triangle", "ascending");
export const findDescendingTriangle = (ctx: DetectorContext) => enumerateTriangles(ctx, "descending_triangle", "descending");
export const findSymmetricalTriangle = (ctx: DetectorContext) => enumerateTriangles(ctx, "symmetrical_triangle", "sym");
export const findRisingWedge = (ctx: DetectorContext) => enumerateTriangles(ctx, "rising_wedge", "rising_wedge");
export const findFallingWedge = (ctx: DetectorContext) => enumerateTriangles(ctx, "falling_wedge", "falling_wedge");
