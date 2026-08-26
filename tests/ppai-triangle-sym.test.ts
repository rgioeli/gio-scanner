import { describe, expect, it } from "vitest";
import { formationLabel } from "../lib/patterns/copy";
import { findSymmetricalTriangle } from "../lib/patterns/detectors/triangles";
import { patternConfig } from "../lib/patterns/config";
import { atr, findPivots } from "../lib/patterns/geometry";
import { splitForming } from "../lib/patterns/sanitize";
import { candle } from "./fixtures";
import type { DetectedPattern } from "../lib/patterns/types";

function ctx(rows: ReturnType<typeof candle>[]) {
  const { closed, forming } = splitForming(rows);
  return {
    symbol: "BTCUSDT",
    timeframe: "1m" as const,
    candles: rows,
    closed,
    forming,
    pivots: findPivots(closed, 2),
    atr: atr(closed),
    config: patternConfig,
    windowBars: 96,
  };
}

function mid(i: number, u1: number, l1: number, us: number, ls: number) {
  const u = 110 + us * (i - u1);
  const l = 70 + ls * (i - l1);
  return (u + l) / 2;
}

function triangleRows(pad: number, mode: "inside" | "up" | "down") {
  const u1 = pad + 8;
  const l1 = pad + 16;
  const u2 = pad + 24;
  const l2 = pad + 32;
  const us = (102 - 110) / (u2 - u1);
  const ls = (78 - 70) / (l2 - l1);
  const end = l2 + 5;
  const rows = [];
  for (let i = 0; i <= end; i++) {
    const t = i * 60_000;
    let high = 91;
    let low = 89;
    let close = 90;
    if (i === u1) {
      high = 110;
      low = 100;
      close = 106;
    } else if (i === u2) {
      high = 102;
      low = 96;
      close = 99;
    } else if (i === l1) {
      high = 78;
      low = 70;
      close = 73;
    } else if (i === l2) {
      high = 84;
      low = 78;
      close = 81;
    } else {
      const m = mid(i, u1, l1, us, ls);
      close = m;
      high = m + 1.2;
      low = m - 1.2;
    }
    rows.push(candle(t, close, high, low, close, 8));
  }
  const lastClosedIdx = rows.length - 1;
  const lastT = rows[lastClosedIdx]!.time;
  if (mode === "up") {
    const i = lastClosedIdx;
    const up = 110 + us * (i - u1);
    const close = up + 4;
    rows.push(candle(lastT + 60_000, up, close + 1, up - 0.4, close, 8));
  } else if (mode === "down") {
    const i = lastClosedIdx;
    const lo = 70 + ls * (i - l1);
    const close = lo - 4;
    rows.push(candle(lastT + 60_000, lo, lo + 0.4, close - 1, close, 8));
  }
  const tail = rows.at(-1)!;
  rows.push(candle(tail.time + 60_000, tail.close, tail.close + 0.4, tail.close - 0.4, tail.close, 8));
  return { rows, u1, l1, u2, l2, us, ls };
}

function assertOwned(pattern: DetectedPattern, minStart: number) {
  expect(pattern.patternStartIndex ?? 0).toBeGreaterThanOrEqual(minStart);
  expect(pattern.geometry.actualFillPolygon.every((p) => p.candleIndex >= (pattern.patternStartIndex ?? 0))).toBe(true);
  expect(pattern.geometry.lines.filter((l) => l.role !== "structure").every((l) => l.from.index >= (pattern.patternStartIndex ?? 0) - 1)).toBe(true);
  const apex = pattern.geometry.apexIndex ?? pattern.projectionEndIndex ?? Number.POSITIVE_INFINITY;
  expect(pattern.geometry.projectedFillPolygon.every((p) => p.candleIndex <= apex)).toBe(true);
  expect(pattern.projectionEndIndex ?? 0).toBeLessThanOrEqual(apex);
}

describe("symmetrical triangle geometry and lifecycle", () => {
  it("A forming stays direction-neutral with finite fill and dashed projection to apex", () => {
    const { rows } = triangleRows(40, "inside");
    const found = findSymmetricalTriangle(ctx(rows))[0];
    expect(found).toBeTruthy();
    expect(found!.direction).toBe("neutral");
    expect(found!.confirmation).not.toBe("CONFIRMED");
    expect(found!.patternTarget).toBeNull();
    expect(found!.geometry.actualFillPolygon.length).toBeGreaterThan(0);
    expect(found!.geometry.lines.filter((l) => l.role === "projection" && l.style === "dashed").length).toBeGreaterThanOrEqual(2);
    expect(found!.geometry.lines.some((l) => l.role === "confirmation")).toBe(false);
    expect(found!.geometry.lines.some((l) => l.role === "target")).toBe(false);
    const start = found!.patternStartIndex ?? 0;
    expect(Math.min(...found!.geometry.actualFillPolygon.map((p) => p.candleIndex))).toBeGreaterThanOrEqual(start);
    expect(Math.max(...found!.geometry.actualFillPolygon.map((p) => p.candleIndex))).toBe(found!.lastObservedPatternIndex);
    assertOwned(found!, 0);
    expect(formationLabel(found!)).toMatch(/Forming|Testing|Awaiting Confirmation/i);
  });

  it("B a closed close above the sloped upper boundary confirms a bullish breakout and target", () => {
    const { rows } = triangleRows(40, "up");
    const found = findSymmetricalTriangle(ctx(rows))[0];
    expect(found).toBeTruthy();
    expect(found!.direction).toBe("bullish");
    expect(found!.confirmation).toBe("CONFIRMED");
    expect(found!.patternTarget).toBeGreaterThan(found!.confirmationPrice ?? 0);
    expect(found!.geometry.projectedFillPolygon.length).toBe(0);
    expect(found!.geometry.lines.some((l) => l.role === "target" && /Bullish/i.test(l.tag ?? ""))).toBe(true);
    expect(formationLabel(found!)).toMatch(/Bullish Breakout Confirmed/);
  });

  it("C a closed close below the sloped lower boundary confirms a bearish breakdown and bearish target only", () => {
    const { rows } = triangleRows(40, "down");
    const found = findSymmetricalTriangle(ctx(rows))[0];
    expect(found).toBeTruthy();
    expect(found!.direction).toBe("bearish");
    expect(found!.confirmation).toBe("CONFIRMED");
    expect(found!.patternTarget).toBeLessThan(found!.confirmationPrice ?? 0);
    expect(found!.geometry.lines.some((l) => l.role === "target" && /Bullish/i.test(l.tag ?? ""))).toBe(false);
    expect(found!.geometry.lines.some((l) => l.role === "target" && /Bearish/i.test(l.tag ?? ""))).toBe(true);
    expect(formationLabel(found!)).toMatch(/Bearish Breakdown Confirmed/);
  });

  it("D the same candles keep the same owned geometry", () => {
    const { rows } = triangleRows(40, "inside");
    const a = findSymmetricalTriangle(ctx(rows))[0];
    const b = findSymmetricalTriangle(ctx(rows))[0];
    expect(a?.id).toBe(b?.id);
    expect(a?.patternStartIndex).toBe(b?.patternStartIndex);
    expect(a?.geometry.anchors.map((x) => `${x.candleIndex}:${x.exactPrice}`)).toEqual(b?.geometry.anchors.map((x) => `${x.candleIndex}:${x.exactPrice}`));
    expect(a?.direction).toBe(b?.direction);
  });

  it("E fill and helpers start at the pattern, not at an earlier viewport origin", () => {
    const { rows, u1 } = triangleRows(1216, "inside");
    const pattern = findSymmetricalTriangle({ ...ctx(rows), windowBars: 400 })[0];
    expect(pattern).toBeTruthy();
    expect(pattern!.patternStartIndex).toBeGreaterThanOrEqual(u1 - 8);
    expect(pattern!.patternStartIndex).toBeGreaterThan(500);
    expect(Math.min(...pattern!.geometry.actualFillPolygon.map((p) => p.candleIndex))).toBeGreaterThanOrEqual(pattern!.patternStartIndex ?? 0);
    expect(pattern!.geometry.lines.every((l) => l.from.index >= (pattern!.patternStartIndex ?? 0) - 1)).toBe(true);
  });

  it("F projection terminates at the apex", () => {
    const { rows } = triangleRows(40, "inside");
    const found = findSymmetricalTriangle(ctx(rows))[0];
    expect(found).toBeTruthy();
    const apex = found!.geometry.apexIndex!;
    expect(apex).toBeGreaterThan(found!.lastObservedPatternIndex ?? 0);
    expect(found!.projectionEndIndex ?? 0).toBeLessThanOrEqual(apex);
    expect(found!.geometry.projectedFillPolygon.every((p) => p.candleIndex <= apex)).toBe(true);
    expect(found!.geometry.lines.filter((l) => l.role === "projection").every((l) => l.to.index <= apex)).toBe(true);
  });
});
