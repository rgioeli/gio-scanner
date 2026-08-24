"use client";

import { X } from "lucide-react";
import { formationLabel, patternName } from "@/lib/patterns/copy";
import { rewardRisk } from "@/lib/patterns/trade";
import type { DetectedPattern } from "@/lib/patterns/types";

function money(value: number | null) {
  if (value == null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: value < 1 ? 4 : 2 }).format(value);
}

export function PatternSidebar({
  pattern,
  others,
  highlight,
  onClose,
  onHighlight,
  onSelectOther,
}: {
  pattern: DetectedPattern | null;
  others: DetectedPattern[];
  highlight: boolean;
  onClose: () => void;
  onHighlight: () => void;
  onSelectOther: (item: DetectedPattern) => void;
}) {
  if (!pattern) {
    return (
      <aside className="coin-side">
        <p>Pattern details</p>
        <h2>Click a pattern on the chart</h2>
        <p>Overlays sit on the candles they were detected from. Click a filled shape or label to inspect it here.</p>
      </aside>
    );
  }
  const ppai = pattern.formation === "CANDIDATE" || pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION";
  return (
    <aside className="coin-side">
      <button type="button" className="close" onClick={onClose} aria-label="Close pattern details">
        <X size={16} />
      </button>
      <p>{ppai ? "PPAi" : "Validated"}</p>
      <h2>{formationLabel(pattern)}</h2>
      <div className="grid2">
        <div className="cell"><dt>Pattern</dt><dd>{patternName(pattern.type)}</dd></div>
        <div className="cell"><dt>Type</dt><dd>{pattern.category}</dd></div>
        <div className="cell"><dt>Direction</dt><dd>{pattern.direction}</dd></div>
        <div className="cell"><dt>Timeframe</dt><dd>{pattern.timeframe}</dd></div>
        <div className="cell"><dt>Quality</dt><dd>{pattern.quality}/100</dd></div>
        {ppai && <div className="cell"><dt>Formation</dt><dd>{pattern.formationProgress}%</dd></div>}
      </div>
      <p>Confirmation {money(pattern.confirmationPrice)}</p>
      <p>Stop loss {money(pattern.invalidationPrice)}</p>
      <p>{ppai ? "Take profit (projected)" : "Take profit"} {money(pattern.patternTarget)}</p>
      {(() => {
        const rr = rewardRisk(pattern, pattern.confirmationPrice ?? pattern.pivots.at(-1)?.price ?? 0);
        return rr != null ? <p>Potential R:R {rr.toFixed(1)}</p> : null;
      })()}
      {pattern.przLow != null && pattern.przHigh != null && <p>Projected D / PRZ {money(pattern.przLow)} – {money(pattern.przHigh)}</p>}
      <p>{pattern.explanation}</p>
      <h3>Why this was detected</h3>
      <ul>{pattern.whyDetected.map((w) => <li key={w}>{w}</li>)}</ul>
      <h3>What needs to happen next</h3>
      <p>{pattern.whatNeedsToHappen}</p>
      <h3>What would invalidate this idea</h3>
      <ul>{pattern.whatWouldInvalidate.map((w) => <li key={w}>{w}</li>)}</ul>
      <h3>Rule breakdown</h3>
      <ul>{pattern.breakdown.map((b) => <li key={b.name}>{b.name}: {b.note}</li>)}</ul>
      {pattern.harmonicMath && (
        <details className="coin-math">
          <summary>Pattern Math</summary>
          <p>Geometry: {pattern.harmonicMath.geometryValid ? "Valid" : "Invalid"}</p>
          <p>Pivot quality {pattern.harmonicMath.pivotQuality}/100</p>
          <p>PRZ quality {pattern.harmonicMath.przQuality}/100</p>
          <p>Pattern quality {pattern.quality}/100</p>
          <p>Tolerance {pattern.harmonicMath.tolerance} ({pattern.harmonicMath.profile})</p>
          <ul>
            {pattern.harmonicMath.checks.map((c) => (
              <li key={c.name}>
                {c.name}: {c.value == null ? "pending" : c.value.toFixed(3)} · {c.expected} · {c.pass ? "pass" : "fail"}
              </li>
            ))}
          </ul>
          {pattern.harmonicMath.prz.xa786 != null && <p>0.786 XA {pattern.harmonicMath.prz.xa786.toFixed(4)}</p>}
          {pattern.harmonicMath.prz.bcProjection && <p>BC projection {pattern.harmonicMath.prz.bcProjection[0].toFixed(4)} – {pattern.harmonicMath.prz.bcProjection[1].toFixed(4)}</p>}
          {pattern.harmonicMath.prz.abEqualsCd != null && <p>AB=CD {pattern.harmonicMath.prz.abEqualsCd.toFixed(4)}</p>}
        </details>
      )}
      {others.length > 0 && (
        <>
          <h3>Other possible interpretations</h3>
          {others.map((item) => (
            <button key={item.id} type="button" onClick={() => onSelectOther(item)}>
              {formationLabel(item)} · {item.quality}/100
            </button>
          ))}
        </>
      )}
      <button type="button" className="primary" onClick={onHighlight}>
        {highlight ? "Clear highlight" : "Highlight pattern"}
      </button>
    </aside>
  );
}
