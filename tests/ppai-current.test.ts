import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { evaluatePpai, overlayPlan } from "../lib/patterns/ppai/evaluate";
import { FilePredictionRepository } from "../lib/patterns/ppai/file-repo";
import { MemoryPredictionRepository } from "../lib/patterns/ppai/memory-repo";
import { patternFingerprint } from "../lib/patterns/ppai/fingerprint";
import { resetPpaiRuntime } from "../lib/patterns/ppai/store";
import type { DetectedPattern, Pivot } from "../lib/patterns/types";
import type { PpaiSetup } from "../lib/patterns/ppai/types";
import { trend } from "./fixtures";

afterEach(() => resetPpaiRuntime());

function line(from: Pivot, to: Pivot): DetectedPattern["geometry"]["lines"][number] {
  return { from, to, style: "solid", role: "structure" };
}

function stub(partial: Partial<DetectedPattern> & Pick<DetectedPattern, "id" | "type" | "quality" | "startTime" | "endTime">, pivots?: DetectedPattern["pivots"]): DetectedPattern {
  const start = { time: partial.startTime, price: 110, kind: "high" as const, index: 0, label: "pole" };
  const end = { time: partial.endTime, price: 109, kind: "low" as const, index: 1, label: "flag-end" };
  return {
    symbol: "BTCUSDT",
    timeframe: "15m",
    category: "continuation",
    direction: "bullish",
    formation: "FORMING",
    confirmation: "NONE",
    formationProgress: 70,
    pivots: pivots ?? [
      { time: partial.startTime, price: 100, kind: "low", index: 0, label: "impulse" },
      { time: partial.startTime + 60_000, price: 110, kind: "high", index: 1, label: "pole" },
      { time: partial.endTime, price: 108, kind: "low", index: 10, label: "flag-end" },
    ],
    confirmationPrice: 111,
    breakoutPrice: 111,
    invalidationPrice: 104,
    patternTarget: 120,
    patternTargetLow: null,
    patternTargetHigh: null,
    nearbyResistance: null,
    nearbySupport: null,
    przLow: null,
    przHigh: null,
    potentialEntryLow: null,
    potentialEntryHigh: null,
    explanation: "",
    whyDetected: ["structure"],
    whatNeedsToHappen: "",
    whatWouldInvalidate: [],
    confirmationRequirement: "Close above confirmation",
    breakdown: [{ name: "impulse", score: 80, note: "ok" }],
    geometry: { drawingComplete: true, anchors: [], lines: [line(start, end)], actualFillPolygon: [], projectedFillPolygon: [], zones: [] },
    stage: 3,
    stageCount: 5,
    detectedAt: partial.startTime,
    events: [],
    ...partial,
  };
}

function series() {
  return trend(1_000_000, 80, 100, 0.2, true);
}

describe("PPAi current-market selection", () => {
  it("A/B/C same market data with resize/pan/zoom identity", () => {
    const candles = series();
    const last = candles.at(-1)!;
    const candidate = stub({ id: "now", type: "bull_flag", quality: 82, startTime: last.time - 20 * 60_000, endTime: last.time });
    const a = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles, candidates: [candidate] });
    const b = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles, candidates: [candidate] });
    expect(a.setup?.patternId).toBe(b.setup?.patternId);
    expect(a.setup?.formationConfidence).toBe(b.setup?.formationConfidence);
  });

  it("D old 94-quality pattern loses to current 82-confidence pattern", () => {
    const candles = series();
    const last = candles.at(-1)!;
    const old = stub(
      { id: "old", type: "bull_flag", quality: 94, startTime: candles[10]!.time, endTime: candles[15]!.time },
      [
        { time: candles[10]!.time, price: 102, kind: "low", index: 10, label: "impulse" },
        { time: candles[12]!.time, price: 108, kind: "high", index: 12, label: "pole" },
        { time: candles[15]!.time, price: 106, kind: "low", index: 15, label: "flag-end" },
      ],
    );
    const current = stub({ id: "now", type: "bull_flag", quality: 82, startTime: last.time - 8 * 60_000, endTime: last.time });
    const result = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles, candidates: [old, current] });
    expect(result.setup?.patternId).toBe("now");
  });

  it("E historical resolved candidate cannot resurrect from the same pivots", () => {
    const candles = series();
    const last = candles.at(-1)!;
    const same = stub({ id: "flag", type: "bull_flag", quality: 88, startTime: last.time - 10 * 60_000, endTime: last.time });
    const fp = patternFingerprint(same);
    const result = evaluatePpai({
      symbol: "BTCUSDT",
      timeframe: "15m",
      candles,
      candidates: [same],
      resolvedFingerprints: new Set([fp]),
    });
    expect(result.setup).toBeNull();
  });

  it("F IN_PLAY resolution revalidates background candidates before display", () => {
    const candles = series();
    const last = candles.at(-1)!;
    const active = stub({
      id: "play",
      type: "bull_flag",
      quality: 90,
      formation: "VALIDATED",
      confirmation: "CONFIRMED",
      startTime: last.time - 12 * 60_000,
      endTime: last.time,
      patternTarget: last.close - 5,
      confirmationPrice: last.close - 8,
      invalidationPrice: last.close - 20,
    });
    const stale = stub({
      id: "stale",
      type: "bull_flag",
      quality: 80,
      formation: "EXPIRED",
      startTime: last.time - 6 * 60_000,
      endTime: last.time,
    });
    const previous: PpaiSetup = {
      key: "BTCUSDT:15m",
      symbol: "BTCUSDT",
      timeframe: "15m",
      patternId: active.id,
      fingerprint: patternFingerprint(active),
      pattern: active,
      lifecycle: "IN_PLAY",
      formationConfidence: 90,
      closedConfidence: 90,
      liveConfidence: 90,
      confidenceHistory: [90],
      confidenceTrend: "flat",
      currentSetupScore: 100,
      tradeQuality: "GOOD",
      tradeReason: "ok",
      why: [],
      weaknesses: [],
      expected: [],
      observed: [],
      structure: "TRENDING_UP",
      visible: true,
      frozen: {
        direction: "LONG",
        entry: active.confirmationPrice!,
        stop: active.invalidationPrice!,
        target: active.patternTarget!,
        rr: 2,
        invalidation: active.invalidationPrice,
        confirmedAt: last.time,
        geometry: active.geometry,
        formationConfidence: 90,
      },
      hideStreak: 0,
      geometryRevision: 1,
    };
    const result = evaluatePpai({
      symbol: "BTCUSDT",
      timeframe: "15m",
      candles,
      previous,
      candidates: [active, stale],
    });
    expect(result.setup?.patternId).not.toBe("stale");
    expect(result.setup?.lifecycle === "TARGET_HIT" || result.setup == null || result.scanningMessage.length > 0).toBe(true);
  });

  it("G forming candle cannot confirm a close-required breakout", () => {
    const closed = series();
    const last = closed.at(-1)!;
    const forming = { ...last, time: last.time + 60_000, high: 200, close: 200, open: last.close, low: last.close };
    const candidate = stub({
      id: "flag",
      type: "bull_flag",
      quality: 85,
      formation: "VALIDATED",
      confirmation: "CONFIRMED",
      startTime: last.time - 10 * 60_000,
      endTime: forming.time,
      confirmationPrice: last.close + 10,
    });
    const result = evaluatePpai({
      symbol: "BTCUSDT",
      timeframe: "15m",
      candles: [...closed, forming],
      candidates: [candidate],
      allowLiveEvidence: true,
    });
    expect(result.setup?.pattern.confirmation).not.toBe("CONFIRMED");
    expect(result.setup?.lifecycle).not.toBe("IN_PLAY");
  });

  it("H forming candle geometry keeps the same pattern identity", () => {
    const closed = series();
    const last = closed.at(-1)!;
    const base = stub({ id: "flag", type: "bull_flag", quality: 84, startTime: last.time - 9 * 60_000, endTime: last.time });
    const first = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles: closed, candidates: [base] });
    const moved = {
      ...base,
      geometry: {
        drawingComplete: true,
        anchors: [],
        lines: [
          line(
            { time: base.startTime, price: 110.4, kind: "high", index: 0, label: "pole" },
            { time: last.time, price: 109.2, kind: "low", index: 1, label: "flag-end" },
          ),
        ],
        actualFillPolygon: [],
        projectedFillPolygon: [],
        zones: [],
      },
    };
    const second = evaluatePpai({
      symbol: "BTCUSDT",
      timeframe: "15m",
      candles: [...closed, { ...last, time: last.time + 60_000, close: last.close + 0.1, high: last.high + 0.1, low: last.low, open: last.close, volume: 1 }],
      candidates: [moved],
      previous: first.setup,
      allowLiveEvidence: true,
    });
    expect(second.setup?.patternId).toBe(first.setup?.patternId);
    expect(second.setup?.fingerprint).toBe(first.setup?.fingerprint);
  });

  it("I durable prediction history survives a runtime cache rebuild", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ppai-"));
    const prev = process.env.SCANNER_DATA_DIR;
    process.env.SCANNER_DATA_DIR = dir;
    try {
      const repo = new FilePredictionRepository();
      await repo.createPrediction({
        id: "p1",
        fingerprint: "fp1",
        symbol: "BTCUSDT",
        timeframe: "15m",
        patternType: "bull_flag",
        firstDisplayedAt: Date.now(),
        confidenceAtDisplay: 82,
        confidenceHistory: [],
        lifecycle: "FORMING",
        resolved: false,
      });
      resetPpaiRuntime();
      const again = new FilePredictionRepository();
      const rows = await again.list("BTCUSDT", "15m");
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe("p1");
    } finally {
      process.env.SCANNER_DATA_DIR = prev;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("J strong validated pattern with poor R:R is NO_TRADE", () => {
    const candles = series();
    const last = candles.at(-1)!;
    const candidate = stub({
      id: "flag",
      type: "bull_flag",
      quality: 95,
      formation: "VALIDATED",
      confirmation: "CONFIRMED",
      startTime: last.time - 8 * 60_000,
      endTime: last.time,
      confirmationPrice: last.close,
      invalidationPrice: last.close - 0.01,
      patternTarget: last.close + 0.005,
    });
    const result = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles, candidates: [candidate] });
    expect(result.setup).not.toBeNull();
    expect(result.setup?.tradeQuality).toBe("NO_TRADE");
  });

  it("K no current qualifying candidate is SCANNING", () => {
    const result = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles: series(), candidates: [] });
    expect(result.setup).toBeNull();
    expect(result.scanningMessage.toLowerCase()).toMatch(/watching|no high-confidence|scanning/);
  });

  it("L forty internal candidates still produce at most one overlay", () => {
    const candles = series();
    const last = candles.at(-1)!;
    const candidates = Array.from({ length: 40 }, (_, i) =>
      stub({
        id: `c${i}`,
        type: "bull_flag",
        quality: 70 + (i % 10),
        startTime: last.time - (8 - (i % 3)) * 60_000,
        endTime: last.time,
      }, [
        { time: last.time - 8 * 60_000, price: 100 + i, kind: "low", index: 1, label: `i${i}` },
        { time: last.time - 4 * 60_000, price: 110 + i, kind: "high", index: 2, label: `p${i}` },
        { time: last.time, price: 108 + i, kind: "low", index: 3, label: `f${i}` },
      ]),
    );
    const result = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles, candidates });
    expect(overlayPlan(result.setup)).toHaveLength(1);
    expect(result.candidateCount).toBe(40);
  });

  it("forming setup must own the latest closed candle", () => {
    const candles = series();
    const last = candles.at(-1)!;
    const stale = stub({
      id: "stale-edge",
      type: "bull_flag",
      quality: 90,
      startTime: candles[20]!.time,
      endTime: candles[30]!.time,
      lastObservedPatternTime: candles[30]!.time,
      lastObservedPatternIndex: 30,
    });
    const result = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles, candidates: [stale] });
    expect(result.setup).toBeNull();
    const live = stub({ id: "live-edge", type: "bull_flag", quality: 78, startTime: last.time - 8 * 60_000, endTime: last.time });
    const kept = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles, candidates: [live] });
    expect(kept.setup?.patternId).toBe("live-edge");
  });

  it("new forming structure replaces in-play when it starts after the active pattern", () => {
    const candles = series();
    const last = candles.at(-1)!;
    const active = stub({
      id: "play",
      type: "bull_flag",
      quality: 88,
      formation: "VALIDATED",
      confirmation: "CONFIRMED",
      startTime: last.time - 40 * 60_000,
      endTime: last.time - 20 * 60_000,
      lastObservedPatternTime: last.time - 20 * 60_000,
      confirmationPrice: last.close - 2,
      invalidationPrice: last.close - 30,
      patternTarget: last.close + 40,
    });
    const next = stub({
      id: "next",
      type: "bull_flag",
      quality: 80,
      formation: "FORMING",
      startTime: last.time - 6 * 60_000,
      endTime: last.time,
    });
    const previous: PpaiSetup = {
      key: "BTCUSDT:15m",
      symbol: "BTCUSDT",
      timeframe: "15m",
      patternId: active.id,
      fingerprint: patternFingerprint(active),
      pattern: active,
      lifecycle: "IN_PLAY",
      formationConfidence: 88,
      closedConfidence: 88,
      liveConfidence: 88,
      confidenceHistory: [88],
      confidenceTrend: "flat",
      currentSetupScore: 120,
      tradeQuality: "GOOD",
      tradeReason: "ok",
      why: [],
      weaknesses: [],
      expected: [],
      observed: [],
      structure: "TRENDING_UP",
      visible: true,
      frozen: {
        direction: "LONG",
        entry: active.confirmationPrice!,
        stop: active.invalidationPrice!,
        target: active.patternTarget!,
        rr: 2,
        invalidation: active.invalidationPrice,
        confirmedAt: active.endTime,
        geometry: active.geometry,
        formationConfidence: 88,
      },
      hideStreak: 0,
      geometryRevision: 1,
      tradeState: "ACTIVE",
    };
    const result = evaluatePpai({
      symbol: "BTCUSDT",
      timeframe: "15m",
      candles,
      previous,
      candidates: [active, next],
    });
    expect(result.setup?.patternId).toBe("next");
  });
});

describe("PredictionRepository", () => {
  it("memory repo records outcomes independently of runtime cache", async () => {
    const repo = new MemoryPredictionRepository();
    await repo.createPrediction({
      id: "x",
      fingerprint: "f",
      symbol: "ETHUSDT",
      timeframe: "1h",
      patternType: "bear_flag",
      firstDisplayedAt: 1,
      confidenceAtDisplay: 70,
      confidenceHistory: [],
      lifecycle: "FORMING",
      resolved: false,
    });
    resetPpaiRuntime();
    expect(await repo.list("ETHUSDT", "1h")).toHaveLength(1);
  });
});
