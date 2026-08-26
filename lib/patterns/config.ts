import type { PatternConfig, PatternCategory } from "./types";
import type { Timeframe } from "@/lib/types";

export const patternConfig: PatternConfig = {
  minQuality: 62,
  minCandidateQuality: 55,
  primarySwitchMargin: 14,
  flagRetraceMin: 0.15,
  flagRetraceMax: 0.65,
  pivotStrength: 3,
  maxFlagBars: 48,
  expireBars: 80,
  fibProfile: "STANDARD",
  cypherProfile: "CYPHER_STANDARD",
  clusterTimeOverlap: 0.45,
  clusterPriceOverlap: 0.4,
  minAnchorSeparationBars: 2,
  gartley: {
    abXa: [0.55, 0.68],
    bcAb: [0.382, 0.886],
    cdBc: [1.272, 1.618],
    adXa: [0.74, 0.83],
    abCd: [0.72, 1.28],
    tolerance: 0.035,
  },
  cypher: {
    abXa: [0.382, 0.618],
    bcXa: [1.13, 1.414],
    cdXc: [0.75, 0.82],
    tolerance: 0.035,
  },
};

/** Rising/Falling Wedge structural gates (price-space, ATR-normalized). */
export const geometryAuditRules = {
  wickTolAtr: 0.45,
  closeTolAtr: 0.22,
  maxCloseViolations: 2,
  maxMajorViolations: 2,
  minContainmentChannel: 0.74,
  minContainmentTriangle: 0.7,
  minContainmentWedge: 0.72,
  minContraction: 0.92,
  maxTouchGapFrac: 0.62,
  channelVsWedgeSlopeAtr: 0.018,
};

export const wedgeRules = {
  minPivots: 4,
  minConvergenceAtr: 0.42,
  maxUntouchedFrac: 0.45,
  touchTolAtr: 0.38,
  maxCloseViolations: 2,
  maxExpandMid: 1.08,
  minWidthShrink: 0.88,
  fourTouchQualityCap: 62,
  minContractingSegments: 3,
};

export type CypherProfileId = "CYPHER_STANDARD" | "CYPHER_STRICT_1272";

export const CYPHER_PROFILES: Record<
  CypherProfileId,
  {
    id: CypherProfileId;
    label: string;
    bXa: [number, number];
    cXa: [number, number];
    dTargetRatio: number;
    dTolerancePct: number;
  }
> = {
  CYPHER_STANDARD: {
    id: "CYPHER_STANDARD",
    label: "Standard 1.13–1.414",
    bXa: [0.382, 0.618],
    cXa: [1.13, 1.414],
    dTargetRatio: 0.786,
    dTolerancePct: 0.05,
  },
  CYPHER_STRICT_1272: {
    id: "CYPHER_STRICT_1272",
    label: "Strict 1.272–1.414",
    bXa: [0.382, 0.618],
    cXa: [1.272, 1.414],
    dTargetRatio: 0.786,
    dTolerancePct: 0.05,
  },
};

export const DEFAULT_CYPHER_PROFILE: CypherProfileId = "CYPHER_STANDARD";

export const FIB_TOLERANCE = {
  STRICT: 0.018,
  STANDARD: 0.035,
} as const;

export function activeTolerance(profile: "STRICT" | "STANDARD" = patternConfig.fibProfile): number {
  return FIB_TOLERANCE[profile];
}

export const analysisWeights = {
  weakCandidate: 0,
  strongPpai: 0.25,
  nearCompletion: 0.5,
  validated: 1,
  confirmed: 1.25,
};

export const HORIZON_BY_TF: Record<
  Timeframe,
  { harmonicMin: number; harmonicMax: number; harmonicXaFactor: number; recency: number; defaultExpire: number }
> = {
  "1m": { harmonicMin: 10, harmonicMax: 48, harmonicXaFactor: 1.0, recency: 18, defaultExpire: 36 },
  "5m": { harmonicMin: 12, harmonicMax: 56, harmonicXaFactor: 1.0, recency: 22, defaultExpire: 40 },
  "15m": { harmonicMin: 14, harmonicMax: 64, harmonicXaFactor: 0.9, recency: 26, defaultExpire: 48 },
  "30m": { harmonicMin: 14, harmonicMax: 68, harmonicXaFactor: 0.9, recency: 26, defaultExpire: 52 },
  "1h": { harmonicMin: 16, harmonicMax: 80, harmonicXaFactor: 0.85, recency: 30, defaultExpire: 56 },
  "4h": { harmonicMin: 12, harmonicMax: 56, harmonicXaFactor: 0.8, recency: 22, defaultExpire: 40 },
  "1d": { harmonicMin: 8, harmonicMax: 40, harmonicXaFactor: 0.75, recency: 14, defaultExpire: 28 },
};

export function completionHorizonBars(
  timeframe: Timeframe,
  category: PatternCategory,
  structureBars: number,
): number {
  const spec = HORIZON_BY_TF[timeframe];
  if (category === "harmonic") {
    const raw = Math.round(Math.max(1, structureBars) * spec.harmonicXaFactor);
    return Math.min(spec.harmonicMax, Math.max(spec.harmonicMin, raw));
  }
  return Math.min(spec.defaultExpire * 2, Math.max(Math.round(spec.defaultExpire * 0.5), Math.round(structureBars * 0.8) || spec.defaultExpire));
}

export function ppaiRecencyBars(timeframe: Timeframe, category: PatternCategory): number {
  const spec = HORIZON_BY_TF[timeframe];
  if (category === "harmonic") return spec.recency;
  return Math.max(10, Math.round(spec.recency * 0.85));
}

export const mtfAuthority = {
  "1d": 1.15,
  "4h": 1.2,
  "1h": 1.0,
  "30m": 0.55,
  "15m": 0.45,
  "5m": 0.25,
  "1m": 0.12,
};
