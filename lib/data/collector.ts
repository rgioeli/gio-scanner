import { runtimeConfig } from "@/lib/config";
import { BinanceProvider } from "@/lib/data/binance-provider";
import { DemoProvider } from "@/lib/data/demo-provider";
import type { MarketProvider } from "@/lib/types";

declare global { var scannerCollector: MarketProvider | undefined; var scannerStarted: Promise<MarketProvider> | undefined; }
export async function getCollector() {
  if (global.scannerCollector) return global.scannerCollector;
  if (!global.scannerStarted) global.scannerStarted = (async () => { const provider = runtimeConfig.mode === "live" ? new BinanceProvider() : new DemoProvider(); await provider.start(); global.scannerCollector = provider; return provider; })();
  return global.scannerStarted;
}
export function subscribeToCollector(listener: () => void) { const collector = global.scannerCollector; if (collector && "subscribe" in collector) return (collector as MarketProvider & { subscribe: (fn: () => void) => () => void }).subscribe(listener); return () => {}; }
