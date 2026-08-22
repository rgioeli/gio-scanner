import type { Candle } from "@/lib/types";

export function sanitizeCandles(candles: Candle[]): Candle[] {
  const seen = new Set<number>();
  const clean: Candle[] = [];
  for (const candle of candles) {
    if (!Number.isFinite(candle.time) || seen.has(candle.time)) continue;
    if (![candle.open, candle.high, candle.low, candle.close].every((v) => Number.isFinite(v) && v > 0)) continue;
    if (candle.high < Math.max(candle.open, candle.close)) continue;
    if (candle.low > Math.min(candle.open, candle.close)) continue;
    if (candle.volume < 0) continue;
    seen.add(candle.time);
    clean.push(candle);
  }
  return clean.sort((a, b) => a.time - b.time);
}

/** Last bar in a live series is forming. A bar is closed only if a later provider timestamp exists. */
export function splitForming(candles: Candle[]): { closed: Candle[]; forming: Candle | null } {
  if (!candles.length) return { closed: [], forming: null };
  return { closed: candles.slice(0, -1), forming: candles[candles.length - 1]! };
}

export function closedPrefix(candles: Candle[]): Candle[] {
  return splitForming(candles).closed;
}
