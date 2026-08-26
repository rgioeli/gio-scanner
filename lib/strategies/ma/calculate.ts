import type { Candle } from "@/lib/types";
import { MA_TYPE, MA_SLOPE_LOOKBACK } from "./config";
import type { MaType, MaValues } from "./types";

export function smaAt(closes: number[], endIndex: number, period: number): number | null {
  if (endIndex + 1 < period || endIndex < 0) return null;
  let sum = 0;
  for (let i = endIndex - period + 1; i <= endIndex; i++) sum += closes[i]!;
  return sum / period;
}

export function emaSeries(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(closes.length).fill(null);
  if (closes.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += closes[i]!;
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < closes.length; i++) {
    prev = closes[i]! * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function maSeries(closes: number[], period: number, type: MaType = MA_TYPE): (number | null)[] {
  if (type === "EMA") return emaSeries(closes, period);
  return closes.map((_, i) => smaAt(closes, i, period));
}

export function closesFromCandles(candles: Candle[]): number[] {
  return candles.map((c) => c.close);
}

export function currentMaValues(closes: number[], type: MaType = MA_TYPE): MaValues {
  const i = closes.length - 1;
  return {
    ma21: type === "EMA" ? emaSeries(closes, 21)[i] ?? null : smaAt(closes, i, 21),
    ma50: type === "EMA" ? emaSeries(closes, 50)[i] ?? null : smaAt(closes, i, 50),
    ma100: type === "EMA" ? emaSeries(closes, 100)[i] ?? null : smaAt(closes, i, 100),
    ma200: type === "EMA" ? emaSeries(closes, 200)[i] ?? null : smaAt(closes, i, 200),
  };
}

/** Price change per bar over lookback ending at endIndex. */
export function maSlope(series: (number | null)[], endIndex: number, lookback = MA_SLOPE_LOOKBACK): number | null {
  const a = series[endIndex - lookback];
  const b = series[endIndex];
  if (a == null || b == null || lookback <= 0) return null;
  return (b - a) / lookback;
}

export function maSlopePct(series: (number | null)[], endIndex: number, lookback = MA_SLOPE_LOOKBACK): number | null {
  const a = series[endIndex - lookback];
  const b = series[endIndex];
  if (a == null || b == null || Math.abs(a) < 1e-12 || lookback <= 0) return null;
  return ((b - a) / Math.abs(a) / lookback) * 100;
}

export function periodValue(values: MaValues, period: number): number | null {
  if (period === 21) return values.ma21;
  if (period === 50) return values.ma50;
  if (period === 100) return values.ma100;
  if (period === 200) return values.ma200;
  return null;
}
