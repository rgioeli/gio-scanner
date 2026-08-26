"use client";

import { X } from "lucide-react";
import { formationConfidenceMeaning, formationLabel, patternName } from "@/lib/patterns/copy";
import { rewardRisk } from "@/lib/patterns/trade";
import type { PpaiSetup } from "@/lib/patterns/ppai/types";
import type { DetectedPattern } from "@/lib/patterns/types";

function money(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: value < 1 ? 4 : 2 }).format(value);
}

function familyStats(pattern: DetectedPattern) {
  const rows: { name: string; value: string }[] = [];
  const byName = (name: string) => pattern.breakdown.find((b) => b.name.toLowerCase().includes(name.toLowerCase()));
  if (pattern.type.includes("flag") || pattern.type.includes("pennant")) {
    const g = pattern.geometry;
    if (g.impulseStartIndex != null && g.impulseEndIndex != null) {
      rows.push({ name: "Impulse length", value: `${g.impulseEndIndex - g.impulseStartIndex} bars` });
    }
    if (g.correctionStartIndex != null && g.latestObservedIndex != null) {
      rows.push({ name: "Correction length", value: `${g.latestObservedIndex - g.correctionStartIndex + 1} bars` });
    }
    const retrace = byName("retrace");
    if (retrace) rows.push({ name: "Retracement", value: retrace.note });
    const slope = pattern.geometry.actualLines?.find((l) => l.tag === "flag-upper" || l.slopeAtrPerBar != null);
    if (slope?.slopeAtrPerBar != null) rows.push({ name: "Flag slope", value: `${slope.slopeAtrPerBar.toFixed(3)} ATR/bar` });
    const eff = byName("efficiency") ?? byName("impulse");
    if (eff) rows.push({ name: "Efficiency", value: eff.note });
    const touches = byName("corrective");
    if (touches) rows.push({ name: "Touches", value: touches.note });
  } else if (pattern.type.includes("triangle") || pattern.type.includes("wedge")) {
    const upper = pattern.geometry.actualLines?.find((l) => l.from.kind === "high");
    const lower = pattern.geometry.actualLines?.find((l) => l.from.kind === "low");
    if (upper?.slopeAtrPerBar != null) rows.push({ name: "Upper slope", value: `${upper.slopeAtrPerBar.toFixed(3)} ATR/bar` });
    if (lower?.slopeAtrPerBar != null) rows.push({ name: "Lower slope", value: `${lower.slopeAtrPerBar.toFixed(3)} ATR/bar` });
    if (pattern.geometry.apexIndex != null && pattern.geometry.latestObservedIndex != null) {
      rows.push({ name: "Apex distance", value: `${pattern.geometry.apexIndex - pattern.geometry.latestObservedIndex} bars` });
    }
    const elig = byName("eligib") ?? byName("contraction");
    if (elig) rows.push({ name: "Contraction", value: elig.note });
  } else if (pattern.harmonicMath) {
    for (const check of pattern.harmonicMath.checks) {
      rows.push({
        name: check.name,
        value: `${check.value == null ? "projected" : check.value.toFixed(3)} · ${check.expected} ${check.pass ? "✓" : ""}`,
      });
    }
  } else if (pattern.type.includes("double") || pattern.type.includes("head")) {
    const neck = byName("neck");
    if (neck) rows.push({ name: "Neckline", value: neck.note });
  }
  return rows;
}

export function PatternSidebar({
  pattern,
  setup,
  scanningMessage,
  highlight,
  onClose,
  onHighlight,
}: {
  pattern: DetectedPattern | null;
  setup: PpaiSetup | null;
  scanningMessage: string;
  highlight: boolean;
  onClose: () => void;
  onHighlight: () => void;
}) {
  if (!pattern) {
    return (
      <aside className="coin-side">
        <p>PPAi</p>
        <h2>{scanningMessage || "Scanning current market structure."}</h2>
        <p>One current setup per timeframe. Pan and zoom do not change the detected structure.</p>
      </aside>
    );
  }
  const frozen = setup?.frozen;
  const stats = familyStats(pattern);
  const anchors = pattern.geometry.anchors.length ? pattern.geometry.anchors : pattern.pivots.map((p) => ({
    id: p.label ?? p.kind,
    role: p.label ?? p.kind,
    candleIndex: p.index,
    timestamp: p.time,
    exactPrice: p.price,
    source: p.source ?? (p.kind === "high" ? "HIGH" : "LOW"),
  }));
  return (
    <aside className="coin-side">
      <button type="button" className="close" onClick={onClose} aria-label="Close pattern details">
        <X size={16} />
      </button>
      <p>PPAi · {setup?.lifecycle ?? pattern.formation}</p>
      <h2>{formationLabel(pattern, setup?.lifecycle, setup?.tradeState)}</h2>
      <div className="grid2">
        <div className="cell"><dt>Pattern</dt><dd>{patternName(pattern.type)}</dd></div>
        <div className="cell"><dt>Type</dt><dd>{pattern.category}</dd></div>
        <div className="cell"><dt>Direction</dt><dd>{pattern.direction}</dd></div>
        <div className="cell"><dt>Timeframe</dt><dd>{pattern.timeframe}</dd></div>
        <div className="cell"><dt>Formation confidence</dt><dd>{Math.round(setup?.formationConfidence ?? pattern.quality)}%</dd></div>
        <div className="cell"><dt>Trade quality</dt><dd>{setup?.tradeQuality ?? "NO_TRADE"}</dd></div>
      </div>
      <p>{formationConfidenceMeaning()}</p>
      {setup?.tradeQuality === "NO_TRADE" && <p>{setup.tradeReason || "Pattern can remain visible without being a trade."}</p>}
      <h3>Pattern summary</h3>
      <p>{pattern.explanation}</p>
      <h3>Key levels</h3>
      <ul className="ppai-levels">
        <li className="lvl-confirm">Confirmation {money(frozen?.entry ?? pattern.confirmationPrice)}</li>
        <li className="lvl-invalid">Invalidation {money(frozen?.stop ?? pattern.invalidationPrice)}</li>
        <li className="lvl-target">Target {money(frozen?.target ?? pattern.patternTarget)}</li>
      </ul>
      {(() => {
        const rr = rewardRisk(pattern, pattern.confirmationPrice ?? pattern.pivots.at(-1)?.price ?? 0);
        return rr != null ? <p>Potential R:R {rr.toFixed(1)}</p> : null;
      })()}
      {stats.length > 0 && (
        <>
          <h3>Pattern statistics</h3>
          <ul>{stats.map((row) => <li key={row.name}>{row.name}: {row.value}</li>)}</ul>
        </>
      )}
      <h3>Anchors</h3>
      <ul>
        {anchors.map((a) => (
          <li key={`${a.role}-${a.candleIndex}`}>
            {a.role} · idx {a.candleIndex} · {money(a.exactPrice)} · {a.source}
          </li>
        ))}
      </ul>
      <h3>What needs to happen next</h3>
      <p>{setup?.nextStep ?? pattern.whatNeedsToHappen}</p>
      {process.env.NODE_ENV === "development" && (
        <>
          <h3>Geometry debug</h3>
          <ul>
            <li>readiness {pattern.geometry.geometryReadiness ?? "—"}</li>
            <li>actual {pattern.geometry.actualGeometryStartIndex ?? "—"} → {pattern.geometry.actualGeometryEndIndex ?? "—"}</li>
            <li>projection {pattern.geometry.projectionStartIndex ?? "—"} → {pattern.geometry.projectionEndIndex ?? "—"}</li>
            <li>upper {pattern.geometry.anchors.filter((a) => a.role.startsWith("UPPER")).map((a) => a.candleIndex).join(",") || "none"}</li>
            <li>lower {pattern.geometry.anchors.filter((a) => a.role.startsWith("LOWER")).map((a) => a.candleIndex).join(",") || "none"}</li>
            <li>actual polygon {pattern.geometry.actualFillPolygon.length}</li>
            <li>projected polygon {pattern.geometry.projectedFillPolygon.length}</li>
            <li>containment {pattern.geometry.containmentRatio == null ? "—" : `${(pattern.geometry.containmentRatio * 100).toFixed(0)}%`}</li>
            <li>violations {pattern.geometry.boundaryViolationCount ?? "—"}</li>
          </ul>
        </>
      )}
      <button type="button" className="primary" onClick={onHighlight}>
        {highlight ? "Clear highlight" : "Highlight pattern"}
      </button>
    </aside>
  );
}
