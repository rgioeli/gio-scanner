import { atr } from "@/lib/patterns/geometry";
import type { Candle } from "@/lib/types";
import type { DetectedPattern } from "@/lib/patterns/types";
import { rewardRisk } from "@/lib/patterns/trade";
import { ppaiConfig } from "./config";
import type { FrozenTrade, TradeQuality } from "./types";

export function confirmationBarIndex(pattern: DetectedPattern, closed: Candle[]): number {
  const confirmed = pattern.events?.find((e) => e.confirmation === "CONFIRMED");
  if (confirmed) {
    const match = closed.findIndex((c) => c.time === confirmed.at);
    if (match >= 0) return match;
  }
  const level = pattern.confirmationPrice;
  const long = pattern.direction === "bullish";
  const after = pattern.lastObservedPatternTime ?? pattern.endTime;
  if (level == null) return Math.max(0, closed.length - 1);
  for (let i = 0; i < closed.length; i++) {
    const c = closed[i]!;
    if (c.time < after) continue;
    if (long ? c.close >= level : c.close <= level) return i;
  }
  for (let i = 0; i < closed.length; i++) {
    const c = closed[i]!;
    if (long ? c.close >= level : c.close <= level) return i;
  }
  return Math.max(0, closed.length - 1);
}

function freezePlan(pattern: DetectedPattern, closed: Candle[], entry: number, stop: number, target: number, rr: number | null): FrozenTrade {
  const confirmIndex = confirmationBarIndex(pattern, closed);
  const confirmBar = closed[confirmIndex] ?? closed.at(-1)!;
  const long = pattern.direction === "bullish";
  return {
    direction: long ? "LONG" : "SHORT",
    entry,
    stop,
    target,
    rr,
    invalidation: stop,
    confirmedAt: confirmBar.time,
    confirmationCandleIndex: confirmIndex,
    confirmationPrice: entry,
    confirmationBoundaryPrice: entry,
    structuralInvalidation: pattern.invalidationPrice ?? stop,
    geometry: pattern.geometry,
    formationConfidence: pattern.quality,
    tradeState: "ACTIVE",
    tradeHealth: "HEALTHY",
    events: [
      { type: "CONFIRMATION", timestamp: confirmBar.time, candleIndex: confirmIndex, price: entry, reason: "Closed confirmation" },
      { type: "TRADE_ACTIVATED", timestamp: confirmBar.time, candleIndex: confirmIndex, price: entry, reason: "Trade activated" },
    ],
  };
}

export function evaluateTradeQuality(pattern: DetectedPattern, closed: Candle[]): { quality: TradeQuality; reason: string; frozen: FrozenTrade | null } {
  const last = closed.at(-1);
  if (!last) return { quality: "NO_TRADE", reason: "No closed candle for trade evaluation.", frozen: null };
  if (pattern.formation !== "VALIDATED" || pattern.confirmation !== "CONFIRMED" || pattern.direction === "neutral") {
    return { quality: "NO_TRADE", reason: "Pattern is not confirmed on a closed candle.", frozen: null };
  }
  const entry = pattern.confirmationPrice ?? last.close;
  const stop = pattern.invalidationPrice;
  const target = pattern.patternTarget;
  if (stop == null || target == null) return { quality: "NO_TRADE", reason: "No defensible structural stop or target.", frozen: null };
  const vol = atr(closed) || 1;
  const long = pattern.direction === "bullish";
  const rr = rewardRisk(pattern, entry);
  const frozen = freezePlan(pattern, closed, entry, stop, target, rr);
  const extension = long ? last.close - entry : entry - last.close;
  if (extension > vol * ppaiConfig.chaseAtr) {
    return { quality: "NO_TRADE", reason: "Entry is extended; chase protection blocked the trade.", frozen };
  }
  if (rr == null || rr < ppaiConfig.minRr) {
    return { quality: "NO_TRADE", reason: "Insufficient available reward versus structural risk.", frozen };
  }
  const nearby = long ? pattern.nearbyResistance : pattern.nearbySupport;
  let quality: TradeQuality = rr >= 2.4 ? "STRONG" : rr >= 1.8 ? "GOOD" : "MARGINAL";
  let reason = "Confirmation, stop, and measured target are structurally defined.";
  if (nearby != null) {
    const room = long ? nearby - entry : entry - nearby;
    const risk = Math.abs(entry - stop);
    if (risk > 0 && room / risk < 1) {
      quality = "POOR";
      reason = "Pattern is valid, but nearby opposing structure caps reward.";
    }
  }
  if (quality === "POOR") {
    return { quality: "NO_TRADE", reason, frozen };
  }
  return { quality, reason, frozen };
}
