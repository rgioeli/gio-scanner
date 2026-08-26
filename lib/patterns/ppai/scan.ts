import type { Candle, Timeframe } from "@/lib/types";
import type { DetectedPattern, PatternType } from "@/lib/patterns/types";
import { atr } from "@/lib/patterns/geometry";

export type PivotScale = "MICRO" | "NORMAL" | "MAJOR";

export const PIVOT_SCALE_SPEC: Record<PivotScale, { prominenceAtr: number; minBars: number; strength: number }> = {
  MICRO: { prominenceAtr: 0.75, minBars: 3, strength: 2 },
  NORMAL: { prominenceAtr: 1.25, minBars: 5, strength: 3 },
  MAJOR: { prominenceAtr: 2.0, minBars: 8, strength: 4 },
};

export const ALL_PIVOT_SCALES: PivotScale[] = ["MICRO", "NORMAL", "MAJOR"];

export function scanWindowsFor(_timeframe: Timeframe): number[] {
  return [24, 40, 64, 96, 144, 200];
}

export function contextAtr(fullClosed: Candle[]): number {
  const recent = atr(fullClosed.slice(-120), 14) || 1;
  const hist = atr(fullClosed.slice(-Math.min(fullClosed.length, 1500)), 28) || recent;
  return Math.max(recent * 0.85, (recent * 2 + hist) / 3);
}

export { isCurrent as currentnessOk } from "./window";

function geometryRank(pattern: DetectedPattern) {
  const readiness = pattern.geometry.geometryReadiness;
  if (readiness === "PROJECTABLE") return 4;
  if (readiness === "COMPLETE") return 3;
  if (readiness === "BOUNDARIES_READY") return 2;
  return 0;
}

function formationRank(pattern: DetectedPattern) {
  if (pattern.confirmation === "AWAITING_CONFIRMATION") return 3;
  if (pattern.confirmation === "CONFIRMED") return 2;
  if (pattern.formation === "VALIDATED" || pattern.formation === "FORMING") return 2;
  return 0;
}

function betterCandidate(a: DetectedPattern, b: DetectedPattern) {
  const geo = geometryRank(a) - geometryRank(b);
  if (geo) return geo > 0;
  const form = formationRank(a) - formationRank(b);
  if (form) return form > 0;
  if (a.quality !== b.quality) return a.quality > b.quality;
  return a.endTime > b.endTime;
}

export function clusterCandidates(items: DetectedPattern[]): DetectedPattern[] {
  const sorted = [...items].sort((a, b) => {
    if (betterCandidate(a, b)) return -1;
    if (betterCandidate(b, a)) return 1;
    return 0;
  });
  const kept: DetectedPattern[] = [];
  for (const item of sorted) {
    const dupIdx = kept.findIndex((k) => {
      if (k.type !== item.type) return false;
      const overlap = Math.min(k.endTime, item.endTime) - Math.max(k.startTime, item.startTime);
      const span = Math.max(k.endTime - k.startTime, item.endTime - item.startTime, 1);
      return overlap > span * 0.45;
    });
    if (dupIdx < 0) {
      kept.push(item);
      continue;
    }
    if (betterCandidate(item, kept[dupIdx]!)) kept[dupIdx] = item;
  }
  return kept;
}

export function windowFitsFamily(type: PatternType, windowBars: number): boolean {
  if (type.includes("flag")) return windowBars >= 24 && windowBars <= 200;
  if (type.includes("pennant")) return windowBars >= 24 && windowBars <= 216;
  if (type.includes("triangle") || type.includes("wedge")) return windowBars >= 40 && windowBars <= 320;
  if (type === "double_top" || type === "double_bottom") return windowBars >= 40 && windowBars <= 216;
  if (type.includes("head")) return windowBars >= 64 && windowBars <= 320;
  if (type.includes("break")) return windowBars >= 24 && windowBars <= 144;
  if (type === "gartley" || type === "cypher") return windowBars >= 40 && windowBars <= 216;
  return true;
}

export type DebugRow = {
  family: PatternType | string;
  status: "ELIGIBLE" | "REJECTED";
  reason: string;
  confidence?: number;
  scale?: PivotScale;
  window?: number;
  pivotAge?: number;
};

export function logDebug(rows: DebugRow[], winner: string) {
  if (process.env.PPAI_DEBUG !== "1") return;
  console.debug("[ppai-debug]");
  for (const row of rows.slice(0, 40)) {
    console.debug(
      row.family,
      row.status,
      row.reason,
      row.confidence ?? "",
      row.scale ?? "",
      row.window ?? "",
      row.pivotAge ?? "",
    );
  }
  console.debug("Winner:", winner);
}
