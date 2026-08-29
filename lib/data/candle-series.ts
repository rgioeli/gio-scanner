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

/** True when any adjacent pair jumps more than one timeframe bucket. */
export function hasCandleGap(rows: Candle[], timeframe: Timeframe, maxSkip = 1): boolean {
  if (rows.length < 2) return false;
  const limit = TIMEFRAME_MS[timeframe] * (maxSkip + 0.5);
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.time - rows[i - 1]!.time > limit) return true;
  }
  return false;
}

/**
 * Keep the newest contiguous run (ending at the latest bar).
 * Drops stale disconnected history that would draw overlapping/broken charts.
 */
export function contiguousTail(rows: Candle[], timeframe: Timeframe, maxSkip = 1): Candle[] {
  const series = canonicalizeCandles(rows, timeframe);
  if (series.length < 2) return series;
  const limit = TIMEFRAME_MS[timeframe] * (maxSkip + 0.5);
  let start = 0;
  for (let i = series.length - 1; i > 0; i--) {
    if (series[i]!.time - series[i - 1]!.time > limit) {
      start = i;
      break;
    }
  }
  return series.slice(start);
}

/**
 * Prefer the longest contiguous run. If the newest tip is a short orphan after a gap,
 * keep the longer hydrated body instead of wiping the chart down to 1–few bars.
 */
export function stableContiguousSeries(rows: Candle[], timeframe: Timeframe, maxSkip = 1): Candle[] {
  const series = canonicalizeCandles(rows, timeframe);
  if (series.length < 2) return series;
  const tip = contiguousTail(series, timeframe, maxSkip);
  if (tip.length >= Math.max(48, Math.floor(series.length * 0.5))) return tip;

  const limit = TIMEFRAME_MS[timeframe] * (maxSkip + 0.5);
  let bestStart = 0;
  let bestLen = 1;
  let runStart = 0;
  for (let i = 1; i < series.length; i++) {
    if (series[i]!.time - series[i - 1]!.time > limit) {
      const len = i - runStart;
      if (len >= bestLen) {
        bestLen = len;
        bestStart = runStart;
      }
      runStart = i;
    }
  }
  const tailLen = series.length - runStart;
  if (tailLen >= bestLen) return series.slice(runStart);
  return series.slice(bestStart, bestStart + bestLen);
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

/** Hydrate or extend history. Never create multi-bucket holes that break chart rendering. */
export function mergeCandleSeries(
  current: Candle[],
  incoming: Candle[],
  timeframe: Timeframe,
  mode: "replace" | "tail" | "prepend" = "replace",
): Candle[] {
  const hist = canonicalizeCandles(current, timeframe);
  const inc = canonicalizeCandles(incoming, timeframe);
  if (!inc.length) return contiguousTail(hist, timeframe);
  if (!hist.length) return contiguousTail(inc, timeframe);
  if (!sameEpoch(hist, inc, timeframe)) {
    return contiguousTail(inc.at(-1)!.time >= hist.at(-1)!.time ? inc : hist, timeframe);
  }

  const bucket = TIMEFRAME_MS[timeframe];

  if (mode === "prepend") {
    const oldest = hist[0]!.time;
    const older = inc.filter((c) => c.time < oldest);
    return contiguousTail(canonicalizeCandles([...older, ...hist], timeframe), timeframe);
  }

  if (mode === "tail" || inc.length < hist.length * 0.5) {
    const histEnd = hist[hist.length - 1]!.time;
    const newestInc = inc[inc.length - 1]!.time;
    if (newestInc > histEnd + bucket * 1.5) {
      const tip = contiguousTail(inc, timeframe);
      // Long tip can replace a disconnected stale history.
      if (tip.length >= Math.max(48, Math.floor(hist.length * 0.5))) {
        return protectHistory(hist, tip);
      }
      // Short live poll after a stall: update overlapping bars only.
      // Never append disconnected tip bars — that used to wipe history down to 1 candle.
      const merged = new Map(hist.map((c) => [c.time, c]));
      for (const candle of inc) {
        if (candle.time < histEnd - bucket * 2 || candle.time > histEnd) continue;
        const prev = merged.get(candle.time);
        if (!prev) continue;
        merged.set(candle.time, mergeSameBucket(prev, candle));
      }
      return [...merged.values()].sort((a, b) => a.time - b.time);
    }
    const mutableFrom = histEnd - bucket * 2;
    const merged = new Map(hist.map((c) => [c.time, c]));
    for (const candle of inc) {
      if (candle.time < mutableFrom) continue;
      // Only accept brand-new bars when they are the next bucket (no hole).
      if (candle.time > histEnd + bucket * 1.5) continue;
      const prev = merged.get(candle.time);
      merged.set(candle.time, prev ? mergeSameBucket(prev, candle) : candle);
    }
    return [...merged.values()].sort((a, b) => a.time - b.time).slice(-MAX_CANDLE_HISTORY);
  }

  const union = canonicalizeCandles([...hist, ...inc], timeframe);
  if (hasCandleGap(union, timeframe)) {
    const histTail = contiguousTail(hist, timeframe);
    const incTail = contiguousTail(inc, timeframe);
    const unionTail = contiguousTail(union, timeframe);
    const candidates = [histTail, incTail, unionTail].sort(
      (a, b) => (b.at(-1)?.time ?? 0) - (a.at(-1)?.time ?? 0) || b.length - a.length,
    );
    return protectHistory(hist, candidates[0]!);
  }

  return protectHistory(hist, union);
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
