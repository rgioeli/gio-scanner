import type { Timeframe } from "@/lib/types";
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
  return hit.result;
}

export function setCachedMaResult(symbol: string, timeframe: Timeframe, fingerprint: string, result: MaStrategyResult) {
  detailCache.set(detailKey(symbol, timeframe), { result, updatedAt: Date.now(), candleFingerprint: fingerprint });
}

export function getCachedMaSummary(symbol: string): MaCoinSummary | null {
  return summaryCache.get(symbol.toUpperCase())?.summary ?? null;
}

export function setCachedMaSummary(symbol: string, summary: MaCoinSummary) {
  summaryCache.set(symbol.toUpperCase(), { summary, updatedAt: Date.now() });
}

export function clearMaCaches() {
  detailCache.clear();
  summaryCache.clear();
}
