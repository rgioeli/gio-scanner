import { BOUNCE_CLUSTER_ATR } from "./config";
import type { MaBounceZone, MaPeriod } from "./types";

const PERIODS: MaPeriod[] = [21, 50, 100, 200];

function periodStrength(period: MaPeriod): number {
  if (period === 200) return 1.15;
  if (period === 100) return 1;
  if (period === 50) return 0.9;
  return 0.75;
}

export function buildMaZones(input: {
  values: { ma21: number | null; ma50: number | null; ma100: number | null; ma200: number | null };
  atr: number;
  side: "support" | "resistance";
}): MaBounceZone[] {
  const atr = input.atr > 0 ? input.atr : 1;
  const points: { period: MaPeriod; value: number }[] = [];
  for (const period of PERIODS) {
    const key = `ma${period}` as keyof typeof input.values;
    const value = input.values[key];
    if (value == null || !Number.isFinite(value)) continue;
    points.push({ period, value });
  }
  if (!points.length) return [];

  points.sort((a, b) => a.value - b.value);

  // Greedy cluster by ATR distance
  const clusters: { period: MaPeriod; value: number }[][] = [];
  let current: { period: MaPeriod; value: number }[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!;
    const prev = current[current.length - 1]!;
    if (Math.abs(p.value - prev.value) / atr <= BOUNCE_CLUSTER_ATR) {
      current.push(p);
    } else {
      clusters.push(current);
      current = [p];
    }
  }
  clusters.push(current);

  return clusters.map((members) => {
    const lows = members.map((m) => m.value);
    const zoneLow = Math.min(...lows);
    const zoneHigh = Math.max(...lows);
    const center = (zoneLow + zoneHigh) / 2;
    const widthAtr = (zoneHigh - zoneLow) / atr;
    const periods = members.map((m) => m.period).sort((a, b) => a - b) as MaPeriod[];
    const strength =
      periods.reduce((s, p) => s + periodStrength(p), 0) * (1 + Math.max(0, periods.length - 1) * 0.35);
    const label =
      periods.length === 1 ? `MA${periods[0]}` : `MA${periods.join("/")}`;
    return {
      id: `${input.side}:${periods.join("-")}`,
      members: periods,
      label: `${label} ${input.side === "support" ? "support" : "resistance"}`,
      zoneLow,
      zoneHigh,
      center,
      widthAtr,
      strength,
      side: input.side,
    };
  });
}

export function pickPrimaryZone(zones: MaBounceZone[], price: number, direction: "long" | "short"): MaBounceZone | null {
  if (!zones.length) return null;
  const side = direction === "long" ? "support" : "resistance";
  const candidates = zones.filter((z) => z.side === side);
  if (!candidates.length) return null;

  // Prefer closest qualifying zone below (long) / above (short), weighted by strength
  let best: { zone: MaBounceZone; score: number } | null = null;
  for (const zone of candidates) {
    const dist =
      direction === "long"
        ? Math.max(0, price - zone.center)
        : Math.max(0, zone.center - price);
    // Prefer nearby + strong; allow slight penetration
    const penetrate =
      direction === "long" ? Math.max(0, zone.zoneHigh - price) : Math.max(0, price - zone.zoneLow);
    const proximityScore = 1 / (1 + dist + penetrate * 0.5);
    const score = proximityScore * (1 + zone.strength);
    if (!best || score > best.score) best = { zone, score };
  }
  return best?.zone ?? null;
}
