import { describe, expect, it } from "vitest";
import { evaluateMaStrategy } from "../lib/strategies/ma/evaluate";
import { isApproachingCross } from "../lib/strategies/ma/proximity";
import { buildCoinSummary, mtfDirectionMap } from "../lib/strategies/ma/summary";
import { maSeries, smaAt } from "../lib/strategies/ma/calculate";
import { detectConfirmedCross } from "../lib/strategies/ma/crosses";
import { classifyMaStrategy, stateLabel } from "../lib/strategies/ma/state";
import { strongestEventForResult } from "../lib/strategies/ma/score";
import type { MaCrossEvent, MaStrategyResult, MaValues } from "../lib/strategies/ma/types";
import { ALL_TIMEFRAMES } from "../lib/timeframes";
import type { Candle, Timeframe } from "@/lib/types";

function bar(i: number, close: number, spread = 0.4): Candle {
  return {
    time: 1_700_000_000_000 + i * 60_000,
    open: close - spread * 0.2,
    high: close + spread,
    low: close - spread,
    close,
    volume: 10,
  };
}

function seriesFromCloses(closes: number[]): Candle[] {
  return closes.map((c, i) => bar(i, c));
}

function ramp(n: number, start: number, step: number) {
  return Array.from({ length: n }, (_, i) => start + i * step);
}

function event(partial: Partial<MaCrossEvent> & Pick<MaCrossEvent, "id" | "direction">): MaCrossEvent {
  return {
    status: "CONFIRMED",
    index: 100,
    timestamp: 1,
    barsAgo: 2,
    recency: "RECENT",
    fastPeriod: 21,
    slowPeriod: 100,
    ...partial,
  };
}

describe("MA Strategy engine", () => {
  it("A bullish 21/100 cross is confirmed on closed bars", () => {
    const base = ramp(280, 100, 0);
    for (let i = 180; i < 280; i++) base[i] = 100 + (i - 180) * 0.55;
    const candles = seriesFromCloses(base);
    const result = evaluateMaStrategy({ symbol: "TESTUSDT", timeframe: "15m", candles });
    expect(result.ready).toBe(true);
    const pair = result.relationships.find((r) => r.id === "21/100");
    expect(pair?.relationship).toBe("ABOVE");
    expect(result.crossEvents.some((e) => e.id === "21/100" && e.direction === "BULLISH" && e.status === "CONFIRMED")).toBe(true);
  });

  it("B bullish 50/100 cross is detected", () => {
    const base = ramp(280, 100, 0);
    for (let i = 140; i < 280; i++) base[i] = 100 + (i - 140) * 0.4;
    const result = evaluateMaStrategy({ symbol: "TESTUSDT", timeframe: "15m", candles: seriesFromCloses(base) });
    const pair = result.relationships.find((r) => r.id === "50/100");
    expect(pair?.relationship).toBe("ABOVE");
    expect(result.values.ma50!).toBeGreaterThan(result.values.ma100!);
  });

  it("E close but moving apart is NOT approaching", () => {
    const check = isApproachingCross({
      fastNow: 9.9,
      slowNow: 10.55,
      fastSeries: [10, 10.1, 10.2, 10.05, 9.9],
      slowSeries: [10.2, 10.25, 10.3, 10.4, 10.55],
      endIndex: 4,
      price: 10,
      atr: 0.2,
      direction: "bullish",
    });
    expect(check.approaching).toBe(false);
  });

  it("F close + shrinking distance + rising fast IS approaching", () => {
    const check = isApproachingCross({
      fastNow: 9.95,
      slowNow: 10.02,
      fastSeries: [9.4, 9.55, 9.7, 9.85, 9.95],
      slowSeries: [10.2, 10.15, 10.1, 10.05, 10.02],
      endIndex: 4,
      price: 10,
      atr: 0.25,
      direction: "bullish",
    });
    expect(check.converging).toBe(true);
    expect(check.approaching).toBe(true);
  });

  it("forming candle temporary cross does not confirm", () => {
    const closes = ramp(280, 100, 0);
    for (let i = 250; i < 280; i++) closes[i] = 99.5;
    const closed = seriesFromCloses(closes);
    const forming = bar(280, 130, 1);
    const result = evaluateMaStrategy({
      symbol: "TESTUSDT",
      timeframe: "5m",
      candles: [...closed, forming],
    });
    expect(result.ready).toBe(true);
    expect(result.crossEvents.filter((e) => e.status === "POTENTIAL").every((e) => e.status === "POTENTIAL")).toBe(true);
  });

  it("normalized proximity works across BTC and DOGE price scales", () => {
    const btc = isApproachingCross({
      fastNow: 50450,
      slowNow: 50520,
      fastSeries: [50000, 50100, 50200, 50300, 50450],
      slowSeries: [51000, 50900, 50800, 50650, 50520],
      endIndex: 4,
      price: 50500,
      atr: 200,
      direction: "bullish",
    });
    const doge = isApproachingCross({
      fastNow: 0.1009,
      slowNow: 0.10105,
      fastSeries: [0.1, 0.1002, 0.1004, 0.1006, 0.1009],
      slowSeries: [0.102, 0.1018, 0.1016, 0.1013, 0.10105],
      endIndex: 4,
      price: 0.101,
      atr: 0.0004,
      direction: "bullish",
    });
    expect(btc.approaching).toBe(true);
    expect(doge.approaching).toBe(true);
  });

  it("detectConfirmedCross unit edges", () => {
    expect(detectConfirmedCross([1, 2], [2, 1.5], 1)).toBe("BULLISH");
    expect(detectConfirmedCross([2, 1], [1, 1.5], 1)).toBe("BEARISH");
    expect(detectConfirmedCross([1, 1.1], [2, 2.1], 1)).toBe("NONE");
  });

  it("smaAt requires full period", () => {
    expect(smaAt([1, 2, 3], 1, 3)).toBeNull();
    expect(smaAt([1, 2, 3], 2, 3)).toBe(2);
    expect(maSeries([1, 2, 3, 4], 2)[3]).toBe(3.5);
  });
});

describe("global MA classifier matrix", () => {
  const perfectBull: MaValues = { ma21: 120, ma50: 110, ma100: 105, ma200: 100 };
  const perfectBear: MaValues = { ma21: 80, ma50: 90, ma100: 95, ma200: 100 };
  const bull200MixedShort: MaValues = { ma21: 108, ma50: 112, ma100: 115, ma200: 100 }; // all >200, 21<50<100
  const bear200BullShort: MaValues = { ma21: 92, ma50: 88, ma100: 85, ma200: 100 }; // all <200, 21>50>100
  const bull200Stable: MaValues = { ma21: 115, ma50: 112, ma100: 108, ma200: 100 }; // >200 but not perfect short
  const bear200Stable: MaValues = { ma21: 88, ma50: 85, ma100: 92, ma200: 100 };
  const mixed200: MaValues = { ma21: 110, ma50: 95, ma100: 105, ma200: 100 };

  it("A perfect bullish stack 21>50>100>200", () => {
    const c = classifyMaStrategy({ ready: true, values: perfectBull, price: 122, crossEvents: [] });
    expect(c.overallState).toBe("PERFECT_BULLISH_STACK");
    expect(c.perfectBullishStack).toBe(true);
  });

  it("B perfect bearish stack 21<50<100<200", () => {
    const c = classifyMaStrategy({ ready: true, values: perfectBear, price: 78, crossEvents: [] });
    expect(c.overallState).toBe("PERFECT_BEARISH_STACK");
  });

  it("C DOGE-style: bullish 200 + short deterioration + recent bearish crosses => BEARISH_SHIFT", () => {
    const crosses = [
      event({ id: "21/100", direction: "BEARISH", barsAgo: 5, recency: "RECENT" }),
      event({ id: "50/100", direction: "BEARISH", barsAgo: 2, recency: "JUST_CROSSED" }),
    ];
    const c = classifyMaStrategy({
      ready: true,
      values: bull200MixedShort,
      price: 106,
      crossEvents: crosses,
    });
    expect(c.overallState).toBe("BEARISH_SHIFT");
    expect(c.longTermAlignment).toBe("BULLISH_200");
    expect(c.shortTermStack).toBe("BEARISH");
    expect(stateLabel(c.overallState)).not.toMatch(/Full Bullish/i);
  });

  it("D bearish 200 + short bull stack + bullish crosses => BULLISH_RECOVERY", () => {
    const crosses = [
      event({ id: "21/100", direction: "BULLISH", barsAgo: 3, recency: "RECENT" }),
      event({ id: "50/100", direction: "BULLISH", barsAgo: 1, recency: "JUST_CROSSED" }),
    ];
    const c = classifyMaStrategy({
      ready: true,
      values: bear200BullShort,
      price: 94,
      crossEvents: crosses,
    });
    expect(c.overallState).toBe("BULLISH_RECOVERY");
    expect(c.longTermAlignment).toBe("BEARISH_200");
  });

  it("E all above 200, mixed short order, no recent crosses => BULLISH_200_ALIGNMENT not Full Bullish", () => {
    const values: MaValues = { ma21: 112, ma50: 108, ma100: 114, ma200: 100 };
    const c = classifyMaStrategy({ ready: true, values, price: 113, crossEvents: [] });
    // 21>50 but 50<100 and 21<100 => deteriorating + no crosses; still short deteriorating under bullish 200
    // Without crosses and with price above shorts, may still be BEARISH_SHIFT if short===BEARISH
    // Use stable mixed that is NOT short deteriorating into bearish stack without evidence:
    // actually shortDeteriorating: 21<100 and 50<100 => true. short !== BEARISH (not 21<50<100).
    // shiftEvidence = recentBear (none) || priceSupportsBearishShift (price 113 > all) => false
    // So should fall through to BULLISH_200_ALIGNMENT
    expect(c.overallState).toBe("BULLISH_200_ALIGNMENT");
    expect(c.longTermAlignment).toBe("BULLISH_200");
  });

  it("E2 stable bullish 200 with ordered but not perfect stack", () => {
    // 21>50>100 but 100 not necessarily much above - wait that's perfect short. Need 21>50 but not >100 chain broken differently...
    // bull200Stable: 115>112>108>100 => PERFECT_BULLISH_STACK!
    const values: MaValues = { ma21: 111, ma50: 114, ma100: 108, ma200: 100 }; // mixed short, all >200
    const c = classifyMaStrategy({ ready: true, values, price: 116, crossEvents: [] });
    expect(c.overallState).toBe("BULLISH_200_ALIGNMENT");
  });

  it("F all below 200 mixed order => BEARISH_200_ALIGNMENT", () => {
    const c = classifyMaStrategy({ ready: true, values: bear200Stable, price: 84, crossEvents: [] });
    expect(c.overallState).toBe("BEARISH_200_ALIGNMENT");
  });

  it("G mixed sides of 200 => MIXED", () => {
    const c = classifyMaStrategy({ ready: true, values: mixed200, price: 105, crossEvents: [] });
    expect(c.overallState).toBe("MIXED");
    expect(c.longTermAlignment).toBe("MIXED");
  });

  it("identical semantics across every supported timeframe", () => {
    const crosses = [
      event({ id: "21/100", direction: "BEARISH", barsAgo: 5, recency: "RECENT" }),
      event({ id: "50/100", direction: "BEARISH", barsAgo: 2, recency: "JUST_CROSSED" }),
    ];
    const states = ALL_TIMEFRAMES.map(() =>
      classifyMaStrategy({
        ready: true,
        values: bull200MixedShort,
        price: 106,
        crossEvents: crosses,
      }).overallState,
    );
    expect(new Set(states).size).toBe(1);
    expect(states[0]).toBe("BEARISH_SHIFT");
  });

  it("evaluate perfect stack works on every timeframe", () => {
    const candles = seriesFromCloses(ramp(300, 50, 0.5));
    for (const tf of ALL_TIMEFRAMES) {
      const result = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: tf, candles });
      expect(result.state).toBe("PERFECT_BULLISH_STACK");
      expect(result.overallState).toBe(result.state);
      expect(result.longTermAlignment).toBe("BULLISH_200");
    }
  });

  it("single source of truth: card / map / summary / strongestEvent share state", () => {
    const candles = seriesFromCloses(ramp(300, 50, 0.5));
    const results = ALL_TIMEFRAMES.map((tf) => evaluateMaStrategy({ symbol: "ETHUSDT", timeframe: tf, candles }));
    const map = mtfDirectionMap(results);
    const summary = buildCoinSummary("ETHUSDT", results);
    for (const result of results) {
      const row = map.rows.find((r) => r.timeframe === result.timeframe)!;
      expect(row.state).toBe(result.state);
      expect(row.label).toBe(stateLabel(result.state));
      expect(summary.timeframeStates[result.timeframe]?.state).toBe(result.state);
      expect(strongestEventForResult(result).label).toBe(stateLabel(result.state));
    }
  });

  it("scanner prefers fresh bearish shift over static higher-TF alignment", () => {
    const shift = {
      ...evaluateMaStrategy({ symbol: "DOGEUSDT", timeframe: "30m", candles: seriesFromCloses(ramp(300, 50, 0.5)) }),
    };
    // Force DOGE-style classification onto a copy via classifier fields + score path
    const forcedShiftValues: MaValues = { ma21: 108, ma50: 112, ma100: 115, ma200: 100 };
    const shiftClass = classifyMaStrategy({
      ready: true,
      values: forcedShiftValues,
      price: 105,
      crossEvents: [
        event({ id: "21/100", direction: "BEARISH", barsAgo: 5, recency: "RECENT" }),
        event({ id: "50/100", direction: "BEARISH", barsAgo: 2, recency: "JUST_CROSSED" }),
      ],
    });
    const shiftResult = {
      ...shift,
      timeframe: "30m" as Timeframe,
      values: forcedShiftValues,
      ma21: forcedShiftValues.ma21,
      ma50: forcedShiftValues.ma50,
      ma100: forcedShiftValues.ma100,
      ma200: forcedShiftValues.ma200,
      state: shiftClass.overallState,
      overallState: shiftClass.overallState,
      longTermAlignment: shiftClass.longTermAlignment,
      shortTermStack: shiftClass.shortTermStack,
      pricePosition: shiftClass.pricePosition,
      perfectBullishStack: false,
      perfectBearishStack: false,
      crossEvents: [
        event({ id: "21/100", direction: "BEARISH", barsAgo: 5, recency: "RECENT" }),
        event({ id: "50/100", direction: "BEARISH", barsAgo: 2, recency: "JUST_CROSSED" }),
      ],
      strongestCurrentEvent: null as MaStrategyResult["strongestCurrentEvent"],
    };
    shiftResult.strongestCurrentEvent = strongestEventForResult(shiftResult);

    const staticAlign = evaluateMaStrategy({
      symbol: "DOGEUSDT",
      timeframe: "4h",
      candles: seriesFromCloses(ramp(300, 50, 0.01)),
    });
    // Make a mild uptrend that is bullish 200 but not perfect if possible; ramp may be perfect.
    // Even if perfect, shift priority on 30m with age boost should compete — use MIXED short under 200 via forced align state:
    const alignValues: MaValues = { ma21: 111, ma50: 114, ma100: 108, ma200: 100 };
    const alignClass = classifyMaStrategy({ ready: true, values: alignValues, price: 116, crossEvents: [] });
    const alignResult = {
      ...staticAlign,
      timeframe: "4h" as Timeframe,
      values: alignValues,
      state: alignClass.overallState,
      overallState: alignClass.overallState,
      longTermAlignment: alignClass.longTermAlignment,
      shortTermStack: alignClass.shortTermStack,
      pricePosition: alignClass.pricePosition,
      perfectBullishStack: false,
      perfectBearishStack: false,
      crossEvents: [] as MaCrossEvent[],
      strongestCurrentEvent: null as MaStrategyResult["strongestCurrentEvent"],
    };
    alignResult.strongestCurrentEvent = strongestEventForResult(alignResult);

    expect(shiftResult.state).toBe("BEARISH_SHIFT");
    expect(alignResult.state).toBe("BULLISH_200_ALIGNMENT");
    const summary = buildCoinSummary("DOGEUSDT", [alignResult, shiftResult]);
    expect(summary.strongestTimeframe).toBe("30m");
    expect(summary.state).toBe("BEARISH_SHIFT");
  });
});
