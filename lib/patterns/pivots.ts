import { atr, findPivots } from "./geometry";
import type { Candle } from "@/lib/types";
import type { Pivot } from "./types";
import { PIVOT_SCALE_SPEC, type PivotScale } from "@/lib/patterns/ppai/scan";

export interface SignificantPivot extends Pivot {
  prominenceAtr: number;
  swingMagnitudeAtr: number;
  barsFromPreviousPivot: number;
  barsSincePriorPivot: number;
  scale: PivotScale;
  structuralSignificance: number;
}

function prominence(closed: Candle[], p: Pivot, vol: number): number {
  const slice = closed.slice(Math.max(0, p.index - 4), Math.min(closed.length, p.index + 5));
  if (!slice.length) return 0;
  const local =
    p.kind === "high"
      ? p.price - Math.min(...slice.map((c) => c.low))
      : Math.max(...slice.map((c) => c.high)) - p.price;
  return local / vol;
}

export function annotate(closed: Candle[], pivots: Pivot[], vol: number, scale: PivotScale = "NORMAL"): SignificantPivot[] {
  return pivots.map((p, i) => {
    const prior = pivots[i - 1];
    const prominenceAtr = prominence(closed, p, vol);
    const swingMagnitudeAtr = prior ? Math.abs(p.price - prior.price) / vol : prominenceAtr;
    const barsFromPreviousPivot = prior ? p.index - prior.index : p.index;
    return {
      ...p,
      prominenceAtr,
      swingMagnitudeAtr,
      barsFromPreviousPivot,
      barsSincePriorPivot: barsFromPreviousPivot,
      scale,
      structuralSignificance: Math.min(100, Math.round(prominenceAtr * 40 + swingMagnitudeAtr * 25)),
    };
  });
}

export function pivotsForScale(closed: Candle[], scale: PivotScale, vol: number): SignificantPivot[] {
  const spec = PIVOT_SCALE_SPEC[scale];
  const raw = findPivots(closed, spec.strength);
  const out: Pivot[] = [];
  for (const p of raw) {
    if (prominence(closed, p, vol) < spec.prominenceAtr * 0.72) continue;
    const prev = out[out.length - 1];
    if (prev && p.index - prev.index < spec.minBars) {
      const moreExtreme = p.kind === prev.kind && (p.kind === "high" ? p.price > prev.price : p.price < prev.price);
      if (moreExtreme) out[out.length - 1] = p;
      continue;
    }
    if (prev && p.kind !== prev.kind && Math.abs(p.price - prev.price) < vol * spec.prominenceAtr * 0.35) continue;
    if (prev && p.kind === prev.kind) {
      const moreExtreme = p.kind === "high" ? p.price > prev.price : p.price < prev.price;
      if (p.index - prev.index < spec.minBars * 2) {
        if (moreExtreme) out[out.length - 1] = p;
        continue;
      }
    }
    out.push(p);
  }
  return annotate(closed, out, vol, scale);
}

export function mergePivotLayers(layers: SignificantPivot[][]): SignificantPivot[] {
  const byKey = new Map<string, SignificantPivot>();
  for (const layer of layers) {
    for (const p of layer) {
      const key = `${p.kind}:${p.index}`;
      const prior = byKey.get(key);
      if (!prior || p.structuralSignificance > prior.structuralSignificance) byKey.set(key, p);
    }
  }
  const merged = [...byKey.values()].sort((a, b) => a.index - b.index);
  const compact: SignificantPivot[] = [];
  for (const p of merged) {
    const prev = compact[compact.length - 1];
    if (prev && p.kind === prev.kind && p.index - prev.index <= 2) {
      if (p.kind === "high" ? p.price >= prev.price : p.price <= prev.price) compact[compact.length - 1] = p;
      continue;
    }
    compact.push(p);
  }
  return compact;
}

export function significantPivots(closed: Candle[], strength = 3): SignificantPivot[] {
  const vol = atr(closed) || 1;
  return pivotsForScale(closed, strength >= 4 ? "MAJOR" : strength <= 2 ? "MICRO" : "NORMAL", vol);
}

export function rawPivots(closed: Candle[], strength = 3): Pivot[] {
  return findPivots(closed, strength);
}
