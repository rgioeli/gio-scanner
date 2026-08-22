import { pivot } from "../copy";
import { structureId } from "../identity";
import { findSignificantPivots } from "../geometry";
import type { DetectedPattern, DetectorContext, Pivot } from "../types";
import { evaluateGartley, gartleyOrientation } from "./gartley";
import { evaluateCypher, cypherOrientation } from "./cypher";

function minSwingMult(tf: DetectorContext["timeframe"]) {
  if (tf === "1m") return 0.32;
  if (tf === "5m") return 0.38;
  if (tf === "15m" || tf === "30m") return 0.45;
  if (tf === "1h") return 0.52;
  if (tf === "4h") return 0.6;
  return 0.7;
}

function sequences(pivots: Pivot[]): Array<[Pivot, Pivot, Pivot, Pivot]> {
  const all = [...pivots].sort((a, b) => a.index - b.index);
  const out: Array<[Pivot, Pivot, Pivot, Pivot]> = [];
  for (let i = 0; i < all.length - 3; i++) {
    const seq = all.slice(i, i + 4) as [Pivot, Pivot, Pivot, Pivot];
    if (seq[0].kind === seq[1].kind || seq[1].kind === seq[2].kind || seq[2].kind === seq[3].kind) continue;
    out.push(seq);
  }
  return out;
}

function pack(
  ctx: DetectorContext,
  type: "gartley" | "cypher",
  seq: [Pivot, Pivot, Pivot, Pivot],
  evaled: ReturnType<typeof evaluateGartley>,
  projected: { low: number; high: number },
): DetectedPattern {
  const [x, a, b, c] = seq;
  const last = ctx.closed[ctx.closed.length - 1]!;
  const dir = (type === "gartley" ? gartleyOrientation(x, a, b, c) : cypherOrientation(x, a, b, c)) ?? "bullish";
  const dMid = (projected.low + projected.high) / 2;
  const dPivot = pivot(c.time, dMid, c.kind === "high" ? "low" : "high", c.index, "D");
  const forming = evaled.stage >= 4 ? "FORMING" : "CANDIDATE";
  return {
    id: structureId(type, [x, a, b, c]),
    symbol: ctx.symbol,
    timeframe: ctx.timeframe,
    type,
    category: "harmonic",
    direction: dir,
    formation: forming,
    confirmation: "NONE",
    quality: evaled.quality,
    formationProgress: Math.round((evaled.stage / 6) * 100),
    startTime: x.time,
    endTime: c.time,
    pivots: [
      { ...x, label: "X" },
      { ...a, label: "A" },
      { ...b, label: "B" },
      { ...c, label: "C" },
      { ...dPivot, label: "D" },
    ],
    confirmationPrice: null,
    breakoutPrice: null,
    invalidationPrice: dir === "bullish" ? projected.low - ctx.atr : projected.high + ctx.atr,
    patternTarget: a.price,
    patternTargetLow: projected.low,
    patternTargetHigh: projected.high,
    nearbyResistance: null,
    nearbySupport: null,
    przLow: projected.low,
    przHigh: projected.high,
    potentialEntryLow: projected.low,
    potentialEntryHigh: projected.high,
    explanation:
      type === "gartley"
        ? "If this structure becomes a valid Gartley, D would need to complete approximately within this zone."
        : "If this structure becomes a valid Cypher, D would need to complete approximately within this zone.",
    whyDetected: evaled.math.checks.filter((c) => c.pass && c.value != null).map((c) => `${c.name} ${c.note}`),
    whatNeedsToHappen: "D must complete inside the projected PRZ and the full harmonic ratios must still pass.",
    whatWouldInvalidate: ["required Fibonacci relationships break", "D forms outside the PRZ", "completion horizon passes"],
    confirmationRequirement: `Projected D / PRZ ${projected.low.toFixed(4)} – ${projected.high.toFixed(4)}`,
    breakdown: evaled.math.checks.map((c) => ({ name: c.name, score: c.pass ? 90 : 40, note: `${c.expected} · ${c.note}` })),
    geometry: {
      lines: [
        { from: x, to: a, style: "solid", role: "structure" },
        { from: a, to: b, style: "solid", role: "structure" },
        { from: b, to: c, style: "solid", role: "structure" },
        { from: c, to: dPivot, style: "dashed", role: "projection" },
      ],
      zones: [{ low: projected.low, high: projected.high, fromTime: c.time, toTime: last.time, role: "prz", style: "dashed" }],
    },
    stage: evaled.stage,
    stageCount: 6,
    detectedAt: x.time,
    events: [],
    harmonicMath: evaled.math,
  };
}

export function findGartley(ctx: DetectorContext): DetectedPattern[] {
  const pivots = findSignificantPivots(ctx.closed, ctx.config.pivotStrength, ctx.atr, minSwingMult(ctx.timeframe));
  const out: DetectedPattern[] = [];
  for (const seq of sequences(pivots)) {
    const result = evaluateGartley(seq[0], seq[1], seq[2], seq[3], ctx.atr);
    if (!result.ok) continue;
    out.push(pack(ctx, "gartley", seq, result, { low: result.math.prz.low, high: result.math.prz.high }));
  }
  return out;
}

export function findCypher(ctx: DetectorContext): DetectedPattern[] {
  const pivots = findSignificantPivots(ctx.closed, ctx.config.pivotStrength, ctx.atr, minSwingMult(ctx.timeframe));
  const out: DetectedPattern[] = [];
  for (const seq of sequences(pivots)) {
    const result = evaluateCypher(seq[0], seq[1], seq[2], seq[3], ctx.atr);
    if (!result.ok) continue;
    out.push(pack(ctx, "cypher", seq, result, { low: result.math.prz.low, high: result.math.prz.high }));
  }
  return out;
}

export { evaluateGartley, evaluateCypher };
