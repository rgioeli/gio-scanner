import { BOUNCE_ARMED_ATR, BOUNCE_TOUCH_ATR } from "./config";
import type { BounceDirection, MaBounceZone } from "./types";
import type { Candle } from "@/lib/types";

export function distanceToZoneAtr(price: number, zone: MaBounceZone, atr: number): number {
  const a = atr > 0 ? atr : 1;
  if (price >= zone.zoneLow && price <= zone.zoneHigh) return 0;
  if (price < zone.zoneLow) return (zone.zoneLow - price) / a;
  return (price - zone.zoneHigh) / a;
}

export function candleTouchesZone(candle: Candle, zone: MaBounceZone, atr: number, direction: BounceDirection): boolean {
  const pad = (atr > 0 ? atr : 1) * BOUNCE_TOUCH_ATR;
  const low = zone.zoneLow - pad;
  const high = zone.zoneHigh + pad;
  if (direction === "long") {
    return candle.low <= high && candle.low >= low - pad * 2;
  }
  return candle.high >= low && candle.high <= high + pad * 2;
}

export function isApproachingZone(input: {
  direction: BounceDirection;
  price: number;
  priorClose: number;
  zone: MaBounceZone;
  atr: number;
}): boolean {
  const dist = distanceToZoneAtr(input.price, input.zone, input.atr);
  if (dist > BOUNCE_ARMED_ATR) return false;
  if (input.direction === "long") {
    // Must be above / near support and moving down toward it
    if (input.price < input.zone.zoneLow - input.atr * 0.15) return false;
    return input.price <= input.priorClose || dist < BOUNCE_ARMED_ATR * 0.6;
  }
  if (input.price > input.zone.zoneHigh + input.atr * 0.15) return false;
  return input.price >= input.priorClose || dist < BOUNCE_ARMED_ATR * 0.6;
}

export function closedThroughZone(input: {
  direction: BounceDirection;
  candle: Candle;
  zone: MaBounceZone;
  atr: number;
}): boolean {
  const breakDist = (input.atr > 0 ? input.atr : 1) * 0.25;
  if (input.direction === "long") {
    return input.candle.close < input.zone.zoneLow - breakDist;
  }
  return input.candle.close > input.zone.zoneHigh + breakDist;
}
