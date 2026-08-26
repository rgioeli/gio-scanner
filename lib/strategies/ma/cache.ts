import type { Timeframe } from "@/lib/types";
import { MA_LOADING_CACHE_TTL_MS } from "./config";
import type { MaCoinSummary, MaStrategyResult } from "./types";

type DetailEntry = { result: MaStrategyResult; updatedAt: number; candleFingerprint: string };
type SummaryEntry = { summary: MaCoinSummary; updatedAt: number };

const detailCache = new Map<string, DetailEntry>();
const summaryCache = new Map<string, SummaryEntry>();

function detailKey(symbol: string, timeframe: Timeframe) {
  return `${symbol.toUpperCase()}:${timeframe}`;
}

export function candleFingerprint(candles: { time: number; close: number; high: number; low: number }[]): string {
  if (!candles.length) return "empty";
  const last = candles[candles.length - 1]!;
  const prev = candles.length > 1 ? candles[candles.length - 2]! : last;
  return `${candles.length}:${prev.time}:${last.time}:${last.close}:${last.high}:${last.low}`;
}

export function getCachedMaResult(symbol: string, timeframe: Timeframe, fingerprint: string): MaStrategyResult | null {
  const hit = detailCache.get(detailKey(symbol, timeframe));
  if (!hit) return null;
  if (hit.candleFingerprint !== fingerprint) return null;
  // Not-ready evaluations must not stick forever while history is still loading.
  if (!hit.result.ready && Date.now() - hit.updatedAt > MA_LOADING_CACHE_TTL_MS) {
    detailCache.delete(detailKey(symbol, timeframe));
    return null;
  }
  return hit.result;
}

export function setCachedMaResult(symbol: string, timeframe: Timeframe, fingerprint: string, result: MaStrategyResult) {
  // Skip caching terminal provider failures briefly via TTL; still store for short dedupe.
  detailCache.set(detailKey(symbol, timeframe), { result, updatedAt: Date.now(), candleFingerprint: fingerprint });
}

export function getCachedMaSummary(symbol: string): MaCoinSummary | null {
  const hit = summaryCache.get(symbol.toUpperCase());
  if (!hit) return null;
  const anyLoading = Object.values(hit.summary.timeframeStates).some(
    (tf) => tf?.readiness && tf.readiness !== "READY",
  );
  if (anyLoading && Date.now() - hit.updatedAt > MA_LOADING_CACHE_TTL_MS) {
    summaryCache.delete(symbol.toUpperCase());
    return null;
  }
  return hit.summary;
}

export function setCachedMaSummary(symbol: string, summary: MaCoinSummary) {
  summaryCache.set(symbol.toUpperCase(), { summary, updatedAt: Date.now() });
}

export function clearMaCaches() {
  detailCache.clear();
  summaryCache.clear();
}
