import { describe, expect, it } from "vitest";
import { evaluatePpai, overlayPlan } from "../lib/patterns/ppai/evaluate";
import { advanceActiveTrade, applySupersessionEvidence, replayHardOutcomes } from "../lib/patterns/ppai/trade-lifecycle";
import type { FrozenTrade, PpaiSetup } from "../lib/patterns/ppai/types";
import type { DetectedPattern } from "../lib/patterns/types";
import { candle } from "./fixtures";

function frozen(partial: Partial<FrozenTrade> & Pick<FrozenTrade, "direction" | "entry" | "stop" | "target">): FrozenTrade {
  return {
    rr: 2,
    invalidation: partial.stop,
    confirmedAt: 1_000,
    confirmationCandleIndex: 0,
    confirmationPrice: partial.entry,
    confirmationBoundaryPrice: partial.entry,
    structuralInvalidation: partial.stop,
    geometry: { drawingComplete: true, anchors: [], lines: [], actualFillPolygon: [], projectedFillPolygon: [], zones: [] },
    formationConfidence: 80,
    tradeState: "ACTIVE",
    tradeHealth: "HEALTHY",
    events: [],
    ...partial,
  };
}

function setupOf(f: FrozenTrade, direction: "bullish" | "bearish"): PpaiSetup {
  const pattern = {
    id: "wedge",
    symbol: "ETHUSDT",
    timeframe: "5m",
    type: "rising_wedge",
    category: "reversal",
    direction,
    formation: "VALIDATED",
    confirmation: "CONFIRMED",
    quality: 80,
    formationProgress: 100,
    startTime: 1_000,
    endTime: 1_000,
    pivots: [{ time: 1_000, price: f.entry, kind: "low", index: 0, label: "L" }],
    confirmationPrice: f.entry,
    breakoutPrice: f.entry,
    invalidationPrice: f.stop,
    patternTarget: f.target,
    patternTargetLow: f.target,
    patternTargetHigh: f.target,
    nearbyResistance: null,
    nearbySupport: null,
    przLow: null,
    przHigh: null,
    potentialEntryLow: f.entry,
    potentialEntryHigh: f.entry,
    explanation: "",
    whyDetected: [],
    whatNeedsToHappen: "Needs a 5m close beyond 2489.5147.",
    whatWouldInvalidate: [],
    confirmationRequirement: "",
    breakdown: [],
    geometry: f.geometry,
    stage: 7,
    stageCount: 7,
    detectedAt: 1_000,
    events: [],
  } as DetectedPattern;
  return {
    key: "ETHUSDT:5m",
    symbol: "ETHUSDT",
    timeframe: "5m",
    patternId: "wedge",
    fingerprint: "wedge",
    pattern,
    lifecycle: "IN_PLAY",
    formationConfidence: 80,
    closedConfidence: 80,
    liveConfidence: 80,
    confidenceHistory: [80],
    confidenceTrend: "flat",
    currentSetupScore: 90,
    tradeQuality: "GOOD",
    tradeReason: "ok",
    why: [],
    weaknesses: [],
    expected: [],
    observed: [],
    structure: "TRENDING_DOWN",
    visible: true,
    frozen: f,
    hideStreak: 0,
    geometryRevision: 1,
    tradeState: "ACTIVE",
  };
}

describe("active trade chronological replay", () => {
  it("A short stop high after confirmation is STOPPED", () => {
    const f = frozen({ direction: "SHORT", entry: 100, stop: 105, target: 90 });
    const rows = [
      candle(1_000, 100, 101, 99, 99.5),
      candle(2_000, 99, 106, 98, 104),
    ];
    expect(replayHardOutcomes(f, rows)?.state).toBe("STOPPED");
    const result = evaluatePpai({
      symbol: "ETHUSDT",
      timeframe: "5m",
      candles: rows,
      previous: setupOf(f, "bearish"),
      candidates: [],
    });
    expect(result.setup?.lifecycle).not.toBe("IN_PLAY");
    expect(result.setup?.tradeState ?? "STOPPED").not.toBe("ACTIVE");
  });

  it("B long stop low after confirmation is STOPPED", () => {
    const f = frozen({ direction: "LONG", entry: 100, stop: 95, target: 110 });
    const rows = [candle(1_000, 100, 101, 99, 100.5), candle(2_000, 100, 101, 94, 96)];
    expect(replayHardOutcomes(f, rows)?.state).toBe("STOPPED");
  });

  it("C failed breakdown without hard stop weakens then can structurally invalidate", () => {
    const f = frozen({ direction: "SHORT", entry: 100, stop: 120, target: 80, structuralInvalidation: 108 });
    const rows = [
      candle(1_000, 101, 102, 98, 99),
      candle(2_000, 99, 103, 98, 102),
      candle(3_000, 102, 109, 101, 108.5),
    ];
    const advanced = advanceActiveTrade(setupOf(f, "bearish"), rows);
    expect(["WEAKENING", "STRUCTURALLY_INVALIDATED"]).toContain(advanced.tradeState);
    expect(advanced.pattern.whatNeedsToHappen).not.toMatch(/Needs a 5m close/i);
  });

  it("D opposing pattern alone does not stop an intact short", () => {
    const f = frozen({ direction: "SHORT", entry: 100, stop: 130, target: 80 });
    const rows = [candle(1_000, 100, 101, 99, 99), candle(2_000, 99, 102, 97, 98)];
    const result = evaluatePpai({
      symbol: "ETHUSDT",
      timeframe: "5m",
      candles: rows,
      previous: setupOf(f, "bearish"),
      candidates: [
        {
          ...setupOf(f, "bullish").pattern,
          id: "flag",
          type: "bull_flag",
          direction: "bullish",
          confirmation: "CONFIRMED",
          formation: "VALIDATED",
        },
      ],
    });
    expect(result.setup?.lifecycle).toBe("IN_PLAY");
    expect(result.setup?.tradeState === "STOPPED").toBe(false);
    expect(["ACTIVE", "WEAKENING"]).toContain(result.setup?.tradeState);
  });

  it("opposing pattern plus failed breakdown supersedes", () => {
    const f = frozen({ direction: "SHORT", entry: 100, stop: 120, target: 80, structuralInvalidation: 108, tradeHealth: "FAILED_BREAKDOWN" });
    const rows = [candle(1_000, 101, 102, 98, 99), candle(2_000, 99, 103, 98, 102)];
    const next = applySupersessionEvidence(setupOf(f, "bearish"), true, rows);
    expect(next.tradeState).toBe("SUPERSEDED");
    expect(next.lifecycle).not.toBe("IN_PLAY");
  });

  it("E ETH 5m rising wedge stop at 2519.85 after confirmation cannot stay IN PLAY", () => {
    const f = frozen({
      direction: "SHORT",
      entry: 2489.51,
      stop: 2519.85,
      target: 2445.86,
      confirmedAt: 1_000,
      confirmationCandleIndex: 0,
    });
    const rows = [
      candle(1_000, 2492, 2495, 2484, 2488),
      candle(61_000, 2488, 2505, 2482, 2500),
      candle(121_000, 2500, 2530, 2498, 2524),
    ];
    const result = evaluatePpai({
      symbol: "ETHUSDT",
      timeframe: "5m",
      candles: rows,
      previous: setupOf(f, "bearish"),
      candidates: [],
    });
    expect(result.setup?.lifecycle).not.toBe("IN_PLAY");
    expect(advanceActiveTrade(setupOf(f, "bearish"), rows).tradeState).toBe("STOPPED");
    expect(advanceActiveTrade(setupOf(f, "bearish"), rows).nextStep).toBe("Stop was reached.");
    expect(overlayPlan(result.setup)).toHaveLength(0);
  });

  it("refresh without previous still cannot keep a stopped short IN PLAY", () => {
    const f = frozen({
      direction: "SHORT",
      entry: 2489.51,
      stop: 2519.85,
      target: 2445.86,
      confirmedAt: 1_800_000,
      confirmationCandleIndex: 30,
    });
    const prefix = Array.from({ length: 30 }, (_, i) => candle(i * 60_000, 2490, 2492, 2486, 2488));
    const rows = [
      ...prefix,
      candle(1_800_000, 2492, 2495, 2484, 2488),
      candle(1_860_000, 2488, 2505, 2482, 2500),
      candle(1_920_000, 2500, 2530, 2498, 2524),
    ];
    const candidate = {
      ...setupOf(f, "bearish").pattern,
      confirmation: "CONFIRMED" as const,
      formation: "VALIDATED" as const,
      confirmationPrice: 2489.51,
      invalidationPrice: 2519.85,
      patternTarget: 2445.86,
      lastObservedPatternTime: 1_800_000,
      endTime: 1_800_000,
    };
    const result = evaluatePpai({
      symbol: "ETHUSDT",
      timeframe: "5m",
      candles: rows,
      previous: null,
      candidates: [candidate],
    });
    expect(result.setup?.lifecycle).not.toBe("IN_PLAY");
    expect(result.setup?.tradeState === "ACTIVE").toBe(false);
  });

  it("F target hit before a later pattern appears", () => {
    const f = frozen({ direction: "SHORT", entry: 100, stop: 110, target: 90 });
    const rows = [candle(1_000, 100, 101, 99, 99), candle(2_000, 99, 100, 89, 91)];
    expect(replayHardOutcomes(f, rows)?.state).toBe("TARGET_HIT");
  });

  it("same-candle stop and target is conservative stop", () => {
    const f = frozen({ direction: "SHORT", entry: 100, stop: 105, target: 90 });
    const rows = [candle(1_000, 100, 101, 99, 99), candle(2_000, 99, 106, 88, 95)];
    expect(replayHardOutcomes(f, rows)?.state).toBe("AMBIGUOUS_INTRABAR");
  });
});
