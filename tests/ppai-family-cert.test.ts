import { describe, expect, it } from "vitest";
import { detectPatterns } from "../lib/patterns/detect";
import type { Candle } from "@/lib/types";
import type { PatternType } from "../lib/patterns/types";
import { noise } from "./fixtures";
import { bar, bullFlagClearPositive, bullFlagEarlyForming, invertCandles } from "./ppai-flag-series";

const TF = "15m" as const;
const SYM = "BTCUSDT";

function detect(rows: Candle[], type?: PatternType) {
  const all = detectPatterns(rows, { symbol: SYM, timeframe: TF, includeDisabledFamilies: true });
  return type ? all.filter((p) => p.type === type) : all;
}

describe("Bear Flag production-path certification", () => {
  it("A CLEAR POSITIVE detects bear_flag as inverse of bull flag geometry", () => {
    const found = detect(invertCandles(bullFlagClearPositive()), "bear_flag");
    expect(found.length).toBeGreaterThan(0);
    const flag = found[0]!;
    const g = flag.geometry;
    expect(g.impulseStartIndex).toBeGreaterThanOrEqual(10);
    expect(g.impulseEndIndex).toBeGreaterThanOrEqual(30);
    expect(g.correctionStartIndex).toBe((g.impulseEndIndex ?? 0) + 1);
    expect(g.actualLines?.some((l) => l.tag === "impulse")).toBe(true);
    expect(g.confirmationGeometry).toBeTruthy();
    expect(g.invalidationGeometry).toBeTruthy();
    expect(g.targetGeometry).toBeTruthy();
  });

  it("B EARLY FORMING does not invent a full channel", () => {
    const found = detect(invertCandles(bullFlagEarlyForming()), "bear_flag");
    expect(found.every((p) => p.geometry.actualFillPolygon.length === 0)).toBe(true);
    expect(found.every((p) => p.geometry.geometryReadiness !== "COMPLETE" && p.geometry.geometryReadiness !== "PROJECTABLE")).toBe(true);
  });

  it("C NEAR MISS deep retrace is rejected", () => {
    const rows = invertCandles(bullFlagClearPositive());
    const last = rows.at(-1)!;
    const dump: Candle[] = [];
    let px = last.close;
    for (let i = 0; i < 16; i++) {
      px += 3.2;
      dump.push(bar(rows.length + i, px - 3.2, px + 0.3, px - 3.4, px));
    }
    expect(detect([...rows, ...dump], "bear_flag").length).toBe(0);
  });

  it("D WRONG FAMILY coil is not a bear flag", () => {
    const rows: Candle[] = [];
    for (let i = 0; i < 56; i++) {
      const high = 112 - i * 0.12;
      const low = 100 + i * 0.1;
      rows.push(bar(i, (high + low) / 2, high, low, (high + low) / 2));
    }
    expect(detect(rows, "bear_flag").length).toBe(0);
  });

  it("E RANDOM CHOP is not a bear flag", () => {
    expect(detect(noise(0, 90, 80), "bear_flag").length).toBe(0);
  });

  it("F INVALIDATED is no longer forming", () => {
    const base = invertCandles(bullFlagClearPositive());
    const last = base.at(-1)!;
    const smash: Candle[] = [];
    let px = last.close;
    for (let i = 0; i < 8; i++) {
      px += 4.5;
      smash.push(bar(base.length + i, px - 4.5, px + 0.3, px - 4.7, px));
    }
    const found = detect([...base, ...smash], "bear_flag");
    expect(found.every((p) => p.formation !== "FORMING" && p.formation !== "CANDIDATE")).toBe(true);
  });
});

describe("other families production-path presence", () => {
  it("random chop is not certified as any family", () => {
    expect(detect(noise(0, 90, 80)).length).toBe(0);
  });
});
