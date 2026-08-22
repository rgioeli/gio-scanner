import type { Candle, Timeframe } from "@/lib/types";
import { atr, findPivots } from "@/lib/patterns/geometry";

export type MarketRegime =
  | "TRENDING_UP"
  | "TRENDING_DOWN"
  | "RANGING"
  | "HIGH_VOLATILITY"
  | "COMPRESSION"
  | "TRANSITION";

export function classifyRegime(candles: Candle[]): MarketRegime {
  if (candles.length < 20) return "TRANSITION";
  const pivots = findPivots(candles, 2);
  const highs = pivots.filter((p) => p.kind === "high").slice(-3);
  const lows = pivots.filter((p) => p.kind === "low").slice(-3);
  const hh = highs.length >= 2 && highs[highs.length - 1]!.price > highs[highs.length - 2]!.price;
  const hl = lows.length >= 2 && lows[lows.length - 1]!.price > lows[lows.length - 2]!.price;
  const lh = highs.length >= 2 && highs[highs.length - 1]!.price < highs[highs.length - 2]!.price;
  const ll = lows.length >= 2 && lows[lows.length - 1]!.price < lows[lows.length - 2]!.price;
  const vol = atr(candles);
  const recentRange = candles.slice(-8).reduce((s, c) => s + (c.high - c.low), 0) / 8;
  const priorRange = candles.slice(-24, -8).reduce((s, c) => s + (c.high - c.low), 0) / Math.max(1, candles.slice(-24, -8).length);
  if (vol > 0 && recentRange > vol * 2.4) return "HIGH_VOLATILITY";
  if (priorRange > 0 && recentRange < priorRange * 0.55) return "COMPRESSION";
  if (hh && hl) return "TRENDING_UP";
  if (lh && ll) return "TRENDING_DOWN";
  if (!hh && !hl && !lh && !ll) return "RANGING";
  return "TRANSITION";
}

export function regimeBias(regime: MarketRegime): number {
  if (regime === "TRENDING_UP") return 1;
  if (regime === "TRENDING_DOWN") return -1;
  return 0;
}

export const timeframeRole: Record<Timeframe, string> = {
  "1d": "Macro environment",
  "4h": "Primary regime",
  "1h": "Primary directional structure",
  "30m": "Setup context",
  "15m": "Pattern / setup formation",
  "5m": "Confirmation / timing",
  "1m": "Execution detail",
};
