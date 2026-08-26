import { describe, expect, it } from "vitest";
import { findRisingWedge } from "../lib/patterns/detectors/triangles";
import { patternConfig } from "../lib/patterns/config";
import { atr, findSignificantPivots } from "../lib/patterns/geometry";
import { splitForming } from "../lib/patterns/sanitize";
import { candle } from "./fixtures";
import type { Candle } from "../lib/types";

function ctx(rows: Candle[]) {
  const { closed, forming } = splitForming(rows);
  const vol = atr(closed.slice(-52)) || 1;
  return {
    symbol: "XRPUSDT",
    timeframe: "5m" as const,
    candles: rows,
    closed,
    forming,
    pivots: findSignificantPivots(closed, 2, vol, 0.25),
    atr: vol,
    config: patternConfig,
  };
}

function textbookRisingWedge(startTime: number): Candle[] {
  const rows: Candle[] = [];
  for (let i = 0; i < 52; i++) {
    const t = startTime + i * 300_000;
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

describe("pattern ownership bounds", () => {
  it("rising wedge geometry starts at owned local pivots, not earlier unrelated history", () => {
    const prefix: Candle[] = Array.from({ length: 220 }, (_, i) => {
      const p = 100 + ((i * 17) % 7) * 0.2;
      return candle(i * 300_000, p, p + 0.3, p - 0.3, p, 4);
    });
    const tailStart = prefix.at(-1)!.time + 300_000;
    const rows = [...prefix, ...textbookRisingWedge(tailStart)];
    const found = findRisingWedge(ctx(rows));
    expect(found.length).toBeGreaterThan(0);
    const wedge = found[0]!;
    expect(wedge.patternStartTime ?? wedge.startTime).toBeGreaterThan(tailStart - 300_000);
    for (const line of wedge.geometry.lines.filter((l) => l.role === "structure")) {
      expect(line.from.time).toBeGreaterThanOrEqual(wedge.patternStartTime ?? wedge.startTime);
      expect(line.to.time).toBeGreaterThanOrEqual(line.from.time);
    }
    expect(wedge.geometry.lines.some((l) => l.role === "structure" && l.style === "solid")).toBe(true);
    expect(wedge.targetMethodology).toMatch(/Wedge height/i);
    const widthNote = wedge.whyDetected.join(" ");
    expect(widthNote).toMatch(/Owned/i);
  });
});
