import { describe, expect, it } from "vitest";
import { findBullFlag } from "../lib/patterns/detectors/flags";
import { findAscendingTriangle, findRisingWedge } from "../lib/patterns/detectors/triangles";
import { findDoubleTop } from "../lib/patterns/detectors/double";
import { evaluatePpai } from "../lib/patterns/ppai/evaluate";
import { patternConfig } from "../lib/patterns/config";
import { atr } from "../lib/patterns/geometry";
import { mergePivotLayers, pivotsForScale } from "../lib/patterns/pivots";
import { splitForming } from "../lib/patterns/sanitize";
import { candle } from "./fixtures";
import type { Candle } from "../lib/types";

function ctx(rows: Candle[]) {
  const { closed, forming } = splitForming(rows);
  const vol = atr(closed) || 1;
  return {
    symbol: "BTCUSDT",
    timeframe: "15m" as const,
    candles: rows,
    closed,
    forming,
    pivots: mergePivotLayers([pivotsForScale(closed, "MICRO", vol), pivotsForScale(closed, "NORMAL", vol)]),
    atr: vol,
    config: patternConfig,
    windowBars: closed.length,
    pivotScale: "NORMAL" as const,
  };
}

function noisy(t: number, o: number, h: number, l: number, c: number, i: number): Candle {
  const w = ((i * 19) % 5) * 0.02;
  return candle(t, o + w * 0.1, h + w, l - w, c, 4 + (i % 3));
}

function bullFlagPositive(): Candle[] {
  const rows: Candle[] = [];
  let p = 100;
  for (let i = 0; i < 18; i++) {
    const o = p;
    p += 1.4;
    rows.push(noisy(i * 60_000, o, p + 0.35, o - 0.15, p, i));
  }
  for (let i = 0; i < 10; i++) {
    const o = p;
    p -= 0.22;
    rows.push(noisy((18 + i) * 60_000, o, o + 0.18, p - 0.12, p, i));
  }
  return rows;
}

function ascendingTrianglePositive(): Candle[] {
  const rows: Candle[] = [];
  for (let i = 0; i < 48; i++) {
    const t = i * 60_000;
    const res = 120;
    const frac = i / 47;
    const support = 104 + frac * 12;
    const isHigh = i === 8 || i === 20 || i === 34;
    const isLow = i === 14 || i === 28 || i === 42;
    const high = isHigh ? res + 0.12 : res - 1.2 - (1 - frac);
    const low = isLow ? support - 0.1 : support + 1.4;
    const open = (high + low) / 2;
    const close = open + 0.08;
    rows.push(candle(t, open, Math.max(high, open, close), Math.min(low, open, close), close, 6));
  }
  return rows;
}

function doubleTopNearMissTinyValley(): Candle[] {
  const rows: Candle[] = [];
  let p = 100;
  for (let i = 0; i < 16; i++) {
    p += 0.9;
    rows.push(noisy(i * 60_000, p - 0.9, p + 0.2, p - 1, p, i));
  }
  rows.push(noisy(16 * 60_000, p, p + 0.3, p - 0.15, p, 16));
  rows.push(noisy(17 * 60_000, p, p + 0.1, p - 0.2, p - 0.1, 17));
  rows.push(noisy(18 * 60_000, p - 0.1, p + 0.25, p - 0.15, p, 18));
  return rows;
}

function randomChop(): Candle[] {
  return Array.from({ length: 80 }, (_, i) => {
    const w = ((i * 13) % 9) - 4;
    return candle(i * 60_000, 100 + w, 102 + w, 98 + w, 100 - w * 0.4, 1);
  });
}

describe("PPAi precision and recall", () => {
  it("CLEAR POSITIVE: bull flag after a 2.5+ ATR impulse is detected", () => {
    const rows = bullFlagPositive();
    const found = findBullFlag(ctx(rows));
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]!.type).toBe("bull_flag");
  });

  it("EARLY FORMING: ascending triangle with two resistance tests and rising lows is a candidate", () => {
    const rows = ascendingTrianglePositive();
    const found = findAscendingTriangle(ctx(rows));
    expect(found.length).toBeGreaterThan(0);
  });

  it("NEAR MISS: two highs with a tiny dip are not a double top", () => {
    expect(findDoubleTop(ctx(doubleTopNearMissTinyValley()))).toHaveLength(0);
  });

  it("WRONG FAMILY: falling resistance + flat support is not a rising wedge", () => {
    const rows: Candle[] = [];
    for (let i = 0; i < 56; i++) {
      const high = 120 - i * 0.22;
      const low = 100.4;
      rows.push(candle(i * 60_000, (high + low) / 2, high, low, (high + low) / 2, 3));
    }
    expect(findRisingWedge(ctx(rows))).toHaveLength(0);
  });

  it("RANDOM CHOP is usually NO_PATTERN", () => {
    const result = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles: randomChop() });
    expect(result.setup).toBeNull();
  });

  it("stale structure after 80 sideways bars is not current", () => {
    const flag = bullFlagPositive();
    const later = Array.from({ length: 90 }, (_, i) => candle(flag.at(-1)!.time + (i + 1) * 60_000, 118, 118.2, 117.8, 118, 2));
    const result = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles: [...flag, ...later] });
    expect(result.setup?.pattern.type === "bull_flag").toBe(false);
  });
});
