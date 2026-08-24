import type { DetectedPattern, PatternType } from "./types";

export function patternTheme(pattern: DetectedPattern): { stroke: string; fill: string; text: string } {
  const map: Record<PatternType, { stroke: string; fill: string; text: string }> = {
    bull_flag: { stroke: "#22c55e", fill: "rgba(34,197,94,0.18)", text: "#86efac" },
    bear_flag: { stroke: "#f43f5e", fill: "rgba(244,63,94,0.18)", text: "#fda4af" },
    bull_pennant: { stroke: "#4ade80", fill: "rgba(74,222,128,0.16)", text: "#bbf7d0" },
    bear_pennant: { stroke: "#fb7185", fill: "rgba(251,113,133,0.16)", text: "#fecdd3" },
    ascending_triangle: { stroke: "#38bdf8", fill: "rgba(56,189,248,0.16)", text: "#7dd3fc" },
    descending_triangle: { stroke: "#818cf8", fill: "rgba(129,140,248,0.16)", text: "#c7d2fe" },
    symmetrical_triangle: { stroke: "#67e8f9", fill: "rgba(103,232,249,0.14)", text: "#a5f3fc" },
    rising_wedge: { stroke: "#f97316", fill: "rgba(249,115,22,0.16)", text: "#fdba74" },
    falling_wedge: { stroke: "#eab308", fill: "rgba(234,179,8,0.18)", text: "#fde047" },
    double_top: { stroke: "#f43f5e", fill: "rgba(244,63,94,0.14)", text: "#fda4af" },
    double_bottom: { stroke: "#22c55e", fill: "rgba(34,197,94,0.14)", text: "#86efac" },
    head_and_shoulders: { stroke: "#f59e0b", fill: "rgba(245,158,11,0.14)", text: "#fcd34d" },
    inverse_head_and_shoulders: { stroke: "#14b8a6", fill: "rgba(20,184,166,0.14)", text: "#5eead4" },
    breakout: { stroke: "#4ade80", fill: "rgba(74,222,128,0.14)", text: "#bbf7d0" },
    breakdown: { stroke: "#fb7185", fill: "rgba(251,113,133,0.14)", text: "#fecdd3" },
    breakout_retest: { stroke: "#22c55e", fill: "rgba(34,197,94,0.16)", text: "#86efac" },
    breakdown_retest: { stroke: "#e11d48", fill: "rgba(225,29,72,0.16)", text: "#fda4af" },
    gartley: { stroke: "#a78bfa", fill: "rgba(167,139,250,0.18)", text: "#ddd6fe" },
    cypher: { stroke: "#c084fc", fill: "rgba(192,132,252,0.18)", text: "#e9d5ff" },
  };
  const theme = map[pattern.type];
  if (pattern.formation === "CANDIDATE" || pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION") {
    return { stroke: "#a78bfa", fill: "rgba(167,139,250,0.16)", text: "#ddd6fe" };
  }
  if (pattern.confirmation === "CONFIRMED") {
    return { stroke: "#4ade80", fill: "rgba(74,222,128,0.22)", text: "#bbf7d0" };
  }
  return theme;
}

export function chartLabel(pattern: DetectedPattern): string {
  const name = pattern.type.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
  if (pattern.formation === "CANDIDATE" || pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION") {
    return `${name} · Currently forming`;
  }
  if (pattern.confirmation === "AWAITING_CONFIRMATION" || pattern.confirmation === "APPROACHING") {
    return `${name} · Awaiting breakout`;
  }
  if (pattern.confirmation === "CONFIRMED") return `${name} · In play`;
  return name;
}
