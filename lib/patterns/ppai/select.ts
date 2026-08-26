import { atr } from "@/lib/patterns/geometry";
import type { Candle } from "@/lib/types";
import type { DetectedPattern } from "@/lib/patterns/types";
import { latestPivotBarsAgo } from "./window";
import type { PpaiLifecycle, TradeQuality } from "./types";

export function currentSetupScore(input: {
  pattern: DetectedPattern;
  confidence: number;
  lifecycle: PpaiLifecycle;
  closed: Candle[];
  expectedDelta: number;
  tradeQuality: TradeQuality;
}): number {
  const last = input.closed.at(-1);
  const vol = atr(input.closed) || 1;
  const recency = Math.max(0, 40 - latestPivotBarsAgo(input.pattern, input.closed));
  const mid = (Math.min(...input.pattern.pivots.map((p) => p.price)) + Math.max(...input.pattern.pivots.map((p) => p.price))) / 2;
  const proximity = last ? Math.max(0, 24 - (Math.abs(last.close - mid) / vol) * 6) : 0;
  const life =
    input.lifecycle === "IN_PLAY" ? 30 :
    input.lifecycle === "AWAITING_CONFIRMATION" ? 18 :
    input.lifecycle === "VALIDATED" ? 14 :
    input.lifecycle === "FORMING" ? 10 : 4;
  const rr = input.tradeQuality === "NO_TRADE" ? -8 : input.tradeQuality === "STRONG" ? 16 : input.tradeQuality === "GOOD" ? 10 : 0;
  const family =
    input.pattern.type === "double_top" || input.pattern.type === "double_bottom"
      ? input.confidence >= 80 ? 0 : -14
      : input.pattern.type.includes("flag") || input.pattern.type.includes("pennant")
        ? 8
        : 0;
  return input.confidence * 0.42 + recency * 0.9 + proximity + life + input.expectedDelta + rr + family;
}
