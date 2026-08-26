import { describe, expect, it } from "vitest";
import {
  MA_REQUIRED_CLOSED_BARS,
  clearMaCaches,
  countClosedCandles,
  evaluateMaStrategy,
  getCachedMaResult,
  setCachedMaResult,
  candleFingerprint,
  maHistoryStatus,
} from "../lib/strategies/ma";
import type { Candle } from "@/lib/types";

function bar(i: number, close: number, stepMs = 60_000): Candle {
  return {
    time: 1_700_000_000_000 + i * stepMs,
    open: close - 0.1,
    high: close + 0.4,
    low: close - 0.4,
    close,
    volume: 10,
  };
}

function series(n: number, stepMs = 60_000): Candle[] {
  return Array.from({ length: n }, (_, i) => bar(i, 100 + i * 0.05, stepMs));
}

describe("MA history readiness", () => {
  it("central requirement is MA200 + lookbacks + buffer", () => {
    expect(MA_REQUIRED_CLOSED_BARS).toBeGreaterThanOrEqual(250);
    expect(MA_REQUIRED_CLOSED_BARS).toBeLessThanOrEqual(300);
  });

  it("1m: 300 historical closed candles → READY immediately with MA200", () => {
    // 301 bars → 300 closed + 1 forming
    const candles = series(301, 60_000);
    const result = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: "1m", candles });
    expect(result.readiness).toBe("READY");
    expect(result.ready).toBe(true);
    expect(result.availableClosedBars).toBeGreaterThanOrEqual(MA_REQUIRED_CLOSED_BARS);
    expect(result.ma200).not.toBeNull();
    expect(result.state).not.toBe("INSUFFICIENT_DATA");
    expect(result.strongestCurrentEvent?.label).not.toMatch(/Collecting/i);
  });

  it("1m: appending live forming candle keeps READY", () => {
    const closed = series(300, 60_000);
    const ready = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: "1m", candles: closed });
    expect(ready.readiness).toBe("READY");
    const forming = bar(300, closed[closed.length - 1]!.close + 1, 60_000);
    const live = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: "1m", candles: [...closed, forming] });
    expect(live.readiness).toBe("READY");
    expect(live.ma200).not.toBeNull();
  });

  it("5m: 300 historical candles → READY", () => {
    const candles = series(301, 300_000);
    const result = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: "5m", candles });
    expect(result.readiness).toBe("READY");
    expect(result.ma200).not.toBeNull();
  });

  it("1d: 300 daily candles → READY with MA200", () => {
    const candles = series(301, 86_400_000);
    const result = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: "1d", candles });
    expect(result.readiness).toBe("READY");
    expect(result.ma200).not.toBeNull();
  });

  it("pagination merge: 3×100 pages → READY at 300 unique closed", () => {
    const page1 = series(100, 60_000);
    const page2 = series(100, 60_000).map((c, i) => ({ ...c, time: c.time - 100 * 60_000 }));
    const page3 = series(100, 60_000).map((c, i) => ({ ...c, time: c.time - 200 * 60_000 }));
    const merged = [...page3, ...page2, ...page1]
      .sort((a, b) => a.time - b.time)
      .filter((c, i, arr) => i === 0 || c.time !== arr[i - 1]!.time);
    // Simulate forming last bar
    const candles = [...merged, bar(merged.length, merged[merged.length - 1]!.close)];
    expect(countClosedCandles(candles)).toBeGreaterThanOrEqual(MA_REQUIRED_CLOSED_BARS);
    const afterPage1 = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: "1m", candles: page1 });
    expect(afterPage1.readiness).not.toBe("READY");
    const afterAll = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: "1m", candles });
    expect(afterAll.readiness).toBe("READY");
  });

  it("cache recovery: short history then full history re-evaluates to READY", () => {
    clearMaCaches();
    const short = series(80, 60_000);
    const loading = evaluateMaStrategy({ symbol: "ETHUSDT", timeframe: "5m", candles: short, loading: true });
    expect(loading.readiness).toBe("LOADING_HISTORY");
    setCachedMaResult("ETHUSDT", "5m", candleFingerprint(short), loading);
    expect(getCachedMaResult("ETHUSDT", "5m", candleFingerprint(short))?.readiness).toBe("LOADING_HISTORY");

    const full = series(301, 60_000);
    expect(candleFingerprint(full)).not.toBe(candleFingerprint(short));
    expect(getCachedMaResult("ETHUSDT", "5m", candleFingerprint(full))).toBeNull();
    const ready = evaluateMaStrategy({ symbol: "ETHUSDT", timeframe: "5m", candles: full });
    expect(ready.readiness).toBe("READY");
  });

  it("provider error → PROVIDER_ERROR not Collecting", () => {
    const result = evaluateMaStrategy({
      symbol: "BTCUSDT",
      timeframe: "1d",
      candles: [],
      providerError: true,
    });
    expect(result.readiness).toBe("PROVIDER_ERROR");
    expect(result.reason).toMatch(/Provider error/i);
    expect(result.strongestCurrentEvent?.label).not.toBe("Collecting");
  });

  it("insufficient provider history → INSUFFICIENT_HISTORY with counts", () => {
    const candles = series(171, 86_400_000); // 170 closed
    const result = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: "1d", candles, loading: false });
    expect(result.readiness).toBe("INSUFFICIENT_HISTORY");
    expect(result.availableClosedBars).toBe(170);
    expect(result.requiredClosedBars).toBe(MA_REQUIRED_CLOSED_BARS);
    expect(result.ma200).toBeNull();
    expect(result.reason).toMatch(/170/);
  });

  it("maHistoryStatus excludes forming candle from closed count", () => {
    const candles = series(MA_REQUIRED_CLOSED_BARS, 60_000); // last is forming → closed = required-1
    const status = maHistoryStatus(candles);
    expect(status.availableClosedBars).toBe(MA_REQUIRED_CLOSED_BARS - 1);
    expect(status.ready).toBe(false);
  });

  it("does not require 5000 bars — requiredHistoryBars is enough", () => {
    const candles = series(MA_REQUIRED_CLOSED_BARS + 1, 60_000);
    const result = evaluateMaStrategy({ symbol: "BTCUSDT", timeframe: "15m", candles });
    expect(result.readiness).toBe("READY");
    expect(candles.length).toBeLessThan(500);
  });
});
