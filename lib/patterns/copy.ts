import type { DetectedPattern, PatternType, Pivot, ScoreBreakdown } from "./types";

const NAMES: Record<PatternType, string> = {
  bull_flag: "Bull Flag",
  bear_flag: "Bear Flag",
  bull_pennant: "Bull Pennant",
  bear_pennant: "Bear Pennant",
  ascending_triangle: "Ascending Triangle",
  descending_triangle: "Descending Triangle",
  symmetrical_triangle: "Symmetrical Triangle",
  rising_wedge: "Rising Wedge",
  falling_wedge: "Falling Wedge",
  double_top: "Double Top",
  double_bottom: "Double Bottom",
  head_and_shoulders: "Head and Shoulders",
  inverse_head_and_shoulders: "Inverse Head and Shoulders",
  breakout: "Breakout",
  breakdown: "Breakdown",
  breakout_retest: "Breakout + Retest",
  breakdown_retest: "Breakdown + Retest",
  gartley: "Gartley",
  cypher: "Cypher",
};

export function patternName(type: PatternType): string {
  return NAMES[type];
}

function impulseTag(pattern: DetectedPattern) {
  return pattern.type === "bull_flag" || pattern.type === "bear_flag" ? " with impulse" : "";
}

export function formationLabel(pattern: DetectedPattern): string {
  const name = `${patternName(pattern.type)}${impulseTag(pattern)}`;
  if (pattern.formation === "VALIDATED") {
    if (pattern.confirmation === "CONFIRMED") return `${name} · In play`;
    if (pattern.confirmation === "AWAITING_CONFIRMATION") return `${name} · Awaiting breakout`;
    if (pattern.confirmation === "APPROACHING") return `${name} · Approaching breakout`;
    return `${name} · Validated`;
  }
  if (pattern.formation === "INVALIDATED") return `${name} · Invalidated`;
  if (pattern.formation === "EXPIRED") return `${name} · Expired`;
  if (pattern.formation === "SUPERSEDED") return `${name} · Superseded`;
  return `PPAi · ${name} · Currently forming`;
}

export function weightedMatch(parts: ScoreBreakdown[]): number {
  if (!parts.length) return 0;
  const avg = parts.reduce((s, p) => s + p.score, 0) / parts.length;
  return Math.round(Math.min(100, Math.max(0, avg)));
}

export function emptyGeometry() {
  return { lines: [], zones: [] };
}

export function pivot(time: number, price: number, kind: Pivot["kind"], index: number, label?: string): Pivot {
  return { time, price, kind, index, label };
}

/** One or two characters that fit inside a chart pivot marker. */
export function shortPivotLabel(label?: string): string {
  if (!label) return "";
  const map: Record<string, string> = {
    impulse: "P",
    pole: "T",
    flag: "F",
    "flag-end": "E",
    level: "L",
    break: "B",
    "upper-left": "U1",
    "upper-right": "U2",
    "lower-left": "L1",
    "lower-right": "L2",
  };
  if (map[label]) return map[label];
  if (label.length <= 2) return label;
  return label.slice(0, 2).toUpperCase();
}
