import { loadSharedSnapshot } from "@/lib/data/shared-store";
import type { Candle, CandleQuery, MarketProvider, MarketSnapshot, Timeframe } from "@/lib/types";

export class SharedSnapshotProvider implements MarketProvider {
  private snapshot: MarketSnapshot = {
    mode: "live",
    status: "connecting",
    updatedAt: 0,
    instruments: [],
    message: "Connecting to the shared market feed…",
  };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }

  async start() {
    this.stopped = false;
    await this.pull();
    this.timer = setInterval(() => void this.pull(), 1_000);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  private async pull() {
    if (this.stopped) return;
    const next = await loadSharedSnapshot();
    if (!next?.instruments.length) return;
    if (next.updatedAt === this.snapshot.updatedAt && this.snapshot.instruments.length) return;
    this.snapshot = next;
    this.emit();
  }

  getSnapshot(): MarketSnapshot {
    return this.snapshot;
  }

  async getCandles(symbol: string, timeframe: Timeframe, query: CandleQuery = {}): Promise<Candle[]> {
    const { MarginPadProvider } = await import("@/lib/data/providers/marginpad-provider");
    const live = new MarginPadProvider();
    return live.getCandles(symbol, timeframe, query);
  }
}
