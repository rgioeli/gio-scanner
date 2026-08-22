import { loadCollectorState, loadSharedSnapshot } from "@/lib/data/shared-store";
import type { Candle, MarketProvider, MarketSnapshot, Timeframe } from "@/lib/types";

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

  async getCandles(symbol: string, timeframe: Timeframe): Promise<Candle[]> {
    const state = await loadCollectorState();
    const series = state?.candles.find(([item]) => item === symbol.toUpperCase())?.[1] ?? [];
    const minutes = { "5m": 5, "15m": 15, "1h": 60, "4h": 240 }[timeframe];
    const step = minutes / 5;
    if (step <= 1) return series.slice(-160);
    const sampled: Candle[] = [];
    for (let index = series.length - 1; index >= 0 && sampled.length < 160; index -= step) {
      sampled.push(series[index]!);
    }
    return sampled.reverse();
  }
}
