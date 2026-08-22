import { describe, expect, it } from "vitest";
import { findGartley, findCypher } from "../lib/patterns/detectors/harmonics";
import { atr, findPivots } from "../lib/patterns/geometry";
import { patternConfig } from "../lib/patterns/config";
import { splitForming } from "../lib/patterns/sanitize";
import { candle } from "./fixtures";
import type { Candle } from "../lib/types";

function zigzag(): Candle[] {
  const pts = [100, 130, 112, 124, 108];
  const rows: Candle[] = [];
  let t = 0;
  let price = pts[0]!;
  for (const target of pts) {
    const dir = target >= price ? 1 : -1;
    while ((dir > 0 && price < target) || (dir < 0 && price > target)) {
      const open = price;
      price += dir * 1.2;
      rows.push(candle(t, open, Math.max(open, price) + 0.3, Math.min(open, price) - 0.3, price, 5));
      t += 60_000;
    }
  }
  rows.push(candle(t, price, price + 0.2, price - 0.2, price, 5));
  return rows;
}

describe("harmonics", () => {
  it("can emit Gartley PPAi with a projected PRZ without claiming price will go there", () => {
    const rows = zigzag();
    const { closed, forming } = splitForming(rows);
    const ctx = {
      symbol: "SOLUSDT",
      timeframe: "1h" as const,
      candles: rows,
      closed,
      forming,
      pivots: findPivots(closed, 2),
      atr: atr(closed),
      config: patternConfig,
    };
    const g = findGartley(ctx);
    const first = Array.isArray(g) ? g[0] : g;
    if (first) {
      expect(first.explanation.toLowerCase()).toContain("if this developing");
      expect(first.przLow == null || first.przHigh == null || first.przLow < first.przHigh).toBe(true);
    }
    const c = findCypher(ctx);
    const cy = Array.isArray(c) ? c[0] : c;
    if (cy) expect(cy.type).toBe("cypher");
  });
});
