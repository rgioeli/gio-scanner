import { describe, expect, it } from "vitest";
import { detectPatterns } from "../lib/patterns/detect";
import { dumpPatternGeometry } from "../lib/patterns/ppai/dump";
import { splitForming } from "../lib/patterns/sanitize";
import type { DetectedPattern } from "../lib/patterns/types";
import { bullFlagClearPositive, bullFlagEarlyForming, invertCandles } from "./ppai-flag-series";
import { bar } from "./ppai-flag-series";
import type { Candle } from "@/lib/types";

const TF = "15m" as const;
const SYM = "BTCUSDT";

function detect(rows: Candle[], type: "bull_flag" | "bear_flag") {
  return detectPatterns(rows, { symbol: SYM, timeframe: TF }).filter((p) => p.type === type);
}

function span(line: { startIndex?: number; endIndex?: number; from: { index: number }; to: { index: number } }) {
  return [line.startIndex ?? line.from.index, line.endIndex ?? line.to.index];
}

function visualContract(pattern: DetectedPattern) {
  const g = pattern.geometry;
  const actualIdx = g.actualFillPolygon.map((p) => p.candleIndex);
  const projIdx = g.projectedFillPolygon.map((p) => p.candleIndex);
  const structure = (g.actualLines ?? []).filter((l) => l.role === "structure");
  return {
    type: pattern.type,
    readiness: g.geometryReadiness,
    formation: pattern.formation,
    confirmation: pattern.confirmation,
    impulse: [g.impulseStartIndex, g.impulseEndIndex],
    correctionStart: g.correctionStartIndex,
    actual: [g.actualGeometryStartIndex, g.actualGeometryEndIndex],
    projection: [g.projectionStartIndex ?? null, g.projectionEndIndex ?? null],
    anchors: g.anchors.map((a) => ({ role: a.role, i: a.candleIndex })),
    structureSpans: structure.map((l) => ({ tag: l.tag ?? "", span: span(l) })),
    actualFill: actualIdx.length ? { n: g.actualFillPolygon.length, min: Math.min(...actualIdx), max: Math.max(...actualIdx) } : { n: 0 },
    projectedFill: projIdx.length ? { n: g.projectedFillPolygon.length, min: Math.min(...projIdx), max: Math.max(...projIdx) } : { n: 0 },
  };
}

describe("Bull Flag geometry certification", () => {
  it("GEOMETRY A–F owned correction, full actual span, no pole fill", () => {
    const rows = bullFlagClearPositive();
    const found = detect(rows, "bull_flag");
    expect(found.length).toBeGreaterThan(0);
    const flag = found[0]!;
    const g = flag.geometry;
    expect(["COMPLETE", "PROJECTABLE"]).toContain(g.geometryReadiness);
    expect(g.impulseStartIndex).toBeGreaterThanOrEqual(10);
    expect(g.impulseEndIndex).toBeLessThanOrEqual(34);
    expect(g.correctionStartIndex).toBe((g.impulseEndIndex ?? 0) + 1);
    const upper = g.anchors.filter((a) => a.role.startsWith("UPPER"));
    const lower = g.anchors.filter((a) => a.role.startsWith("LOWER"));
    expect(upper.length).toBeGreaterThanOrEqual(2);
    expect(lower.length).toBeGreaterThanOrEqual(2);
    expect(new Set(upper.map((a) => a.candleIndex)).size).toBe(upper.length);
    expect(new Set(lower.map((a) => a.candleIndex)).size).toBe(lower.length);
    expect(upper[1]!.candleIndex - upper[0]!.candleIndex).toBeGreaterThanOrEqual(2);
    const impulse = (g.actualLines ?? []).find((l) => l.tag === "impulse")!;
    expect(impulse.from.index).toBe(g.impulseStartIndex);
    expect(impulse.to.index).toBe(g.impulseEndIndex);
    const upperLine = (g.actualLines ?? []).find((l) => l.tag === "flag-upper")!;
    const lowerLine = (g.actualLines ?? []).find((l) => l.tag === "flag-lower")!;
    expect(span(upperLine)[0]).toBe(g.impulseEndIndex);
    expect(upperLine.from.price).toBeGreaterThan(upperLine.to.price);
    expect(span(upperLine)[1]).toBe(g.actualGeometryEndIndex);
    expect(span(lowerLine)[1]).toBe(g.actualGeometryEndIndex);
    expect(lowerLine.from.price).toBeGreaterThan(lowerLine.to.price);
    expect(g.projectedFillPolygon.length).toBeGreaterThan(0);
    expect((g.projectedLines ?? []).length).toBeGreaterThan(0);
    const fill = g.actualFillPolygon.map((p) => p.candleIndex);
    expect(Math.min(...fill)).toBeGreaterThanOrEqual(g.correctionStartIndex ?? 0);
    expect(Math.min(...fill)).toBe(g.actualGeometryStartIndex);
    expect(Math.max(...fill)).toBe(g.actualGeometryEndIndex);
    expect(Math.min(...fill)).toBeGreaterThan(g.impulseEndIndex ?? 0);
    if (g.geometryReadiness === "PROJECTABLE") {
      const proj = g.projectedFillPolygon.map((p) => p.candleIndex);
      expect(Math.min(...proj)).toBe(g.latestObservedIndex);
      expect(Math.max(...proj)).toBe(g.projectionEndIndex);
      expect((g.projectedLines ?? []).length).toBeGreaterThan(0);
    }
    expect(visualContract(flag)).toMatchSnapshot();
    const { closed } = splitForming(rows);
    expect(dumpPatternGeometry(flag, closed, TF)).toMatch(/Geometry readiness/);
  });

  it("GEOMETRY G incomplete structure does not fabricate a channel", () => {
    const found = detect(bullFlagEarlyForming(), "bull_flag");
    expect(found.every((p) => p.geometry.geometryReadiness === "PARTIAL")).toBe(true);
    expect(found.every((p) => p.geometry.actualFillPolygon.length === 0 && p.geometry.projectedFillPolygon.length === 0)).toBe(true);
    expect(found.every((p) => !(p.geometry.actualLines ?? []).some((l) => l.tag === "flag-upper" || l.tag === "flag-lower"))).toBe(true);
  });

  it("GEOMETRY H confirmed removes forming projection", () => {
    const base = bullFlagClearPositive();
    const last = base.at(-1)!;
    const breakout: Candle[] = [];
    let px = last.high + 0.4;
    for (let i = 0; i < 4; i++) {
      const open = px;
      px += 1.2;
      breakout.push(bar(base.length + i, open, px + 0.2, open - 0.1, px));
    }
    const found = detect([...base, ...breakout], "bull_flag");
    if (!found.length) return;
    const flag = found[0]!;
    if (flag.confirmation !== "CONFIRMED") return;
    expect(flag.geometry.projectedFillPolygon).toHaveLength(0);
    expect(flag.geometry.projectedLines ?? []).toHaveLength(0);
    expect(flag.geometry.actualFillPolygon.length).toBeGreaterThan(0);
  });
});

describe("Bear Flag early geometry", () => {
  it("GEOMETRY G 1-sided correction stays PARTIAL", () => {
    const found = detect(invertCandles(bullFlagEarlyForming()), "bear_flag");
    expect(found.every((p) => p.geometry.geometryReadiness === "PARTIAL" || p.geometry.actualFillPolygon.length === 0)).toBe(true);
    expect(found.every((p) => p.geometry.actualFillPolygon.length === 0 && p.geometry.projectedFillPolygon.length === 0)).toBe(true);
    if (found[0]) expect(visualContract(found[0])).toMatchSnapshot();
  });
});
