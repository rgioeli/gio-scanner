import type { Candle, Timeframe } from "@/lib/types";
import type { DetectedPattern, PatternGeometry, PatternType } from "@/lib/patterns/types";

export type MarketStructure =
  | "IMPULSIVE_UP"
  | "IMPULSIVE_DOWN"
  | "TRENDING_UP"
  | "TRENDING_DOWN"
  | "CONSOLIDATING"
  | "COMPRESSION"
  | "RANGING"
  | "TRANSITION"
  | "CHAOTIC";

export type PpaiLifecycle =
  | "SCANNING"
  | "CANDIDATE"
  | "FORMING"
  | "VALIDATED"
  | "AWAITING_CONFIRMATION"
  | "IN_PLAY"
  | "TARGET_HIT"
  | "INVALIDATED"
  | "EXPIRED"
  | "SUPERSEDED";

export type TradeQuality = "STRONG" | "GOOD" | "MARGINAL" | "POOR" | "NO_TRADE";
export type ConfidenceTrend = "up" | "down" | "flat";

export type TradeState =
  | "NO_TRADE"
  | "WAITING_ENTRY"
  | "ACTIVE"
  | "WEAKENING"
  | "STRUCTURALLY_INVALIDATED"
  | "STOPPED"
  | "TARGET_HIT"
  | "EXPIRED"
  | "SUPERSEDED"
  | "AMBIGUOUS_INTRABAR";

export type TradeHealth = "HEALTHY" | "WEAKENING" | "FAILED_BREAKOUT" | "FAILED_BREAKDOWN" | "STRUCTURALLY_INVALIDATED";

export type TradeEventType =
  | "PATTERN_DETECTED"
  | "PATTERN_VALIDATED"
  | "CONFIRMATION"
  | "TRADE_ACTIVATED"
  | "TRADE_WEAKENING"
  | "STRUCTURAL_INVALIDATION"
  | "STOP_HIT"
  | "TARGET_HIT"
  | "EXPIRED"
  | "SUPERSEDED"
  | "AMBIGUOUS_INTRABAR";

export interface TradeEvent {
  type: TradeEventType;
  timestamp: number;
  candleIndex: number;
  price: number;
  reason: string;
}

export interface FrozenTrade {
  direction: "LONG" | "SHORT";
  entry: number;
  stop: number;
  target: number;
  rr: number | null;
  invalidation: number | null;
  confirmedAt: number;
  confirmationCandleIndex?: number;
  confirmationPrice?: number;
  confirmationBoundaryPrice?: number;
  structuralInvalidation?: number | null;
  geometry: PatternGeometry;
  formationConfidence: number;
  tradeState?: TradeState;
  tradeHealth?: TradeHealth;
  events?: TradeEvent[];
  ambiguousIntrabar?: boolean;
}

export interface PpaiSetup {
  key: string;
  symbol: string;
  timeframe: Timeframe;
  patternId: string;
  fingerprint: string;
  pattern: DetectedPattern;
  lifecycle: PpaiLifecycle;
  formationConfidence: number;
  closedConfidence: number;
  liveConfidence: number;
  confidenceHistory: number[];
  confidenceTrend: ConfidenceTrend;
  currentSetupScore: number;
  tradeQuality: TradeQuality;
  tradeReason: string;
  why: string[];
  weaknesses: string[];
  expected: string[];
  observed: string[];
  structure: MarketStructure;
  visible: boolean;
  frozen: FrozenTrade | null;
  hideStreak: number;
  geometryRevision: number;
  tradeState?: TradeState;
  nextStep?: string;
}

export interface PpaiResult {
  setup: PpaiSetup | null;
  scanningMessage: string;
  candidateCount: number;
  generation: number;
}

export interface PpaiEvaluateInput {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  generation?: number;
  previous?: PpaiSetup | null;
  resolvedFingerprints?: Set<string>;
  allowLiveEvidence?: boolean;
}

export interface PredictionRecord {
  id: string;
  fingerprint: string;
  symbol: string;
  timeframe: Timeframe;
  patternType: PatternType;
  firstDisplayedAt: number;
  confidenceAtDisplay: number;
  confidenceHistory: { at: number; value: number }[];
  lifecycle: PpaiLifecycle;
  resolved: boolean;
  resolveReason?: PpaiLifecycle;
  outcome?: { mfe: number | null; mae: number | null; resolvedAt: number };
}

export interface PredictionRepository {
  createPrediction(record: PredictionRecord): Promise<void>;
  appendConfidenceSnapshot(id: string, at: number, value: number): Promise<void>;
  appendLifecycleTransition(id: string, lifecycle: PpaiLifecycle, at: number): Promise<void>;
  resolvePrediction(id: string, reason: PpaiLifecycle, at: number, metrics?: PredictionRecord["outcome"]): Promise<void>;
  isResolvedFingerprint(symbol: string, timeframe: Timeframe, fingerprint: string): Promise<boolean>;
  list(symbol?: string, timeframe?: Timeframe): Promise<PredictionRecord[]>;
}
