import type { Candle } from "@/lib/types";
import type { Pivot } from "./types";

export function atr(candles: Candle[], period = 14): number {
  if (candles.length < 2) return candles[0] ? Math.abs(candles[0].high - candles[0].low) : 0;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i]!;
    const prev = candles[i - 1]!;
    trs.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close)));
  }
  const slice = trs.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

export function findPivots(candles: Candle[], strength = 3): Pivot[] {
  const pivots: Pivot[] = [];
  for (let i = strength; i < candles.length - strength; i++) {
    const bar = candles[i]!;
    let high = true;
    let low = true;
    for (let j = 1; j <= strength; j++) {
      if (candles[i - j]!.high >= bar.high || candles[i + j]!.high >= bar.high) high = false;
      if (candles[i - j]!.low <= bar.low || candles[i + j]!.low <= bar.low) low = false;
    }
    if (high) pivots.push({ time: bar.time, price: bar.high, kind: "high", index: i });
    else if (low) pivots.push({ time: bar.time, price: bar.low, kind: "low", index: i });
  }
  return pivots;
}

export function findSignificantPivots(candles: Candle[], strength = 3, vol = 0, minAtrMult = 0.45): Pivot[] {
  const raw = findPivots(candles, strength);
  if (!raw.length) return raw;
  const floor = Math.max(vol * minAtrMult, (candles[0] ? Math.abs(candles[0].high - candles[0].low) : 0) * 0.2);
  const out: Pivot[] = [];
  for (const p of raw) {
    const prev = out[out.length - 1];
    if (!prev) {
      out.push(p);
      continue;
    }
    if (p.kind === prev.kind) {
      if (p.index - prev.index < 8) {
        const moreExtreme = p.kind === "high" ? p.price > prev.price : p.price < prev.price;
        if (moreExtreme) out[out.length - 1] = p;
        continue;
      }
      out.push(p);
      continue;
    }
    if (Math.abs(p.price - prev.price) < floor) continue;
    out.push(p);
  }
  return out;
}

export function slope(a: Pivot, b: Pivot): number {
  const dt = b.time - a.time;
  return dt === 0 ? 0 : (b.price - a.price) / dt;
}

export function lastImpulse(candles: Candle[], lookback = 40): { start: number; end: number; bullish: boolean; move: number } | null {
  if (candles.length < 8) return null;
  const window = candles.slice(-lookback);
  let best: { start: number; end: number; bullish: boolean; move: number } | null = null;
  for (let i = 0; i < window.length - 5; i++) {
    for (let j = i + 4; j < window.length; j++) {
      const start = window[i]!;
      const end = window[j]!;
      const move = end.close - start.open;
      const mag = Math.abs(move);
      if (!best || mag > best.move) {
        best = { start: start.time, end: end.time, bullish: move > 0, move: mag };
      }
    }
  }
  return best;
}

export function median(values: number[]): number {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return 0;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function compression(candles: Candle[]): number {
  if (candles.length < 8) return 0;
  const recent = candles.slice(-8).map((c) => c.high - c.low);
  const prior = candles.slice(-24, -8).map((c) => c.high - c.low);
  const r = median(recent);
  const p = median(prior);
  return p > 0 ? Math.min(1, Math.max(0, 1 - r / p)) : 0;
}
