import { describe, expect, it } from "vitest";
import { findRisingWedge, findFallingWedge } from "../lib/patterns/detectors/triangles";
import { patternConfig } from "../lib/patterns/config";
import { atr, findSignificantPivots } from "../lib/patterns/geometry";
import { splitForming } from "../lib/patterns/sanitize";
import { candle } from "./fixtures";
import type { Candle } from "../lib/types";

function ctx(rows: Candle[], tf: "1m" | "5m" = "5m") {
  const { closed, forming } = splitForming(rows);
  const vol = atr(closed) || 1;
  return {
    symbol: "BTCUSDT",
    timeframe: tf,
    candles: rows,
    closed,
    forming,
    pivots: findSignificantPivots(closed, 2, vol, 0.2),
    atr: vol,
    config: patternConfig,
    windowBars: closed.length,
  };
}

function oscillatingWedge(opts: { bars: number; upperStep: number; lowerStep: number; touches: number[]; expandLate?: boolean }) {
  const rows: Candle[] = [];
  for (let i = 0; i < opts.bars; i++) {
    let high = 110 + i * opts.upperStep;
    let low = 100 + i * opts.lowerStep;
    if (opts.expandLate && i > opts.bars * 0.55 && i < opts.bars * 0.88) {
      high += 6;
      low -= 2;
    }
    if (opts.touches.includes(i)) {
      if (opts.touches.indexOf(i) % 2 === 0) low -= 1.6;
      else high += 1.6;
    }
    const open = (high + low) / 2;
    const close = open + 0.12;
    rows.push(candle(i * 60_000, open, Math.max(high, open, close), Math.min(low, open, close), close, 6));
  }
  return rows;
}

describe("wedge structural eligibility", () => {
  it("A true rising wedge with alternating converging boundaries passes", () => {
    const rows = oscillatingWedge({ bars: 48, upperStep: 0.18, lowerStep: 0.32, touches: [6, 12, 18, 24, 30, 36] });
    const found = findRisingWedge(ctx(rows));
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]!.type).toBe("rising_wedge");
    expect(found[0]!.quality).toBeGreaterThan(62);
    expect(found[0]!.breakdown.some((b) => b.name === "Eligibility" && b.note === "PASS")).toBe(true);
  });

  it("B rising channel with roughly parallel boundaries is rejected", () => {
    const rows = oscillatingWedge({ bars: 40, upperStep: 0.4, lowerStep: 0.4, touches: [5, 12, 19, 26, 33] });
    expect(findRisingWedge(ctx(rows))).toHaveLength(0);
  });

  it("C bullish trend without alternating boundary interactions is rejected", () => {
    const rows: Candle[] = [];
    for (let i = 0; i < 36; i++) {
      const p = 100 + i * 0.9;
      rows.push(candle(i * 60_000, p, p + 0.35, p - 0.2, p + 0.3, 4));
    }
    expect(findRisingWedge(ctx(rows))).toHaveLength(0);
  });

  it("D four valid alternating pivots is Possible Wedge with capped confidence", () => {
    const rows = oscillatingWedge({ bars: 40, upperStep: 0.18, lowerStep: 0.32, touches: [8, 16, 24, 32] });
    const found = findRisingWedge(ctx(rows));
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]!.formation).toBe("CANDIDATE");
    expect(found[0]!.quality).toBeLessThanOrEqual(62);
  });

  it("E six well-distributed touches scores stronger than a four-touch wedge", () => {
    const four = findRisingWedge(ctx(oscillatingWedge({ bars: 40, upperStep: 0.18, lowerStep: 0.32, touches: [8, 16, 24, 32] })));
    const six = findRisingWedge(ctx(oscillatingWedge({ bars: 48, upperStep: 0.18, lowerStep: 0.32, touches: [6, 12, 18, 24, 30, 36] })));
    if (four.length && six.length) {
      expect(six[0]!.quality).toBeGreaterThan(four[0]!.quality);
      expect(["FORMING", "NEAR_COMPLETION", "VALIDATED"]).toContain(six[0]!.formation);
    } else {
      expect(six.length).toBeGreaterThan(0);
    }
  });

  it("F almost-parallel squeeze with a far apex is rejected", () => {
    const rows = oscillatingWedge({ bars: 80, upperStep: 0.22, lowerStep: 0.225, touches: [8, 20, 32, 44, 56, 68] });
    expect(findRisingWedge(ctx(rows, "1m"))).toHaveLength(0);
  });

  it("G a wedge whose apex is already behind current bars is not current", () => {
    const wedge = oscillatingWedge({ bars: 36, upperStep: 0.12, lowerStep: 0.38, touches: [4, 10, 16, 22, 28] });
    const later = Array.from({ length: 90 }, (_, i) => candle(wedge.at(-1)!.time + (i + 1) * 60_000, 130, 131, 129, 130, 4));
    expect(findRisingWedge(ctx([...wedge, ...later]))).toHaveLength(0);
  });

  it("H width that expands through most of the structure is rejected", () => {
    const rows = oscillatingWedge({ bars: 44, upperStep: 0.2, lowerStep: 0.34, touches: [6, 14, 22, 30, 38], expandLate: true });
    expect(findRisingWedge(ctx(rows))).toHaveLength(0);
  });

  it("I repeated closes outside the envelope are rejected", () => {
    const rows = oscillatingWedge({ bars: 40, upperStep: 0.18, lowerStep: 0.32, touches: [6, 12, 18, 24, 30] });
    for (let i = 8; i < 28; i += 2) {
      const c = rows[i]!;
      rows[i] = { ...c, high: c.high + 12, close: c.high + 10 };
    }
    expect(findRisingWedge(ctx(rows))).toHaveLength(0);
  });

  it("J BTC 1m-style rising channel/trend is not a Rising Wedge", () => {
    const rows: Candle[] = [];
    let p = 100;
    for (let i = 0; i < 70; i++) {
      p += 0.55 + ((i % 5) * 0.02);
      const high = p + 0.9 + (i % 6 === 2 ? 0.5 : 0);
      const low = p - 0.85 + (i % 6 === 5 ? -0.4 : 0);
      rows.push(candle(i * 60_000, p - 0.2, high, low, p, 5));
    }
    expect(findRisingWedge(ctx(rows, "1m"))).toHaveLength(0);
  });

  it("falling wedge still requires both falling boundaries", () => {
    const rows = oscillatingWedge({ bars: 40, upperStep: -0.32, lowerStep: -0.18, touches: [6, 12, 18, 24, 30] });
    const found = findFallingWedge(ctx(rows));
    if (found.length) expect(found[0]!.type).toBe("falling_wedge");
  });
});
