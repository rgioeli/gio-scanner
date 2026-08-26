import { fetchMarginPadChartCandles } from "@/lib/data/providers/marginpad-provider";
import { mergeCandleSeries } from "@/lib/data/candle-series";
import { MAX_CANDLE_HISTORY } from "@/lib/timeframes";
import type { Candle, CandleQuery, Timeframe } from "@/lib/types";

type Entry = { candles: Candle[]; updatedAt: number };

const memory = new Map<string, Entry>();
const inflight = new Map<string, Promise<Candle[]>>();

function key(symbol: string, timeframe: Timeframe) {
  return `${symbol.toUpperCase()}:${timeframe}`;
}

function read(symbol: string, timeframe: Timeframe): Candle[] {
  return memory.get(key(symbol, timeframe))?.candles ?? [];
}

function write(symbol: string, timeframe: Timeframe, candles: Candle[]) {
  if (!candles.length) return candles;
  memory.set(key(symbol, timeframe), { candles, updatedAt: Date.now() });
  return candles;
}

function refreshTail(symbol: string, timeframe: Timeframe) {
  const id = `${key(symbol, timeframe)}:tail`;
  if (inflight.has(id)) return;
  const task = fetchMarginPadChartCandles(symbol, timeframe, { limit: 24 })
    .then((rows) => {
      const latest = read(symbol, timeframe);
      return write(symbol, timeframe, mergeCandleSeries(latest, rows, timeframe, "tail"));
    })
    .finally(() => inflight.delete(id));
  inflight.set(id, task);
}

export function peekChartCandles(symbol: string, timeframe: Timeframe): Candle[] {
  return read(symbol, timeframe);
}

export async function getCachedChartCandles(
  symbol: string,
  timeframe: Timeframe,
  query: CandleQuery = {},
): Promise<Candle[]> {
  const id = key(symbol, timeframe);
  const limit = Math.min(query.limit ?? MAX_CANDLE_HISTORY, MAX_CANDLE_HISTORY);
  const cached = read(symbol, timeframe);

  if (query.before) {
    const older = await fetchMarginPadChartCandles(symbol, timeframe, query);
    const merged = mergeCandleSeries(cached, older, timeframe, cached.length ? "prepend" : "replace");
    write(symbol, timeframe, merged);
    return merged.filter((c) => c.time < query.before!).slice(-limit);
  }

  if (cached.length >= limit) {
    refreshTail(symbol, timeframe);
    return cached.slice(-limit);
  }

  // Partial cache (< requested limit) must backfill historical pages — never stall at 48 bars.
  const pending = inflight.get(id);
  const task =
    pending ??
    fetchMarginPadChartCandles(symbol, timeframe, { limit }).then((rows) => {
      if (!rows.length) return cached;
      if (!cached.length) return write(symbol, timeframe, rows);
      const merged = mergeCandleSeries(cached, rows, timeframe, rows.length >= cached.length ? "replace" : "tail");
      return write(symbol, timeframe, merged.length >= cached.length ? merged : rows);
    });
  inflight.set(id, task);
  try {
    const series = await task;
    return (series.length ? series : cached).slice(-limit);
  } finally {
    if (inflight.get(id) === task) inflight.delete(id);
  }
}
