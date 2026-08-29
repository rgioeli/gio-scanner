import { describe, expect, it } from "vitest";
import { fibExtensionPrice, fibRetracementPrice } from "../lib/chart/drawings";

describe("fib drawing math", () => {
  it("places retracement 0 on the impulse end and 1 on the impulse start", () => {
    expect(fibRetracementPrice(100, 0, 0)).toBe(0);
    expect(fibRetracementPrice(100, 0, 1)).toBe(100);
    expect(fibRetracementPrice(0, 100, 0)).toBe(100);
    expect(fibRetracementPrice(0, 100, 1)).toBe(0);
  });

  it("measures 61.8% back from the impulse end toward the start", () => {
    // Bearish impulse high -> low: 61.8% bounce from the low.
    expect(fibRetracementPrice(100, 0, 0.618)).toBeCloseTo(61.8, 5);
    // Bullish impulse low -> high: 61.8% pullback from the high.
    expect(fibRetracementPrice(0, 100, 0.618)).toBeCloseTo(38.2, 5);
  });

  it("projects extensions from C along the AB vector", () => {
    expect(fibExtensionPrice(0, 100, 80, 0)).toBe(80);
    expect(fibExtensionPrice(0, 100, 80, 1)).toBe(180);
    expect(fibExtensionPrice(0, 100, 80, 1.618)).toBeCloseTo(241.8, 5);
  });
});
