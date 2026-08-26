import { atr, findPivots } from "@/lib/patterns/geometry";
import type { Candle } from "@/lib/types";
import type { MarketStructure } from "./types";
import type { PatternType } from "@/lib/patterns/types";

export function classifyStructure(closed: Candle[]): MarketStructure {
  if (closed.length < 20) return "TRANSITION";
  const vol = atr(closed) || 1;
  const pivots = findPivots(closed, 2);
  const highs = pivots.filter((p) => p.kind === "high").slice(-3);
  const lows = pivots.filter((p) => p.kind === "low").slice(-3);
  const hh = highs.length >= 2 && highs.at(-1)!.price > highs.at(-2)!.price;
  const hl = lows.length >= 2 && lows.at(-1)!.price > lows.at(-2)!.price;
  const lh = highs.length >= 2 && highs.at(-1)!.price < highs.at(-2)!.price;
  const ll = lows.length >= 2 && lows.at(-1)!.price < lows.at(-2)!.price;
  const impulse = closed.slice(-12);
  const net = impulse.at(-1)!.close - impulse[0]!.open;
  const path = impulse.reduce((s, c) => s + Math.abs(c.close - c.open), 0) || 1;
  const efficiency = Math.abs(net) / path;
  const recent = closed.slice(-8).reduce((s, c) => s + (c.high - c.low), 0) / 8;
  const prior = closed.slice(-24, -8);
  const priorAvg = prior.reduce((s, c) => s + (c.high - c.low), 0) / Math.max(prior.length, 1);
  if (recent > vol * 2.6 && efficiency < 0.22) return "CHAOTIC";
  if (efficiency >= 0.55 && Math.abs(net) >= vol * 2.2) return net > 0 ? "IMPULSIVE_UP" : "IMPULSIVE_DOWN";
  if (priorAvg > 0 && recent < priorAvg * 0.55) return "COMPRESSION";
  if (hh && hl) return "TRENDING_UP";
  if (lh && ll) return "TRENDING_DOWN";
  if (Math.abs(net) < vol * 0.8 && recent < vol * 1.2) return "CONSOLIDATING";
  if (!hh && !hl && !lh && !ll) return "RANGING";
  return "TRANSITION";
}

export function familyFitsStructure(type: PatternType, structure: MarketStructure): boolean {
  if (structure === "CHAOTIC") return false;
  if (type === "bull_flag" || type === "bull_pennant") return structure !== "IMPULSIVE_DOWN";
  if (type === "bear_flag" || type === "bear_pennant") return structure !== "IMPULSIVE_UP";
  return true;
}
