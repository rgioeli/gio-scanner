import type { Timeframe } from "@/lib/types";

export const ALL_TIMEFRAMES: Timeframe[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"];

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

export const ANALYSIS_LOOKBACK: Record<Timeframe, number> = {
  "1m": 180,
  "5m": 200,
  "15m": 240,
  "30m": 240,
  "1h": 280,
  "4h": 220,
  "1d": 180,
};

export const MAX_CANDLE_HISTORY = 5_000;
export const VIEWPORT_BUFFER = 80;
export const VIEWPORT_DEBOUNCE_MS = 400;
export const LIVE_REEVAL_MS = 400;

export const MARGINPAD_INTERVAL: Record<Timeframe, string> = {
  "1m": "1",
  "5m": "5",
  "15m": "15",
  "30m": "30",
  "1h": "60",
  "4h": "240",
  "1d": "1440",
};

export const BINANCE_INTERVAL: Record<Timeframe, string> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1h",
  "4h": "4h",
  "1d": "1d",
};

export function isTimeframe(value: string | null): value is Timeframe {
  return ALL_TIMEFRAMES.includes(value as Timeframe);
}
