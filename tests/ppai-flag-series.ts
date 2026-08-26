import type { Candle } from "@/lib/types";
import { candle, noise, trend } from "./fixtures";

export function bar(i: number, open: number, high: number, low: number, close: number): Candle {
  return candle(i * 60_000, open, high, low, close, 8);
}

export function bullFlagClearPositive(): Candle[] {
  const rows: Candle[] = [];
  for (let i = 0; i < 12; i++) {
    const w = (i % 3) - 1;
    rows.push(bar(i, 100 + w * 0.2, 100.6 + w * 0.2, 99.4 + w * 0.2, 100.1 + w * 0.15));
  }
  let px = 100;
  for (let i = 12; i <= 32; i++) {
    const open = px;
    px += 1.7;
    rows.push(bar(i, open, px + 0.35, open - 0.25, px));
  }
  const seq: Array<[number, number, number, number]> = [
    [33, 134.5, 135.2, 132.8],
    [34, 132.9, 133.4, 131.6],
    [35, 131.7, 132.2, 130.4],
    [36, 130.6, 133.8, 130.2],
    [37, 132.4, 132.8, 129.6],
    [38, 130.0, 130.5, 128.2],
    [39, 128.4, 128.9, 126.4],
    [40, 127.2, 129.6, 126.8],
    [41, 129.0, 129.4, 127.6],
    [42, 128.0, 128.5, 127.0],
    [43, 127.2, 131.6, 126.9],
    [44, 130.4, 130.8, 128.4],
    [45, 128.8, 129.2, 127.2],
    [46, 127.5, 128.0, 125.8],
    [47, 126.4, 127.6, 125.9],
    [48, 126.8, 127.4, 125.7],
    [49, 126.6, 127.2, 125.8],
    [50, 126.5, 127.0, 125.9],
  ];
  for (const [i, o, h, l] of seq) {
    rows.push(bar(i, o, h, l, (o + l) / 2));
  }
  return rows;
}

export function bullFlagEarlyForming(): Candle[] {
  const impulse = [...noise(0, 14, 100), ...trend(14 * 60_000, 22, 100, 1.55, true)];
  const start = impulse.length;
  const last = impulse.at(-1)!;
  const pause = [
    bar(start, last.close, last.close + 0.3, last.close - 1.1, last.close - 0.7),
    bar(start + 1, last.close - 0.7, last.close - 0.2, last.close - 1.6, last.close - 1.1),
    bar(start + 2, last.close - 1.1, last.close - 0.5, last.close - 2.0, last.close - 1.4),
    bar(start + 3, last.close - 1.4, last.close - 0.8, last.close - 2.2, last.close - 1.6),
    bar(start + 4, last.close - 1.6, last.close - 1.0, last.close - 2.3, last.close - 1.7),
  ];
  return [...impulse, ...pause];
}

export function invertCandles(rows: Candle[], mid = 120): Candle[] {
  return rows.map((c) =>
    candle(c.time, 2 * mid - c.open, 2 * mid - c.low, 2 * mid - c.high, 2 * mid - c.close, c.volume),
  );
}
