import { describe, expect, it } from "vitest";
import { formationLabel } from "../lib/patterns/copy";
import { patternConfig } from "../lib/patterns/config";
import { applyDoubleChronology, findDoubleBottom, findDoubleTop } from "../lib/patterns/detectors/double";
import { findPatterns } from "../lib/patterns/engine";
import { atr, findPivots } from "../lib/patterns/geometry";
import { evaluatePpai, overlayPlan } from "../lib/patterns/ppai/evaluate";
import { patternFingerprint } from "../lib/patterns/ppai/fingerprint";
import { splitForming } from "../lib/patterns/sanitize";
import type { PpaiSetup } from "../lib/patterns/ppai/types";
import type { DetectedPattern } from "../lib/patterns/types";
import { candle, noise, trend } from "./fixtures";
import type { Candle } from "../lib/types";

function ctx(rows: Candle[], tf: "15m" | "1h" = "1h") {
  const { closed, forming } = splitForming(rows);
  return { symbol: "BTCUSDT", timeframe: tf, candles: rows, closed, forming, pivots: findPivots(closed, 3), atr: atr(closed), config: patternConfig };
}

function stubInPlay(target: number, entry: number, stop: number): { setup: PpaiSetup; pattern: DetectedPattern } {
  const pattern: DetectedPattern = {
    id: "db",
    symbol: "BTCUSDT",
    timeframe: "15m",
    type: "double_bottom",
    category: "reversal",
    direction: "bullish",
    formation: "VALIDATED",
    confirmation: "CONFIRMED",
    quality: 88,
    formationProgress: 100,
    startTime: 1_000_000,
    endTime: 1_200_000,
    pivots: [
      { time: 1_000_000, price: 60_000, kind: "low", index: 10, label: "trough-1" },
      { time: 1_100_000, price: 63_000, kind: "high", index: 20, label: "neck" },
      { time: 1_200_000, price: 60_100, kind: "low", index: 30, label: "trough-2" },
    ],
    confirmationPrice: 63_000,
    breakoutPrice: 63_200,
    invalidationPrice: stop,
    patternTarget: target,
    patternTargetLow: target,
    patternTargetHigh: target,
    nearbyResistance: 63_000,
    nearbySupport: 60_000,
    przLow: null,
    przHigh: null,
    potentialEntryLow: 63_000,
    potentialEntryHigh: 63_000,
    explanation: "",
    whyDetected: [],
    whatNeedsToHappen: "",
    whatWouldInvalidate: [],
    confirmationRequirement: "",
    breakdown: [{ name: "Neckline", score: 80, note: "ok" }],
    geometry: { drawingComplete: true, anchors: [], lines: [], actualFillPolygon: [], projectedFillPolygon: [], zones: [] },
    stage: 8,
    stageCount: 8,
    detectedAt: 1_000_000,
    events: [],
  };
  const setup: PpaiSetup = {
    key: "BTCUSDT:15m",
    symbol: "BTCUSDT",
    timeframe: "15m",
    patternId: pattern.id,
    fingerprint: patternFingerprint(pattern),
    pattern,
    lifecycle: "IN_PLAY",
    formationConfidence: 88,
    closedConfidence: 88,
    liveConfidence: 88,
    confidenceHistory: [88],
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
    frozen: {
      direction: "LONG",
      entry,
      stop,
      target,
      rr: 2,
      invalidation: stop,
      confirmedAt: 1_200_000,
      geometry: pattern.geometry,
      formationConfidence: 88,
    },
    hideStreak: 0,
    geometryRevision: 1,
  };
  return { setup, pattern };
}

function textbookDoubleTop(): Candle[] {
  const rows: Candle[] = [];
  let px = 100;
  for (let i = 0; i < 70; i++) {
    let open = px;
    let close = px;
    let high = px;
    let low = px;
    if (i < 25) {
      close = px + 1.6;
      high = close + 0.35;
      low = open - 0.35;
      px = close;
    } else if (i === 28) {
      open = 138;
      close = 139;
      high = 152;
      low = 136;
    } else if (i >= 25 && i < 32) {
      open = 138;
      close = 137;
      high = 140;
      low = 135;
    } else if (i === 40) {
      open = 124;
      close = 122;
      high = 126;
      low = 110;
    } else if (i >= 32 && i <= 44) {
      open = 126;
      close = 124;
      high = 128;
      low = 121;
    } else if (i === 48) {
      open = 122;
      close = 124;
      high = 151.2;
      low = 120;
    } else if (i >= 45 && i < 52) {
      open = 124;
      close = 123;
      high = 128;
      low = 119;
    } else {
      open = 123;
      close = 121;
      high = 125;
      low = 118;
    }
    rows.push(candle(i * 60_000, open, high, low, close, 12));
  }
  return rows;
}

function textbookDoubleBottom(): Candle[] {
  const rows: Candle[] = [];
  let px = 160;
  for (let i = 0; i < 70; i++) {
    let open = px;
    let close = px;
    let high = px;
    let low = px;
    if (i < 25) {
      close = px - 1.6;
      high = open + 0.35;
      low = close - 0.35;
      px = close;
    } else if (i === 28) {
      open = 118;
      close = 117;
      high = 120;
      low = 104;
    } else if (i >= 25 && i < 32) {
      open = 118;
      close = 119;
      high = 121;
      low = 116;
    } else if (i >= 32 && i <= 44) {
      open = px < 100 ? 118 : px;
      close = open + 1.4;
      high = close + 0.3;
      low = open - 0.3;
      px = close;
    } else if (i === 48) {
      open = 134;
      close = 132;
      high = 136;
      low = 104.4;
    } else if (i >= 45 && i < 52) {
      open = 132;
      close = 133;
      high = 137;
      low = 128;
    } else {
      open = 133;
      close = 135;
      high = 138;
      low = 131;
    }
    rows.push(candle(i * 60_000, open, high, low, close, 12));
  }
  return rows;
}

describe("double top/bottom hard eligibility", () => {
  it("A IN_PLAY double bottom is TARGET_HIT when price later trades through take profit", () => {
    const { setup } = stubInPlay(66_000, 63_000, 59_500);
    const history = trend(1_000_000, 40, 60_000, 50, true);
    history.push(candle(history.at(-1)!.time + 60_000, 76_000, 77_200, 75_800, 77_000, 20));
    const result = evaluatePpai({
      symbol: "BTCUSDT",
      timeframe: "15m",
      candles: history,
      previous: setup,
      candidates: [],
    });
    expect(result.setup?.lifecycle === "IN_PLAY").toBe(false);
    expect(overlayPlan(result.setup)).toHaveLength(0);
    expect(result.scanningMessage.toLowerCase()).toMatch(/watching|resolved|no high-confidence/);
  });

  it("B double top awaiting breakdown becomes confirmed after a closed break of the neckline", () => {
    const { pattern } = stubInPlay(66_000, 63_000, 59_500);
    const dt: DetectedPattern = {
      ...pattern,
      type: "double_top",
      direction: "bearish",
      confirmation: "AWAITING_CONFIRMATION",
      confirmationPrice: 77_300,
      patternTarget: 70_000,
      invalidationPrice: 79_000,
      id: "dt",
    };
    const base = trend(0, 30, 70_000, 80, true);
    const neckBreak = candle(base.at(-1)!.time + 60_000, 77_400, 77_500, 76_800, 77_000, 12);
    const recover = candle(neckBreak.time + 60_000, 77_000, 77_800, 76_900, 77_500, 12);
    const rows = [...base, neckBreak, recover];
    const awaiting = { ...dt, endTime: base.at(-1)!.time };
    expect(formationLabel(awaiting)).toBe("Double Top · Awaiting Breakdown");
    const walked = applyDoubleChronology(awaiting, rows);
    expect(walked.confirmation).toBe("CONFIRMED");
    expect(formationLabel(walked)).toBe("Double Top · Breakdown Confirmed");
    const result = evaluatePpai({
      symbol: "BTCUSDT",
      timeframe: "15m",
      candles: rows,
      candidates: [awaiting],
    });
    expect(result.setup?.pattern.confirmation).toBe("CONFIRMED");
  });

  it("C bullish impulse plus tiny local W is not a double bottom", () => {
    const impulse = trend(0, 30, 100, 3, true);
    const dip = [
      candle(31 * 60_000, 190, 191, 188, 189),
      candle(32 * 60_000, 189, 190, 187.5, 188),
      candle(33 * 60_000, 188, 192, 187.8, 191),
      candle(34 * 60_000, 191, 192, 188.2, 189),
    ];
    const found = findDoubleBottom(ctx([...impulse, ...dip]));
    expect(found).toHaveLength(0);
  });

  it("D random chop does not mass-produce double patterns", () => {
    const rows = noise(0, 80, 100);
    const bottoms = findDoubleBottom(ctx(rows));
    const tops = findDoubleTop(ctx(rows));
    expect(bottoms.length + tops.length).toBeLessThan(3);
    const result = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles: rows, candidates: [...bottoms, ...tops] });
    expect(result.setup == null || result.setup.formationConfidence >= 72).toBe(true);
  });

  it("E textbook double top after an uptrend can be detected", () => {
    expect(findDoubleTop(ctx(textbookDoubleTop())).some((p) => p.type === "double_top")).toBe(true);
  });

  it("F textbook double bottom after a downtrend can be detected", () => {
    expect(findDoubleBottom(ctx(textbookDoubleBottom())).some((p) => p.type === "double_bottom")).toBe(true);
  });

  it("family dominance: doubles do not flood unrelated market shapes", () => {
    const suites: Candle[][] = [
      trend(0, 50, 100, 0.8, true),
      trend(0, 50, 140, 0.8, false),
      noise(0, 80, 100),
      [...trend(0, 28, 100, 1.4, true), ...noise(28 * 60_000, 24, 139)],
      textbookDoubleTop(),
      textbookDoubleBottom(),
    ];
    let doubleWins = 0;
    for (const rows of suites) {
      const result = findPatterns({ symbol: "BTCUSDT", timeframe: "1h", candles: rows });
      if (result.patterns.some((p) => p.type === "double_top" || p.type === "double_bottom")) doubleWins += 1;
    }
    expect(doubleWins).toBeLessThanOrEqual(3);
  });
});
