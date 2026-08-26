import type { Pivot } from "./types";

export interface StructuralBoundary {
  a: Pivot;
  b: Pivot;
  slopePerBar: number;
  fitErrorAtr: number;
  touches: number;
  horizontal: boolean;
  at: (index: number) => number;
}

export function slopePerBar(a: Pivot, b: Pivot): number {
  return (b.price - a.price) / Math.max(1, b.index - a.index);
}

export function fitBoundary(pivots: Pivot[], vol: number, touchAtr = 0.35): StructuralBoundary | null {
  if (pivots.length < 2) return null;
  const sorted = [...pivots].sort((a, b) => a.index - b.index);
  let best: StructuralBoundary | null = null;
  for (let i = 0; i < sorted.length - 1; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i]!;
      const b = sorted[j]!;
      if (b.index - a.index < 3) continue;
      const slope = slopePerBar(a, b);
      const at = (index: number) => a.price + slope * (index - a.index);
      let err = 0;
      let touches = 0;
      for (const p of sorted) {
        const d = Math.abs(p.price - at(p.index));
        err += d;
        if (d <= vol * touchAtr) touches += 1;
      }
      const fitErrorAtr = err / sorted.length / Math.max(vol, 1e-9);
      if (fitErrorAtr > 0.55) continue;
      const horizontal = Math.abs(b.price - a.price) <= vol * 0.45;
      const candidate: StructuralBoundary = { a, b, slopePerBar: slope, fitErrorAtr, touches, horizontal, at };
      if (!best || touches > best.touches || (touches === best.touches && fitErrorAtr < best.fitErrorAtr)) best = candidate;
    }
  }
  return best;
}

export function zoneTouches(prices: number[], vol: number, tol = 0.4): { level: number; count: number } | null {
  if (prices.length < 2) return null;
  let best: { level: number; count: number } | null = null;
  for (const level of prices) {
    const count = prices.filter((p) => Math.abs(p - level) <= vol * tol).length;
    if (!best || count > best.count) best = { level, count };
  }
  return best && best.count >= 2 ? best : null;
}

export function widthAt(upper: StructuralBoundary, lower: StructuralBoundary, index: number): number {
  return Math.abs(upper.at(index) - lower.at(index));
}

export function insideEnvelope(
  candle: { high: number; low: number },
  upper: StructuralBoundary,
  lower: StructuralBoundary,
  index: number,
  vol: number,
): boolean {
  return candle.high <= upper.at(index) + vol * 0.55 && candle.low >= lower.at(index) - vol * 0.55;
}
