import type { MarketCondition } from "@/lib/types";

export type DataProviderId = "marginpad" | "binance" | "demo";

const rawProvider = (process.env.DATA_PROVIDER ?? "marginpad").toLowerCase();
const dataProvider = (
  rawProvider === "binance" || rawProvider === "demo" || rawProvider === "marginpad" ? rawProvider : "marginpad"
) as DataProviderId;

export const runtimeConfig = {
  // Live is the production-safe default. Demo mode must be explicitly requested.
  mode: (process.env.DATA_MODE === "demo" || dataProvider === "demo" ? "demo" : "live") as "live" | "demo",
  dataProvider: (process.env.DATA_MODE === "demo" ? "demo" : dataProvider) as DataProviderId,
  marginpadRestUrl: process.env.MARGINPAD_REST_URL ?? "https://marginpad.io",
  restUrl: process.env.BINANCE_REST_URL ?? "https://fapi.binance.com",
  wsUrl: process.env.BINANCE_WS_URL ?? "wss://fstream.binance.com/stream",
  symbolLimit: Number(process.env.SCANNER_SYMBOL_LIMIT ?? 50),
  updateIntervalMs: Number(process.env.SCANNER_UPDATE_INTERVAL_MS ?? 10_000),
  courseLinks: { volume: process.env.COURSE_VOLUME_URL ?? "", openInterest: process.env.COURSE_OPEN_INTEREST_URL ?? "", funding: process.env.COURSE_FUNDING_URL ?? "" },
};

export const scannerConfig = {
  weights: { volume: 46, price: 19, openInterest: 16, acceleration: 9, liquidations: 10 },
  thresholds: { activeVolume: 1.5, watchVolume: 2.2, momentumVolume: 3, momentumPrice: 1.2, momentumOi: 0.7, highRiskMove: 3.2, highRiskVolume: 2.5, liquidationUsd: 250_000 },
  conditions: ["QUIET", "ACTIVE", "WATCH", "MOMENTUM", "HIGH RISK", "LIQUIDATION EVENT"] as MarketCondition[],
};

export const providerLabels: Record<DataProviderId, string> = {
  marginpad: "Multi-exchange perps · MarginPad",
  binance: "USDⓈ-M Futures · Binance",
  demo: "Simulated demo data",
};
