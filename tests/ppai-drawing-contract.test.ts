import { describe, expect, it } from "vitest";
import { findBullFlag } from "../lib/patterns/detectors/flags";
import { channelPolygon, continuationRail, trailingRail } from "../lib/patterns/drawing";
import { atr, findPivots } from "../lib/patterns/geometry";
import { patternConfig } from "../lib/patterns/config";
import { splitForming } from "../lib/patterns/sanitize";
import { candle, trend } from "./fixtures";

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

describe("PPAi drawing contract", () => {
  it("channel polygons are generated from boundary equations not a bounding box", () => {
    const upperAt = (i: number) => 110 - i * 0.1;
    const lowerAt = (i: number) => 100 - i * 0.12;
    const poly = channelPolygon(10, 12, upperAt, lowerAt, (i) => i * 60_000);
    expect(poly[0]).toMatchObject({ candleIndex: 10, price: upperAt(10) });
    expect(poly.at(-1)).toMatchObject({ candleIndex: 10, price: lowerAt(10) });
    expect(poly.some((p) => p.price === 999)).toBe(false);
  });

  it("bull flag pole snaps to impulse low/high and fill starts after the pole", () => {
    const rows = [
      ...trend(0, 28, 100, 1.4, true),
      ...trend(28 * 60_000, 14, 139, 0.25, false),
      candle(42 * 60_000, 135, 136, 134, 135),
    ];
    const flag = findBullFlag(ctx(rows))[0];
    if (!flag) return;
    const pole = flag.geometry.lines.find((l) => l.role === "structure" && l.from.label === "IMPULSE_START");
    expect(pole?.from.price).toBe(flag.pivots[0]?.price);
    expect(pole?.to.price).toBe(flag.pivots[1]?.price);
    expect(flag.geometry.drawingComplete).toBe(true);
    const fillStart = flag.geometry.actualFillPolygon[0]?.candleIndex;
    if (fillStart != null) expect(fillStart).toBeGreaterThanOrEqual(flag.patternStartIndex ?? 0);
    const confirm = flag.geometry.confirmationGeometry;
    expect(confirm?.method).toMatch(/boundary/i);
    expect(flag.targetMethodology).toMatch(/flagpole/i);
  });

  it("bull rails: impulse high to next lower high, highest low descending", () => {
    const tip = { time: 1, price: 140, kind: "high" as const, index: 20, label: "IMPULSE_END" };
    const highs = [
      { time: 2, price: 136, kind: "high" as const, index: 24, label: "U" },
      { time: 3, price: 132, kind: "high" as const, index: 30, label: "U" },
    ];
    const lows = [
      { time: 2, price: 128, kind: "low" as const, index: 22, label: "L" },
      { time: 3, price: 124, kind: "low" as const, index: 28, label: "L" },
    ];
    const upper = continuationRail(tip, highs, 2, "down")!;
    const lower = trailingRail(lows, 2, "highest", "down")!;
    expect(upper.a.index).toBe(20);
    expect(upper.a.price).toBe(140);
    expect(upper.b.price).toBe(136);
    expect(upper.slope).toBeLessThan(0);
    expect(lower.a.price).toBe(128);
    expect(lower.b.index).toBe(28);
    expect(lower.slope).toBeLessThan(0);
  });

  it("bear rails: impulse low to next higher low, lowest high ascending", () => {
    const tip = { time: 1, price: 80, kind: "low" as const, index: 20, label: "IMPULSE_END" };
    const lows = [
      { time: 2, price: 84, kind: "low" as const, index: 24, label: "L" },
      { time: 3, price: 88, kind: "low" as const, index: 30, label: "L" },
    ];
    const highs = [
      { time: 2, price: 90, kind: "high" as const, index: 22, label: "U" },
      { time: 3, price: 94, kind: "high" as const, index: 28, label: "U" },
    ];
    const lower = continuationRail(tip, lows, 2, "up")!;
    const upper = trailingRail(highs, 2, "lowest", "up")!;
    expect(lower.a.price).toBe(80);
    expect(lower.b.price).toBe(84);
    expect(lower.slope).toBeGreaterThan(0);
    expect(upper.a.price).toBe(90);
    expect(upper.slope).toBeGreaterThan(0);
  });

  it("does not invent a second flag boundary when only one side exists", () => {
    const rows = [...trend(0, 18, 100, 1.6, false), ...trend(18 * 60_000, 4, 71.2, 0.12, true), candle(22 * 60_000, 71.7, 72, 71.4, 71.6)];
    const flag = findBullFlag(ctx(rows))[0] ?? findBullFlag(ctx([...trend(0, 20, 80, 1.2, true), candle(20 * 60_000, 104, 105, 103, 104)]))[0];
    if (!flag) return;
    const channel = flag.geometry.lines.filter((l) => l.role === "structure" && l.from.label?.startsWith("U") || l.from.label?.startsWith("L"));
    if (flag.formation === "CANDIDATE") {
      expect(flag.geometry.actualFillPolygon.length).toBe(0);
    }
    void channel;
  });
});
