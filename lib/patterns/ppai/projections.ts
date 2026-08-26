import type { DetectedPattern } from "@/lib/patterns/types";
import { patternFingerprint } from "./fingerprint";
import type { PpaiSetup } from "./types";

export function stabilizeGeometry(pattern: DetectedPattern, previous: PpaiSetup | null): { pattern: DetectedPattern; geometryRevision: number } {
  if (!previous || previous.fingerprint !== patternFingerprint(pattern)) {
    return { pattern, geometryRevision: (previous?.geometryRevision ?? 0) + 1 };
  }
  return { pattern, geometryRevision: previous.geometryRevision + 1 };
}
