import { fetchMarginPadChartCandles } from "@/lib/data/providers/marginpad-provider";
import {
  hasCandleGap,
  mergeCandleSeries,
  stableContiguousSeries,
} from "@/lib/data/candle-series";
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
  const series = stableContiguousSeries(candles, timeframe).slice(-MAX_CANDLE_HISTORY);
  if (!series.length) return [];
  memory.set(key(symbol, timeframe), { candles: series, updatedAt: Date.now() });
  return series;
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

async function fetchFresh(symbol: string, timeframe: Timeframe, limit: number, cached: Candle[]) {
  const rows = await fetchMarginPadChartCandles(symbol, timeframe, { limit });
  if (!rows.length) return write(symbol, timeframe, cached);
  // Replace tiny/gapped caches (e.g. collapsed 30m → 1 bar) with a full fresh series.
  if (
    !cached.length ||
    hasCandleGap(cached, timeframe) ||
    cached.length < Math.min(48, Math.floor(limit * 0.35)) ||
    rows.length >= cached.length
  ) {
    return write(symbol, timeframe, rows);
  }
  const merged = mergeCandleSeries(cached, rows, timeframe, "tail");
  const chosen = merged.length >= Math.min(48, cached.length) ? merged : rows;
  return write(symbol, timeframe, chosen);
}

export function peekChartCandles(symbol: string, timeframe: Timeframe): Candle[] {
  return read(symbol, timeframe);
}

export function clearChartCandleCache(symbol?: string, timeframe?: Timeframe) {
  if (!symbol) {
    memory.clear();
    return;
  }
  if (timeframe) {
    memory.delete(key(symbol, timeframe));
    return;
  }
  const prefix = `${symbol.toUpperCase()}:`;
  for (const id of memory.keys()) {
    if (id.startsWith(prefix)) memory.delete(id);
  }
}

export async function getCachedChartCandles(
  symbol: string,
  timeframe: Timeframe,
  query: CandleQuery = {},
): Promise<Candle[]> {
  const id = key(symbol, timeframe);
  const limit = Math.min(query.limit ?? MAX_CANDLE_HISTORY, MAX_CANDLE_HISTORY);
  let cached = read(symbol, timeframe);

  if (cached.length && hasCandleGap(cached, timeframe)) {
    cached = write(symbol, timeframe, cached);
  }
  // Only drop collapsed caches (e.g. bad native 30m → 1 bar). Keep partial history and grow it.
  if (cached.length > 0 && cached.length < Math.min(48, Math.floor(limit * 0.35))) {
    memory.delete(id);
    cached = [];
  }

  if (query.before) {
    const older = await fetchMarginPadChartCandles(symbol, timeframe, query);
    const merged = mergeCandleSeries(cached, older, timeframe, cached.length ? "prepend" : "replace");
    write(symbol, timeframe, merged);
    return stableContiguousSeries(merged, timeframe).filter((c) => c.time < query.before!).slice(-limit);
  }

  const cacheOk = cached.length >= limit && !hasCandleGap(cached, timeframe);
  if (cacheOk) {
    refreshTail(symbol, timeframe);
    return cached.slice(-limit);
  }

  // Prefer the largest in-flight tip fetch for this symbol/TF so a 268 wait can share a 600 pull.
  const inflightId = `${id}:L${limit}`;
  const pending = inflight.get(inflightId) ?? inflight.get(id);
  if (pending) {
    const series = await pending;
    if ((series.length ? series : cached).length >= limit) {
      return (series.length ? series : cached).slice(-limit);
    }
  }
  const task = fetchFresh(symbol, timeframe, limit, cached);
  inflight.set(inflightId, task);
  inflight.set(id, task);
  try {
    const series = await task;
    return (series.length ? series : cached).slice(-limit);
  } finally {
    if (inflight.get(inflightId) === task) inflight.delete(inflightId);
    if (inflight.get(id) === task) inflight.delete(id);
  }
}
