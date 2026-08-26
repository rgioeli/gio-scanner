import { describe, expect, it } from "vitest";
import { applyAlignedLivePrice, applyLivePrice, canonicalizeCandles, klineTimeToMs, mergeCandleSeries, toChartBars } from "../lib/data/candle-series";
import { mergeClientCandles, readClientCandles, writeClientCandles } from "../lib/data/client-candle-store";
import { candle } from "./fixtures";

describe("candle series integrity", () => {
  it("normalizes seconds, ms, and duplicate buckets", () => {
    expect(klineTimeToMs(1_700_000_000)).toBe(1_700_000_000_000);
    expect(klineTimeToMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    const rows = [
      candle(1_700_000_000, 100, 101, 99, 100.5),
      candle(1_700_000_000_100, 100.5, 102, 100, 101),
      candle(1_700_900_000_000, 101, 103, 100, 102),
    ];
    const series = canonicalizeCandles(rows, "15m");
    expect(series).toHaveLength(2);
    expect(series[0]!.time % 900_000).toBe(0);
  });

  it("does not replace 5000 bars with a 1-bar poll", () => {
    const history = Array.from({ length: 200 }, (_, i) => candle(1_700_000_000_000 + i * 900_000, 100, 101, 99, 100));
    const latest = [candle(1_700_000_000_000 + 199 * 900_000, 100, 110, 98, 109)];
    const merged = mergeCandleSeries(history, latest, "15m", "tail");
    expect(merged.length).toBe(200);
    expect(merged.at(-1)!.close).toBe(109);
  });

  it("refuses a short payload that would wipe hydrated history", () => {
    const history = Array.from({ length: 200 }, (_, i) => candle(1_700_000_000_000 + i * 900_000, 100, 101, 99, 100));
    const merged = mergeCandleSeries(history, [candle(1_700_000_000_000 + 199 * 900_000, 100, 101, 99, 100)], "15m", "replace");
    expect(merged.length).toBe(200);
  });

  it("refuses a mismatched epoch that would duplicate the whole history", () => {
    const history = Array.from({ length: 80 }, (_, i) => candle(1_700_000_000_000 + i * 900_000, 100, 101, 99, 100));
    const otherEra = history.map((c) => ({ ...c, time: 86_400_000 + (c.time % 86_400_000) }));
    const merged = mergeCandleSeries(history, otherEra, "15m", "replace");
    expect(merged).toHaveLength(80);
    expect(merged[0]!.time).toBe(canonicalizeCandles(history, "15m")[0]!.time);
  });

  it("live price updates the forming bar without wiping history", () => {
    const bucket = Math.floor(Date.now() / 900_000) * 900_000;
    const history = Array.from({ length: 40 }, (_, i) => candle(bucket - (39 - i) * 900_000, 100, 101, 99, 100));
    const next = applyLivePrice(history, 123, "15m");
    expect(next.length).toBe(40);
    expect(next.at(-1)!.close).toBe(123);
    expect(next.at(-1)!.time).toBe(bucket);
  });

  it("does not invent a synthetic candle when the kline feed is stale", () => {
    const bucket = Math.floor(Date.now() / 900_000) * 900_000;
    const history = Array.from({ length: 10 }, (_, i) => candle(bucket - (80 - i) * 900_000, 100, 101, 99, 100));
    const next = applyLivePrice(history, 123, "15m");
    expect(next).toHaveLength(10);
    expect(next.at(-1)!.close).toBe(100);
    expect(next.at(-1)!.time).not.toBe(bucket);
  });

  it("rejects a screener/index last that does not match the kline close", () => {
    const bucket = Math.floor(Date.now() / 900_000) * 900_000;
    const history = [candle(bucket, 78471, 78560, 78415, 78471)];
    const mixed = applyAlignedLivePrice(history, 78957.5, "15m");
    expect(mixed.at(-1)!.close).toBe(78471);
    const aligned = applyAlignedLivePrice(history, 78506.9, "15m");
    expect(aligned.at(-1)!.close).toBe(78506.9);
    expect(aligned).toHaveLength(1);
  });

  it("chart bars never contain duplicate UTC timestamps", () => {
    const rows = [
      candle(1_700_000_000_100, 100, 101, 99, 100),
      candle(1_700_000_000_800, 100, 102, 99, 101),
    ];
    const bars = toChartBars(rows);
    expect(bars).toHaveLength(1);
  });
});

describe("client candle cache", () => {
  it("keeps full history and appends a newly closed bar", () => {
    const history = Array.from({ length: 80 }, (_, i) => candle(1_710_000_000_000 + i * 900_000, 100, 101, 99, 100));
    writeClientCandles("CACHEUSDT", "15m", history);
    expect(readClientCandles("CACHEUSDT", "15m")).toHaveLength(80);
    const closed = candle(1_710_000_000_000 + 80 * 900_000, 100, 102, 99, 101);
    const next = mergeClientCandles("CACHEUSDT", "15m", [closed], "tail");
    expect(next).toHaveLength(81);
    expect(next.at(-1)!.close).toBe(101);
    expect(readClientCandles("CACHEUSDT", "15m").at(-1)!.time).toBe(closed.time);
  });
});
