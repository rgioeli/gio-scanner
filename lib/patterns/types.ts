import type { Candle, Timeframe } from "@/lib/types";

export type PatternType =
  | "bull_flag"
  | "bear_flag"
  | "bull_pennant"
  | "bear_pennant"
  | "ascending_triangle"
  | "descending_triangle"
  | "symmetrical_triangle"
  | "rising_wedge"
  | "falling_wedge"
  | "double_top"
  | "double_bottom"
  | "head_and_shoulders"
  | "inverse_head_and_shoulders"
  | "breakout"
  | "breakdown"
  | "breakout_retest"
  | "breakdown_retest"
  | "gartley"
  | "cypher";

export type PatternCategory = "continuation" | "reversal" | "harmonic" | "structural";
export type PatternDirection = "bullish" | "bearish" | "neutral";
export type FormationState =
  | "NONE"
  | "CANDIDATE"
  | "FORMING"
  | "NEAR_COMPLETION"
  | "VALIDATED"
  | "INVALIDATED"
  | "EXPIRED"
  | "SUPERSEDED";
export type ConfirmationState = "NONE" | "APPROACHING" | "AWAITING_CONFIRMATION" | "CONFIRMED" | "FAILED";

export interface Pivot {
  time: number;
  price: number;
  kind: "high" | "low";
  index: number;
  label?: string;
}

export interface ScoreBreakdown {
  name: string;
  score: number;
  note: string;
}

export type GeometryTone = "structure" | "projection" | "target" | "invalidation" | "breakout";

export interface GeometryLine {
  from: Pivot;
  to: Pivot;
  style: "solid" | "dashed";
  role: "structure" | "projection" | "confirmation" | "invalidation" | "target";
  tag?: string;
  tone?: GeometryTone;
  arrow?: boolean;
}

export interface GeometryCaption {
  time: number;
  price: number;
  text: string;
}

export interface PatternGeometry {
  lines: GeometryLine[];
  zones: { low: number; high: number; fromTime: number; toTime: number; role: "prz" | "target" | "body"; style: "solid" | "dashed" }[];
  captions?: GeometryCaption[];
}

export interface DetectedPattern {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  type: PatternType;
  category: PatternCategory;
  direction: PatternDirection;
  formation: FormationState;
  confirmation: ConfirmationState;
  quality: number;
  formationProgress: number;
  startTime: number;
  endTime: number;
  pivots: Pivot[];
  confirmationPrice: number | null;
  breakoutPrice: number | null;
  invalidationPrice: number | null;
  patternTarget: number | null;
  patternTargetLow: number | null;
  patternTargetHigh: number | null;
  nearbyResistance: number | null;
  nearbySupport: number | null;
  przLow: number | null;
  przHigh: number | null;
  potentialEntryLow: number | null;
  potentialEntryHigh: number | null;
  explanation: string;
  whyDetected: string[];
  whatNeedsToHappen: string;
  whatWouldInvalidate: string[];
  confirmationRequirement: string;
  breakdown: ScoreBreakdown[];
  geometry: PatternGeometry;
  stage: number;
  stageCount: number;
  detectedAt: number;
  events: PatternEvent[];
  deathAt?: number;
  deathReason?: string;
  lifecycle?: LifecycleTrace;
  harmonicMath?: HarmonicMath;
  displayRelevance?: number;
}

export interface HarmonicCheck {
  name: string;
  value: number | null;
  expected: string;
  pass: boolean;
  note: string;
}

export interface HarmonicMath {
  family: "gartley" | "cypher";
  profile: "STRICT" | "STANDARD";
  tolerance: number;
  geometryValid: boolean;
  pivotQuality: number;
  przQuality: number;
  checks: HarmonicCheck[];
  prz: { xa786: number | null; bcProjection: [number, number] | null; abEqualsCd: number | null; low: number; high: number };
}

export interface LifecycleTrace {
  patternId: string;
  x?: { index: number; time: number; price: number };
  a?: { index: number; time: number; price: number };
  b?: { index: number; time: number; price: number };
  c?: { index: number; time: number; price: number };
  projectedD: { low: number | null; high: number | null };
  viewportEndIndex: number;
  barsSinceLatestPivot: number;
  formation: FormationState;
  expirationThreshold: number;
  recencyThreshold: number;
  stillActiveReason: string;
}

export interface PatternEvent {
  at: number;
  formation: FormationState;
  confirmation: ConfirmationState;
  note: string;
}

export interface PatternConfig {
  minQuality: number;
  minCandidateQuality: number;
  primarySwitchMargin: number;
  flagRetraceMin: number;
  flagRetraceMax: number;
  pivotStrength: number;
  maxFlagBars: number;
  expireBars: number;
  fibProfile: "STRICT" | "STANDARD";
  clusterTimeOverlap: number;
  clusterPriceOverlap: number;
  gartley: HarmonicRatios;
  cypher: HarmonicRatios;
}

export interface HarmonicRatios {
  abXa: [number, number];
  bcAb?: [number, number];
  bcXa?: [number, number];
  cdBc?: [number, number];
  adXa?: [number, number];
  cdXc?: [number, number];
  abCd?: [number, number];
  tolerance: number;
}

export interface DetectorContext {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  closed: Candle[];
  forming: Candle | null;
  pivots: Pivot[];
  atr: number;
  config: PatternConfig;
}

export interface FindPatternsInput {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  previous?: DetectedPattern[];
  previousPrimaryId?: string | null;
  debugLifecycle?: boolean;
  viewFrom?: number;
  viewTo?: number;
  lastPrice?: number;
}

export interface FindPatternsResult {
  patterns: DetectedPattern[];
  primary: DetectedPattern | null;
  activeCandidates: DetectedPattern[];
  validatedPatterns: DetectedPattern[];
  historicalCompletedPatterns: DetectedPattern[];
  deadCandidates: DetectedPattern[];
}
