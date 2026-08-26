import { atr } from "@/lib/patterns/geometry";
import { classifyStructure } from "./structure";
import { hardEligible } from "./eligibility";
import { isCurrent } from "./window";
import { auditPatternGeometry } from "./geometry-audit";
import type { DetectedPattern } from "@/lib/patterns/types";
import type { Candle, Timeframe } from "@/lib/types";

function line(label: string, value: string | number | null | undefined) {
  if (value == null || value === "") return `${label}: —`;
  return `${label}: ${value}`;
}

export function dumpPatternGeometry(pattern: DetectedPattern, closed: Candle[], timeframe: Timeframe): string {
  const g = pattern.geometry;
  const start = g.patternStartIndex ?? pattern.patternStartIndex;
  const latest = g.latestObservedIndex ?? pattern.lastObservedPatternIndex;
  const proj = g.projectionEndIndex ?? pattern.projectionEndIndex;
  const vol = atr(closed) || 1;
  const audit = auditPatternGeometry(pattern, closed, vol);
  const recency = isCurrent(pattern, closed, timeframe);
  const elig = hardEligible(pattern, classifyStructure(closed));
  const actualLines = g.actualLines ?? g.lines.filter((l) => l.role !== "projection");
  const upper = actualLines.find((l) => l.from.kind === "high" && l.to.kind === "high");
  const lower = actualLines.find((l) => l.from.kind === "low" && l.to.kind === "low");
  const impulse = actualLines.find((l) => l.tag === "impulse");
  const retrace = pattern.breakdown.find((b) => /retrace/i.test(b.name));
  const actualIdx = (g.actualFillPolygon ?? []).map((p) => p.candleIndex);
  const projIdx = (g.projectedFillPolygon ?? []).map((p) => p.candleIndex);
  const rows = [
    `Pattern: ${pattern.type}`,
    `Pattern ID: ${pattern.id}`,
    `State: ${pattern.formation} / ${pattern.confirmation}`,
    line("Geometry readiness", g.geometryReadiness ?? null),
    line("Owned candle range", start != null && latest != null ? `${start} → ${latest}` : null),
    line("Actual geometry", g.actualGeometryStartIndex != null && g.actualGeometryEndIndex != null ? `${g.actualGeometryStartIndex} → ${g.actualGeometryEndIndex}` : null),
    line("Projection", g.projectionStartIndex != null && proj != null ? `${g.projectionStartIndex} → ${proj}` : proj ?? null),
    line("Containment", g.containmentRatio != null ? `${(g.containmentRatio * 100).toFixed(0)}%` : null),
    line("Boundary violations", g.boundaryViolationCount ?? null),
    "",
    "Anchors:",
    ...(g.anchors.length
      ? g.anchors.map((a) => `  ${a.role} idx ${a.candleIndex} t ${a.timestamp} px ${a.exactPrice} src ${a.source}`)
      : ["  —"]),
    "",
    line("Impulse", impulse ? `${impulse.from.index} @ ${impulse.from.price} → ${impulse.to.index} @ ${impulse.to.price}` : null),
    line("Correction start", g.correctionStartIndex ?? pattern.correctionStartIndex ?? null),
    "",
    "Upper boundary:",
    line("  anchors", upper ? `${upper.from.index} → ${upper.to.index}` : null),
    line("  slope px/bar", upper?.slopePricePerBar ?? null),
    line("  slope ATR/bar", upper?.slopeAtrPerBar ?? null),
    "Lower boundary:",
    line("  anchors", lower ? `${lower.from.index} → ${lower.to.index}` : null),
    line("  slope px/bar", lower?.slopePricePerBar ?? null),
    line("  slope ATR/bar", lower?.slopeAtrPerBar ?? null),
    "",
    line("Actual polygon range", actualIdx.length ? `${Math.min(...actualIdx)} → ${Math.max(...actualIdx)}` : "none"),
    line("Projected polygon range", projIdx.length ? `${Math.min(...projIdx)} → ${Math.max(...projIdx)}` : "none"),
    line("Retracement", retrace?.note ?? null),
    line("Confirmation method", g.confirmationGeometry?.method ?? pattern.confirmationRequirement),
    line("Confirmation price", g.confirmationGeometry?.price ?? pattern.confirmationPrice),
    line("Confirmation span", g.confirmationGeometry ? `${g.confirmationGeometry.startIndex} → ${g.confirmationGeometry.endIndex}` : null),
    line("Invalidation", g.invalidationGeometry?.price ?? pattern.invalidationPrice),
    line("Target", g.targetGeometry?.price ?? pattern.patternTarget),
    line("Target method", g.targetGeometry?.method ?? pattern.targetMethodology),
    "",
    `Audit: ${audit.valid ? "PASS" : "FAIL"} ${audit.failures.join("; ") || "none"}`,
    `Recency: ${recency ? "PASS" : "FAIL"}`,
    `Eligibility: ${elig.ok ? "PASS" : elig.reason}`,
  ];
  return rows.join("\n");
}
