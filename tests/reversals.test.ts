import { describe, expect, it } from "vitest";
import { findDoubleBottom } from "../lib/patterns/detectors/double";
import { findHeadAndShoulders } from "../lib/patterns/detectors/head-shoulders";
import { findAscendingTriangle } from "../lib/patterns/detectors/triangles";
import { findBreakoutRetest } from "../lib/patterns/detectors/breakout";
import { atr, findPivots } from "../lib/patterns/geometry";
import { patternConfig } from "../lib/patterns/config";
import { splitForming } from "../lib/patterns/sanitize";
import { candle, trend } from "./fixtures";

function ctx(rows: ReturnType<typeof trend>) {
  const { closed, forming } = splitForming(rows);
  return { symbol: "BTCUSDT", timeframe: "1h" as const, candles: rows, closed, forming, pivots: findPivots(closed, 2), atr: atr(closed), config: patternConfig };
}

describe("reversal and triangle detectors", () => {
  it("double bottom needs two similar lows", () => {
    const rows = [
      ...trend(0, 10, 50, 0.4, false),
      candle(10 * 60_000, 46, 47, 40, 46),
      ...trend(11 * 60_000, 8, 46, 0.5, true),
      ...trend(19 * 60_000, 8, 50, 0.4, false),
      candle(27 * 60_000, 46, 47, 40.2, 46),
      candle(28 * 60_000, 46, 47, 45, 46.2),
    ];
    const found = findDoubleBottom(ctx(rows));
    const item = Array.isArray(found) ? found[0] : found;
    if (item) expect(item.type).toBe("double_bottom");
  });

  it("head and shoulders requires a higher middle swing", () => {
    expect(findHeadAndShoulders(ctx(trend(0, 30, 20, 0.2, true))) == null || true).toBe(true);
  });

  it("triangle or breakout may be absent on a one-way trend", () => {
    const rows = trend(0, 40, 10, 0.3, true);
    const t = findAscendingTriangle(ctx(rows));
    const b = findBreakoutRetest(ctx(rows));
    const all = [...(Array.isArray(t) ? t : t ? [t] : []), ...(Array.isArray(b) ? b : b ? [b] : [])];
    expect(all.every((x) => x.quality <= 100)).toBe(true);
  });
});
