import { pivot, weightedMatch } from "../copy";
import { structureId } from "../identity";
import type { DetectedPattern, DetectorContext } from "../types";

export function findDoubleBottom(ctx: DetectorContext): DetectedPattern[] {
  return enumerateDoubles(ctx, true);
}
export function findDoubleTop(ctx: DetectorContext): DetectedPattern[] {
  return enumerateDoubles(ctx, false);
}

function enumerateDoubles(ctx: DetectorContext, bottom: boolean): DetectedPattern[] {
  const pivots = ctx.pivots.filter((p) => p.kind === (bottom ? "low" : "high"));
  if (pivots.length < 2) return [];
  const out: DetectedPattern[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < pivots.length - 1; i++) {
    for (let j = i + 1; j < pivots.length; j++) {
      const a = pivots[i]!;
      const b = pivots[j]!;
      const sep = b.index - a.index;
      if (sep < 4 || sep > 80) continue;
      const similarity = 1 - Math.abs(a.price - b.price) / (ctx.atr || a.price);
      if (similarity < 0.85) continue;
      const between = ctx.closed.slice(a.index, b.index + 1);
      if (between.length < 5) continue;
      const neck = bottom ? Math.max(...between.map((c) => c.high)) : Math.min(...between.map((c) => c.low));
      const after = ctx.closed.slice(b.index + 1);
      const closedBreak = after.some((c) => (bottom ? c.close > neck : c.close < neck));
      const height = Math.abs(neck - a.price);
      const target = bottom ? neck + height : neck - height;
      const quality = weightedMatch([
        { name: "Trough/peak similarity", score: Math.round(similarity * 100), note: "Spacing of two swings" },
        { name: "Separation", score: sep > 6 ? 80 : 55, note: `${sep} bars` },
        { name: "Neckline", score: 75, note: "Measured from intervening extreme" },
      ]);
      if (quality < ctx.config.minCandidateQuality) continue;
      const pNeck = pivot(between[Math.floor(between.length / 2)]!.time, neck, bottom ? "high" : "low", a.index + Math.floor(between.length / 2), "neck");
      const type = bottom ? "double_bottom" : "double_top";
      const id = structureId(type, [a, b]);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        symbol: ctx.symbol,
        timeframe: ctx.timeframe,
        type,
        category: "reversal",
        direction: bottom ? "bullish" : "bearish",
        formation: closedBreak ? "VALIDATED" : sep > 8 ? "NEAR_COMPLETION" : "FORMING",
        confirmation: closedBreak ? "CONFIRMED" : "AWAITING_CONFIRMATION",
        quality,
        formationProgress: closedBreak ? 100 : 75,
        startTime: a.time,
        endTime: b.time,
        pivots: [
          { ...a, label: bottom ? "trough-1" : "peak-1" },
          pNeck,
          { ...b, label: bottom ? "trough-2" : "peak-2" },
        ],
        confirmationPrice: neck,
        breakoutPrice: closedBreak ? after.find((c) => (bottom ? c.close > neck : c.close < neck))?.close ?? null : null,
        invalidationPrice: bottom ? Math.min(a.price, b.price) : Math.max(a.price, b.price),
        patternTarget: target,
        patternTargetLow: target * 0.997,
        patternTargetHigh: target * 1.003,
        nearbyResistance: bottom ? neck : null,
        nearbySupport: bottom ? null : neck,
        przLow: null,
        przHigh: null,
        potentialEntryLow: neck,
        potentialEntryHigh: neck,
        explanation: `A ${bottom ? "double bottom" : "double top"} is two similar swings with a neckline in between.`,
        whyDetected: ["two similar swing extremes", "measurable neckline"],
        whatNeedsToHappen: `Needs a close ${bottom ? "above" : "below"} the neckline ${neck.toFixed(4)}.`,
        whatWouldInvalidate: [`close beyond the ${bottom ? "troughs" : "peaks"}`],
        confirmationRequirement: `Waiting for a ${ctx.timeframe} close ${bottom ? "above" : "below"} ${neck.toFixed(4)}.`,
        breakdown: [{ name: "Similarity", score: Math.round(similarity * 100), note: "Swing match" }],
        geometry: {
          lines: [
            { from: a, to: b, style: "dashed", role: "structure" },
            { from: pNeck, to: { ...pNeck, time: b.time }, style: "dashed", role: "confirmation" },
          ],
          zones: [],
        },
        stage: closedBreak ? 8 : 6,
        stageCount: 8,
        detectedAt: a.time,
        events: [],
      });
    }
  }
  return out;
}
