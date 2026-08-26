import { applyAlignedLivePrice, canonicalizeCandles, mergeCandleSeries } from "@/lib/data/candle-series";
import { ALL_TIMEFRAMES, MAX_CANDLE_HISTORY } from "@/lib/timeframes";
import type { Candle, Timeframe } from "@/lib/types";

type Entry = { candles: Candle[] };

const memory = new Map<string, Entry>();
const inflight = new Map<string, Promise<Candle[]>>();

function key(symbol: string, timeframe: Timeframe) {
  return `${symbol.toUpperCase()}:${timeframe}`;
}

export function readClientCandles(symbol: string, timeframe: Timeframe): Candle[] {
  return memory.get(key(symbol, timeframe))?.candles ?? [];
}

export function writeClientCandles(symbol: string, timeframe: Timeframe, candles: Candle[]): Candle[] {
  const series = canonicalizeCandles(candles, timeframe).slice(-MAX_CANDLE_HISTORY);
  if (series.length) memory.set(key(symbol, timeframe), { candles: series });
  return series;
}

export function mergeClientCandles(
  symbol: string,
  timeframe: Timeframe,
  incoming: Candle[],
  mode: "replace" | "tail" | "prepend" = "tail",
): Candle[] {
  const current = readClientCandles(symbol, timeframe);
  const next = current.length
    ? mergeCandleSeries(current, incoming, timeframe, mode)
    : canonicalizeCandles(incoming, timeframe);
  return writeClientCandles(symbol, timeframe, next);
}

export function applyClientLivePrice(symbol: string, timeframe: Timeframe, price: number): Candle[] {
  const next = applyAlignedLivePrice(readClientCandles(symbol, timeframe), price, timeframe);
  return writeClientCandles(symbol, timeframe, next);
}

async function fetchSeries(symbol: string, timeframe: Timeframe, limit: number, before?: number): Promise<Candle[]> {
  const qs = new URLSearchParams({ timeframe, limit: String(limit) });
  if (before) qs.set("before", String(before));
  try {
    const response = await fetch(`/api/market/${symbol}/candles?${qs}`);
    const text = await response.text();
    if (!text.trim()) return [];
    const data = JSON.parse(text) as unknown;
    return Array.isArray(data) ? (data as Candle[]) : [];
  } catch {
    return [];
  }
}

export async function ensureClientCandles(symbol: string, timeframe: Timeframe, limit = MAX_CANDLE_HISTORY): Promise<Candle[]> {
  const id = key(symbol, timeframe);
  const cached = readClientCandles(symbol, timeframe);
  if (cached.length >= 48) {
    void refreshClientTail(symbol, timeframe);
    return cached.slice(-limit);
  }
  const pending = inflight.get(id);
  if (pending) return pending.then((rows) => rows.slice(-limit));
  const task = fetchSeries(symbol, timeframe, MAX_CANDLE_HISTORY).then((rows) => {
    if (!rows.length) return cached;
    return mergeClientCandles(symbol, timeframe, rows, cached.length ? "tail" : "replace");
  });
  inflight.set(id, task);
  try {
    const rows = await task;
    return rows.slice(-limit);
  } finally {
    inflight.delete(id);
  }
}

export async function refreshClientTail(symbol: string, timeframe: Timeframe): Promise<Candle[]> {
  const rows = await fetchSeries(symbol, timeframe, 12);
  if (!rows.length) return readClientCandles(symbol, timeframe);
  return mergeClientCandles(symbol, timeframe, rows, "tail");
}

export async function prependClientHistory(symbol: string, timeframe: Timeframe, before: number): Promise<Candle[]> {
  const rows = await fetchSeries(symbol, timeframe, 1_000, before);
  if (!rows.length) return readClientCandles(symbol, timeframe);
  return mergeClientCandles(symbol, timeframe, rows, "prepend");
}

export function prefetchClientTimeframes(symbol: string, current: Timeframe) {
  for (const tf of ALL_TIMEFRAMES) {
    if (tf === current) continue;
    if (readClientCandles(symbol, tf).length >= 48) continue;
    void ensureClientCandles(symbol, tf);
  }
}
