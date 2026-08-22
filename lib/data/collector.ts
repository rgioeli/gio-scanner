import { runtimeConfig } from "@/lib/config";
import { BinanceProvider } from "@/lib/data/providers/binance-provider";
import { DemoProvider } from "@/lib/data/demo-provider";
import { MarginPadProvider } from "@/lib/data/providers/marginpad-provider";
import { SharedSnapshotProvider } from "@/lib/data/shared-snapshot-provider";
import { acquireLeaderLock, heartbeatLeaderLock, loadSharedSnapshot } from "@/lib/data/shared-store";
import type { Candle, MarketProvider, MarketSnapshot, Timeframe } from "@/lib/types";

const RUNTIME_KEY = "__gioScannerRuntime";

type ScannerRuntime = {
  provider: MarketProvider;
  started: Promise<MarketProvider>;
  heartbeat?: ReturnType<typeof setInterval>;
};

function runtimeSlot() {
  return globalThis as typeof globalThis & { [RUNTIME_KEY]?: ScannerRuntime };
}

function createLiveProvider(): MarketProvider {
  if (runtimeConfig.dataProvider === "binance") return new BinanceProvider();
  return new MarginPadProvider();
}

class WarmSnapshotProvider implements MarketProvider {
  constructor(private snapshot: MarketSnapshot) {}
  async start() {}
  stop() {}
  subscribe(listener: () => void) {
    listener();
    return () => {};
  }
  getSnapshot() {
    return this.snapshot;
  }
  async getCandles(_symbol: string, _timeframe: Timeframe, _query?: import("@/lib/types").CandleQuery): Promise<Candle[]> {
    return [];
  }
}

const emptySnapshot = (): MarketSnapshot => ({
  mode: runtimeConfig.mode,
  status: "connecting",
  updatedAt: Date.now(),
  instruments: [],
  message: "Connecting to the shared market feed…",
});

async function bootProvider(): Promise<MarketProvider> {
  if (runtimeConfig.mode === "demo" || runtimeConfig.dataProvider === "demo") {
    const provider = new DemoProvider();
    await provider.start();
    return provider;
  }

  const cached = await loadSharedSnapshot();
  const isLeader = await acquireLeaderLock();
  const followOnly = !isLeader;
  const provider = followOnly ? new SharedSnapshotProvider() : createLiveProvider();
  console.info(
    `[Collector] Starting ${followOnly ? "replica" : "leader"} provider=${runtimeConfig.dataProvider} pid=${process.pid} cached=${cached?.instruments.length ?? 0}`,
  );
  console.info(
    `[Collector] Starting ${followOnly ? "replica" : "leader"} provider=${runtimeConfig.dataProvider} pid=${process.pid}`,
  );
  await provider.start();
  if (!followOnly) await heartbeatLeaderLock();
  return provider;
}

function ensureBoot() {
  const slot = runtimeSlot();
  if (slot[RUNTIME_KEY]?.started) return slot[RUNTIME_KEY]!;

  const started = bootProvider().then((provider) => {
    const active = slot[RUNTIME_KEY];
    if (active?.heartbeat) clearInterval(active.heartbeat);
    slot[RUNTIME_KEY] = {
      provider,
      started: Promise.resolve(provider),
      heartbeat: setInterval(() => {
        if (!(provider instanceof SharedSnapshotProvider)) void heartbeatLeaderLock();
      }, 5_000),
    };
    return provider;
  });

  started.catch((error) => {
    console.error("[Collector] Failed to start live provider", error);
  });

  slot[RUNTIME_KEY] = {
    provider: new WarmSnapshotProvider(emptySnapshot()),
    started,
  };

  void loadSharedSnapshot().then((cached) => {
    const active = slot[RUNTIME_KEY];
    if (cached?.instruments.length && active?.provider instanceof WarmSnapshotProvider) {
      active.provider = new WarmSnapshotProvider(cached);
    }
  });

  return slot[RUNTIME_KEY]!;
}

export function peekCollector(): MarketProvider | undefined {
  return ensureBoot().provider;
}

export async function getCollector() {
  const runtime = ensureBoot();
  try {
    return await runtime.started;
  } catch (error) {
    console.error("[Collector] Using in-process provider after start failure", error);
    return runtime.provider;
  }
}

export function subscribeToCollector(listener: () => void) {
  const collector = peekCollector();
  if (collector?.subscribe) return collector.subscribe(listener);
  return () => {};
}
