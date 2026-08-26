import { weightedMatch } from "../copy";
import { anchorFromPivot, finiteLevel, levelLine, logicalTimestamp, sealGeometry } from "../drawing";
import { structureId } from "../identity";
import type { DetectedPattern, DetectorContext, Pivot } from "../types";

export function findHeadAndShoulders(ctx: DetectorContext) {
  return enumerateHs(ctx, false);
}
export function findInverseHeadAndShoulders(ctx: DetectorContext) {
  return enumerateHs(ctx, true);
}

function enumerateHs(ctx: DetectorContext, inverse: boolean): DetectedPattern[] {
  const alt = alternating(ctx.pivots);
  if (alt.length < 5) return [];
  const out: DetectedPattern[] = [];
  const seen = new Set<string>();
  const vol = ctx.atr || 1;
  for (let i = 0; i <= alt.length - 5; i++) {
    const seq = alt.slice(i, i + 5);
    const [ls, t1, head, t2, rs] = seq as [Pivot, Pivot, Pivot, Pivot, Pivot];
    if (inverse) {
      if (ls.kind !== "low" || t1.kind !== "high" || head.kind !== "low" || t2.kind !== "high" || rs.kind !== "low") continue;
      if (!(head.price < ls.price - vol * 0.5 && head.price < rs.price - vol * 0.5)) continue;
    } else {
      if (ls.kind !== "high" || t1.kind !== "low" || head.kind !== "high" || t2.kind !== "low" || rs.kind !== "high") continue;
      if (!(head.price > ls.price + vol * 0.5 && head.price > rs.price + vol * 0.5)) continue;
    }
    const precede = ctx.closed.slice(Math.max(0, ls.index - 28), ls.index + 1);
    const preMove = precede.length >= 8 ? precede.at(-1)!.close - precede[0]!.open : 0;
    if (!inverse && preMove < vol * 1.6) continue;
    if (inverse && preMove > -vol * 1.6) continue;
    const height = inverse ? Math.max(t1.price, t2.price) - head.price : head.price - Math.min(t1.price, t2.price);
    if (height < vol * 1.2) continue;
    const shoulderGap = Math.abs(ls.price - rs.price);
    if (shoulderGap > Math.max(vol * 0.85, height * 0.45)) continue;
    const neck = inverse ? (t1.price + t2.price) / 2 : (t1.price + t2.price) / 2;
    const after = ctx.closed.slice(rs.index + 1);
    const closedBreak = after.some((c) => (inverse ? c.close > neck : c.close < neck));
    const target = inverse ? neck + height : neck - height;
    const quality = weightedMatch([
      { name: "Head extreme", score: 86, note: "Head beyond both shoulders" },
      { name: "Shoulder similarity", score: Math.round(100 - Math.min(40, (shoulderGap / vol) * 20)), note: "LS vs RS" },
      { name: "Neckline", score: 78, note: "Trough/peak neckline" },
      { name: "Preceding trend", score: 80, note: inverse ? "downtrend" : "uptrend" },
    ]);
    if (quality < ctx.config.minCandidateQuality) continue;
    const type = inverse ? "inverse_head_and_shoulders" : "head_and_shoulders";
    const id = structureId(type, [ls, head, rs]);
    if (seen.has(id)) continue;
    seen.add(id);
    const lsP = { ...ls, label: "LS" };
    const headP = { ...head, label: "HEAD" };
    const rsP = { ...rs, label: "RS" };
    const n1 = { ...t1, label: "TROUGH_1" };
    const n2 = { ...t2, label: "TROUGH_2" };
    const timeAt = (i: number) => logicalTimestamp(ctx.closed, i);
    const proj = rs.index + 4;
    const confirmGeo = finiteLevel("confirmation", neck, inverse ? "close above neckline" : "close below neckline", rs.index, proj, timeAt);
    const invGeo = finiteLevel("invalidation", inverse ? head.price - vol * 0.15 : head.price + vol * 0.15, "beyond head structure", ls.index, rs.index, timeAt);
    const tgtGeo = finiteLevel("target", target, "head-to-neckline distance from breakdown/breakout", rs.index, proj, timeAt);
    out.push({
      id,
      symbol: ctx.symbol,
      timeframe: ctx.timeframe,
      type,
      category: "reversal",
      direction: inverse ? "bullish" : "bearish",
      formation: closedBreak ? "VALIDATED" : "FORMING",
      confirmation: closedBreak ? "CONFIRMED" : "AWAITING_CONFIRMATION",
      quality,
      formationProgress: closedBreak ? 100 : 72,
      startTime: ls.time,
      endTime: rs.time,
      pivots: [lsP, n1, headP, n2, rsP],
      confirmationPrice: neck,
      breakoutPrice: closedBreak ? after.find((c) => (inverse ? c.close > neck : c.close < neck))?.close ?? null : null,
      invalidationPrice: invGeo.price,
      patternTarget: target,
      patternTargetLow: target * 0.997,
      patternTargetHigh: target * 1.003,
      nearbyResistance: inverse ? neck : Math.max(ls.price, rs.price, head.price),
      nearbySupport: inverse ? Math.min(ls.price, rs.price, head.price) : neck,
      przLow: null,
      przHigh: null,
      potentialEntryLow: neck,
      potentialEntryHigh: neck,
      explanation: inverse
        ? "Inverse head and shoulders: head below both shoulders with a neckline through intervening highs."
        : "Head and shoulders: head above both shoulders with a neckline through intervening troughs.",
      whyDetected: ["LS-Head-RS sequence", "head is the extreme", "usable neckline"],
      whatNeedsToHappen: `Needs a ${ctx.timeframe} close ${inverse ? "above" : "below"} the neckline.`,
      whatWouldInvalidate: ["close beyond the head"],
      confirmationRequirement: `Waiting for a ${ctx.timeframe} close ${inverse ? "above" : "below"} ${neck.toFixed(4)}.`,
      breakdown: [{ name: "Symmetry", score: Math.round(100 - (shoulderGap / vol) * 15), note: "Shoulders" }],
      geometry: sealGeometry({
        drawingComplete: true,
        patternStartIndex: ls.index,
        latestObservedIndex: rs.index,
        projectionEndIndex: proj,
        anchors: [
          anchorFromPivot(lsP, "LEFT_SHOULDER"),
          anchorFromPivot(n1, inverse ? "PEAK_1" : "TROUGH_1"),
          anchorFromPivot(headP, "HEAD"),
          anchorFromPivot(n2, inverse ? "PEAK_2" : "TROUGH_2"),
          anchorFromPivot(rsP, "RIGHT_SHOULDER"),
        ],
        lines: [
          { from: lsP, to: n1, style: "solid", role: "structure", tone: "structure" },
          { from: n1, to: headP, style: "solid", role: "structure", tone: "structure" },
          { from: headP, to: n2, style: "solid", role: "structure", tone: "structure" },
          { from: n2, to: rsP, style: "solid", role: "structure", tone: "structure" },
          { from: n1, to: n2, style: "solid", role: "structure", tone: "structure" },
          { from: n2, to: { ...n2, time: timeAt(proj), index: proj, price: n2.price + ((n2.price - n1.price) / Math.max(1, n2.index - n1.index)) * (proj - n2.index), label: "N-proj" }, style: "dashed", role: "projection", tone: "projection" },
          levelLine(confirmGeo, inverse ? "high" : "low", "breakout", `Potential confirmation ${neck.toFixed(4)}`),
          levelLine(invGeo, inverse ? "low" : "high", "invalidation", `Structural invalidation ${invGeo.price.toFixed(4)}`),
          levelLine(tgtGeo, inverse ? "high" : "low", "target", `Potential target ${target.toFixed(4)}`),
        ],
        actualFillPolygon: [],
        projectedFillPolygon: [],
        zones: [],
        confirmationGeometry: confirmGeo,
        invalidationGeometry: invGeo,
        targetGeometry: tgtGeo,
      }),
      stage: closedBreak ? 8 : 6,
      stageCount: 8,
      detectedAt: ls.time,
      events: [],
    });
  }
  return out;
}

function alternating(pivots: Pivot[]): Pivot[] {
  const out: Pivot[] = [];
  for (const p of [...pivots].sort((a, b) => a.index - b.index)) {
    const last = out[out.length - 1];
    if (!last) {
      out.push(p);
      continue;
    }
    if (p.kind === last.kind) {
      const more = p.kind === "high" ? p.price > last.price : p.price < last.price;
      if (more) out[out.length - 1] = p;
      continue;
    }
    out.push(p);
  }
  return out;
}
