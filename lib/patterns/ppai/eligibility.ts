import type { DetectedPattern } from "@/lib/patterns/types";
import type { MarketStructure } from "./types";
import { familyFitsStructure } from "./structure";
import { compressionGeometry } from "@/lib/patterns/detectors/triangles";
import { rewardRisk } from "@/lib/patterns/trade";

export function hardEligible(pattern: DetectedPattern, structure: MarketStructure): { ok: boolean; reason: string } {
  const formedDouble = (pattern.type === "double_top" || pattern.type === "double_bottom") && pattern.formation === "VALIDATED";
  if (!formedDouble && !familyFitsStructure(pattern.type, structure)) {
    return { ok: false, reason: "Market structure does not support this pattern family." };
  }
  if (pattern.quality < 55) {
    return { ok: false, reason: "Failed hard quality floor." };
  }
  if (pattern.pivots.length < 2) return { ok: false, reason: "Not enough structural pivots." };
  if (pattern.pivots.length < 3 && !pattern.type.includes("flag") && !pattern.type.includes("pennant")) {
    return { ok: false, reason: "Not enough structural pivots." };
  }

  if (pattern.type === "rising_wedge" || pattern.type === "falling_wedge" || pattern.type.includes("triangle")) {
    const geo = compressionGeometry(pattern);
    if (!geo) return { ok: false, reason: "Missing owned boundary anchors." };
    if (pattern.type === "rising_wedge" && !(geo.upperSlope > 0 && geo.lowerSlope > 0 && geo.lowerSlope > geo.upperSlope && geo.converging)) {
      return { ok: false, reason: "Rising wedge requires two rising converging boundaries." };
    }
    if (pattern.type === "falling_wedge" && !(geo.upperSlope < 0 && geo.lowerSlope < 0 && geo.upperSlope < geo.lowerSlope && geo.converging)) {
      return { ok: false, reason: "Falling wedge requires two falling converging boundaries." };
    }
    if ((pattern.type === "rising_wedge" || pattern.type === "falling_wedge") && pattern.breakdown.some((b) => b.name === "Eligibility" && b.note !== "PASS")) {
      return { ok: false, reason: pattern.breakdown.find((b) => b.name === "Eligibility")?.note ?? "Wedge eligibility failed." };
    }
    if (pattern.type === "descending_triangle" && !(geo.upperSlope < 0 && Math.abs(geo.lowerSlope) <= Math.abs(geo.upperSlope) && geo.converging)) {
      return { ok: false, reason: "Descending triangle needs falling resistance and flatter support." };
    }
    if (pattern.type === "ascending_triangle" && !(geo.lowerSlope > 0 && Math.abs(geo.upperSlope) <= geo.lowerSlope && geo.converging)) {
      return { ok: false, reason: "Ascending triangle needs rising support and flatter resistance." };
    }
    if (pattern.type === "symmetrical_triangle" && !(geo.upperSlope < 0 && geo.lowerSlope > 0 && geo.converging)) {
      return { ok: false, reason: "Symmetrical triangle needs falling resistance and rising support." };
    }
  }

  if (pattern.type === "bull_flag" || pattern.type === "bear_flag") {
    const impulse = pattern.breakdown.find((b) => /impulse/i.test(b.name));
    if (impulse && impulse.score < 50) return { ok: false, reason: "Impulse origin is not structurally valid." };
  }
  if ((pattern.type === "gartley" || pattern.type === "cypher") && pattern.harmonicMath && !pattern.harmonicMath.geometryValid) {
    return { ok: false, reason: "Harmonic geometry failed hard ratio checks." };
  }
  if (pattern.type === "double_top" || pattern.type === "double_bottom") {
    if (pattern.quality < 60) return { ok: false, reason: "Double pattern failed hard reversal quality floor." };
    const neck = pattern.breakdown.find((b) => /neckline/i.test(b.name));
    if (neck && neck.score < 40) return { ok: false, reason: "Neckline is not structurally significant." };
  }
  return { ok: true, reason: "Eligible" };
}

export function preTradeViable(pattern: DetectedPattern): { ok: boolean; reason: string; rr: number | null } {
  if (pattern.direction === "neutral") return { ok: false, reason: "Breakout direction is still pending.", rr: null };
  const rr = rewardRisk(pattern, pattern.confirmationPrice ?? pattern.pivots.at(-1)?.price ?? 0);
  if (rr == null) return { ok: false, reason: "No projected structural R:R.", rr: null };
  if (rr < 0.9) return { ok: false, reason: `Projected R:R ${rr.toFixed(1)} is not a useful setup.`, rr };
  return { ok: true, reason: "Projected setup is plausible.", rr };
}