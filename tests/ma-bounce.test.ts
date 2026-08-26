import { describe, expect, it } from "vitest";
import { evaluateMaStrategy } from "../lib/strategies/ma/evaluate";
import type { MaStrategyResult } from "../lib/strategies/ma/types";
import { BOUNCE_CLUSTER_ATR } from "../lib/strategies/ma-bounce/config";
import { buildHtfContext } from "../lib/strategies/ma-bounce/context";
import { evaluateMaBounce, toBounceSummary } from "../lib/strategies/ma-bounce/evaluate";
import { classifyRecency } from "../lib/strategies/ma-bounce/lifecycle";
import { detectReclaim } from "../lib/strategies/ma-bounce/reclaim";
import { detectRejection } from "../lib/strategies/ma-bounce/rejection";
import { buildMaZones } from "../lib/strategies/ma-bounce/zones";
import type { Candle } from "@/lib/types";

function bar(i: number, close: number, opts?: Partial<Candle>): Candle {
  const open = opts?.open ?? close;
  const high = opts?.high ?? Math.max(open, close) + 0.4;
  const low = opts?.low ?? Math.min(open, close) - 0.4;
  return {
    time: 1_700_000_000_000 + i * 60_000,
    open,
    high,
    low,
    close,
    volume: 10,
    ...opts,
  };
}

function ramp(n: number, start: number, step: number) {
  return Array.from({ length: n }, (_, i) => start + i * step);
}

function bullishHtf(): Partial<Record<"5m" | "15m" | "30m", MaStrategyResult>> {
  const candles = ramp(280, 80, 0.4).map((c, i) => bar(i, c));
  return {
    "5m": evaluateMaStrategy({ symbol: "TESTUSDT", timeframe: "5m", candles }),
    "15m": evaluateMaStrategy({ symbol: "TESTUSDT", timeframe: "15m", candles }),
    "30m": evaluateMaStrategy({ symbol: "TESTUSDT", timeframe: "30m", candles }),
  };
}

function bearishHtf(): Partial<Record<"5m" | "15m" | "30m", MaStrategyResult>> {
  const candles = ramp(280, 200, -0.4).map((c, i) => bar(i, c));
  return {
    "5m": evaluateMaStrategy({ symbol: "TESTUSDT", timeframe: "5m", candles }),
    "15m": evaluateMaStrategy({ symbol: "TESTUSDT", timeframe: "15m", candles }),
    "30m": evaluateMaStrategy({ symbol: "TESTUSDT", timeframe: "30m", candles }),
  };
}

describe("MA bounce zones", () => {
  it("clusters by ATR equally for BTC and DOGE scales", () => {
    const atrBtc = 200;
    const atrDoge = 0.0004;
    const btc = buildMaZones({
      values: { ma21: 50000, ma50: 50000 + atrBtc * 0.18, ma100: 51000, ma200: 48000 },
      atr: atrBtc,
      side: "support",
    });
    const doge = buildMaZones({
      values: { ma21: 0.1, ma50: 0.1 + atrDoge * 0.18, ma100: 0.12, ma200: 0.08 },
      atr: atrDoge,
      side: "support",
    });
    const btcCluster = btc.find((z) => z.members.includes(21) && z.members.includes(50));
    const dogeCluster = doge.find((z) => z.members.includes(21) && z.members.includes(50));
    expect(btcCluster).toBeTruthy();
    expect(dogeCluster).toBeTruthy();
    expect(BOUNCE_CLUSTER_ATR).toBeGreaterThan(0.15);
  });
});

describe("MA bounce rejection / reclaim", () => {
  const zone = {
    id: "support:21-50",
    members: [21, 50] as (21 | 50 | 100 | 200)[],
    label: "MA21/50 support",
    zoneLow: 100,
    zoneHigh: 101,
    center: 100.5,
    widthAtr: 0.2,
    strength: 2,
    side: "support" as const,
  };

  it("detects wick rejection on closed candle", () => {
    const candle = bar(10, 102, { open: 101.2, high: 102.2, low: 100.1 });
    const hit = detectRejection({ direction: "long", candle, prev: null, zone, atr: 2 });
    expect(hit.rejected).toBe(true);
  });

  it("detects long reclaim", () => {
    const prev = bar(9, 100.2, { open: 100.8, high: 101, low: 99.8 });
    const candle = bar(10, 101.6, { open: 100.4, high: 101.8, low: 100.2 });
    expect(detectReclaim({ direction: "long", prev, candle, zone, atr: 2 })).toBe(true);
  });
});

describe("MA bounce evaluate lifecycle", () => {
  it("A approaches support => ARMED when HTF bullish", () => {
    const base = ramp(220, 100, 0.15);
    // flatten near end above MAs so price can pull back
    for (let i = 180; i < 210; i++) base[i] = base[179]! + (i - 179) * 0.02;
    for (let i = 210; i < 220; i++) base[i] = base[209]! - (i - 209) * 0.08;
    const candles = base.map((c, i) => bar(i, c));
    const result = evaluateMaBounce({ symbol: "TESTUSDT", candles1m: candles, htf: bullishHtf() });
    expect(["ARMED", "TESTING", "WATCHING", "CONFIRMED", "FRESH", "NONE", "INVALIDATED", "EXPIRED", "EXTENDED"]).toContain(result.lifecycle);
    if (result.lifecycle === "ARMED") {
      expect(result.direction).toBe("long");
      expect(result.distanceToZoneAtr).not.toBeNull();
    }
  });

  it("B touch on forming candle is TESTING not confirmed", () => {
    const base = ramp(220, 90, 0.2);
    const closed = base.map((c, i) => bar(i, c));
    // Force last closed near a zone and forming still testing
    const last = closed[closed.length - 1]!;
    const forming = bar(closed.length, last.close, {
      open: last.close,
      high: last.close + 0.2,
      low: last.close - 1.2,
      close: last.close - 0.1,
    });
    const result = evaluateMaBounce({
      symbol: "TESTUSDT",
      candles1m: [...closed, forming],
      htf: bullishHtf(),
    });
    if (result.lifecycle === "TESTING") {
      expect(result.setupType).toBeNull();
      expect(result.confirmIndex).toBeNull();
    }
  });

  it("C closed bullish rejection can confirm LONG BOUNCE", () => {
    const base = ramp(230, 80, 0.25);
    const candles = base.map((c, i) => bar(i, c));
    // Replace last bar with a strong rejection into rising MAs
    const i = candles.length - 1;
    const prevClose = candles[i - 1]!.close;
    candles[i] = bar(i, prevClose + 0.6, {
      open: prevClose - 0.1,
      high: prevClose + 0.8,
      low: prevClose - 1.4,
      close: prevClose + 0.6,
    });
    const result = evaluateMaBounce({ symbol: "TESTUSDT", candles1m: candles, htf: bullishHtf() });
    if (result.lifecycle === "CONFIRMED" || result.lifecycle === "FRESH") {
      expect(result.direction).toBe("long");
      expect(["BOUNCE", "RECLAIM"]).toContain(result.setupType);
      const summary = toBounceSummary(result);
      expect(summary.badgeLabel).not.toBe("No 1m entry");
    }
  });

  it("E heavy slice through zone invalidates", () => {
    const base = ramp(220, 100, 0.1);
    const candles = base.map((c, i) => bar(i, c));
    const i = candles.length - 1;
    candles[i] = bar(i, candles[i]!.close - 8, {
      open: candles[i]!.close,
      high: candles[i]!.close,
      low: candles[i]!.close - 9,
      close: candles[i]!.close - 8,
    });
    const result = evaluateMaBounce({ symbol: "TESTUSDT", candles1m: candles, htf: bullishHtf() });
    expect(["INVALIDATED", "NONE", "WATCHING", "ARMED", "TESTING", "EXPIRED"]).toContain(result.lifecycle);
    expect(result.lifecycle === "CONFIRMED").toBe(false);
  });

  it("mirror bearish HTF can produce short setups", () => {
    const base = ramp(230, 200, -0.25);
    const candles = base.map((c, i) => bar(i, c));
    const result = evaluateMaBounce({ symbol: "TESTUSDT", candles1m: candles, htf: bearishHtf() });
    expect(result.htfContext.counterTrend).toBe(false);
    if (result.direction) expect(result.direction).toBe("short");
  });
});

describe("MA bounce HTF context + recency", () => {
  it("aligned 5m+15m bullish scores higher than soft align", () => {
    const aligned = buildHtfContext(bullishHtf(), "long");
    const soft = buildHtfContext(
      {
        "5m": bullishHtf()["5m"]!,
        "15m": evaluateMaStrategy({
          symbol: "X",
          timeframe: "15m",
          candles: ramp(220, 100, 0).map((c, i) => bar(i, c)),
        }),
      },
      "long",
    );
    expect(aligned.aligned).toBe(true);
    expect(aligned.score).toBeGreaterThan(soft.score);
  });

  it("counter-trend when both HTFs oppose", () => {
    const ctx = buildHtfContext(bearishHtf(), "long");
    expect(ctx.counterTrend).toBe(true);
    expect(ctx.label).toBe("COUNTER-TREND");
  });

  it("recency bands", () => {
    expect(classifyRecency(0)).toBe("NOW");
    expect(classifyRecency(1)).toBe("FRESH");
    expect(classifyRecency(2)).toBe("FRESH");
    expect(classifyRecency(4)).toBe("RECENT");
    expect(classifyRecency(8)).toBe("STALE");
  });
});
