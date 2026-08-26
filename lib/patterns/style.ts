import type { DetectedPattern } from "./types";

export function patternTheme(pattern: DetectedPattern): { stroke: string; fill: string; projectedFill: string; text: string } {
  return {
    stroke: "#8b7cf7",
    fill: "rgba(139,124,247,0.10)",
    projectedFill: "rgba(167,139,250,0.06)",
    text: "#c4b5fd",
  };
}

export function chartLabel(pattern: DetectedPattern): string {
  const name = pattern.type.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
  if (pattern.confirmation === "CONFIRMED") {
    if (pattern.type.includes("triangle")) {
      return pattern.direction === "bearish" ? `${name} · Bearish Breakdown Confirmed` : `${name} · Bullish Breakout Confirmed`;
    }
    return `${name} · Confirmed`;
  }
  if (pattern.formation === "CANDIDATE") return `Possible ${name}`;
  if (pattern.confirmation === "APPROACHING") return `${name} · Testing Boundary`;
    if (pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION") return `${name} · Forming`;
  if (pattern.confirmation === "AWAITING_CONFIRMATION") {
    if (pattern.direction === "neutral") return `${name} · Awaiting Confirmation`;
    return pattern.direction === "bearish" ? `${name} · Awaiting Breakdown` : `${name} · Awaiting Breakout`;
  }
  return name;
}
