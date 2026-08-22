import { weightedMatch } from "../copy";
import { structureId } from "../identity";
import type { DetectedPattern, DetectorContext } from "../types";

export function findHeadAndShoulders(ctx: DetectorContext) {
  return enumerateHs(ctx, false);
}
export function findInverseHeadAndShoulders(ctx: DetectorContext) {
  return enumerateHs(ctx, true);
}

function enumerateHs(ctx: DetectorContext, inverse: boolean): DetectedPattern[] {
  const kind = inverse ? "low" : "high";
  const swings = ctx.pivots.filter((p) => p.kind === kind);
  if (swings.length < 3) return [];
  const out: DetectedPattern[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < swings.length - 2; i++) {
    const ls = swings[i]!;
    const head = swings[i + 1]!;
    const rs = swings[i + 2]!;
    const headExtreme = inverse ? head.price < ls.price && head.price < rs.price : head.price > ls.price && head.price > rs.price;
    if (!headExtreme) continue;
    const shoulderSim = 1 - Math.abs(ls.price - rs.price) / (ctx.atr || ls.price);
    if (shoulderSim < 0.7) continue;
    const span = ctx.closed.slice(ls.index, rs.index + 1);
    if (span.length < 6) continue;
    const neck = inverse ? Math.max(...span.map((c) => c.high)) : Math.min(...span.map((c) => c.low));
    const after = ctx.closed.slice(rs.index + 1);
    const closedBreak = after.some((c) => (inverse ? c.close > neck : c.close < neck));
    const height = Math.abs(head.price - neck);
    const target = inverse ? neck + height : neck - height;
    const quality = weightedMatch([
      { name: "Head extreme", score: 85, note: "Middle swing is the extreme" },
      { name: "Shoulder symmetry", score: Math.round(shoulderSim * 100), note: "LS vs RS" },
      { name: "Neckline", score: 70, note: "Across intervening bars" },
    ]);
    if (quality < ctx.config.minCandidateQuality) continue;
    const type = inverse ? "inverse_head_and_shoulders" : "head_and_shoulders";
    const id = structureId(type, [ls, head, rs]);
    if (seen.has(id)) continue;
    seen.add(id);
    const lsP = { ...ls, label: "LS" };
    const headP = { ...head, label: "H" };
    const rsP = { ...rs, label: "RS" };
    out.push({
      id,
      symbol: ctx.symbol,
      timeframe: ctx.timeframe,
      type,
      category: "reversal",
      direction: inverse ? "bullish" : "bearish",
      formation: closedBreak ? "VALIDATED" : "NEAR_COMPLETION",
      confirmation: closedBreak ? "CONFIRMED" : "AWAITING_CONFIRMATION",
      quality,
      formationProgress: closedBreak ? 100 : 82,
      startTime: ls.time,
      endTime: rs.time,
      pivots: [lsP, headP, rsP],
      confirmationPrice: neck,
      breakoutPrice: closedBreak ? after.find((c) => (inverse ? c.close > neck : c.close < neck))?.close ?? null : null,
      invalidationPrice: head.price,
      patternTarget: target,
      patternTargetLow: target * 0.997,
      patternTargetHigh: target * 1.003,
      nearbyResistance: inverse ? neck : null,
      nearbySupport: inverse ? null : neck,
      przLow: null,
      przHigh: null,
      potentialEntryLow: neck,
      potentialEntryHigh: neck,
      explanation: "Head and shoulders uses left shoulder, head, and right shoulder relative to a neckline.",
      whyDetected: ["three swing sequence", "head is the extreme", "shoulders are similar"],
      whatNeedsToHappen: `Needs a close ${inverse ? "above" : "below"} the neckline.`,
      whatWouldInvalidate: ["close beyond the head"],
      confirmationRequirement: `Waiting for a ${ctx.timeframe} close ${inverse ? "above" : "below"} ${neck.toFixed(4)}.`,
      breakdown: [{ name: "Symmetry", score: Math.round(shoulderSim * 100), note: "Shoulders" }],
      geometry: {
        lines: [
          { from: lsP, to: headP, style: "solid", role: "structure" },
          { from: headP, to: rsP, style: "solid", role: "structure" },
        ],
        zones: [],
      },
      stage: closedBreak ? 8 : 6,
      stageCount: 8,
      detectedAt: ls.time,
      events: [],
    });
  }
  return out;
}
