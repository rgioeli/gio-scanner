import { candleTouchesZone } from "./proximity";
import type { BounceDirection, MaBounceZone } from "./types";
import type { Candle } from "@/lib/types";

/**
 * Reclaim: previous closed bar finishes inside/through zone against trend,
 * then next CLOSED bar closes back on the correct side.
 */
export function detectReclaim(input: {
  direction: BounceDirection;
  prev: Candle;
  candle: Candle;
  zone: MaBounceZone;
  atr: number;
}): boolean {
  const { direction, prev, candle, zone, atr } = input;
  const a = atr > 0 ? atr : 1;

  if (direction === "long") {
    const lost = prev.close < zone.center || prev.close <= zone.zoneLow;
    const touched = candleTouchesZone(prev, zone, a, "long") || candleTouchesZone(candle, zone, a, "long");
    const reclaimed = candle.close > zone.zoneHigh || candle.close > zone.center;
    return lost && touched && reclaimed && candle.close > candle.open;
  }

  const lost = prev.close > zone.center || prev.close >= zone.zoneHigh;
  const touched = candleTouchesZone(prev, zone, a, "short") || candleTouchesZone(candle, zone, a, "short");
  const reclaimed = candle.close < zone.zoneLow || candle.close < zone.center;
  return lost && touched && reclaimed && candle.close < candle.open;
}
