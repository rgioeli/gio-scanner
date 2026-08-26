import type { MaStrategyState } from "@/lib/strategies/ma/types";
import type { Timeframe } from "@/lib/types";

export type BounceDirection = "long" | "short";
export type BounceSetupType = "BOUNCE" | "RECLAIM" | "REJECTION";
export type BounceQuality = "STRONG" | "GOOD" | "MARGINAL" | "WEAK";

export type BounceLifecycle =
  | "NONE"
  | "WATCHING"
  | "ARMED"
  | "TESTING"
  | "CONFIRMED"
  | "FRESH"
  | "EXTENDED"
  | "EXPIRED"
  | "INVALIDATED";

export type BounceRecency = "NOW" | "FRESH" | "RECENT" | "STALE";

export type MaPeriod = 21 | 50 | 100 | 200;

export interface MaBounceZone {
  id: string;
  members: MaPeriod[];
  label: string;
  zoneLow: number;
  zoneHigh: number;
  center: number;
  widthAtr: number;
  strength: number;
  side: "support" | "resistance";
}

export interface BounceHtfLeg {
  timeframe: Timeframe;
  state: MaStrategyState;
  direction: "bullish" | "bearish" | "neutral";
  weight: number;
}

export interface BounceHtfContext {
  legs: BounceHtfLeg[];
  score: number;
  aligned: boolean;
  counterTrend: boolean;
  label: string;
}

export interface BounceQualityFactor {
  label: string;
  met: boolean;
}

export interface MaBounceResult {
  symbol: string;
  timeframe: Timeframe;
  ready: boolean;
  reason?: string;
  lifecycle: BounceLifecycle;
  direction: BounceDirection | null;
  setupType: BounceSetupType | null;
  quality: BounceQuality | null;
  qualityFactors: BounceQualityFactor[];
  zone: MaBounceZone | null;
  zones: MaBounceZone[];
  htfContext: BounceHtfContext;
  distanceToZoneAtr: number | null;
  touchIndex: number | null;
  touchTimestamp: number | null;
  confirmIndex: number | null;
  confirmTimestamp: number | null;
  barsSinceTrigger: number | null;
  recency: BounceRecency | null;
  price: number | null;
  atr: number | null;
  timestamp: number;
}

export interface MaBounceSummary {
  symbol: string;
  lifecycle: BounceLifecycle;
  direction: BounceDirection | null;
  setupType: BounceSetupType | null;
  quality: BounceQuality | null;
  zoneLabel: string | null;
  zoneMembers: MaPeriod[];
  triggerTimestamp: number | null;
  barsSinceTrigger: number | null;
  recency: BounceRecency | null;
  htfLabel: string;
  counterTrend: boolean;
  distanceToZoneAtr: number | null;
  badgeLabel: string;
  priority: number;
  promoteHome: boolean;
}
