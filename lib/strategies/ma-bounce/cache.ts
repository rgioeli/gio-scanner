import { MA_LOADING_CACHE_TTL_MS } from "@/lib/strategies/ma/config";
import type { MaBounceResult, MaBounceSummary } from "./types";

type Entry = { result: MaBounceResult; summary: MaBounceSummary; fingerprint: string; updatedAt: number };

const cache = new Map<string, Entry>();

export function bounceFingerprint(candles: { time: number; close: number; high: number; low: number }[]): string {
  if (!candles.length) return "empty";
  const last = candles[candles.length - 1]!;
  const prev = candles.length > 1 ? candles[candles.length - 2]! : last;
  return `${candles.length}:${prev.time}:${last.time}:${last.close}:${last.high}:${last.low}`;
}

export function getCachedBounce(symbol: string, fingerprint: string): MaBounceResult | null {
  const hit = cache.get(symbol.toUpperCase());
  if (!hit || hit.fingerprint !== fingerprint) return null;
  if (!hit.result.ready && Date.now() - hit.updatedAt > MA_LOADING_CACHE_TTL_MS) {
    cache.delete(symbol.toUpperCase());
    return null;
  }
  return hit.result;
}

export function setCachedBounce(symbol: string, fingerprint: string, result: MaBounceResult, summary: MaBounceSummary) {
  cache.set(symbol.toUpperCase(), { result, summary, fingerprint, updatedAt: Date.now() });
}

export function peekBounceSummaries(symbols?: string[]): MaBounceSummary[] {
  if (!symbols?.length) return [...cache.values()].map((e) => e.summary);
  return symbols
    .map((s) => cache.get(s.toUpperCase())?.summary)
    .filter((s): s is MaBounceSummary => Boolean(s));
}

export function clearBounceCache() {
  cache.clear();
}
