import {
  applyAlignedLivePrice,
  hasCandleGap,
  mergeCandleSeries,
  stableContiguousSeries,
} from "@/lib/data/candle-series";
import { ALL_TIMEFRAMES, MAX_CANDLE_HISTORY } from "@/lib/timeframes";
import type { Candle, Timeframe } from "@/lib/types";

type Entry = { candles: Candle[] };

const memory = new Map<string, Entry>();
const inflight = new Map<string, Promise<Candle[]>>();

function key(symbol: string, timeframe: Timeframe) {
  return `${symbol.toUpperCase()}:${timeframe}`;
}

export function clearClientCandles(symbol?: string, timeframe?: Timeframe) {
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

export function readClientCandles(symbol: string, timeframe: Timeframe): Candle[] {
  return memory.get(key(symbol, timeframe))?.candles ?? [];
}

export function writeClientCandles(symbol: string, timeframe: Timeframe, candles: Candle[]): Candle[] {
  const series = stableContiguousSeries(candles, timeframe).slice(-MAX_CANDLE_HISTORY);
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
    : stableContiguousSeries(incoming, timeframe);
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
  let cached = readClientCandles(symbol, timeframe);
  const need = Math.min(Math.max(1, limit), MAX_CANDLE_HISTORY);

  if (cached.length && hasCandleGap(cached, timeframe)) {
    cached = writeClientCandles(symbol, timeframe, cached);
  }

  // Drop collapsed caches (e.g. bad native 30m → 1 bar) so we refetch a full window.
  if (cached.length > 0 && cached.length < Math.min(48, Math.floor(need * 0.35))) {
    clearClientCandles(symbol, timeframe);
    cached = [];
  }

  if (cached.length >= need && cached.length >= 48 && !hasCandleGap(cached, timeframe)) {
    void refreshClientTail(symbol, timeframe);
    return cached.slice(-need);
  }

  // MarginPad tip pages are ~1000 bars. Prefer a fresh tip pull over slow `before=` pagination.
  if (cached.length >= 48 && cached.length < need && !hasCandleGap(cached, timeframe) && need <= 1_000) {
    // Fall through to tip fetch below.
  } else if (cached.length >= 48 && cached.length < need && !hasCandleGap(cached, timeframe)) {
    const extendId = `${id}:extend:${need}`;
    const pendingExtend = inflight.get(extendId);
    if (pendingExtend) {
      const rows = await pendingExtend;
      return rows.slice(-need);
    }
    const oldest = cached[0]!.time;
    const want = need - cached.length + 24;
    const task = fetchSeries(symbol, timeframe, want, oldest - 1).then((older) => {
      if (!older.length) return readClientCandles(symbol, timeframe);
      return mergeClientCandles(symbol, timeframe, older, "prepend");
    });
    inflight.set(extendId, task);
    try {
      const rows = await task;
      return (rows.length ? rows : cached).slice(-need);
    } finally {
      inflight.delete(extendId);
    }
  }

  const pending = inflight.get(id);
  if (pending) {
    const rows = await pending;
    if (rows.length >= need) return rows.slice(-need);
    cached = rows.length ? rows : cached;
  }
  const task = fetchSeries(symbol, timeframe, need).then((rows) => {
    if (!rows.length) return cached;
    if (!cached.length || cached.length < 48 || hasCandleGap(cached, timeframe) || rows.length >= cached.length) {
      return writeClientCandles(symbol, timeframe, rows);
    }
    return mergeClientCandles(symbol, timeframe, rows, "tail");
  });
  inflight.set(id, task);
  try {
    const rows = await task;
    return rows.slice(-need);
  } finally {
    inflight.delete(id);
  }
}

export async function refreshClientTail(symbol: string, timeframe: Timeframe): Promise<Candle[]> {
  const rows = await fetchSeries(symbol, timeframe, 24);
  if (!rows.length) return readClientCandles(symbol, timeframe);
  return mergeClientCandles(symbol, timeframe, rows, "tail");
}

export async function prependClientHistory(symbol: string, timeframe: Timeframe, before: number, limit = 1_000): Promise<Candle[]> {
  const rows = await fetchSeries(symbol, timeframe, Math.min(limit, MAX_CANDLE_HISTORY), before);
  if (!rows.length) return readClientCandles(symbol, timeframe);
  return mergeClientCandles(symbol, timeframe, rows, "prepend");
}

/** Page older history into the client store until maxBars or the provider runs out. */
export async function hydrateClientHistoryToward(
  symbol: string,
  timeframe: Timeframe,
  maxBars = MAX_CANDLE_HISTORY,
  pageSize = 1_000,
  onProgress?: (rows: Candle[]) => void,
): Promise<Candle[]> {
  let current = readClientCandles(symbol, timeframe);
  const target = Math.min(maxBars, MAX_CANDLE_HISTORY);
  while (current.length < target) {
    const oldest = current[0];
    if (!oldest) break;
    const next = await prependClientHistory(symbol, timeframe, oldest.time - 1, pageSize);
    if (next.length <= current.length) break;
    current = next;
    onProgress?.(current);
  }
  return current;
}

export function prefetchClientTimeframes(symbol: string, current: Timeframe, limit = MAX_CANDLE_HISTORY) {
  void (async () => {
    for (const tf of ALL_TIMEFRAMES) {
      if (tf === current) continue;
      const cached = readClientCandles(symbol, tf);
      if (cached.length >= limit && !hasCandleGap(cached, tf)) continue;
      await ensureClientCandles(symbol, tf, limit);
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  })();
}
