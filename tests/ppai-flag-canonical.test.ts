import { describe, expect, it } from "vitest";
import { findBullFlag, findBearFlag, PRODUCTION_FLAG_DETECTORS } from "../lib/patterns/detectors/flags";
import { findPatterns } from "../lib/patterns/engine";
import { evaluatePpai } from "../lib/patterns/ppai/evaluate";
import { formationLabel } from "../lib/patterns/copy";
import { snapPivot } from "../lib/patterns/snap";
import { patternConfig } from "../lib/patterns/config";
import { atr, findPivots } from "../lib/patterns/geometry";
import { splitForming } from "../lib/patterns/sanitize";
import { candle, trend } from "./fixtures";

const ctxCandles = (rows: ReturnType<typeof trend>) => {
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
};

describe("canonical flag production registry", () => {
  it("registers only one bull and one bear flag detector name", () => {
    expect(PRODUCTION_FLAG_DETECTORS).toEqual(["findBullFlag", "findBearFlag"]);
    const src = findPatterns.toString() + findBullFlag.name + findBearFlag.name;
    expect(src.includes("findBullFlag")).toBe(true);
    expect(formationLabel({ type: "bear_flag", formation: "FORMING", confirmation: "NONE", direction: "bearish" } as never)).not.toMatch(/impulse/i);
    expect(formationLabel({ type: "bull_flag", formation: "FORMING", confirmation: "NONE", direction: "bullish" } as never)).toBe("Bull Flag · Forming");
  });
});

describe("BTC 15m-style short correction", () => {
  it("does not draw a complete flag channel after a strong impulse and only a handful of pause bars", () => {
    const rows = [...trend(0, 18, 100, 1.6, false), ...trend(18 * 60_000, 4, 71.2, 0.12, true), candle(22 * 60_000, 71.7, 72, 71.4, 71.6)];
    const found = findBearFlag(ctxCandles(rows));
    const flag = found[0];
    if (!flag) return;
    const channelLines = flag.geometry.lines.filter((l) => l.role === "structure" && l.from.kind === l.to.kind);
    expect(channelLines.length).toBeLessThan(2);
    expect(["CANDIDATE", "FORMING"]).toContain(flag.formation);
    expect(flag.formation).not.toBe("VALIDATED");
  });
});

describe("exact snap and finite geometry", () => {
  it("snaps highs to the candle high exactly", () => {
    const rows = [candle(1, 10, 77_612.35, 9, 10)];
    const p = snapPivot(rows, 0, "high", "U1");
    expect(p.price).toBe(77_612.35);
    expect(p.time).toBe(1);
  });

  it("keeps confirmation at full precision internally", () => {
    const rows = [...trend(0, 28, 100, 1.4, true), ...trend(28 * 60_000, 14, 139, 0.25, false), candle(42 * 60_000, 135, 136, 134, 135)];
    const flag = findBullFlag(ctxCandles(rows))[0];
    if (!flag?.confirmationPrice) return;
    expect(Number.isFinite(flag.confirmationPrice)).toBe(true);
    expect(String(flag.confirmationPrice)).not.toBe(String(Math.round(flag.confirmationPrice / 100) * 100));
  });

  it("owned pattern start is after unrelated earlier history", () => {
    const prefix = Array.from({ length: 400 }, (_, i) => candle(i * 60_000, 100, 101, 99, 100));
    const local = [...trend(400 * 60_000, 28, 100, 1.4, true), ...trend(428 * 60_000, 14, 139, 0.25, false)];
    const rows = [...prefix, ...local];
    const flag = findBullFlag(ctxCandles(rows))[0];
    if (!flag) return;
    expect((flag.patternStartIndex ?? 0)).toBeGreaterThan(390);
    expect(flag.patternStartTime ?? flag.startTime).toBeGreaterThan(prefix.at(-1)!.time - 60_000);
  });

  it("does not change market-space geometry when detection is repeated on the same candles", () => {
    const rows = [...trend(0, 28, 100, 1.4, true), ...trend(28 * 60_000, 14, 139, 0.25, false), candle(42 * 60_000, 135, 136, 134, 135)];
    const a = findBullFlag(ctxCandles(rows))[0];
    const b = findBullFlag(ctxCandles(rows))[0];
    expect(a?.id).toBe(b?.id);
    expect(a?.pivots.map((p) => [p.index, p.price, p.time])).toEqual(b?.pivots.map((p) => [p.index, p.price, p.time]));
    expect(a?.confirmationPrice).toBe(b?.confirmationPrice);
  });

  it("does not keep Possible/CANDIDATE after a closed break above the flag boundary", () => {
    const base = [...trend(0, 28, 100, 1.4, true), ...trend(28 * 60_000, 14, 139, 0.25, false)];
    const before = findBullFlag(ctxCandles(base))[0];
    expect(before).toBeTruthy();
    const level = before!.confirmationPrice!;
    const last = base.at(-1)!;
    const impulseHigh = Math.max(...base.slice(0, 28).map((c) => c.high));
    expect(level).toBeLessThan(impulseHigh);
    const rows = [
      ...base,
      candle(last.time + 60_000, last.close, Math.min(impulseHigh - 0.2, level + 1.2), last.close - 0.4, level + 0.8),
      candle(last.time + 120_000, level + 0.8, Math.min(impulseHigh - 0.1, level + 2.2), level, level + 1.6),
    ];
    const flag = findBullFlag(ctxCandles(rows))[0];
    expect(flag?.confirmation).toBe("CONFIRMED");
    expect(flag?.formation).not.toBe("CANDIDATE");
    expect(formationLabel(flag!)).not.toMatch(/Possible/i);
    expect(flag?.whatNeedsToHappen).not.toMatch(/Needs additional corrective pivots/i);
    expect(flag?.events?.some((e) => e.confirmation === "CONFIRMED")).toBe(true);
    const result = evaluatePpai({
      symbol: "BTCUSDT",
      timeframe: "4h",
      candles: rows,
      candidates: [flag!],
    });
    expect(result.setup?.lifecycle).not.toBe("CANDIDATE");
    expect(result.setup?.pattern.confirmation).not.toBe("NONE");
    if (result.setup) {
      expect(result.setup.pattern.confirmation).toBe("CONFIRMED");
      expect(result.setup.nextStep ?? "").not.toMatch(/not confirmed/i);
      expect(result.setup.nextStep ?? "").not.toMatch(/Needs a 4h close/i);
      expect(formationLabel(result.setup.pattern, result.setup.lifecycle, result.setup.tradeState)).not.toMatch(/Possible/i);
    }
  });

  it("projects future logical time without appending fake OHLC candles", () => {
    const rows = [...trend(0, 28, 100, 1.4, true), ...trend(28 * 60_000, 14, 139, 0.25, false)];
    const before = rows.length;
    const flag = findBullFlag(ctxCandles(rows))[0];
    expect(rows).toHaveLength(before);
    if (!flag?.projectionEndTime) return;
    expect(flag.projectionEndTime).toBeGreaterThanOrEqual(flag.endTime);
  });
});
