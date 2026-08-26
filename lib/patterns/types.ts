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
  source?: "HIGH" | "LOW" | "CLOSE" | "OPEN" | "BODY_HIGH" | "BODY_LOW" | "MIDPOINT";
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
  slopePricePerBar?: number;
  slopeAtrPerBar?: number;
  startIndex?: number;
  endIndex?: number;
}

export interface GeometryCaption {
  time: number;
  price: number;
  text: string;
}

export type GeometryReadiness = "PARTIAL" | "BOUNDARIES_READY" | "COMPLETE" | "PROJECTABLE";
export type AnchorSource = NonNullable<Pivot["source"]>;

export interface GeometryAnchor {
  id: string;
  candleIndex: number;
  timestamp: number;
  exactPrice: number;
  source: AnchorSource;
  role: string;
}

export interface GeometryPoint {
  candleIndex: number;
  timestamp: number;
  price: number;
}

export interface GeometryLevel {
  role: "confirmation" | "invalidation" | "target";
  price: number;
  method: string;
  startIndex: number;
  endIndex: number;
  startTime: number;
  endTime: number;
}

export interface PatternGeometry {
  drawingComplete: boolean;
  patternId?: string;
  patternType?: PatternType;
  symbol?: string;
  timeframe?: Timeframe;
  patternStartIndex?: number;
  latestObservedIndex?: number;
  projectionEndIndex?: number;
  apexIndex?: number;
  apexTime?: number;
  apexPrice?: number;
  correctionStartIndex?: number;
  actualGeometryStartIndex?: number;
  actualGeometryEndIndex?: number;
  projectionStartIndex?: number;
  impulseStartIndex?: number;
  impulseEndIndex?: number;
  geometryReadiness?: GeometryReadiness;
  containmentRatio?: number;
  boundaryViolationCount?: number;
  anchors: GeometryAnchor[];
  lines: GeometryLine[];
  actualLines?: GeometryLine[];
  projectedLines?: GeometryLine[];
  actualFillPolygon: GeometryPoint[];
  projectedFillPolygon: GeometryPoint[];
  zones: {
    low: number;
    high: number;
    fromTime: number;
    toTime: number;
    fromIndex?: number;
    toIndex?: number;
    role: "prz" | "target" | "body" | "resistance" | "support";
    style: "solid" | "dashed";
  }[];
  captions?: GeometryCaption[];
  confirmationGeometry?: GeometryLevel;
  invalidationGeometry?: GeometryLevel;
  targetGeometry?: GeometryLevel;
}

export interface GeometryAudit {
  valid: boolean;
  ownershipScore: number;
  containmentScore: number;
  alternationScore: number;
  touchScore: number;
  violationScore: number;
  contractionScore: number;
  currentnessScore: number;
  geometryExplanationScore: number;
  closeViolationCount: number;
  wickViolationCount: number;
  insideEnvelopeRatio: number;
  failures: string[];
  penalties: string[];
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
  patternStartIndex?: number;
  patternStartTime?: number;
  lastObservedPatternIndex?: number;
  lastObservedPatternTime?: number;
  correctionStartIndex?: number;
  projectionEndIndex?: number;
  projectionEndTime?: number;
  targetMethodology?: string;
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
  geometryAudit?: GeometryAudit;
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
  deviation?: number | null;
}

export interface HarmonicMath {
  family: "gartley" | "cypher";
  profile: "STRICT" | "STANDARD" | "CYPHER_STANDARD" | "CYPHER_STRICT_1272";
  cypherProfileUsed?: "CYPHER_STANDARD" | "CYPHER_STRICT_1272";
  tolerance: number;
  geometryValid: boolean;
  pivotQuality: number;
  przQuality: number;
  checks: HarmonicCheck[];
  xaMagnitude?: number;
  projectedD?: number | null;
  actualDRatio?: number | null;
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
  cypherProfile?: "CYPHER_STANDARD" | "CYPHER_STRICT_1272";
  clusterTimeOverlap: number;
  clusterPriceOverlap: number;
  minAnchorSeparationBars: number;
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
  contextAtr?: number;
  windowBars?: number;
  pivotScale?: "MICRO" | "NORMAL" | "MAJOR";
}

export interface FindPatternsInput {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  previous?: DetectedPattern[];
  previousPrimaryId?: string | null;
  includeDisabledFamilies?: boolean;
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
