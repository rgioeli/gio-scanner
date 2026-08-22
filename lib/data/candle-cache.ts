import { ANALYSIS_LOOKBACK, MAX_CANDLE_HISTORY } from "@/lib/timeframes";
import type { Candle, Timeframe } from "@/lib/types";

export function mergeCandlePages(existing: Candle[], incoming: Candle[]): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const candle of existing) byTime.set(candle.time, candle);
  for (const candle of incoming) byTime.set(candle.time, candle);
  return [...byTime.values()].sort((a, b) => a.time - b.time).slice(-MAX_CANDLE_HISTORY);
}

export function analysisWindow(candles: Candle[], timeframe: Timeframe): Candle[] {
  return candles.slice(-ANALYSIS_LOOKBACK[timeframe]);
}
