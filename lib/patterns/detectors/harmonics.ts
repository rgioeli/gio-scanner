import { pivot } from "../copy";
import { anchorFromPivot, logicalTimestamp, sealGeometry } from "../drawing";
import { structureId } from "../identity";
import { snapPivot } from "../snap";
import type { DetectedPattern, DetectorContext, GeometryLine, Pivot } from "../types";
import { evaluateGartley, gartleyOrientation } from "./gartley";
import { evaluateCypher, cypherOrientation, resolveCypherProfile } from "./cypher";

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

function packGartley(
  ctx: DetectorContext,
  seq: [Pivot, Pivot, Pivot, Pivot],
  evaled: ReturnType<typeof evaluateGartley>,
  projected: { low: number; high: number },
): DetectedPattern {
  const [x, a, b, c] = seq;
  const last = ctx.closed[ctx.closed.length - 1]!;
  const dir = gartleyOrientation(x, a, b, c) ?? "bullish";
  const dMid = (projected.low + projected.high) / 2;
  const dIndex = c.index + Math.max(4, Math.round((c.index - b.index) * 0.8));
  const dPivot = pivot(logicalTimestamp(ctx.closed, dIndex), dMid, c.kind === "high" ? "low" : "high", dIndex, "D");
  const forming = evaled.stage >= 4 ? "FORMING" : "CANDIDATE";
  return {
    id: structureId("gartley", [x, a, b, c]),
    symbol: ctx.symbol,
    timeframe: ctx.timeframe,
    type: "gartley",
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
    explanation: "If this developing structure becomes a valid Gartley, D would need to complete approximately within this zone.",
    whyDetected: evaled.math.checks.filter((row) => row.pass && row.value != null).map((row) => `${row.name} ${row.note}`),
    whatNeedsToHappen: "D must complete inside the projected PRZ and the full harmonic ratios must still pass.",
    whatWouldInvalidate: ["required Fibonacci relationships break", "D forms outside the PRZ", "completion horizon passes"],
    confirmationRequirement: `Projected D / PRZ ${projected.low.toFixed(4)} – ${projected.high.toFixed(4)}`,
    breakdown: evaled.math.checks.map((row) => ({ name: row.name, score: row.pass ? 90 : 40, note: `${row.expected} · ${row.note}` })),
    geometry: sealGeometry({
      drawingComplete: true,
      patternStartIndex: x.index,
      latestObservedIndex: c.index,
      projectionEndIndex: dIndex,
      anchors: [
        anchorFromPivot({ ...x, label: "X" }, "X"),
        anchorFromPivot({ ...a, label: "A" }, "A"),
        anchorFromPivot({ ...b, label: "B" }, "B"),
        anchorFromPivot({ ...c, label: "C" }, "C"),
      ],
      lines: [
        { from: x, to: a, style: "solid", role: "structure", tone: "structure" },
        { from: a, to: b, style: "solid", role: "structure", tone: "structure" },
        { from: b, to: c, style: "solid", role: "structure", tone: "structure" },
        { from: c, to: dPivot, style: "dashed", role: "projection", tone: "projection" },
      ],
      actualFillPolygon: [],
      projectedFillPolygon: [],
      zones: [{ low: projected.low, high: projected.high, fromTime: c.time, toTime: last.time, role: "prz", style: "dashed" }],
    }),
    stage: evaled.stage,
    stageCount: 6,
    detectedAt: x.time,
    events: [],
    harmonicMath: evaled.math,
  };
}

function packCypher(
  ctx: DetectorContext,
  seq: [Pivot, Pivot, Pivot, Pivot],
  evaled: ReturnType<typeof evaluateCypher>,
  actualD?: Pivot,
): DetectedPattern {
  const [x, a, b, c] = seq;
  const dir = cypherOrientation(x, a, b, c) ?? "bullish";
  const profile = resolveCypherProfile();
  const projectedD = evaled.projectedD;
  const dIndex = actualD?.index ?? c.index + Math.max(4, Math.round((c.index - b.index) * 0.8));
  const dTime = actualD?.time ?? logicalTimestamp(ctx.closed, dIndex);
  const dKind = dir === "bullish" ? "low" : "high";
  const projectedPivot = pivot(dTime, projectedD, dKind, dIndex, "Projected D");
  const dPivot = actualD ? { ...actualD, label: "D" } : null;
  const bOk = evaled.math.checks.find((row) => row.name === "B/XA")?.pass;
  const cOk = evaled.math.checks.find((row) => row.name === "C/XA")?.pass;
  const dOk = evaled.math.checks.find((row) => row.name === "D/XC")?.pass;
  const bMark = `${evaled.bRatio.toFixed(3)} XA ${bOk ? "✓" : "✕"}`;
  const cMark = `${evaled.cRatio.toFixed(3)} XA ${cOk ? "✓" : "✕"}`;
  const dMark = dPivot && evaled.dRatio != null ? `${evaled.dRatio.toFixed(3)} XC ${dOk ? "✓" : "✕"}` : `${profile.dTargetRatio} XC`;
  const validated = Boolean(dPivot && evaled.ok && evaled.stage >= 6);
  const captions = [
    { time: x.time, price: x.price, text: "X" },
    { time: a.time, price: a.price, text: "A · XA 1.000" },
    { time: b.time, price: b.price, text: `B · ${bMark}` },
    { time: c.time, price: c.price, text: `C · ${cMark}` },
    dPivot
      ? { time: dPivot.time, price: dPivot.price, text: `D · ${dMark}` }
      : { time: dTime, price: projectedD, text: `Projected D · ${dMark}` },
  ];
  const lines: GeometryLine[] = [
    { from: { ...x, label: "X" }, to: { ...a, label: "A" }, style: "solid" as const, role: "structure" as const, tone: "structure" as const },
    { from: { ...a, label: "A" }, to: { ...b, label: "B" }, style: "solid" as const, role: "structure" as const, tone: "structure" as const },
    { from: { ...b, label: "B" }, to: { ...c, label: "C" }, style: "solid" as const, role: "structure" as const, tone: "structure" as const },
  ];
  if (dPivot) {
    lines.push({ from: { ...c, label: "C" }, to: dPivot, style: "solid", role: "structure", tone: "structure" });
  } else {
    lines.push({ from: { ...c, label: "C" }, to: projectedPivot, style: "dashed", role: "projection", tone: "projection", tag: "0.786 XC" });
  }
  return {
    id: structureId("cypher", [x, a, b, c]),
    symbol: ctx.symbol,
    timeframe: ctx.timeframe,
    type: "cypher",
    category: "harmonic",
    direction: dir,
    formation: validated ? "VALIDATED" : "FORMING",
    confirmation: "NONE",
    quality: evaled.quality,
    formationProgress: validated ? 100 : 72,
    startTime: x.time,
    endTime: dPivot?.time ?? c.time,
    patternStartIndex: x.index,
    lastObservedPatternIndex: dPivot?.index ?? c.index,
    projectionEndIndex: dIndex,
    pivots: [
      { ...x, label: "X" },
      { ...a, label: "A" },
      { ...b, label: "B" },
      { ...c, label: "C" },
      ...(dPivot ? [dPivot] : []),
    ],
    confirmationPrice: validated ? b.price : null,
    breakoutPrice: null,
    invalidationPrice: validated ? (dir === "bullish" ? x.price - ctx.atr * 0.15 : x.price + ctx.atr * 0.15) : null,
    patternTarget: validated ? a.price : null,
    patternTargetLow: evaled.math.prz.low,
    patternTargetHigh: evaled.math.prz.high,
    nearbyResistance: null,
    nearbySupport: null,
    przLow: evaled.math.prz.low,
    przHigh: evaled.math.prz.high,
    potentialEntryLow: validated ? evaled.math.prz.low : null,
    potentialEntryHigh: validated ? evaled.math.prz.high : null,
    explanation: validated
      ? `Cypher validated on ${profile.label}. Waiting for reversal confirmation through B before a trade is considered.`
      : `Cypher forming (${profile.label}). Waiting for D completion at 0.786 XC. Not a trade yet.`,
    whyDetected: [
      `Cypher profile ${profile.label}`,
      `XA ${evaled.math.xaMagnitude?.toFixed(4)}`,
      `B/XA ${evaled.bRatio.toFixed(3)} (${profile.bXa[0]}–${profile.bXa[1]})`,
      `C/XA ${evaled.cRatio.toFixed(3)} (${profile.cXa[0]}–${profile.cXa[1]})`,
      dPivot ? `D/XC ${evaled.dRatio?.toFixed(3)}` : `Projected D ${projectedD.toFixed(4)} · 0.786 XC`,
    ],
    whatNeedsToHappen: validated
      ? `Needs a ${ctx.timeframe} close ${dir === "bullish" ? "above" : "below"} B ${b.price.toFixed(4)} for reversal confirmation.`
      : "Waiting for D completion inside the projected PRZ.",
    whatWouldInvalidate: ["B or C Fibonacci hard-fails", "D forms outside the 0.786 XC PRZ", "C is broken before D"],
    confirmationRequirement: validated
      ? `Waiting for a ${ctx.timeframe} close ${dir === "bullish" ? "above" : "below"} B.`
      : `Projected D / PRZ ${evaled.math.prz.low.toFixed(4)} – ${evaled.math.prz.high.toFixed(4)}`,
    breakdown: [
      { name: "Cypher Profile", score: 100, note: profile.label },
      ...evaled.math.checks.map((row) => ({
        name: row.name,
        score: row.pass ? 92 : 20,
        note: `${row.note} · required ${row.expected}${row.deviation != null ? ` · Δ ${row.deviation.toFixed(3)}` : ""}`,
      })),
    ],
    geometry: sealGeometry({
      drawingComplete: true,
      patternStartIndex: x.index,
      latestObservedIndex: dPivot?.index ?? c.index,
      projectionEndIndex: dIndex,
      anchors: [
        anchorFromPivot({ ...x, label: "X" }, "X"),
        anchorFromPivot({ ...a, label: "A" }, "A"),
        anchorFromPivot({ ...b, label: "B" }, "B"),
        anchorFromPivot({ ...c, label: "C" }, "C"),
        ...(dPivot ? [anchorFromPivot(dPivot, "D")] : []),
      ],
      lines,
      actualFillPolygon: [],
      projectedFillPolygon: [],
      captions,
      zones: [{ low: evaled.math.prz.low, high: evaled.math.prz.high, fromTime: c.time, toTime: dTime, role: "prz", style: dPivot ? "solid" : "dashed" }],
    }),
    stage: evaled.stage,
    stageCount: 6,
    detectedAt: x.time,
    events: [],
    harmonicMath: evaled.math,
  };
}

export function findGartley(ctx: DetectorContext): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  for (const seq of sequences(ctx.pivots)) {
    const result = evaluateGartley(seq[0], seq[1], seq[2], seq[3], ctx.atr);
    if (!result.ok) continue;
    out.push(packGartley(ctx, seq, result, { low: result.math.prz.low, high: result.math.prz.high }));
  }
  return out;
}

function actualCypherD(ctx: DetectorContext, c: Pivot, dir: "bullish" | "bearish", prz: { low: number; high: number }): Pivot | undefined {
  const want: Pivot["kind"] = dir === "bullish" ? "low" : "high";
  const hit = ctx.pivots.find((p) => p.index > c.index && p.kind === want && p.price >= prz.low && p.price <= prz.high);
  if (!hit) return undefined;
  return snapPivot(ctx.closed, hit.index, want, "D");
}

export function findCypher(ctx: DetectorContext): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  for (const seq of sequences(ctx.pivots)) {
    const forming = evaluateCypher(seq[0], seq[1], seq[2], seq[3], ctx.atr);
    if (!forming.ok) continue;
    const dir = cypherOrientation(seq[0], seq[1], seq[2], seq[3]);
    if (!dir) continue;
    const d = actualCypherD(ctx, seq[3], dir, forming.math.prz);
    if (d) {
      const completed = evaluateCypher(seq[0], seq[1], seq[2], seq[3], ctx.atr, d);
      if (!completed.ok) continue;
      out.push(packCypher(ctx, seq, completed, d));
    } else {
      out.push(packCypher(ctx, seq, forming));
    }
  }
  return out;
}

export { evaluateGartley, evaluateCypher };
