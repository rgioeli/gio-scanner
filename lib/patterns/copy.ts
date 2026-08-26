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

export function formationConfidenceCopy(score: number): string {
  return `Formation Confidence ${Math.round(score)}%`;
}

export function formationConfidenceMeaning(): string {
  return "Current structural evidence score for this pattern interpretation. It is not a completion rate and not a win rate.";
}

export function formationLabel(pattern: DetectedPattern, lifecycle?: string, tradeState?: string): string {
  const name = patternName(pattern.type);
  if (tradeState === "STOPPED") return `${name} · Stopped`;
  if (tradeState === "TARGET_HIT" || lifecycle === "TARGET_HIT") return `${name} · Target hit`;
  if (tradeState === "STRUCTURALLY_INVALIDATED") return `${name} · Structurally invalidated`;
  if (tradeState === "WEAKENING") return `${name} · Weakening`;
  if (lifecycle === "IN_PLAY" || tradeState === "ACTIVE") return `${name} · IN PLAY`;
  if (pattern.confirmation === "CONFIRMED" && lifecycle !== "IN_PLAY") {
    if (pattern.type === "bull_flag" || pattern.type === "bear_flag" || pattern.type.includes("pennant")) {
      return `${name} · Confirmed`;
    }
    if (pattern.type.includes("triangle")) {
      return pattern.direction === "bearish" ? `${name} · Bearish Breakdown Confirmed` : `${name} · Bullish Breakout Confirmed`;
    }
    if (pattern.type === "double_top" || pattern.direction === "bearish") return `${name} · Breakdown Confirmed`;
    return `${name} · Breakout Confirmed`;
  }
  if (pattern.formation === "CANDIDATE" && pattern.confirmation !== "CONFIRMED") return `Possible ${name}`;
  if (pattern.confirmation === "APPROACHING" && pattern.type.includes("triangle")) {
    return `${name} · Testing Boundary`;
  }
  if (pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION") return `${name} · Forming`;
  if (pattern.formation === "VALIDATED") {
    if (pattern.type === "cypher") return pattern.confirmation === "CONFIRMED" ? `${name} · Confirmed` : `${name} · Validated`;
    if (pattern.type === "double_top" && pattern.confirmation === "AWAITING_CONFIRMATION") return `${name} · Awaiting Breakdown`;
    if (pattern.type === "double_bottom" && pattern.confirmation === "AWAITING_CONFIRMATION") return `${name} · Awaiting Breakout`;
    if (pattern.confirmation === "AWAITING_CONFIRMATION") {
      if (pattern.direction === "neutral") return `${name} · Awaiting Confirmation`;
      return pattern.direction === "bearish" ? `${name} · Awaiting Breakdown` : `${name} · Awaiting Breakout`;
    }
    if (pattern.confirmation === "APPROACHING") return `${name} · Approaching confirmation`;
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

export { emptyGeometry } from "./drawing";

export function pivot(time: number, price: number, kind: Pivot["kind"], index: number, label?: string): Pivot {
  return { time, price, kind, index, label };
}

/** One or two characters that fit inside a chart pivot marker. */
export function shortPivotLabel(label?: string): string {
  if (!label) return "";
  const map: Record<string, string> = {
    IMPULSE_START: "1",
    IMPULSE_END: "2",
    UPPER_1: "U1",
    UPPER_2: "U2",
    LOWER_1: "L1",
    LOWER_2: "L2",
    TOP_1: "T1",
    TOP_2: "T2",
    BOTTOM_1: "B1",
    BOTTOM_2: "B2",
    NECKLINE: "N",
    LEFT_SHOULDER: "LS",
    RIGHT_SHOULDER: "RS",
    HEAD: "H",
    TROUGH_1: "N1",
    TROUGH_2: "N2",
    PEAK_1: "P1",
    PEAK_2: "P2",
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
