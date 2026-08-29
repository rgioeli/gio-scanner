import { describe, expect, it } from "vitest";
import { applyAlignedLivePrice, applyLivePrice, canonicalizeCandles, contiguousTail, hasCandleGap, klineTimeToMs, mergeCandleSeries, stableContiguousSeries, toChartBars } from "../lib/data/candle-series";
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

  it("short live tip after a stall updates overlapping bars without wiping history", () => {
    const step = 900_000;
    const start = Math.floor(1_700_000_000_000 / step) * step;
    const hist = Array.from({ length: 120 }, (_, i) => candle(start + i * step, 100, 101, 99, 100));
    const tip = [
      candle(hist.at(-1)!.time, 100, 105, 99, 104),
      candle(hist.at(-1)!.time + step * 3, 110, 111, 109, 110),
    ];
    const merged = mergeCandleSeries(hist, tip, "15m", "tail");
    expect(merged.length).toBe(120);
    expect(merged.at(-1)!.time).toBe(hist.at(-1)!.time);
    expect(merged.at(-1)!.close).toBe(104);
  });

  it("stableContiguousSeries keeps the long body when the tip is a short orphan", () => {
    const step = 900_000;
    const start = Math.floor(1_700_000_000_000 / step) * step;
    const body = Array.from({ length: 80 }, (_, i) => candle(start + i * step, 100, 101, 99, 100));
    const orphan = [candle(start + 120 * step, 110, 111, 109, 110)];
    const kept = stableContiguousSeries([...body, ...orphan], "15m");
    expect(kept.length).toBe(80);
    expect(kept.at(-1)!.time).toBe(body.at(-1)!.time);
  });

  it("merge refuses to keep a multi-bucket hole between stale hist and live tip", () => {
    const step = 900_000;
    const start = Math.floor(1_700_000_000_000 / step) * step;
    const hist = Array.from({ length: 80 }, (_, i) => candle(start + i * step, 100, 101, 99, 100));
    const tipStart = hist.at(-1)!.time + step * 20;
    const tip = Array.from({ length: 60 }, (_, i) => candle(tipStart + i * step, 110, 111, 109, 110));
    const merged = mergeCandleSeries(hist, tip, "15m", "tail");
    expect(hasCandleGap(merged, "15m")).toBe(false);
    expect(merged.at(-1)!.time).toBe(tip.at(-1)!.time);
    expect(merged.length).toBeGreaterThanOrEqual(48);
  });

  it("contiguousTail keeps only the newest continuous run", () => {
    const step = 900_000;
    const start = Math.floor(1_700_000_000_000 / step) * step;
    const older = Array.from({ length: 40 }, (_, i) => candle(start + i * step, 100, 101, 99, 100));
    const newer = Array.from({ length: 30 }, (_, i) => candle(start + (60 + i) * step, 110, 111, 109, 110));
    const tail = contiguousTail([...older, ...newer], "15m");
    expect(tail).toHaveLength(30);
    expect(tail[0]!.time).toBe(newer[0]!.time);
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
