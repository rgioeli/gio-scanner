import type { DetectedPattern, PatternType, Pivot } from "./types";

export function structureId(type: PatternType, anchors: Pivot[]): string {
  const key = anchors.slice(0, 4).map((p) => `${p.kind[0]}${p.time}`).join("_");
  return `${type}:${key}`;
}

export function sameStructure(a: DetectedPattern, b: DetectedPattern): boolean {
  return a.id === b.id;
}

export function carryIdentity(previous: DetectedPattern[] | undefined, next: DetectedPattern): DetectedPattern {
  const prior = previous?.find((item) => item.id === next.id);
  if (!prior) {
    return {
      ...next,
      detectedAt: next.detectedAt || next.startTime,
      events: [{ at: next.endTime, formation: next.formation, confirmation: next.confirmation, note: "detected" }],
    };
  }
  const events = [...prior.events];
  if (prior.formation !== next.formation || prior.confirmation !== next.confirmation) {
    events.push({
      at: next.endTime,
      formation: next.formation,
      confirmation: next.confirmation,
      note: `${prior.formation}/${prior.confirmation} → ${next.formation}/${next.confirmation}`,
    });
  }
  return { ...next, detectedAt: prior.detectedAt, events };
}
