import { TIMEFRAME_MS } from "@/lib/timeframes";
import { explainMarket, classifyCondition, rankMarkets, scoreMarket, volumeBaseline } from "@/lib/scanner";
import type { Candle, CandleQuery, MarketInstrument, MarketProvider, MarketSnapshot, Timeframe } from "@/lib/types";

const seeds = [
  ["BTCUSDT", "BTC", 104_800], ["ETHUSDT", "ETH", 3_550], ["SOLUSDT", "SOL", 184], ["XRPUSDT", "XRP", 0.61], ["DOGEUSDT", "DOGE", 0.18], ["BNBUSDT", "BNB", 710], ["ADAUSDT", "ADA", 0.43], ["AVAXUSDT", "AVAX", 25], ["LINKUSDT", "LINK", 16], ["SUIUSDT", "SUI", 3.1], ["PEPEUSDT", "PEPE", 0.000011], ["WIFUSDT", "WIF", 1.4],
] as const;
const hash = (value: string) => [...value].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 10_000, 17);
const wave = (seed: number, tick: number, speed: number) => Math.sin(seed + tick / speed) + Math.sin(seed * 0.37 + tick / (speed * 2));

export class DemoProvider implements MarketProvider {
  private tick = 0; private timer: ReturnType<typeof setInterval> | undefined; private instruments: MarketInstrument[] = []; private listeners = new Set<() => void>();
  async start() { this.rebuild(); this.timer = setInterval(() => this.rebuild(), 10_000); }
  stop() { if (this.timer) clearInterval(this.timer); }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private rebuild() {
    this.tick++;
    const previous = new Map(this.instruments.map((item) => [item.symbol, item.rank]));
    const raw = seeds.map(([symbol, baseAsset, basePrice], index) => {
      const seed = hash(symbol); const heat = Math.max(0, 2.1 + wave(seed, this.tick, 2.7) + (index === (this.tick % 8) ? 2.6 : 0));
      const price5m = wave(seed, this.tick, 3.4) * (heat > 3 ? 1.8 : 0.55); const price15m = price5m * 1.7 + wave(seed, this.tick, 8) * 0.5; const price1h = price15m * 1.4;
      const price = basePrice * (1 + wave(seed, this.tick, 11) / 100); const volume = 8_000_000 * (1 + index / 4) * (1 + heat); const normal = volume / Math.max(1.1, heat);
      const baseline = volumeBaseline("5m", volume, Array.from({ length: 14 }, (_, day) => normal * (0.85 + ((seed + day * 17) % 30) / 100)));
      const oiChange = wave(seed, this.tick, 4.4) * 2.6; const liquidations = heat > 4.2 ? 220_000 + heat * 190_000 : heat > 3 ? heat * 75_000 : 0;
      const derivatives = { openInterestUsd: volume * 8, openInterestChange: oiChange, fundingRate: wave(seed, this.tick, 7) * 0.008, liquidationsUsd: liquidations, liquidationStatus: "ready" as const };
      const score = scoreMarket(baseline.multiplier, price5m, oiChange, liquidations, heat - 2);
      return { symbol, baseAsset, price, priceChanges: { "5m": price5m, "15m": price15m, "1h": price1h, "24h": price1h * 2.1 }, volumeUsd: volume, baselines: { "5m": baseline, "15m": volumeBaseline("15m", volume * 3, [normal * 3, normal * 2.9, normal * 3.1, normal * 2.8]), "1h": volumeBaseline("1h", volume * 12, [normal * 12, normal * 11.7, normal * 12.3, normal * 11.6]) }, derivatives, score, condition: classifyCondition(price5m, baseline.multiplier, derivatives), explanation: explainMarket(price5m, baseline.multiplier, derivatives), updatedAt: Date.now() };
    });
    this.instruments = rankMarkets(raw, previous); this.listeners.forEach((listener) => listener());
  }
  getSnapshot(): MarketSnapshot { return { mode: "demo", status: "demo", updatedAt: Date.now(), instruments: this.instruments, message: "DEMO DATA — NOT LIVE MARKET DATA", source: "demo", sourceLabel: "Simulated demo data" }; }
  async getCandles(symbol: string, timeframe: Timeframe, query: CandleQuery = {}): Promise<Candle[]> {
    const instrument = this.instruments.find((item) => item.symbol === symbol);
    const base = instrument?.price ?? 100;
    const step = TIMEFRAME_MS[timeframe];
    const seed = hash(symbol);
    const count = Math.min(query.limit ?? 5_000, 5_000);
    const last = query.before ?? Date.now();
    return Array.from({ length: count }, (_, index) => {
      const time = last - (count - 1 - index) * step;
      const open = base * (1 + wave(seed, this.tick + index - count, 7) / 100);
      const close = base * (1 + wave(seed, this.tick + index - count + 1, 7) / 100);
      return { time, open, close, high: Math.max(open, close) * 1.004, low: Math.min(open, close) * 0.996, volume: (instrument?.volumeUsd ?? 1_000_000) * (0.4 + Math.abs(wave(seed, index, 3))) };
    });
  }
}
