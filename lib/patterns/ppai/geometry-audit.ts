import { geometryAuditRules } from "@/lib/patterns/config";
import type { Candle } from "@/lib/types";
import type { DetectedPattern, GeometryAudit, GeometryLine, PatternType, Pivot } from "@/lib/patterns/types";

type Bound = { line: GeometryLine; at: (i: number) => number; slope: number };

function ownedRange(pattern: DetectedPattern, closed: Candle[]) {
  const start = pattern.patternStartIndex ?? pattern.geometry.patternStartIndex ?? Math.min(...pattern.pivots.map((p) => p.index));
  const end = pattern.lastObservedPatternIndex ?? pattern.geometry.latestObservedIndex ?? Math.max(...pattern.pivots.map((p) => p.index));
  return {
    start: Math.max(0, Math.min(start, closed.length - 1)),
    end: Math.max(0, Math.min(end, closed.length - 1)),
  };
}

function lineAt(line: GeometryLine): Bound {
  const slope = (line.to.price - line.from.price) / Math.max(1, line.to.index - line.from.index);
  return { line, slope, at: (i: number) => line.from.price + slope * (i - line.from.index) };
}

function structureBounds(pattern: DetectedPattern): { upper: Bound | null; lower: Bound | null; impulse: Bound | null } {
  const structure = pattern.geometry.lines.filter((l) => l.role === "structure");
  const impulse = structure.find((l) => l.from.kind !== l.to.kind) ?? null;
  const uppers = structure.filter((l) => l.from.kind === "high" && l.to.kind === "high");
  const lowers = structure.filter((l) => l.from.kind === "low" && l.to.kind === "low");
  return {
    upper: uppers[0] ? lineAt(uppers[0]!) : null,
    lower: lowers[0] ? lineAt(lowers[0]!) : null,
    impulse: impulse ? lineAt(impulse) : null,
  };
}

function envelopeStart(pattern: DetectedPattern, upper: Bound | null, lower: Bound | null, start: number) {
  if (pattern.type.includes("flag") || pattern.type.includes("pennant")) {
    const u = upper?.line.from.index ?? start;
    const l = lower?.line.from.index ?? start;
    return Math.max(start, Math.min(u, l));
  }
  if (pattern.type.includes("triangle") || pattern.type.includes("wedge")) {
    const u = upper?.line.from.index ?? start;
    const l = lower?.line.from.index ?? start;
    return Math.max(start, u, l);
  }
  return start;
}

function alternatingScore(pivots: Pivot[]): { score: number; fail: boolean; gapFrac: number } {
  const seq = [...pivots].sort((a, b) => a.index - b.index);
  if (seq.length < 3) return { score: 55, fail: false, gapFrac: 0 };
  let flips = 0;
  for (let i = 1; i < seq.length; i++) if (seq[i]!.kind !== seq[i - 1]!.kind) flips += 1;
  const span = Math.max(1, seq[seq.length - 1]!.index - seq[0]!.index);
  const maxGap = seq.slice(1).reduce((m, p, i) => Math.max(m, p.index - seq[i]!.index), 0);
  const gapFrac = maxGap / span;
  const altRatio = flips / Math.max(1, seq.length - 1);
  const fail = seq.length >= 4 && altRatio < 0.45;
  return { score: Math.round(altRatio * 100 - (gapFrac > geometryAuditRules.maxTouchGapFrac ? 18 : 0)), fail, gapFrac };
}

function widthPath(upper: Bound, lower: Bound, start: number, end: number) {
  const span = Math.max(1, end - start);
  const at = (frac: number) => Math.abs(upper.at(start + Math.round(span * frac)) - lower.at(start + Math.round(span * frac)));
  return { w0: at(0), w25: at(0.25), w50: at(0.5), w75: at(0.75), w100: at(1) };
}

function channelLike(type: PatternType) {
  return type.includes("flag") || type.includes("pennant") || type.includes("triangle") || type.includes("wedge");
}

function partialChannel(pattern: DetectedPattern, upper: Bound | null, lower: Bound | null) {
  if (pattern.geometry.geometryReadiness === "PARTIAL" || pattern.geometry.geometryReadiness === "BOUNDARIES_READY") {
    return true;
  }
  if (pattern.confirmation === "CONFIRMED" && (pattern.type.includes("flag") || pattern.type.includes("pennant") || pattern.type.includes("triangle") || pattern.type.includes("wedge"))) {
    return true;
  }
  if (!(pattern.type.includes("flag") || pattern.type.includes("pennant"))) return false;
  return pattern.formation === "CANDIDATE" || !upper || !lower;
}

export function auditPatternGeometry(pattern: DetectedPattern, closed: Candle[], vol: number): GeometryAudit {
  const failures: string[] = [];
  const penalties: string[] = [];
  const { start, end } = ownedRange(pattern, closed);
  const { upper, lower } = structureBounds(pattern);
  const envStart = envelopeStart(pattern, upper, lower, start);
  const wickTol = vol * geometryAuditRules.wickTolAtr;
  const closeTol = vol * geometryAuditRules.closeTolAtr;
  let closeViol = 0;
  let wickViol = 0;
  let inside = 0;
  let major = 0;
  let bars = 0;

  if (end < start) failures.push("Owned range is inverted.");
  const duration = Math.max(1, end - start);
  if (start < 0 || pattern.pivots.some((p) => p.index < start - 2 || p.index > end + 8)) {
    failures.push("Anchors fall outside the owned structural segment.");
  }

  if (upper && lower && !partialChannel(pattern, upper, lower) && envStart <= end) {
    for (let i = envStart; i <= end; i++) {
      const c = closed[i];
      if (!c) continue;
      bars += 1;
      const u = upper.at(i);
      const l = lower.at(i);
      const hi = Math.max(u, l);
      const lo = Math.min(u, l);
      const contained = c.high <= hi + wickTol && c.low >= lo - wickTol;
      if (contained) inside += 1;
      const closeAbove = c.close > hi + closeTol;
      const closeBelow = c.close < lo - closeTol;
      if (closeAbove) closeViol += 1;
      if (closeBelow) closeViol += 1;
      if (c.high > hi + wickTol && c.close <= hi + closeTol) wickViol += 1;
      if (c.low < lo - wickTol && c.close >= lo - closeTol) wickViol += 1;
      if (closeAbove || closeBelow) major += 1;
    }
  } else if (upper && !partialChannel(pattern, upper, lower)) {
    for (let i = envStart; i <= end; i++) {
      const c = closed[i];
      if (!c) continue;
      bars += 1;
      if (c.close > upper.at(i) + closeTol) closeViol += 1;
      if (c.high > upper.at(i) + wickTol && c.close <= upper.at(i) + closeTol) wickViol += 1;
    }
  }

  const insideRatio = bars ? inside / bars : 1;
  const alt = alternatingScore(
    pattern.pivots.filter((p) => {
      const from = pattern.geometry.correctionStartIndex ?? start;
      return p.index >= from && p.index <= end;
    }),
  );

  if (channelLike(pattern.type) && !partialChannel(pattern, upper, lower) && upper && lower) {
    const minContain =
      pattern.type.includes("wedge")
        ? geometryAuditRules.minContainmentWedge
        : pattern.type.includes("triangle")
          ? geometryAuditRules.minContainmentTriangle
          : geometryAuditRules.minContainmentChannel;
    if (insideRatio < minContain) failures.push(`Containment ${(insideRatio * 100).toFixed(0)}% is below the structural envelope.`);
    if (closeViol > geometryAuditRules.maxCloseViolations) failures.push(`Repeated closed-candle violations (${closeViol}) of supposed intact boundaries.`);
    if (major > geometryAuditRules.maxMajorViolations + 1) failures.push("Price repeatedly trades through the claimed structure.");
    if (alt.fail && !(pattern.type.includes("flag") || pattern.type.includes("pennant"))) failures.push("Boundary interactions are not chronologically alternating.");
    if (alt.gapFrac > geometryAuditRules.maxTouchGapFrac + 0.12) failures.push("Touches are clustered with a large unexplained gap.");
    const w = widthPath(upper, lower, envStart, end);
    const contracting = w.w100 <= w.w0 * geometryAuditRules.minContraction;
    if ((pattern.type.includes("triangle") || pattern.type.includes("wedge") || pattern.type.includes("pennant")) && !contracting) {
      failures.push("Owned width does not contract.");
    }
    if (pattern.type.includes("wedge")) {
      const slopeGap = Math.abs(upper.slope - lower.slope);
      if (slopeGap < vol * geometryAuditRules.channelVsWedgeSlopeAtr) {
        failures.push("Wedge slopes are indistinguishable from a parallel channel/trend.");
      }
    }
    if (pattern.type === "ascending_triangle" && Math.abs(upper.slope) > vol * 0.04) {
      penalties.push("Ascending resistance is not convincingly flat.");
    }
    if (pattern.type === "descending_triangle" && Math.abs(lower.slope) > vol * 0.04) {
      penalties.push("Descending support is not convincingly flat.");
    }
  }

  if (pattern.type === "double_top" || pattern.type === "double_bottom") {
    const extremes = pattern.pivots.filter((p) => p.kind === (pattern.type === "double_top" ? "high" : "low"));
    const window = closed.slice(start, end + 1);
    if (window.length && extremes.length >= 2) {
      const localExt = pattern.type === "double_top" ? Math.max(...window.map((c) => c.high)) : Math.min(...window.map((c) => c.low));
      const off = extremes.reduce((s, p) => s + Math.abs(p.price - localExt), 0) / extremes.length;
      if (off > vol * 0.85) failures.push("Double extremes are not the structural high/low of the owned reversal.");
    }
    const neck = pattern.pivots.find((p) => /neck/i.test(p.label ?? ""));
    if (!neck) penalties.push("Neckline pivot is weakly labeled.");
  }

  if (pattern.type.includes("head")) {
    const labels = pattern.pivots.map((p) => (p.label ?? "").toUpperCase());
    const seqOk =
      (labels.some((l) => l.includes("LS") || l === "LEFT_SHOULDER") &&
        labels.some((l) => l.includes("HEAD") || l === "H") &&
        labels.some((l) => l.includes("RS") || l === "RIGHT_SHOULDER") &&
        pattern.pivots.length >= 5) ||
      pattern.pivots.length >= 5;
    const ordered = [...pattern.pivots].sort((a, b) => a.index - b.index);
    if (ordered.length < 5) failures.push("Head and shoulders requires a five-pivot sequence.");
    else {
      const [ls, t1, head, t2, rs] = ordered;
      const inverse = pattern.type.includes("inverse");
      const kindsOk = inverse
        ? ls!.kind === "low" && t1!.kind === "high" && head!.kind === "low" && t2!.kind === "high" && rs!.kind === "low"
        : ls!.kind === "high" && t1!.kind === "low" && head!.kind === "high" && t2!.kind === "low" && rs!.kind === "high";
      if (!kindsOk) failures.push("H&S pivot kinds are not LS → trough → Head → trough → RS.");
      void seqOk;
    }
  }

  if (pattern.type === "gartley" || pattern.type === "cypher") {
    const xa = pattern.pivots.slice(0, 2);
    if (xa.length === 2 && Math.abs(xa[0]!.price - xa[1]!.price) < vol * 1.05) {
      failures.push("Harmonic XA is noise-scale, not a significant swing.");
    }
  }

  if (
    pattern.geometry.drawingComplete === false &&
    pattern.formation !== "CANDIDATE" &&
    pattern.geometry.geometryReadiness !== "PARTIAL" &&
    pattern.geometry.geometryReadiness !== "BOUNDARIES_READY"
  ) {
    failures.push("Incomplete drawing geometry cannot be displayed as a formed pattern.");
  }

  const last = closed.at(-1);
  const age = last && pattern.pivots.length ? closed.length - 1 - Math.max(...pattern.pivots.map((p) => p.index)) : 99;
  const currentnessScore = Math.max(0, 100 - age * 3);

  const containmentScore = Math.round(insideRatio * 100);
  const violationScore = Math.max(0, 100 - closeViol * 22 - wickViol * 4);
  const contractionScore =
    upper && lower ? Math.round(Math.min(100, (1 - widthPath(upper, lower, envStart, end).w100 / Math.max(widthPath(upper, lower, envStart, end).w0, 1e-9)) * 140)) : 70;
  const ownershipScore = failures.some((f) => /outside|inverted/i.test(f)) ? 30 : 88;
  const touchScore = Math.max(20, Math.min(100, 40 + pattern.pivots.length * 10 - Math.round(alt.gapFrac * 40)));
  const geometryExplanationScore = Math.round(
    (ownershipScore + containmentScore + Math.max(0, alt.score) + touchScore + violationScore + contractionScore + currentnessScore) / 7,
  );

  if (wickViol >= 4) penalties.push("Multiple wick probes through the envelope.");
  if (insideRatio < 0.88 && insideRatio >= 0.74) penalties.push("Containment is usable but imperfect.");

  const valid = failures.length === 0;
  const audit: GeometryAudit = {
    valid,
    ownershipScore,
    containmentScore,
    alternationScore: Math.max(0, alt.score),
    touchScore,
    violationScore,
    contractionScore,
    currentnessScore,
    geometryExplanationScore,
    closeViolationCount: closeViol,
    wickViolationCount: wickViol,
    insideEnvelopeRatio: insideRatio,
    failures,
    penalties,
  };

  if (process.env.PPAI_DEBUG === "1") {
    console.debug("[ppai-audit]", pattern.type, valid ? "PASS" : "FAIL", {
      owned: `${start}→${end}`,
      closeViol,
      wickViol,
      insideRatio,
      alt: alt.score,
      failures,
      penalties,
      geometryExplanationScore,
    });
  }
  return audit;
}

export function applyAuditToPattern(pattern: DetectedPattern, closed: Candle[], vol: number): DetectedPattern | null {
  const audit = auditPatternGeometry(pattern, closed, vol);
  if (!audit.valid) return null;
  let quality = pattern.quality;
  if (audit.geometryExplanationScore < 72) quality = Math.max(55, quality - 6);
  if (audit.penalties.length) quality = Math.max(55, quality - audit.penalties.length * 2);
  return { ...pattern, quality, geometryAudit: audit };
}
