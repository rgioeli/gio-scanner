import { splitForming } from "@/lib/patterns/sanitize";
import type { Candle } from "@/lib/types";
import { MA_HISTORY_BARS, MA_REQUIRED_CLOSED_BARS, type MaHistoryReadiness } from "./config";

export function countClosedCandles(candles: Candle[]): number {
  return splitForming(candles).closed.length;
}

export function readinessDisplayLabel(
  readiness: MaHistoryReadiness,
  availableClosedBars: number,
  requiredClosedBars: number = MA_REQUIRED_CLOSED_BARS,
): string {
  switch (readiness) {
    case "READY":
      return "Ready";
    case "LOADING_HISTORY":
      return `Loading MA history ${availableClosedBars} / ${requiredClosedBars}`;
    case "INSUFFICIENT_HISTORY":
      return `MA200 unavailable — ${availableClosedBars} / ${requiredClosedBars}`;
    case "PROVIDER_ERROR":
      return "Provider error";
    case "STALE_DATA":
      return "Stale candle data";
    default:
      return "Loading MA history";
  }
}

export function maHistoryStatus(
  candles: Candle[],
  opts?: { providerError?: boolean; loading?: boolean; stale?: boolean },
): {
  readiness: MaHistoryReadiness;
  requiredClosedBars: number;
  availableClosedBars: number;
  availableBars: number;
  ready: boolean;
  reason?: string;
} {
  const availableBars = candles.length;
  const availableClosedBars = countClosedCandles(candles);
  const requiredClosedBars = MA_REQUIRED_CLOSED_BARS;

  if (opts?.providerError) {
    return {
      readiness: "PROVIDER_ERROR",
      requiredClosedBars,
      availableClosedBars,
      availableBars,
      ready: false,
      reason: readinessDisplayLabel("PROVIDER_ERROR", availableClosedBars, requiredClosedBars),
    };
  }

  if (opts?.stale) {
    return {
      readiness: "STALE_DATA",
      requiredClosedBars,
      availableClosedBars,
      availableBars,
      ready: false,
      reason: readinessDisplayLabel("STALE_DATA", availableClosedBars, requiredClosedBars),
    };
  }

  if (availableClosedBars >= requiredClosedBars) {
    return {
      readiness: "READY",
      requiredClosedBars,
      availableClosedBars,
      availableBars,
      ready: true,
    };
  }

  if (opts?.loading || availableClosedBars === 0) {
    return {
      readiness: "LOADING_HISTORY",
      requiredClosedBars,
      availableClosedBars,
      availableBars,
      ready: false,
      reason: readinessDisplayLabel("LOADING_HISTORY", availableClosedBars, requiredClosedBars),
    };
  }

  return {
    readiness: "INSUFFICIENT_HISTORY",
    requiredClosedBars,
    availableClosedBars,
    availableBars,
    ready: false,
    reason: readinessDisplayLabel("INSUFFICIENT_HISTORY", availableClosedBars, requiredClosedBars),
  };
}

export function maFetchLimit(): number {
  return MA_HISTORY_BARS;
}
