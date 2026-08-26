import { structureId } from "@/lib/patterns/identity";
import type { DetectedPattern } from "@/lib/patterns/types";

export function patternFingerprint(pattern: DetectedPattern): string {
  const anchors = pattern.pivots.filter((p) => p.label !== "Z1" && p.label !== "Z2" && p.label !== "Z3" && p.label !== "Z4");
  return `${pattern.symbol}:${pattern.timeframe}:${structureId(pattern.type, anchors.length ? anchors : pattern.pivots)}`;
}
