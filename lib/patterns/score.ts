import type { DetectedPattern } from "./types";

/** Prefer the live setup still forming in the viewport over a finished historical print. */
export function liveScore(item: DetectedPattern): number {
  const forming =
    item.formation === "NEAR_COMPLETION" ? 340 :
    item.formation === "FORMING" ? 280 :
    item.formation === "CANDIDATE" ? 200 :
    item.formation === "VALIDATED" && item.confirmation !== "CONFIRMED" ? 160 :
    item.formation === "VALIDATED" ? 70 : 0;
  const confirm =
    item.confirmation === "AWAITING_CONFIRMATION" ? 50 :
    item.confirmation === "APPROACHING" ? 36 :
    item.confirmation === "CONFIRMED" ? 12 : 0;
  const classic =
    item.type === "bull_flag" || item.type === "bear_flag" || item.type === "bull_pennant" || item.type === "bear_pennant"
      ? item.formation === "VALIDATED" ? 250 : 120
    : item.category === "continuation" ? 36
    : item.type === "breakout_retest" || item.type === "breakdown_retest" || item.type === "breakout" || item.type === "breakdown" ? -40
    : 0;
  return forming + confirm + item.quality + item.formationProgress * 0.35 + classic;
}
