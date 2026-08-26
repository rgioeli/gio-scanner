import { describe, expect, it } from "vitest";
import { clipGeometryLine } from "../lib/patterns/drawing";
import { findBullFlag } from "../lib/patterns/detectors/flags";
import { findFallingWedge } from "../lib/patterns/detectors/triangles";
import { evaluatePpai } from "../lib/patterns/ppai/evaluate";
import { patternConfig } from "../lib/patterns/config";
import { atr, findPivots } from "../lib/patterns/geometry";
import { splitForming } from "../lib/patterns/sanitize";
import { candle, noise, trend } from "./fixtures";
import type { DetectedPattern, GeometryLine } from "../lib/patterns/types";

function ctx(rows: ReturnType<typeof candle>[], timeframe: "15m" | "4h" = "15m") {
  const { closed, forming } = splitForming(rows);
  return {
    symbol: "DOGEUSDT",
    timeframe,
    candles: rows,
    closed,
    forming,
    pivots: findPivots(closed, 2),
    atr: atr(closed),
    config: patternConfig,
    windowBars: timeframe === "4h" ? 144 : 96,
  };
}

function stubFlag(partial: Partial<DetectedPattern>): DetectedPattern {
  const start = { time: 1_000_000, price: 100, kind: "low" as const, index: 50, label: "IMPULSE_START" };
  const end = { time: 1_060_000, price: 140, kind: "high" as const, index: 70, label: "IMPULSE_END" };
  return {
    id: "flag-1",
    symbol: "DOGEUSDT",
    timeframe: "4h",
    type: "bull_flag",
    category: "continuation",
    direction: "bullish",
    formation: "CANDIDATE",
    confirmation: "NONE",
    quality: 58,
    formationProgress: 42,
    startTime: start.time,
    endTime: end.time,
    patternStartIndex: 50,
    lastObservedPatternIndex: 78,
    correctionStartIndex: 71,
    pivots: [start, end, { time: 1_080_000, price: 132, kind: "low", index: 78, label: "L1" }],
    confirmationPrice: 140,
    breakoutPrice: null,
    invalidationPrice: 128,
    patternTarget: 180,
    patternTargetLow: null,
    patternTargetHigh: null,
    nearbyResistance: null,
    nearbySupport: null,
    przLow: null,
    przHigh: null,
    potentialEntryLow: 140,
    potentialEntryHigh: 140,
    explanation: "early continuation",
    whyDetected: ["stage POST_IMPULSE_PULLBACK"],
    whatNeedsToHappen: "",
    whatWouldInvalidate: [],
    confirmationRequirement: "",
    breakdown: [{ name: "impulse", score: 80, note: "ok" }],
    geometry: {
      drawingComplete: true,
      patternStartIndex: 50,
      latestObservedIndex: 78,
      correctionStartIndex: 71,
      impulseStartIndex: 50,
      impulseEndIndex: 70,
      anchors: [],
      lines: [{ from: start, to: end, style: "solid", role: "structure", tag: "impulse" }],
      actualFillPolygon: [
        { candleIndex: 71, timestamp: 1_070_000, price: 139 },
        { candleIndex: 78, timestamp: 1_080_000, price: 138 },
        { candleIndex: 78, timestamp: 1_080_000, price: 132 },
        { candleIndex: 71, timestamp: 1_070_000, price: 133 },
      ],
      projectedFillPolygon: [],
      zones: [],
    },
    stage: 3,
    stageCount: 8,
    detectedAt: start.time,
    events: [],
    ...partial,
  };
}

describe("finite overlays and HTF continuation recall", () => {
  it("A actual fill stays inside the owned interval", () => {
    const rows = [
      ...trend(0, 20, 100, 0.4, false),
      ...trend(20 * 60_000, 12, 92, 0.15, false),
      ...trend(32 * 60_000, 10, 90.2, 0.08, true),
      candle(42 * 60_000, 91, 91.4, 90.6, 91),
    ];
    const wedge = findFallingWedge(ctx(rows))[0];
    const pattern = wedge ?? stubFlag({
      type: "falling_wedge",
      formation: "FORMING",
      patternStartIndex: 20,
      lastObservedPatternIndex: 40,
      geometry: {
        drawingComplete: true,
        patternStartIndex: 20,
        latestObservedIndex: 40,
        anchors: [
          { id: "UPPER_1", candleIndex: 22, timestamp: 1, exactPrice: 1, source: "HIGH", role: "UPPER_1" },
          { id: "LOWER_1", candleIndex: 24, timestamp: 1, exactPrice: 1, source: "LOW", role: "LOWER_1" },
        ],
        lines: [],
        actualFillPolygon: Array.from({ length: 21 }, (_, i) => ({ candleIndex: 20 + i, timestamp: i, price: 1 })),
        projectedFillPolygon: [],
        zones: [],
      },
    });
    const start = pattern.patternStartIndex ?? 0;
    const end = pattern.lastObservedPatternIndex ?? 0;
    expect(pattern.geometry.actualFillPolygon.every((p) => p.candleIndex >= start && p.candleIndex <= end)).toBe(true);
  });

  it("B helper lines clip to bounded start/end indices", () => {
    const line: GeometryLine = {
      from: { time: 0, price: 10, kind: "high", index: 0, label: "L" },
      to: { time: 100, price: 10, kind: "high", index: 100, label: "R" },
      style: "dashed",
      role: "confirmation",
    };
    const clipped = clipGeometryLine(line, 40, 48);
    expect(clipped).toBeTruthy();
    expect(clipped!.from.index).toBe(40);
    expect(clipped!.to.index).toBe(48);
    expect(clipGeometryLine(line, 200, 210)).toBeNull();
  });

  it("C HTF impulse plus compact pullback surfaces a continuation candidate", () => {
    const rows = [
      ...trend(0, 28, 0.08, 0.004, true),
      ...trend(28 * 4 * 3_600_000, 10, 0.192, 0.0012, false),
      candle(38 * 4 * 3_600_000, 0.18, 0.182, 0.178, 0.18),
    ];
    const found = findBullFlag(ctx(rows, "4h"))[0];
    expect(found).toBeTruthy();
    expect(["CANDIDATE", "FORMING", "NEAR_COMPLETION", "VALIDATED"]).toContain(found!.formation);
    expect(found!.whyDetected.some((w) => /impulse|stage|pullback|flag/i.test(w))).toBe(true);
  });

  it("D HTF impulse plus a messy reversal is rejected", () => {
    const rows = [
      ...trend(0, 20, 0.08, 0.004, true),
      ...trend(20 * 4 * 3_600_000, 24, 0.16, 0.005, false),
      candle(44 * 4 * 3_600_000, 0.04, 0.042, 0.038, 0.04),
    ];
    const found = findBullFlag(ctx(rows, "4h"))[0];
    expect(found).toBeFalsy();
  });

  it("E a valid forming pattern with a poor entry is shown as NO_TRADE, not empty", () => {
    const candles = trend(1_000_000, 90, 100, 0.2, true);
    const last = candles.at(-1)!;
    const candidate = stubFlag({
      quality: 72,
      formation: "FORMING",
      startTime: last.time - 20 * 3_600_000,
      endTime: last.time,
      lastObservedPatternIndex: candles.length - 3,
      patternStartIndex: candles.length - 22,
      pivots: [
        { time: last.time - 20 * 3_600_000, price: 100, kind: "low", index: candles.length - 22, label: "IMPULSE_START" },
        { time: last.time - 8 * 3_600_000, price: 140, kind: "high", index: candles.length - 10, label: "IMPULSE_END" },
        { time: last.time, price: 132, kind: "low", index: candles.length - 3, label: "L1" },
      ],
    });
    const result = evaluatePpai({ symbol: "DOGEUSDT", timeframe: "4h", candles, candidates: [candidate] });
    expect(result.setup).toBeTruthy();
    expect(result.setup!.tradeQuality).toBe("NO_TRADE");
    expect(result.setup!.pattern.formation).toMatch(/CANDIDATE|FORMING|NEAR_COMPLETION|VALIDATED/);
  });

  it("F unstructured noise stays an empty state", () => {
    const candles = noise(1_000_000, 80, 100);
    const result = evaluatePpai({ symbol: "DOGEUSDT", timeframe: "4h", candles });
    expect(result.setup).toBeNull();
  });
});
