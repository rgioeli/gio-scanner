import { findPatterns } from "./engine";
import type { DetectedPattern } from "./types";
import type { Candle, Timeframe } from "@/lib/types";

export function detectPatterns(
  candles: Candle[],
  options: {
    symbol: string;
    timeframe: Timeframe;
    previous?: DetectedPattern[];
    previousPrimaryId?: string | null;
    includeDisabledFamilies?: boolean;
  },
): DetectedPattern[] {
  return findPatterns({
    symbol: options.symbol,
    timeframe: options.timeframe,
    candles,
    previous: options.previous,
    previousPrimaryId: options.previousPrimaryId,
    includeDisabledFamilies: options.includeDisabledFamilies,
  }).patterns;
}
