import { describe, expect, it } from "vitest";
import { detectPatterns } from "../lib/patterns/detect";
import { dumpPatternGeometry } from "../lib/patterns/ppai/dump";
import { splitForming } from "../lib/patterns/sanitize";
import type { Candle } from "@/lib/types";
import { noise, trend } from "./fixtures";
import { bar, bullFlagClearPositive, bullFlagEarlyForming } from "./ppai-flag-series";

const TF = "15m" as const;
const SYM = "BTCUSDT";

function detect(rows: Candle[]) {
  return detectPatterns(rows, { symbol: SYM, timeframe: TF }).filter((p) => p.type === "bull_flag");
}

function bullFlagNearMiss(): Candle[] {
  const prefix = Array.from({ length: 16 }, (_, i) => bar(i, 100.1, 100.35, 99.85, 100.05));
  const impulse = trend(16 * 60_000, 20, 100, 1.65, true);
  const last = impulse.at(-1)!;
  const pole = last.high - 100;
  const dump: Candle[] = [];
  let high = last.high;
  const step = (pole * 0.76) / 14;
  for (let i = 0; i < 14; i++) {
    high -= step;
    const open = high + 0.4;
    const close = high - 0.35;
    dump.push(bar(prefix.length + impulse.length + i, open, high, close - 0.25, close));
  }
  return [...prefix, ...impulse, ...dump];
}

function coilNoPole(): Candle[] {
  const rows: Candle[] = [];
  for (let i = 0; i < 56; i++) {
    const high = 112 - i * 0.12;
    const low = 100 + i * 0.1;
    rows.push(bar(i, (high + low) / 2, high, low, (high + low) / 2));
  }
  return rows;
}

function bullFlagInvalidated(): Candle[] {
  const base = bullFlagClearPositive();
  const last = base.at(-1)!;
  const smash: Candle[] = [];
  let px = last.close;
  for (let i = 0; i < 8; i++) {
    const idx = base.length + i;
    const open = px;
    px -= 4.5;
    smash.push(bar(idx, open, open + 0.4, px - 0.3, px));
  }
  return [...base, ...smash];
}

describe("Bull Flag production-path certification", () => {
  it("A CLEAR POSITIVE detects bull_flag with owned correction geometry", () => {
    const rows = bullFlagClearPositive();
    const found = detect(rows);
    expect(found.length).toBeGreaterThan(0);
    const flag = found[0]!;
    expect(flag.type).toBe("bull_flag");
    const g = flag.geometry;
    expect(g.impulseStartIndex ?? flag.patternStartIndex).toBeGreaterThanOrEqual(10);
    expect(g.impulseStartIndex ?? flag.patternStartIndex).toBeLessThanOrEqual(14);
    expect(g.impulseEndIndex).toBeGreaterThanOrEqual(30);
    expect(g.impulseEndIndex).toBeLessThanOrEqual(34);
    expect(g.correctionStartIndex).toBe((g.impulseEndIndex ?? 0) + 1);
    const afterImpulse = g.anchors.filter(
      (a) => (a.role.startsWith("UPPER") || a.role.startsWith("LOWER")) && a.candleIndex > (g.impulseEndIndex ?? 0),
    );
    expect(afterImpulse.length).toBeGreaterThanOrEqual(3);
    expect(g.anchors.some((a) => a.role === "IMPULSE_END")).toBe(true);
    const fillIdx = (g.actualFillPolygon ?? []).map((p) => p.candleIndex);
    expect(Math.min(...fillIdx)).toBeGreaterThanOrEqual(g.correctionStartIndex ?? 0);
    expect(g.confirmationGeometry?.method.toLowerCase()).toMatch(/upper/);
    const pole = Math.abs((g.anchors.find((a) => a.role === "IMPULSE_END")?.exactPrice ?? 0) - (g.anchors.find((a) => a.role === "IMPULSE_START")?.exactPrice ?? 0));
    expect(flag.patternTarget).toBeCloseTo((flag.confirmationPrice ?? 0) + pole, 0);
    const { closed } = splitForming(rows);
    const dump = dumpPatternGeometry(flag, closed, TF);
    expect(dump).toMatch(/Pattern: bull_flag/);
    expect(dump).toMatch(/Audit: PASS/);
    expect(dump).toMatch(/Recency: PASS/);
  });

  it("B EARLY FORMING is a candidate without a fabricated full channel", () => {
    const found = detect(bullFlagEarlyForming());
    expect(found.every((p) => p.geometry.geometryReadiness === "PARTIAL" || p.formation === "CANDIDATE")).toBe(true);
    expect(found.every((p) => p.geometry.actualFillPolygon.length === 0 && p.geometry.projectedFillPolygon.length === 0)).toBe(true);
    expect(found.every((p) => !(p.geometry.actualLines ?? []).some((l) => l.tag === "flag-upper" || l.tag === "flag-lower"))).toBe(true);
  });

  it("C NEAR MISS rejects a ~75% retracement", () => {
    expect(detect(bullFlagNearMiss()).length).toBe(0);
  });

  it("D WRONG FAMILY coil without a pole is not a bull flag", () => {
    expect(detect(coilNoPole()).length).toBe(0);
  });

  it("E RANDOM CHOP is not a bull flag", () => {
    expect(detect(noise(0, 90, 80)).length).toBe(0);
  });

  it("F INVALIDATED is no longer forming/active", () => {
    const found = detect(bullFlagInvalidated());
    expect(found.every((p) => p.formation !== "FORMING" && p.formation !== "CANDIDATE" && p.formation !== "NEAR_COMPLETION")).toBe(true);
  });
});
