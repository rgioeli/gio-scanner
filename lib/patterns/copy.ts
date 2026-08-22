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

export function formationLabel(pattern: DetectedPattern): string {
  if (pattern.formation === "VALIDATED") {
    if (pattern.confirmation === "CONFIRMED") return `${patternName(pattern.type)} · Breakout Confirmed`;
    if (pattern.confirmation === "AWAITING_CONFIRMATION") return `${patternName(pattern.type)} · Validated · Awaiting Breakout`;
    return `${patternName(pattern.type)} · Validated`;
  }
  if (pattern.formation === "INVALIDATED") return `${patternName(pattern.type)} · Invalidated`;
  if (pattern.formation === "EXPIRED") return `${patternName(pattern.type)} · Expired`;
  if (pattern.formation === "SUPERSEDED") return `${patternName(pattern.type)} · Superseded`;
  const stage =
    pattern.formation === "NEAR_COMPLETION" ? "Near Completion" :
    pattern.formation === "FORMING" ? "Forming" :
    "Candidate";
  return `PPAi · ${patternName(pattern.type)} ${stage}`;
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
