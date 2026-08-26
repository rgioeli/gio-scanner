import { evaluateCypher } from "./detectors/cypher";
import { evaluateGartley } from "./detectors/gartley";
import { completionHorizonBars, ppaiRecencyBars } from "./config";
import type {
  DetectedPattern,
  DetectorContext,
  FormationState,
  LifecycleTrace,
  Pivot,
} from "./types";

export const DEAD_FORMATIONS: FormationState[] = ["INVALIDATED", "EXPIRED", "SUPERSEDED"];

export function isDeadFormation(state: FormationState): boolean {
  return DEAD_FORMATIONS.includes(state);
}

export function isPpaiFormation(state: FormationState): boolean {
  return state === "CANDIDATE" || state === "FORMING" || state === "NEAR_COMPLETION";
}

export function labeledPivot(pattern: DetectedPattern, label: string): Pivot | undefined {
  return pattern.pivots.find((p) => p.label === label);
}

export function latestStructurePivot(pattern: DetectedPattern): Pivot | null {
  const real = pattern.pivots.filter((p) => p.label !== "D" || pattern.formation === "VALIDATED");
  const withoutProjected = pattern.formation === "VALIDATED" ? pattern.pivots : pattern.pivots.filter((p) => p.label !== "D");
  const list = withoutProjected.length ? withoutProjected : real;
  return list.at(-1) ?? null;
}

function snap(p?: Pivot) {
  return p ? { index: p.index, time: p.time, price: p.price } : undefined;
}

function markDead(
  pattern: DetectedPattern,
  formation: "INVALIDATED" | "EXPIRED" | "SUPERSEDED",
  reason: string,
  at: number,
  trace: Omit<LifecycleTrace, "formation" | "stillActiveReason">,
): DetectedPattern {
  return {
    ...pattern,
    formation,
    deathAt: at,
    deathReason: reason,
    whatNeedsToHappen: reason,
    lifecycle: {
      ...trace,
      formation,
      stillActiveReason: reason,
    },
  };
}

function confirmCypherReversal(pattern: DetectedPattern, ctx: DetectorContext): DetectedPattern {
  const b = labeledPivot(pattern, "B");
  const d = labeledPivot(pattern, "D");
  if (!b || !d) return pattern;
  const long = pattern.direction === "bullish";
  for (const bar of ctx.closed) {
    if (bar.time <= d.time) continue;
    if (long ? bar.close > b.price : bar.close < b.price) {
      return {
        ...pattern,
        confirmation: "CONFIRMED",
        confirmationPrice: b.price,
        breakoutPrice: bar.close,
        events: [...(pattern.events ?? []), { at: bar.time, formation: "VALIDATED", confirmation: "CONFIRMED", note: "Reversal close through B" }],
      };
    }
  }
  return pattern;
}

export function applyLifecycle(pattern: DetectedPattern, ctx: DetectorContext): DetectedPattern {
  if (pattern.formation === "VALIDATED") {
    const last = ctx.closed[ctx.closed.length - 1];
    const latest = latestStructurePivot(pattern);
    const structureBars = Math.max(1, (latest?.index ?? 0) - (pattern.pivots[0]?.index ?? 0));
    const expirationThreshold = completionHorizonBars(ctx.timeframe, pattern.category, structureBars);
    const recencyThreshold = ppaiRecencyBars(ctx.timeframe, pattern.category);
    const viewportEndIndex = Math.max(0, ctx.closed.length - 1);
    let next = pattern;
    if (pattern.type === "cypher" && pattern.confirmation !== "CONFIRMED") {
      next = confirmCypherReversal(pattern, ctx);
    }
    return {
      ...next,
      lifecycle: {
        patternId: pattern.id,
        x: snap(labeledPivot(pattern, "X") ?? pattern.pivots[0]),
        a: snap(labeledPivot(pattern, "A") ?? pattern.pivots[1]),
        b: snap(labeledPivot(pattern, "B") ?? pattern.pivots[2]),
        c: snap(labeledPivot(pattern, "C") ?? latestStructurePivot(pattern) ?? undefined),
        projectedD: { low: pattern.przLow, high: pattern.przHigh },
        viewportEndIndex,
        barsSinceLatestPivot: last && latest ? viewportEndIndex - latest.index : 0,
        formation: "VALIDATED",
        expirationThreshold,
        recencyThreshold,
        stillActiveReason: next.confirmation === "CONFIRMED" ? "reversal confirmation closed" : "validated historical structure",
      },
    };
  }

  if (pattern.category === "harmonic") return applyHarmonicLifecycle(pattern, ctx);
  return applyGenericPpaiLifecycle(pattern, ctx);
}

function baseTrace(pattern: DetectedPattern, ctx: DetectorContext, latest: Pivot | null, expirationThreshold: number, recencyThreshold: number): Omit<LifecycleTrace, "formation" | "stillActiveReason"> {
  const viewportEndIndex = Math.max(0, ctx.closed.length - 1);
  return {
    patternId: pattern.id,
    x: snap(labeledPivot(pattern, "X") ?? pattern.pivots[0]),
    a: snap(labeledPivot(pattern, "A") ?? pattern.pivots[1]),
    b: snap(labeledPivot(pattern, "B") ?? pattern.pivots[2]),
    c: snap(labeledPivot(pattern, "C") ?? latest ?? undefined),
    projectedD: { low: pattern.przLow, high: pattern.przHigh },
    viewportEndIndex,
    barsSinceLatestPivot: (() => {
      const owned = pattern.lastObservedPatternIndex ?? latest?.index;
      return owned != null ? Math.max(0, viewportEndIndex - owned) : viewportEndIndex;
    })(),
    expirationThreshold,
    recencyThreshold,
  };
}

export function applyHarmonicLifecycle(pattern: DetectedPattern, ctx: DetectorContext): DetectedPattern {
  const x = labeledPivot(pattern, "X");
  const a = labeledPivot(pattern, "A");
  const c = labeledPivot(pattern, "C");
  const last = ctx.closed[ctx.closed.length - 1];
  if (!x || !a || !c || !last) return pattern;

  const structureBars = Math.max(1, c.index - x.index);
  const expirationThreshold = completionHorizonBars(ctx.timeframe, "harmonic", structureBars);
  const recencyThreshold = ppaiRecencyBars(ctx.timeframe, "harmonic");
  const trace = baseTrace(pattern, ctx, c, expirationThreshold, recencyThreshold);
  const xa = Math.abs(a.price - x.price);
  const przLow = pattern.przLow;
  const przHigh = pattern.przHigh;
  const dIsLow = c.kind === "high";
  const atr = ctx.atr || xa * 0.02;

  const afterC = ctx.pivots.filter((p) => p.index > c.index);
  const start = Math.min(ctx.closed.length, c.index + 1);

  for (let i = start; i < ctx.closed.length; i++) {
    const bar = ctx.closed[i]!;
    const barsSinceC = i - c.index;

    if (dIsLow) {
      const cBreak = Math.max(atr * 0.5, xa * 0.02);
      if (bar.high > c.price + cBreak) {
        return markDead(pattern, "INVALIDATED", "Required C pivot was broken before D could form.", bar.time, { ...trace, barsSinceLatestPivot: barsSinceC, viewportEndIndex: i });
      }
      if (przLow != null && bar.close < przLow - atr && bar.low < przLow - atr) {
        return markDead(pattern, "INVALIDATED", "Price traveled materially beyond the viable PRZ path.", bar.time, { ...trace, barsSinceLatestPivot: barsSinceC, viewportEndIndex: i });
      }
      if (bar.close > a.price + cBreak) {
        return markDead(pattern, "INVALIDATED", "New swing exceeded XA geometry required for the projected D.", bar.time, { ...trace, barsSinceLatestPivot: barsSinceC, viewportEndIndex: i });
      }
    } else {
      const cBreak = Math.max(atr * 0.5, xa * 0.02);
      if (bar.low < c.price - cBreak) {
        return markDead(pattern, "INVALIDATED", "Required C pivot was broken before D could form.", bar.time, { ...trace, barsSinceLatestPivot: barsSinceC, viewportEndIndex: i });
      }
      if (przHigh != null && bar.close > przHigh + atr && bar.high > przHigh + atr) {
        return markDead(pattern, "INVALIDATED", "Price traveled materially beyond the viable PRZ path.", bar.time, { ...trace, barsSinceLatestPivot: barsSinceC, viewportEndIndex: i });
      }
      if (bar.close < a.price - cBreak) {
        return markDead(pattern, "INVALIDATED", "New swing exceeded XA geometry required for the projected D.", bar.time, { ...trace, barsSinceLatestPivot: barsSinceC, viewportEndIndex: i });
      }
    }

    const majorAfter = afterC.find((p) => p.index <= i && p.index > c.index && Math.abs(p.price - c.price) > xa * 0.35);
    if (majorAfter && przLow != null && przHigh != null) {
      const inPrz = majorAfter.price >= przLow && majorAfter.price <= przHigh;
      if (!inPrz) {
        return markDead(
          pattern,
          "SUPERSEDED",
          "Newer major swing structure formed after C; the original projection no longer describes current structure.",
          bar.time,
          { ...trace, barsSinceLatestPivot: barsSinceC, viewportEndIndex: i },
        );
      }
    }

    if (barsSinceC > expirationThreshold) {
      return markDead(
        pattern,
        "EXPIRED",
        "Pattern did not complete within its valid structural window.",
        bar.time,
        { ...trace, barsSinceLatestPivot: barsSinceC, viewportEndIndex: i },
      );
    }

    const dPivotNow = afterC.find(
      (p) =>
        p.index === i &&
        p.kind !== c.kind &&
        przLow != null &&
        przHigh != null &&
        p.price >= przLow &&
        p.price <= przHigh,
    );
    if (dPivotNow && x && a) {
      const b = labeledPivot(pattern, "B");
      if (b) {
        const evaled =
          pattern.type === "cypher"
            ? evaluateCypher(x, a, b, c, atr, { ...dPivotNow, label: "D" })
            : evaluateGartley(x, a, b, c, atr, { ...dPivotNow, label: "D" });
        if (evaled.ok) {
          return {
            ...pattern,
            formation: "VALIDATED",
            confirmation: "NONE",
            formationProgress: 100,
            stage: pattern.stageCount,
            endTime: dPivotNow.time,
            quality: evaled.quality,
            harmonicMath: evaled.math,
            pivots: [...pattern.pivots.filter((p) => p.label !== "D"), { ...dPivotNow, label: "D" }],
            confirmationPrice: b.price,
            invalidationPrice: pattern.direction === "bullish" ? x.price - atr * 0.15 : x.price + atr * 0.15,
            patternTarget: a.price,
            geometry: {
              ...pattern.geometry,
              lines: [
                ...pattern.geometry.lines.filter((l) => l.role !== "projection"),
                { from: c, to: { ...dPivotNow, label: "D" }, style: "solid", role: "structure", tone: "structure" },
              ],
              captions: [
                ...(pattern.geometry.captions ?? []).filter((cap) => !/Projected D/i.test(cap.text)),
                { time: dPivotNow.time, price: dPivotNow.price, text: `D · ${evaled.math.actualDRatio?.toFixed(3) ?? ""} XC ✓` },
              ],
              anchors: [...pattern.geometry.anchors.filter((a) => a.role !== "D"), { id: "D", candleIndex: dPivotNow.index, timestamp: dPivotNow.time, exactPrice: dPivotNow.price, source: dPivotNow.kind === "high" ? "HIGH" : "LOW", role: "D" }],
            },
            deathAt: undefined,
            deathReason: undefined,
            lifecycle: {
              ...trace,
              barsSinceLatestPivot: barsSinceC,
              viewportEndIndex: i,
              formation: "VALIDATED",
              stillActiveReason: "D pivot completed inside the PRZ and full harmonic ratios passed",
            },
          };
        }
        if (pattern.type === "cypher") {
          return markDead(pattern, "INVALIDATED", "Actual D failed the 0.786 XC Cypher rule.", bar.time, { ...trace, barsSinceLatestPivot: barsSinceC, viewportEndIndex: i });
        }
      }
    }

    if (przLow != null && przHigh != null && bar.low <= przHigh && bar.high >= przLow) {
      const nearState = "NEAR_COMPLETION" as const;
      pattern = {
        ...pattern,
        formation: nearState,
        formationProgress: 90,
        lifecycle: {
          ...trace,
          barsSinceLatestPivot: barsSinceC,
          viewportEndIndex: i,
          formation: nearState,
          stillActiveReason: "Price is in the projected PRZ; waiting for a completed D pivot and full ratio validation",
        },
      };
    }
  }

  const barsSinceC = trace.barsSinceLatestPivot;
  if (barsSinceC > recencyThreshold) {
    return markDead(
      pattern,
      "SUPERSEDED",
      "Candidate is no longer current relative to the right edge of this viewport.",
      last.time,
      trace,
    );
  }

  const przMid = przLow != null && przHigh != null ? (przLow + przHigh) / 2 : last.close;
  const dist = Math.abs(last.close - przMid);
  const near = dist <= atr * 1.25;
  const formation: FormationState = near ? "NEAR_COMPLETION" : pattern.formation === "CANDIDATE" ? "CANDIDATE" : "FORMING";
  return {
    ...pattern,
    formation,
    formationProgress: near ? 90 : pattern.formationProgress,
    endTime: last.time,
    lifecycle: {
      ...trace,
      formation,
      stillActiveReason: near
        ? "C is recent and price is approaching the projected PRZ"
        : "C is within the completion horizon and recency window; D has not formed yet",
    },
  };
}

function applyGenericPpaiLifecycle(pattern: DetectedPattern, ctx: DetectorContext): DetectedPattern {
  const latest = latestStructurePivot(pattern);
  const last = ctx.closed[ctx.closed.length - 1];
  if (!latest || !last) return pattern;
  const structureBars = Math.max(1, latest.index - (pattern.pivots[0]?.index ?? latest.index));
  const expirationThreshold = completionHorizonBars(ctx.timeframe, pattern.category, structureBars);
  const recencyThreshold = ppaiRecencyBars(ctx.timeframe, pattern.category);
  const trace = baseTrace(pattern, ctx, latest, expirationThreshold, recencyThreshold);
  const bars = trace.barsSinceLatestPivot;
  if (bars > expirationThreshold) {
    return markDead(pattern, "EXPIRED", "Pattern did not complete within its valid structural window.", last.time, trace);
  }
  if (bars > recencyThreshold) {
    return markDead(pattern, "SUPERSEDED", "Candidate is no longer current relative to the right edge of this viewport.", last.time, trace);
  }
  return {
    ...pattern,
    lifecycle: {
      ...trace,
      formation: pattern.formation,
      stillActiveReason: "latest structural pivot is within the completion horizon",
    },
  };
}

export function shouldResurrect(prior: DetectedPattern | undefined, asOfTime: number): boolean {
  if (!prior || !isDeadFormation(prior.formation)) return true;
  if (prior.deathAt != null && asOfTime < prior.deathAt) return true;
  return false;
}
