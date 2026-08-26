import type { Timeframe } from "@/lib/types";
import type { MaHistoryReadiness, RecencyBand } from "./config";

export type MaType = "SMA" | "EMA";

export type MaRelationship = "ABOVE" | "BELOW" | "EQUAL";
export type CrossDirection = "BULLISH" | "BEARISH" | "NONE";
export type CrossStatus = "CONFIRMED" | "POTENTIAL" | "NONE";

/** Overall MA structure state — single source of truth for every UI surface. */
export type MaStrategyState =
  | "PERFECT_BULLISH_STACK"
  | "PERFECT_BEARISH_STACK"
  | "BEARISH_SHIFT"
  | "BULLISH_SHIFT"
  | "BULLISH_RECOVERY"
  | "BEARISH_RECOVERY"
  | "BULLISH_200_ALIGNMENT"
  | "BEARISH_200_ALIGNMENT"
  | "MIXED"
  | "NEUTRAL"
  | "INSUFFICIENT_DATA";

export type MaLongTermAlignment = "BULLISH_200" | "BEARISH_200" | "MIXED";
export type MaShortTermStack = "BULLISH" | "BEARISH" | "MIXED";

export type MaPairId = "21/100" | "50/100" | "21/200" | "50/200" | "100/200" | "21/50";

export interface MaValues {
  ma21: number | null;
  ma50: number | null;
  ma100: number | null;
  ma200: number | null;
}

export interface MaPricePosition {
  above21: boolean | null;
  above50: boolean | null;
  above100: boolean | null;
  above200: boolean | null;
}

export interface MaPairSnapshot {
  id: MaPairId;
  fastPeriod: number;
  slowPeriod: number;
  currentFast: number | null;
  currentSlow: number | null;
  relationship: MaRelationship | "UNKNOWN";
  lastCrossDirection: CrossDirection;
  lastCrossStatus: CrossStatus;
  lastCrossIndex: number | null;
  lastCrossTimestamp: number | null;
  barsSinceCross: number | null;
  recency: RecencyBand | null;
  distancePrice: number | null;
  distancePct: number | null;
  distanceAtr: number | null;
  fastSlope: number | null;
  slowSlope: number | null;
  fastSlopePct: number | null;
  slowSlopePct: number | null;
  approaching: boolean;
  converging: boolean;
  potentialCross: CrossDirection;
}

export interface MaCrossEvent {
  id: MaPairId;
  direction: CrossDirection;
  status: CrossStatus;
  index: number;
  timestamp: number;
  barsAgo: number;
  recency: RecencyBand;
  fastPeriod: number;
  slowPeriod: number;
}

export interface MaStrategyResult {
  symbol: string;
  timeframe: Timeframe;
  maType: MaType;
  ready: boolean;
  readiness: MaHistoryReadiness;
  requiredClosedBars: number;
  availableClosedBars: number;
  lastClosedTimestamp: number | null;
  reason?: string;
  price: number | null;
  atr: number | null;
  closedBars: number;
  values: MaValues;
  /** Alias of values for explicit ma21..ma200 access in UI copy. */
  ma21: number | null;
  ma50: number | null;
  ma100: number | null;
  ma200: number | null;
  relationships: MaPairSnapshot[];
  crossEvents: MaCrossEvent[];
  bullishConditions: string[];
  bearishConditions: string[];
  conditionProgress: { met: number; total: number; labels: { label: string; met: boolean }[] };
  /** Overall state — same value consumed by cards, map, sidebar, scanner. */
  state: MaStrategyState;
  overallState: MaStrategyState;
  longTermAlignment: MaLongTermAlignment;
  shortTermStack: MaShortTermStack;
  pricePosition: MaPricePosition;
  alignmentCount: number;
  perfectBullishStack: boolean;
  perfectBearishStack: boolean;
  strongestCurrentEvent: {
    kind: string;
    label: string;
    direction: "bullish" | "bearish" | "neutral";
    pairId?: MaPairId;
    priority: number;
  } | null;
  timestamp: number;
}

export interface MaCoinSummary {
  symbol: string;
  strongestEvent: string;
  strongestLabel: string;
  strongestTimeframe: Timeframe | null;
  direction: "bullish" | "bearish" | "neutral";
  state: MaStrategyState;
  eventAge: number | null;
  priority: number;
  timeframeStates: Partial<
    Record<
      Timeframe,
      {
        state: MaStrategyState;
        label: string;
        direction: "bullish" | "bearish" | "neutral";
        readiness?: MaHistoryReadiness;
        requiredClosedBars?: number;
        availableClosedBars?: number;
      }
    >
  >;
}

export type MaScanFilter =
  | "any"
  | "bullish"
  | "bearish"
  | "approaching"
  | "recent_cross"
  | "cross_100_200"
  | "full_alignment"
  | "perfect_stack"
  | "shift"
  | "none";
