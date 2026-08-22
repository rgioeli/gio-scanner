import type { Candle } from "@/lib/types";

export function candle(time: number, open: number, high: number, low: number, close: number, volume = 1): Candle {
  return { time, open, high, low, close, volume };
}

export function trend(start: number, count: number, from: number, step: number, bullish: boolean): Candle[] {
  const out: Candle[] = [];
  let price = from;
  for (let i = 0; i < count; i++) {
    const open = price;
    price = bullish ? price + step : price - step;
    const close = price;
    out.push(candle(start + i * 60_000, open, Math.max(open, close) + step * 0.2, Math.min(open, close) - step * 0.2, close, 10 + i));
  }
  return out;
}

export function flat(start: number, count: number, price: number): Candle[] {
  return Array.from({ length: count }, (_, i) => candle(start + i * 60_000, price, price * 1.001, price * 0.999, price, 1));
}

export function noise(start: number, count: number, price: number): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const w = ((i * 17) % 7) - 3;
    const open = price + w;
    const close = price - w;
    return candle(start + i * 60_000, open, Math.max(open, close) + 2, Math.min(open, close) - 2, close, 1);
  });
}
