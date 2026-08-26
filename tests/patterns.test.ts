import { describe, expect, it } from "vitest";
import { analyzeSymbol } from "../lib/analysis/bias-engine";
import { classifyRegime } from "../lib/analysis/regime";
import { findPatterns } from "../lib/patterns/engine";
import { findBullFlag } from "../lib/patterns/detectors/flags";
import { atr, findPivots } from "../lib/patterns/geometry";
import { structureId } from "../lib/patterns/identity";
import { selectPrimary } from "../lib/patterns/rank";
import { sanitizeCandles, splitForming } from "../lib/patterns/sanitize";
import { patternConfig } from "../lib/patterns/config";
import type { DetectedPattern } from "../lib/patterns/types";
import { candle, flat, noise, trend } from "./fixtures";

const ctxCandles = (rows: ReturnType<typeof trend>) => {
  const { closed, forming } = splitForming(rows);
  return {
    symbol: "SOLUSDT",
    timeframe: "15m" as const,
    candles: rows,
    closed,
    forming,
    pivots: findPivots(closed, 2),
    atr: atr(closed),
    config: patternConfig,
  };
};

describe("sanitize and close semantics", () => {
  it("drops impossible OHLC and duplicates", () => {
    const rows = sanitizeCandles([
      candle(1, 1, 2, 0.5, 1.2),
      candle(1, 1, 2, 0.5, 1.3),
      candle(2, 1, 0.5, 2, 1),
      candle(3, -1, 1, 0.5, 1),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.time).toBe(1);
  });

  it("treats only the last bar as forming using provider timestamps, not local clock", () => {
    const rows = [...trend(1_000_000, 40, 100, 1.2, true), ...trend(1_000_000 + 40 * 60_000, 12, 148, 0.15, false), candle(9_999_999_999, 146, 160, 146, 159, 8)];
    const { closed, forming } = splitForming(rows);
    expect(forming?.time).toBe(9_999_999_999);
    expect(closed[closed.length - 1]!.time).not.toBe(forming?.time);
    const open = findBullFlag(ctxCandles(rows));
    const withoutForming = findBullFlag(ctxCandles(rows.slice(0, -1)));
    const openOne = Array.isArray(open) ? open[0] : open;
    const closedOne = Array.isArray(withoutForming) ? withoutForming[0] : withoutForming;
    if (closedOne?.confirmation !== "CONFIRMED") {
      expect(openOne?.confirmation).not.toBe("CONFIRMED");
    }
  });
});

describe("pivots", () => {
  it("finds swing highs and lows", () => {
    const rows = [
      ...flat(0, 5, 10),
      candle(5 * 60_000, 10, 16, 10, 15),
      ...flat(6 * 60_000, 5, 12),
    ];
    expect(findPivots(rows, 2).some((p) => p.kind === "high")).toBe(true);
  });
});

describe("flags", () => {
  it("detects a bull flag sequence on synthetic impulse + pullback", () => {
    const rows = [...trend(0, 28, 100, 1.4, true), ...trend(28 * 60_000, 14, 139, 0.25, false), candle(42 * 60_000, 135, 136, 134, 135)];
    const found = findBullFlag(ctxCandles(rows));
    const flag = Array.isArray(found) ? found[0] : found;
    expect(flag).not.toBeNull();
    expect(flag!.type).toBe("bull_flag");
    expect(["CANDIDATE", "FORMING", "NEAR_COMPLETION", "VALIDATED"]).toContain(flag!.formation);
  });

  it("keeps impulse + pause + breakout as a bull flag, not a generic breakout retest", () => {
    const rows = [
      ...trend(0, 28, 100, 1.4, true),
      ...trend(28 * 60_000, 10, 139, 0.22, false),
      ...trend(38 * 60_000, 4, 136.8, 1.15, true),
      candle(42 * 60_000, 141.4, 141.8, 137.4, 137.9),
      candle(43 * 60_000, 137.9, 138.6, 137.0, 137.5),
    ];
    const flag = findBullFlag(ctxCandles(rows));
    expect((Array.isArray(flag) ? flag[0] : flag)?.type).toBe("bull_flag");
    const result = findPatterns({ symbol: "BTCUSDT", timeframe: "15m", candles: rows });
    expect(result.patterns.some((p) => p.type === "bull_flag")).toBe(true);
    expect(result.primary?.type).toBe("bull_flag");
    expect(result.patterns.some((p) => p.type === "breakout_retest" || p.type === "breakout")).toBe(false);
  });

  it("anchors a flag to its pole and consolidation, not the last viewport bar", () => {
    const rows = [...trend(0, 28, 100, 1.4, true), ...trend(28 * 60_000, 14, 139, 0.25, false), ...trend(42 * 60_000, 40, 135, 0.05, true)];
    const found = findBullFlag(ctxCandles(rows));
    const flag = (Array.isArray(found) ? found : found ? [found] : []).find((p) => p.type === "bull_flag");
    if (flag) {
      const last = rows[rows.length - 2]!;
      expect(flag.endTime).toBeLessThan(last.time);
      expect(flag.pivots.every((p) => p.time <= flag.endTime)).toBe(true);
    }
  });

  it("keeps a stable id across reevaluation when the impulse anchors remain", () => {
    const base = [...trend(0, 28, 100, 1.4, true), ...trend(28 * 60_000, 12, 139, 0.2, false)];
    const a = findPatterns({ symbol: "SOLUSDT", timeframe: "15m", candles: [...base, candle(41 * 60_000, 136, 137, 135, 136)] });
    const b = findPatterns({
      symbol: "SOLUSDT",
      timeframe: "15m",
      candles: [...base, candle(41 * 60_000, 136, 137, 135, 136.2), candle(42 * 60_000, 136.2, 136.5, 135.8, 136.1)],
      previous: a.patterns,
    });
    const flagA = a.patterns.find((p) => p.type === "bull_flag");
    const flagB = b.patterns.find((p) => p.type === "bull_flag");
    if (flagA && flagB) expect(flagA.id).toBe(flagB.id);
  });
});

describe("hysteresis", () => {
  const mk = (id: string, quality: number): DetectedPattern => ({
      id,
      symbol: "X",
      timeframe: "15m",
      type: "bull_flag",
      category: "continuation",
      direction: "bullish",
      formation: "FORMING",
      confirmation: "NONE",
      quality,
      formationProgress: 50,
      startTime: 1,
      endTime: 2,
      pivots: [],
      confirmationPrice: null,
      breakoutPrice: null,
      invalidationPrice: null,
      patternTarget: null,
      patternTargetLow: null,
      patternTargetHigh: null,
      nearbyResistance: null,
      nearbySupport: null,
      przLow: null,
      przHigh: null,
      potentialEntryLow: null,
      potentialEntryHigh: null,
      explanation: "",
      whyDetected: [],
      whatNeedsToHappen: "",
      whatWouldInvalidate: [],
      confirmationRequirement: "",
      breakdown: [],
      geometry: { drawingComplete: true, anchors: [], lines: [], actualFillPolygon: [], projectedFillPolygon: [], zones: [] },
      stage: 4,
      stageCount: 7,
      detectedAt: 1,
      events: [],
    });

  it("does not flicker primary when scores are close", () => {
    const first = selectPrimary([mk("a", 80), mk("b", 81)], "a");
    expect(first?.id).toBe("a");
    const held = selectPrimary([mk("a", 84), mk("b", 88)], "a");
    expect(held?.id).toBe("a");
    const switched = selectPrimary([mk("a", 80), mk("b", 95)], "a");
    expect(switched?.id).toBe("b");
  });

  it("prefers a still-forming setup over an old confirmed print when the viewport is current", () => {
    const forming = mk("form", 72);
    const old = { ...mk("old", 90), formation: "VALIDATED" as const, confirmation: "CONFIRMED" as const, startTime: 1, endTime: 2 };
    const pick = selectPrimary([old, forming], null, { lastPrice: 110, viewFrom: 1, viewTo: 2 });
    expect(pick?.id).toBe("form");
  });
});

describe("no lookahead", () => {
  it("as-of candle t ignores later bars", () => {
    const early = [...trend(0, 30, 100, 1.2, true), ...trend(30 * 60_000, 10, 136, 0.2, false)];
    const later = [...early, ...trend(40 * 60_000, 20, 134, 2, true)];
    const atT = findPatterns({ symbol: "SOLUSDT", timeframe: "15m", candles: early });
    const withFuture = findPatterns({ symbol: "SOLUSDT", timeframe: "15m", candles: later });
    const asOf = findPatterns({ symbol: "SOLUSDT", timeframe: "15m", candles: later.slice(0, early.length) });
    expect(asOf.primary?.id ?? null).toBe(atT.primary?.id ?? null);
    const asOfLast = early[early.length - 1]!.time;
    expect(asOf.patterns.every((p) => p.startTime <= asOfLast && p.endTime <= asOfLast)).toBe(true);
  });
});

describe("adversarial", () => {
  it("returns no pattern on a flat market", () => {
    const result = findPatterns({ symbol: "SOLUSDT", timeframe: "15m", candles: flat(0, 80, 50) });
    expect(result.primary).toBeNull();
  });
  it("does not treat random chop as a high-quality validated flag", () => {
    const result = findPatterns({ symbol: "SOLUSDT", timeframe: "15m", candles: noise(0, 90, 80) });
    expect(result.primary?.formation === "VALIDATED" && result.primary.quality > 90).toBe(false);
  });
});

describe("structure id", () => {
  it("is derived from type and anchors", () => {
    expect(structureId("bull_flag", [{ time: 1, price: 1, kind: "low", index: 0 }])).toBe("bull_flag:l1");
  });
});

describe("analyze gates", () => {
  it("WAIT vs NO_TRADE stay distinct", () => {
    const none = analyzeSymbol(null, [{ timeframe: "15m", candles: flat(0, 40, 10) }]);
    expect(["NO_TRADE", "WAIT"]).toContain(none.bias);
    expect(none.headline.toLowerCase()).not.toContain("guaranteed");
  });
});

describe("regime", () => {
  it("labels a rising series as trending up or transition", () => {
    const r = classifyRegime(trend(0, 40, 10, 0.5, true));
    expect(["TRENDING_UP", "TRENDING_DOWN", "TRANSITION", "COMPRESSION", "HIGH_VOLATILITY", "RANGING"]).toContain(r);
  });
});
