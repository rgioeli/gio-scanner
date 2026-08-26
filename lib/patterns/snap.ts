import type { Candle } from "@/lib/types";
import type { Pivot } from "./types";

export function snapPivot(closed: Candle[], index: number, kind: Pivot["kind"], label?: string): Pivot {
  const i = Math.max(0, Math.min(closed.length - 1, index));
  const candle = closed[i]!;
  return {
    time: candle.time,
    price: kind === "high" ? candle.high : candle.low,
    kind,
    index: i,
    label,
    source: kind === "high" ? "HIGH" : "LOW",
  };
}
