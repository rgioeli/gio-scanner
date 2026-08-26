import { MAX_CANDLE_HISTORY, TIMEFRAME_MS } from "@/lib/timeframes";
import type { Candle, Timeframe } from "@/lib/types";

/** MarginPad/Binance kline times may be seconds, ms, or µs. Chart series is always ms. */
export function klineTimeToMs(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  if (raw > 1e14) return Math.floor(raw / 1_000);
  if (raw > 1e11) return Math.floor(raw);
  return Math.floor(raw * 1_000);
}

export function bucketTime(timeMs: number, timeframe: Timeframe): number {
  const bucket = TIMEFRAME_MS[timeframe];
  const ms = klineTimeToMs(timeMs);
  if (!ms) return 0;
  return Math.floor(ms / bucket) * bucket;
}

export function validCandle(candle: Candle): boolean {
  if (!Number.isFinite(candle.time) || candle.time <= 0) return false;
  if (![candle.open, candle.high, candle.low, candle.close].every((v) => Number.isFinite(v) && v > 0)) return false;
  const bodyHigh = Math.max(candle.open, candle.close);
  const bodyLow = Math.min(candle.open, candle.close);
  if (candle.high + 1e-8 < bodyHigh) return false;
  if (candle.low - 1e-8 > bodyLow) return false;
  return true;
}

function mergeSameBucket(prev: Candle, next: Candle): Candle {
  return {
    time: prev.time,
    open: prev.open,
    high: Math.max(prev.high, next.high),
    low: Math.min(prev.low, next.low),
    close: next.close,
    volume: Math.max(prev.volume, next.volume),
  };
}

export function canonicalizeCandles(rows: Candle[], timeframe: Timeframe): Candle[] {
  const byBucket = new Map<number, Candle>();
  for (const row of rows) {
    if (!validCandle(row)) continue;
    const time = bucketTime(row.time, timeframe);
    if (!time) continue;
    const volume = Number.isFinite(row.volume) && row.volume > 0 ? row.volume : 0;
    const next = {
      ...row,
      time,
      high: Math.max(row.high, row.open, row.close),
      low: Math.min(row.low, row.open, row.close),
      volume,
    };
    const prev = byBucket.get(time);
    byBucket.set(time, prev ? mergeSameBucket(prev, next) : next);
  }
  return [...byBucket.values()].sort((a, b) => a.time - b.time).slice(-MAX_CANDLE_HISTORY);
}

function sameEpoch(a: Candle[], b: Candle[], timeframe: Timeframe): boolean {
  if (!a.length || !b.length) return true;
  const a0 = a[0]!.time;
  const a1 = a[a.length - 1]!.time;
  const b0 = b[0]!.time;
  const b1 = b[b.length - 1]!.time;
  const slack = Math.max(TIMEFRAME_MS[timeframe] * 48, 86_400_000);
  return Math.min(a1, b1) + slack >= Math.max(a0, b0);
}

/** Hydrate or extend history. Never replace a long series with a short/partial page. */
export function mergeCandleSeries(
  current: Candle[],
  incoming: Candle[],
  timeframe: Timeframe,
  mode: "replace" | "tail" | "prepend" = "replace",
): Candle[] {
  const hist = canonicalizeCandles(current, timeframe);
  const inc = canonicalizeCandles(incoming, timeframe);
  if (!inc.length) return hist;
  if (!hist.length) return inc;
  if (!sameEpoch(hist, inc, timeframe)) return hist;

  if (mode === "prepend") {
    const oldest = hist[0]!.time;
    const older = inc.filter((c) => c.time < oldest);
    return canonicalizeCandles([...older, ...hist], timeframe);
  }

  if (mode === "tail" || inc.length < hist.length * 0.5) {
    const bucket = TIMEFRAME_MS[timeframe];
    const mutableFrom = hist[hist.length - 1]!.time - bucket * 2;
    const merged = new Map(hist.map((c) => [c.time, c]));
    for (const candle of inc) {
      if (candle.time < mutableFrom) continue;
      const prev = merged.get(candle.time);
      merged.set(candle.time, prev ? mergeSameBucket(prev, candle) : candle);
    }
    return protectHistory(hist, [...merged.values()].sort((a, b) => a.time - b.time).slice(-MAX_CANDLE_HISTORY));
  }

  return protectHistory(hist, canonicalizeCandles([...hist, ...inc], timeframe));
}

/** Refuse a poll/quote that would throw away an already-hydrated history. */
export function protectHistory(current: Candle[], next: Candle[]): Candle[] {
  if (current.length >= 48 && next.length < Math.max(48, Math.floor(current.length * 0.5))) return current;
  return next;
}

export function quoteFitsCandle(lastClose: number, price: number, maxDrift = 0.004): boolean {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(lastClose) || lastClose <= 0) return false;
  return Math.abs(price - lastClose) / lastClose <= maxDrift;
}

function inLiveBucket(lastTime: number, timeframe: Timeframe): boolean {
  const bucket = TIMEFRAME_MS[timeframe];
  const nowBucket = Math.floor(Date.now() / bucket) * bucket;
  return lastTime === nowBucket;
}

/** Only stamp a live last onto the current kline. Never invent a new OHLC bar. */
export function applyAlignedLivePrice(rows: Candle[], price: number, timeframe: Timeframe, maxDrift = 0.004): Candle[] {
  const hist = canonicalizeCandles(rows, timeframe);
  const last = hist.at(-1);
  if (!last || !inLiveBucket(last.time, timeframe) || !quoteFitsCandle(last.close, price, maxDrift)) return hist;
  return applyLivePrice(hist, price, timeframe);
}

export function applyLivePrice(rows: Candle[], price: number, timeframe: Timeframe): Candle[] {
  const hist = canonicalizeCandles(rows, timeframe);
  if (!hist.length || !Number.isFinite(price) || price <= 0) return hist;
  const last = hist[hist.length - 1]!;
  if (!inLiveBucket(last.time, timeframe)) return hist;
  const next = hist.slice();
  next[next.length - 1] = {
    ...last,
    high: Math.max(last.high, price),
    low: Math.min(last.low, price),
    close: price,
  };
  return next;
}

export function toChartBars(rows: Candle[]) {
  const bySecond = new Map<number, { time: number; open: number; high: number; low: number; close: number }>();
  for (const candle of rows) {
    const time = Math.floor(candle.time / 1_000);
    if (!Number.isFinite(time) || time <= 0) continue;
    bySecond.set(time, { time, open: candle.open, high: candle.high, low: candle.low, close: candle.close });
  }
  return [...bySecond.values()].sort((a, b) => a.time - b.time);
}
