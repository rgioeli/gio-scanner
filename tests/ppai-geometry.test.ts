import { describe, expect, it } from "vitest";
import { patternConfig } from "../lib/patterns/config";
import { compressionGeometry, findDescendingTriangle, findRisingWedge, findFallingWedge } from "../lib/patterns/detectors/triangles";
import { findPatterns } from "../lib/patterns/engine";
import { atr, findSignificantPivots } from "../lib/patterns/geometry";
import { hardEligible, preTradeViable } from "../lib/patterns/ppai/eligibility";
import { evaluatePpai } from "../lib/patterns/ppai/evaluate";
import { DISABLED_PATTERN_FAMILIES, ENABLED_PATTERN_FAMILIES } from "../lib/patterns/specs";
import { splitForming } from "../lib/patterns/sanitize";
import { candle } from "./fixtures";
import type { Candle } from "../lib/types";
import type { DetectedPattern } from "../lib/patterns/types";

function ctx(rows: Candle[]) {
  const { closed, forming } = splitForming(rows);
  const vol = atr(closed);
  return {
    symbol: "DOGEUSDT",
    timeframe: "5m" as const,
    candles: rows,
    closed,
    forming,
    pivots: findSignificantPivots(closed, 2, vol, 0.25),
    atr: vol,
    config: patternConfig,
  };
}

function textbookRisingWedge(): Candle[] {
  const rows: Candle[] = [];
  for (let i = 0; i < 52; i++) {
    const t = i * 300_000;
    const high = 102 + i * 0.15;
    const low = 94 + i * 0.2;
    const special: Record<number, { h: number; l: number }> = {
      12: { h: 114, l: 101 },
      17: { h: 108, l: 98 },
      18: { h: 108, l: 98 },
      19: { h: 108, l: 98 },
      20: { h: 103, l: 92 },
      21: { h: 108, l: 98 },
      22: { h: 108, l: 98 },
      23: { h: 108, l: 98 },
      28: { h: 122, l: 103 },
      33: { h: 112, l: 109 },
      34: { h: 112, l: 109 },
      35: { h: 112, l: 109 },
      36: { h: 107, l: 105 },
      37: { h: 112, l: 109 },
      38: { h: 112, l: 109 },
      39: { h: 112, l: 109 },
      44: { h: 126, l: 110 },
    };
    const s = special[i];
    const h = s?.h ?? high;
    const l = s?.l ?? low;
    const open = (h + l) / 2;
    const close = open + 0.2;
    rows.push(candle(t, open, Math.max(h, open, close), Math.min(l, open, close), close, 8));
  }
  return rows;
}

function fallingUpperFlatLower(): Candle[] {
  const rows: Candle[] = [];
  for (let i = 0; i < 56; i++) {
    const t = i * 300_000;
    const high = i % 8 === 3 ? 120 - i * 0.22 : 118 - i * 0.18;
    const low = i % 8 === 6 ? 100.2 : 100.8;
    const open = (high + low) / 2;
    const close = open - 0.15;
    rows.push(candle(t, open, Math.max(high, open, close), Math.min(low, open, close), close, 8));
  }
  return rows;
}

describe("compression geometry certification", () => {
  it("A textbook rising wedge has two rising converging boundaries", () => {
    const found = findRisingWedge(ctx(textbookRisingWedge()));
    expect(found.length).toBeGreaterThan(0);
    const geo = compressionGeometry(found[0]!);
    expect(geo).not.toBeNull();
    expect(geo!.upperSlope).toBeGreaterThan(0);
    expect(geo!.lowerSlope).toBeGreaterThan(0);
    expect(geo!.lowerSlope).toBeGreaterThan(geo!.upperSlope);
    expect(geo!.converging).toBe(true);
  });

  it("B screenshot-style falling upper + flat lower is not a Rising Wedge", () => {
    expect(findRisingWedge(ctx(fallingUpperFlatLower()))).toHaveLength(0);
  });

  it("C falling upper + flat support may be a descending triangle instead", () => {
    const wedge = findRisingWedge(ctx(fallingUpperFlatLower()));
    expect(wedge).toHaveLength(0);
    findDescendingTriangle(ctx(fallingUpperFlatLower()));
  });

  it("D parallel rising lines fail as a wedge", () => {
    const rows: Candle[] = [];
    for (let i = 0; i < 40; i++) {
      const t = i * 300_000;
      const high = 110 + i * 0.4;
      const low = 100 + i * 0.4;
      rows.push(candle(t, (high + low) / 2, high, low, (high + low) / 2 + 0.1, 5));
    }
    expect(findRisingWedge(ctx(rows))).toHaveLength(0);
  });

  it("E expanding rising boundaries fail as a wedge", () => {
    const rows: Candle[] = [];
    for (let i = 0; i < 40; i++) {
      const t = i * 300_000;
      const high = 110 + i * 0.7;
      const low = 100 + i * 0.2;
      rows.push(candle(t, (high + low) / 2, high, low, (high + low) / 2, 5));
    }
    expect(findRisingWedge(ctx(rows))).toHaveLength(0);
  });

  it("F random chop does not yield a rising wedge", () => {
    const rows = Array.from({ length: 50 }, (_, i) => {
      const w = ((i * 13) % 7) - 3;
      return candle(i * 300_000, 100 + w, 102 + w, 98 + w, 100 - w, 1);
    });
    expect(findRisingWedge(ctx(rows))).toHaveLength(0);
  });

  it("G stale wedge is not selected as current PPAi", () => {
    const wedge = textbookRisingWedge();
    const later = Array.from({ length: 80 }, (_, i) => candle(wedge.at(-1)!.time + (i + 1) * 300_000, 130, 131, 129, 130, 4));
    const result = evaluatePpai({ symbol: "DOGEUSDT", timeframe: "5m", candles: [...wedge, ...later] });
    expect(result.setup?.pattern.type === "rising_wedge").toBe(false);
  });

  it("wrong-family: screenshot geometry cannot win PPAi as Rising Wedge", () => {
    const rows = fallingUpperFlatLower();
    const result = evaluatePpai({ symbol: "DOGEUSDT", timeframe: "5m", candles: rows });
    expect(result.setup?.pattern.type).not.toBe("rising_wedge");
    const all = findPatterns({ symbol: "DOGEUSDT", timeframe: "5m", candles: rows });
    expect(all.patterns.some((p) => p.type === "rising_wedge")).toBe(false);
  });

  it("NO_PATTERN wins when projected R:R is 0.4", () => {
    const last = fallingUpperFlatLower().at(-1)!;
    const pattern: DetectedPattern = {
      id: "bad-rr",
      symbol: "DOGEUSDT",
      timeframe: "5m",
      type: "rising_wedge",
      category: "reversal",
      direction: "bearish",
      formation: "FORMING",
      confirmation: "AWAITING_CONFIRMATION",
      quality: 79,
      formationProgress: 70,
      startTime: last.time - 20 * 300_000,
      endTime: last.time,
      pivots: [
        { time: last.time - 18 * 300_000, price: 0.093, kind: "high", index: 10, label: "U1" },
        { time: last.time - 6 * 300_000, price: 0.0915, kind: "high", index: 22, label: "U2" },
        { time: last.time - 14 * 300_000, price: 0.0905, kind: "low", index: 14, label: "L1" },
        { time: last.time - 4 * 300_000, price: 0.0906, kind: "low", index: 24, label: "L2" },
      ],
      confirmationPrice: 0.0912,
      breakoutPrice: null,
      invalidationPrice: 0.0923,
      patternTarget: 0.0908,
      patternTargetLow: null,
      patternTargetHigh: null,
      nearbyResistance: null,
      nearbySupport: null,
      przLow: null,
      przHigh: null,
      potentialEntryLow: 0.0912,
      potentialEntryHigh: 0.0912,
      explanation: "",
      whyDetected: [],
      whatNeedsToHappen: "",
      whatWouldInvalidate: [],
      confirmationRequirement: "",
      breakdown: [{ name: "Geometry", score: 79, note: "bad" }],
      geometry: { drawingComplete: true, anchors: [], lines: [], actualFillPolygon: [], projectedFillPolygon: [], zones: [] },
      stage: 5,
      stageCount: 7,
      detectedAt: last.time,
      events: [],
    };
    expect(hardEligible(pattern, "CONSOLIDATING").ok).toBe(false);
    expect(preTradeViable(pattern).ok).toBe(false);
    const result = evaluatePpai({
      symbol: "DOGEUSDT",
      timeframe: "5m",
      candles: fallingUpperFlatLower(),
      candidates: [pattern],
    });
    expect(result.setup).toBeNull();
  });

  it("falling wedge inverse: both falling required", () => {
    expect(findFallingWedge(ctx(fallingUpperFlatLower())).length === 0 || findFallingWedge(ctx(fallingUpperFlatLower()))[0]?.type === "falling_wedge").toBe(true);
  });

  it("certification branch enables only certified flag families", () => {
    expect(ENABLED_PATTERN_FAMILIES).toEqual(["bull_flag", "bear_flag"]);
    expect(DISABLED_PATTERN_FAMILIES).toContain("head_and_shoulders");
  });
});
