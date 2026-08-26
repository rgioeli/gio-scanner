import { BOUNCE_WICK_BODY_RATIO, BOUNCE_WICK_MIN_ATR } from "./config";
import { candleTouchesZone } from "./proximity";
import type { BounceDirection, MaBounceZone } from "./types";
import type { Candle } from "@/lib/types";

function body(c: Candle) {
  return Math.abs(c.close - c.open);
}

function lowerWick(c: Candle) {
  return Math.min(c.open, c.close) - c.low;
}

function upperWick(c: Candle) {
  return c.high - Math.max(c.open, c.close);
}

/** Closed-candle bullish rejection off support / bearish rejection off resistance. */
export function detectRejection(input: {
  direction: BounceDirection;
  candle: Candle;
  prev: Candle | null;
  zone: MaBounceZone;
  atr: number;
}): { rejected: boolean; kind: "WICK" | "RESPONSE" | null } {
  const { direction, candle, prev, zone, atr } = input;
  const a = atr > 0 ? atr : 1;
  if (!candleTouchesZone(candle, zone, a, direction)) {
    return { rejected: false, kind: null };
  }

  if (direction === "long") {
    const closesAbove = candle.close > zone.center || candle.close >= zone.zoneHigh;
    const wickOk =
      lowerWick(candle) >= a * BOUNCE_WICK_MIN_ATR ||
      (body(candle) > 0 && lowerWick(candle) / body(candle) >= BOUNCE_WICK_BODY_RATIO);
    const bullishClose = candle.close >= candle.open;
    if (closesAbove && wickOk && bullishClose) return { rejected: true, kind: "WICK" };

    const response =
      prev != null &&
      candle.close > prev.high &&
      candle.close > zone.zoneHigh &&
      candle.low <= zone.zoneHigh + a * 0.05;
    if (response) return { rejected: true, kind: "RESPONSE" };
    return { rejected: false, kind: null };
  }

  const closesBelow = candle.close < zone.center || candle.close <= zone.zoneLow;
  const wickOk =
    upperWick(candle) >= a * BOUNCE_WICK_MIN_ATR ||
    (body(candle) > 0 && upperWick(candle) / body(candle) >= BOUNCE_WICK_BODY_RATIO);
  const bearishClose = candle.close <= candle.open;
  if (closesBelow && wickOk && bearishClose) return { rejected: true, kind: "WICK" };

  const response =
    prev != null &&
    candle.close < prev.low &&
    candle.close < zone.zoneLow &&
    candle.high >= zone.zoneLow - a * 0.05;
  if (response) return { rejected: true, kind: "RESPONSE" };
  return { rejected: false, kind: null };
}
