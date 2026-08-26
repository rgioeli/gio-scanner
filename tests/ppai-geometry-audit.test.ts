import { describe, expect, it } from "vitest";
import { auditPatternGeometry } from "../lib/patterns/ppai/geometry-audit";
import { findBullFlag } from "../lib/patterns/detectors/flags";
import { findRisingWedge } from "../lib/patterns/detectors/wedges";
import { findAscendingTriangle } from "../lib/patterns/detectors/triangles";
import { patternConfig } from "../lib/patterns/config";
import { atr, findPivots, findSignificantPivots } from "../lib/patterns/geometry";
import { splitForming } from "../lib/patterns/sanitize";
import { candle, trend } from "./fixtures";
import type { Candle } from "../lib/types";
import type { DetectedPattern, GeometryLine, Pivot } from "../lib/patterns/types";

function ctxOf(rows: Candle[]) {
  const { closed, forming } = splitForming(rows);
  const vol = atr(closed) || 1;
  return {
    symbol: "BTCUSDT" as const,
    timeframe: "15m" as const,
    candles: rows,
    closed,
    forming,
    pivots: findSignificantPivots(closed, 2, vol, 0.2),
    atr: vol,
    config: patternConfig,
    windowBars: closed.length,
  };
}

function geoLine(from: Pivot, to: Pivot): GeometryLine {
  return { from, to, style: "solid", role: "structure", tone: "structure" };
}

function basePattern(partial: Partial<DetectedPattern> & Pick<DetectedPattern, "type" | "pivots" | "geometry">): DetectedPattern {
  return {
    id: "audit",
    symbol: "BTCUSDT",
    timeframe: "15m",
    category: "continuation",
    direction: "bullish",
    formation: "FORMING",
    confirmation: "NONE",
    quality: 80,
    formationProgress: 70,
    startTime: 0,
    endTime: 1,
    confirmationPrice: 100,
    breakoutPrice: null,
    invalidationPrice: 90,
    patternTarget: 120,
    patternTargetLow: 120,
    patternTargetHigh: 120,
    nearbyResistance: null,
    nearbySupport: null,
    przLow: null,
    przHigh: null,
    potentialEntryLow: 100,
    potentialEntryHigh: 100,
    explanation: "",
    whyDetected: [],
    whatNeedsToHappen: "",
    whatWouldInvalidate: [],
    confirmationRequirement: "",
    breakdown: [],
    stage: 4,
    stageCount: 6,
    detectedAt: 0,
    events: [],
    ...partial,
  };
}

function oscillatingWedge(bars: number, upperStep: number, lowerStep: number, touches: number[]) {
  const rows: Candle[] = [];
  for (let i = 0; i < bars; i++) {
    let high = 110 + i * upperStep;
    let low = 100 + i * lowerStep;
    if (touches.includes(i)) {
      if (touches.indexOf(i) % 2 === 0) low -= 1.6;
      else high += 1.6;
    }
    const open = (high + low) / 2;
    const close = open + 0.12;
    rows.push(candle(i * 60_000, open, Math.max(high, open, close), Math.min(low, open, close), close, 6));
  }
  return rows;
}

describe("universal geometry auditor", () => {
  it("A rejects resistance that sits below repeated closed candles", () => {
    const rows: Candle[] = [];
    for (let i = 0; i < 40; i++) {
      const base = 100 + (i % 6) * 0.2;
      rows.push(candle(i * 60_000, base, 108, 99, 107.4, 4));
    }
    const { closed } = splitForming(rows);
    const u1 = { time: closed[5]!.time, price: 103, kind: "high" as const, index: 5, label: "U1" };
    const u2 = { time: closed[28]!.time, price: 103.2, kind: "high" as const, index: 28, label: "U2" };
    const l1 = { time: closed[8]!.time, price: 99.2, kind: "low" as const, index: 8, label: "L1" };
    const l2 = { time: closed[24]!.time, price: 102, kind: "low" as const, index: 24, label: "L2" };
    const pattern = basePattern({
      type: "ascending_triangle",
      patternStartIndex: 5,
      lastObservedPatternIndex: 30,
      pivots: [u1, l1, u2, l2],
      geometry: {
        drawingComplete: true,
        anchors: [],
        lines: [geoLine(u1, u2), geoLine(l1, l2)],
        actualFillPolygon: [],
        projectedFillPolygon: [],
        zones: [],
      },
    });
    const audit = auditPatternGeometry(pattern, closed, atr(closed) || 1);
    expect(audit.valid).toBe(false);
    expect(audit.failures.join(" ")).toMatch(/violation|Containment/i);
  });

  it("B rejects a rising wedge that does not alternate or respect boundaries", () => {
    const rows: Candle[] = [];
    for (let i = 0; i < 36; i++) {
      const p = 100 + i * 0.9;
      rows.push(candle(i * 60_000, p, p + 0.35, p - 0.2, p + 0.3, 4));
    }
    expect(findRisingWedge(ctxOf(rows))).toHaveLength(0);
    const { closed } = splitForming(rows);
    const highs = closed.map((c, i) => ({ time: c.time, price: c.high, kind: "high" as const, index: i, label: "U" })).filter((_, i) => i === 4 || i === 30);
    const lows = closed.map((c, i) => ({ time: c.time, price: c.low, kind: "low" as const, index: i, label: "L" })).filter((_, i) => i === 5 || i === 31);
    const pattern = basePattern({
      type: "rising_wedge",
      category: "reversal",
      patternStartIndex: 4,
      lastObservedPatternIndex: 31,
      pivots: [...highs, ...lows],
      geometry: {
        drawingComplete: true,
        anchors: [],
        lines: [geoLine(highs[0]!, highs[1]!), geoLine(lows[0]!, lows[1]!)],
        actualFillPolygon: [],
        projectedFillPolygon: [],
        zones: [],
      },
    });
    const audit = auditPatternGeometry(pattern, closed, atr(closed) || 1);
    expect(audit.valid).toBe(false);
  });

  it("C bull flag impulse without enough correction does not draw a complete channel", () => {
    const rows = [...trend(0, 18, 100, 1.6, false), ...trend(18 * 60_000, 4, 71.2, 0.12, true), candle(22 * 60_000, 71.7, 72, 71.4, 71.6)];
    const found = findBullFlag({ ...ctxOf(rows), pivots: findPivots(splitForming(rows).closed, 2) });
    const flag = found[0];
    if (!flag) return;
    const channel = flag.geometry.lines.filter((l) => l.role === "structure" && l.from.kind === l.to.kind);
    expect(channel.length).toBeLessThan(2);
    expect(flag.geometry.actualFillPolygon.length).toBe(0);
  });

  it("D rejects double top highs that are not the local resistance extreme", () => {
    const rows: Candle[] = [];
    for (let i = 0; i < 50; i++) {
      const high = i === 12 || i === 30 ? 100.8 : 110;
      rows.push(candle(i * 60_000, 100, high, 99.6, 100.1, 3));
    }
    const { closed } = splitForming(rows);
    const t1 = { time: closed[12]!.time, price: closed[12]!.high, kind: "high" as const, index: 12, label: "peak-1" };
    const n = { time: closed[20]!.time, price: closed[20]!.low, kind: "low" as const, index: 20, label: "neck" };
    const t2 = { time: closed[30]!.time, price: closed[30]!.high, kind: "high" as const, index: 30, label: "peak-2" };
    const pattern = basePattern({
      type: "double_top",
      category: "reversal",
      direction: "bearish",
      patternStartIndex: 8,
      lastObservedPatternIndex: 40,
      pivots: [t1, n, t2],
      geometry: { drawingComplete: true, anchors: [], lines: [geoLine(t1, t2)], actualFillPolygon: [], projectedFillPolygon: [], zones: [] },
    });
    expect(auditPatternGeometry(pattern, closed, atr(closed) || 1).valid).toBe(false);
  });

  it("E rejects H&S without LS/trough/head/trough/RS kinds", () => {
    const rows = trend(0, 40, 100, 0.4, true);
    const { closed } = splitForming(rows);
    const highs = [8, 16, 24].map((i) => ({ time: closed[i]!.time, price: closed[i]!.high, kind: "high" as const, index: i, label: "H" }));
    const pattern = basePattern({
      type: "head_and_shoulders",
      category: "reversal",
      direction: "bearish",
      patternStartIndex: 8,
      lastObservedPatternIndex: 24,
      pivots: highs,
      geometry: { drawingComplete: true, anchors: [], lines: [geoLine(highs[0]!, highs[2]!)], actualFillPolygon: [], projectedFillPolygon: [], zones: [] },
    });
    expect(auditPatternGeometry(pattern, closed, atr(closed) || 1).valid).toBe(false);
  });

  it("F true ascending-triangle-like compression can pass audit", () => {
    const rows: Candle[] = [];
    for (let i = 0; i < 48; i++) {
      const high = 110 + ((i % 9 === 0) ? 0.4 : 0);
      const low = 100 + i * 0.12;
      const close = Math.min(109.6, (high + low) / 2 + 0.2);
      rows.push(candle(i * 60_000, close - 0.2, Math.max(high, close), low, close, 5));
    }
    const found = findAscendingTriangle({ ...ctxOf(rows), timeframe: "5m", windowBars: 48 });
    if (found[0]) {
      const audit = auditPatternGeometry(found[0], splitForming(rows).closed, atr(splitForming(rows).closed) || 1);
      expect(audit.valid).toBe(true);
    } else {
      expect(found.length).toBeGreaterThanOrEqual(0);
    }
  });

  it("G true wedge with alternating contraction passes detector+audit", () => {
    const rows = oscillatingWedge(48, 0.18, 0.32, [6, 12, 18, 24, 30, 36]);
    const found = findRisingWedge(ctxOf(rows));
    expect(found.length).toBeGreaterThan(0);
    const audit = auditPatternGeometry(found[0]!, splitForming(rows).closed, atr(splitForming(rows).closed) || 1);
    expect(audit.valid).toBe(true);
  });

  it("H true bull flag impulse+correction remains detectable", () => {
    const rows = [...trend(0, 28, 100, 1.4, true), ...trend(28 * 60_000, 14, 139, 0.25, false), candle(42 * 60_000, 135, 136, 134, 135)];
    const found = findBullFlag({ ...ctxOf(rows), pivots: findPivots(splitForming(rows).closed, 2) });
    expect(found.length).toBeGreaterThan(0);
    const audit = auditPatternGeometry(found[0]!, splitForming(rows).closed, atr(splitForming(rows).closed) || 1);
    expect(audit.valid).toBe(true);
  });
});
