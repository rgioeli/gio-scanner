import { runtimeConfig } from "@/lib/config";
import { BinanceProvider } from "@/lib/data/providers/binance-provider";
import { DemoProvider } from "@/lib/data/demo-provider";
import { MarginPadProvider } from "@/lib/data/providers/marginpad-provider";
import type { MarketProvider } from "@/lib/types";

/** Bump when provider startup behavior changes so Next.js HMR does not keep a stuck singleton. */
const COLLECTOR_GENERATION = 4;

declare global {
  var scannerCollector: MarketProvider | undefined;
  var scannerStarted: Promise<MarketProvider> | undefined;
  var scannerGeneration: number | undefined;
}

function createProvider(): MarketProvider {
  if (runtimeConfig.mode === "demo" || runtimeConfig.dataProvider === "demo") return new DemoProvider();
  if (runtimeConfig.dataProvider === "binance") return new BinanceProvider();
  return new MarginPadProvider();
}

export async function getCollector() {
  if (global.scannerGeneration !== COLLECTOR_GENERATION) {
    try {
      global.scannerCollector?.stop?.();
    } catch {
      /* ignore stale shutdown errors */
    }
    global.scannerCollector = undefined;
    global.scannerStarted = undefined;
    global.scannerGeneration = COLLECTOR_GENERATION;
  }

  if (global.scannerCollector) return global.scannerCollector;
  if (!global.scannerStarted) {
    global.scannerStarted = (async () => {
      const provider = createProvider();
      global.scannerCollector = provider;
      console.info(`[Collector] Starting provider=${runtimeConfig.dataProvider} mode=${runtimeConfig.mode}`);
      await provider.start();
      return provider;
    })();
  }
  return global.scannerStarted;
}

export function subscribeToCollector(listener: () => void) {
  const collector = global.scannerCollector;
  if (collector?.subscribe) return collector.subscribe(listener);
  return () => {};
}
