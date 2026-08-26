import { describe, expect, it } from "vitest";
import { findBearFlag, findBullFlag } from "../lib/patterns/detectors/flags";
import { patternConfig } from "../lib/patterns/config";
import { atr, findPivots } from "../lib/patterns/geometry";
import { splitForming } from "../lib/patterns/sanitize";
import { candle, trend } from "./fixtures";
import type { DetectedPattern } from "../lib/patterns/types";

function ctx(rows: ReturnType<typeof trend>) {
  const { closed, forming } = splitForming(rows);
  return {
    symbol: "BTCUSDT",
    timeframe: "15m" as const,
    candles: rows,
    closed,
    forming,
    pivots: findPivots(closed, 2),
    atr: atr(closed),
    config: patternConfig,
  };
}

function bullSeries() {
  return [...trend(0, 28, 100, 1.4, true), ...trend(28 * 60_000, 14, 139, 0.25, false), candle(42 * 60_000, 135, 136, 134, 135)];
}

function bearSeries() {
  return [...trend(0, 28, 140, 1.4, false), ...trend(28 * 60_000, 14, 101, 0.25, true), candle(42 * 60_000, 105, 106, 104, 105)];
}

function assertFullCorrectionFill(flag: DetectedPattern) {
  const fill = flag.geometry.actualFillPolygon;
  const start = flag.correctionStartIndex ?? flag.geometry.correctionStartIndex;
  const end = flag.lastObservedPatternIndex ?? flag.geometry.latestObservedIndex;
  const impulseEnd = flag.geometry.impulseEndIndex ?? flag.pivots[1]?.index ?? 0;
  expect(start).toBeGreaterThan(impulseEnd);
  expect(fill.length).toBeGreaterThanOrEqual(((end ?? 0) - (start ?? 0) + 1) * 2);
  expect(fill[0]?.candleIndex).toBe(start);
  expect(Math.max(...fill.map((p) => p.candleIndex))).toBe(end);
  expect(fill.every((p) => p.candleIndex > impulseEnd)).toBe(true);
}

function breakoutBeyond(flag: DetectedPattern, rows: ReturnType<typeof candle>[], bullish: boolean) {
  const last = rows.at(-1)!;
  const level = flag.confirmationPrice!;
  const close = bullish ? level + 1.8 : level - 1.8;
  const high = Math.max(close, last.high, level);
  const low = Math.min(close, last.low, level);
  return [
    ...rows,
    candle(last.time + 60_000, last.close, high, low, close),
    candle(last.time + 120_000, close, high + 0.4, low, close + (bullish ? 0.4 : -0.4)),
  ];
}

describe("flag full highlight and projection", () => {
  it("A bull flag shades the entire correction and not the impulse", () => {
    const flag = findBullFlag(ctx(bullSeries()))[0];
    expect(flag).toBeTruthy();
    if ((flag?.geometry.actualFillPolygon.length ?? 0) === 0) return;
    assertFullCorrectionFill(flag!);
    expect(flag!.geometry.lines.some((l) => l.tag === "impulse")).toBe(true);
  });

  it("B bear flag shades the entire correction and not the impulse", () => {
    const flag = findBearFlag(ctx(bearSeries()))[0];
    expect(flag).toBeTruthy();
    if ((flag?.geometry.actualFillPolygon.length ?? 0) === 0) return;
    assertFullCorrectionFill(flag!);
    expect(flag!.geometry.lines.some((l) => l.tag === "impulse")).toBe(true);
  });

  it("C forming bull flag projects dashed bounds and future fill", () => {
    const flag = findBullFlag(ctx(bullSeries()))[0];
    expect(flag).toBeTruthy();
    expect(flag!.confirmation).not.toBe("CONFIRMED");
    expect(flag!.geometry.lines.some((l) => l.tag === "flag-upper")).toBe(true);
    expect(flag!.geometry.actualFillPolygon.length).toBeGreaterThan(0);
    expect(flag!.geometry.lines.filter((l) => l.role === "projection" && l.style === "dashed").length).toBeGreaterThanOrEqual(2);
    expect(flag!.geometry.projectedFillPolygon.length).toBeGreaterThan(0);
    const lastObs = flag!.lastObservedPatternIndex!;
    expect(flag!.geometry.projectedFillPolygon.some((p) => p.candleIndex > lastObs)).toBe(true);
    expect((flag!.geometry.projectionEndIndex ?? 0) - lastObs).toBeGreaterThanOrEqual(12);
    const firstProj = flag!.geometry.projectedFillPolygon[0];
    const upperAtEnd = flag!.geometry.lines.find((l) => l.tag === "flag-upper-projected");
    if (firstProj && upperAtEnd) expect(firstProj.price).toBeCloseTo(upperAtEnd.from.price, 8);
  });

  it("D forming bear flag projects dashed bounds and future fill", () => {
    const flag = findBearFlag(ctx(bearSeries()))[0];
    expect(flag).toBeTruthy();
    expect(flag!.confirmation).not.toBe("CONFIRMED");
    expect(flag!.geometry.lines.some((l) => l.tag === "flag-lower")).toBe(true);
    expect(flag!.geometry.actualFillPolygon.length).toBeGreaterThan(0);
    expect(flag!.geometry.lines.filter((l) => l.role === "projection" && l.style === "dashed").length).toBeGreaterThanOrEqual(2);
    expect(flag!.geometry.projectedFillPolygon.length).toBeGreaterThan(0);
    expect((flag!.geometry.projectionEndIndex ?? 0) - (flag!.lastObservedPatternIndex ?? 0)).toBeGreaterThanOrEqual(12);
  });

  it("E confirmed bull flag removes the forming projection", () => {
    const base = bullSeries();
    const before = findBullFlag(ctx(base))[0];
    if (!before?.confirmationPrice) return;
    const flag = findBullFlag(ctx(breakoutBeyond(before, base, true)))[0];
    expect(flag?.confirmation).toBe("CONFIRMED");
    expect(flag?.geometry.projectedFillPolygon.length).toBe(0);
    expect(flag?.geometry.lines.some((l) => l.role === "projection")).toBe(false);
    expect(flag?.geometry.captions?.[0]?.text).not.toMatch(/forming|developing|Possible/i);
  });

  it("F confirmed bear flag removes the forming projection", () => {
    const base = bearSeries();
    const before = findBearFlag(ctx(base))[0];
    if (!before?.confirmationPrice) return;
    const flag = findBearFlag(ctx(breakoutBeyond(before, base, false)))[0];
    expect(flag?.confirmation).toBe("CONFIRMED");
    expect(flag?.geometry.projectedFillPolygon.length).toBe(0);
    expect(flag?.geometry.lines.some((l) => l.role === "projection")).toBe(false);
  });
});
