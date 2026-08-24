import { runtimeConfig } from "@/lib/config";
import { classifyCondition, explainMarket, rankMarkets, scoreMarket, volumeBaseline } from "@/lib/scanner";
import { BINANCE_INTERVAL, MAX_CANDLE_HISTORY } from "@/lib/timeframes";
import type { Candle, CandleQuery, MarketInstrument, MarketProvider, MarketSnapshot, Timeframe } from "@/lib/types";

type Ticker = { symbol: string; quoteVolume: string; lastPrice: string; priceChangePercent: string };
type Kline = [number, string, string, string, string, string, number, string];

const PUBLISH_THROTTLE_MS = 1_000;
const WS_GRACE_MS = 15_000;

export class BinanceProvider implements MarketProvider {
  private instruments: MarketInstrument[] = [];
  private previousRanks = new Map<string, number>();
  private candles = new Map<string, Candle[]>();
  private interval: ReturnType<typeof setInterval> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private publishTimer: ReturnType<typeof setTimeout> | undefined;
  private socket: WebSocket | undefined;
  private stopped = false;
  private status: MarketSnapshot["status"] = "connecting";
  private message = "Connecting to Binance public market data…";
  private symbols: string[] = [];
  private liquidation = new Map<string, number>();
  private liquidationObserved = new Set<string>();
  private listeners = new Set<() => void>();
  private receivedKline = false;
  private lastDiagnosticAt = 0;
  private lastPublishAt = 0;
  private startedAt = 0;
  private lastKlineAt = 0;
  private tickerMap = new Map<string, Ticker>();
  private funding = new Map<string, number>();
  private openInterestUsd = new Map<string, number>();

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }

  private diagnostic(message: string, force = false) {
    if (force || Date.now() - this.lastDiagnosticAt >= 60_000) {
      console.info(message);
      this.lastDiagnosticAt = Date.now();
    }
  }

  private async request<T>(path: string) {
    const response = await fetch(`${runtimeConfig.restUrl}${path}`, { cache: "no-store", next: { revalidate: 0 } });
    if (!response.ok) throw new Error(`Binance request failed (${response.status})`);
    return response.json() as Promise<T>;
  }

  async start() {
    this.stopped = false;
    this.startedAt = Date.now();
    try {
      await this.bootstrap();
      await this.refresh();
      this.connect();
      this.interval = setInterval(() => void this.refresh(), runtimeConfig.updateIntervalMs);
    } catch (error) {
      this.status = "unavailable";
      this.message = error instanceof Error ? error.message : "Provider unavailable";
      console.error("[Binance] Provider unavailable", error);
      this.emit();
      if (!this.stopped) this.retryTimer = setTimeout(() => void this.start(), 5_000);
    }
  }

  stop() {
    this.stopped = true;
    if (this.interval) clearInterval(this.interval);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.publishTimer) clearTimeout(this.publishTimer);
    this.socket?.close();
  }

  private async loadHistoricalCandles(symbol: string) {
    const endTime = Date.now();
    const startTime = endTime - 14 * 24 * 60 * 60 * 1_000;
    const pageSize = 1_500;
    const rows: Kline[] = [];
    let cursor = startTime;
    while (cursor < endTime) {
      const page = await this.request<Kline[]>(`/fapi/v1/klines?symbol=${symbol}&interval=5m&startTime=${cursor}&endTime=${endTime}&limit=${pageSize}`);
      if (!page.length) break;
      rows.push(...page);
      const nextCursor = page.at(-1)![0] + 5 * 60_000;
      if (nextCursor <= cursor) break;
      cursor = nextCursor;
      if (page.length < pageSize) break;
    }
    this.candles.set(
      symbol,
      rows
        .map((row) => ({ time: row[0], open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[7]) }))
        .slice(-4_100),
    );
  }

  private async bootstrap() {
    const tickers = await this.request<Ticker[]>("/fapi/v1/ticker/24hr");
    this.symbols = tickers
      .filter((ticker) => ticker.symbol.endsWith("USDT") && Number(ticker.quoteVolume) > 0)
      .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
      .slice(0, runtimeConfig.symbolLimit)
      .map((ticker) => ticker.symbol);
    console.info(`[Binance] Monitoring ${this.symbols.length} USDT perpetual symbols`);
    for (let index = 0; index < this.symbols.length; index += 5) {
      await Promise.all(this.symbols.slice(index, index + 5).map((symbol) => this.loadHistoricalCandles(symbol)));
    }
    console.info(`[Binance] Bootstrapped 14-day 5m volume history for ${this.symbols.length} symbols`);
  }

  private connect() {
    const streams = [...this.symbols.map((symbol) => `${symbol.toLowerCase()}@kline_5m`), "!forceOrder@arr"].join("/");
    this.socket = new WebSocket(`${runtimeConfig.wsUrl}?streams=${streams}`);
    this.socket.onopen = () => {
      this.status = "live";
      this.message = "Live Binance USDⓈ-M futures data";
      console.info("[Binance] Connected to market streams");
      this.emit();
    };
    this.socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(String(event.data)).data;
        if (payload.e === "kline") {
          const candle = payload.k;
          const items = this.candles.get(candle.s) ?? [];
          const next = { time: candle.t, open: Number(candle.o), high: Number(candle.h), low: Number(candle.l), close: Number(candle.c), volume: Number(candle.q) };
          const existing = items.findIndex((item) => item.time === next.time);
          if (existing >= 0) items[existing] = next;
          else items.push(next);
          this.candles.set(candle.s, items.slice(-4_100));
          this.lastKlineAt = Date.now();
          if (!this.receivedKline) {
            this.receivedKline = true;
            console.info("[Binance] Received kline data");
          }
          this.schedulePublish();
        }
        if (payload.e === "forceOrder") {
          const order = payload.o;
          this.liquidation.set(order.s, (this.liquidation.get(order.s) ?? 0) + Number(order.ap) * Number(order.q));
          this.liquidationObserved.add(order.s);
          console.info(`[Binance] Received liquidation data for ${order.s}`);
          this.schedulePublish();
        }
      } catch (error) {
        console.warn("[Binance] Ignored malformed stream message", error);
      }
    };
    this.socket.onclose = () => {
      if (!this.stopped) {
        this.status = "reconnecting";
        this.message = "Reconnecting to Binance… Last known market snapshot is shown.";
        console.warn("[Binance] Stream disconnected; reconnecting in 4 seconds");
        this.emit();
        this.retryTimer = setTimeout(() => this.connect(), 4_000);
      }
    };
    this.socket.onerror = () => this.socket?.close();
  }

  private wsHealthy() {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    if (this.receivedKline) return Date.now() - this.lastKlineAt < 60_000;
    return Date.now() - this.startedAt < WS_GRACE_MS;
  }

  private mergeKlines(symbol: string, rows: Kline[]) {
    const items = this.candles.get(symbol) ?? [];
    for (const row of rows) {
      const next = { time: row[0], open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[7]) };
      const existing = items.findIndex((item) => item.time === next.time);
      if (existing >= 0) items[existing] = next;
      else items.push(next);
    }
    items.sort((a, b) => a.time - b.time);
    this.candles.set(symbol, items.slice(-4_100));
  }

  private async syncRecentCandlesFromRest() {
    for (let index = 0; index < this.symbols.length; index += 5) {
      await Promise.all(
        this.symbols.slice(index, index + 5).map(async (symbol) => {
          const rows = await this.request<Kline[]>(`/fapi/v1/klines?symbol=${symbol}&interval=5m&limit=12`);
          this.mergeKlines(symbol, rows);
        }),
      );
    }
  }

  private patchLatestCandle(symbol: string, lastPrice: number) {
    const series = this.candles.get(symbol);
    if (!series?.length || !Number.isFinite(lastPrice) || lastPrice <= 0) return;
    const latest = series[series.length - 1]!;
    latest.close = lastPrice;
    latest.high = Math.max(latest.high, lastPrice);
    latest.low = Math.min(latest.low, lastPrice);
  }

  private comparableVolumes(series: Candle[], windowSize: number) {
    const result: number[] = [];
    const currentEnd = series.length - 1;
    for (let day = 1; day <= 14; day++) {
      const end = currentEnd - day * 288;
      const window = series.slice(end - windowSize + 1, end + 1);
      if (window.length === windowSize) result.push(window.reduce((sum, item) => sum + item.volume, 0));
    }
    return result;
  }

  private completeBaseline(timeframe: "5m" | "15m" | "1h", currentVolume: number, comparableVolumes: number[]) {
    const baseline = volumeBaseline(timeframe, currentVolume, comparableVolumes);
    return comparableVolumes.length >= 7 ? baseline : { ...baseline, normalVolume: null, multiplier: null };
  }

  private schedulePublish() {
    const elapsed = Date.now() - this.lastPublishAt;
    if (elapsed >= PUBLISH_THROTTLE_MS) {
      this.publishFromCache();
      return;
    }
    if (this.publishTimer) return;
    this.publishTimer = setTimeout(() => {
      this.publishTimer = undefined;
      this.publishFromCache();
    }, PUBLISH_THROTTLE_MS - elapsed);
  }

  private publishFromCache() {
    if (!this.tickerMap.size) return;
    const raw = this.symbols.flatMap((symbol) => {
      const ticker = this.tickerMap.get(symbol);
      const series = this.candles.get(symbol) ?? [];
      if (!ticker || !series.length) return [];
      const latest = series.at(-1)!;
      const tickerPrice = Number(ticker.lastPrice);
      const price = Number.isFinite(latest.close) && latest.close > 0 ? latest.close : tickerPrice;
      const at = (steps: number) => series.at(-1 - steps)?.close ?? price;
      const pct = (then: number) => (price / then - 1) * 100;
      const volume = latest.volume;
      const baseline = this.completeBaseline("5m", volume, this.comparableVolumes(series, 1));
      const existing = this.instruments.find((item) => item.symbol === symbol);
      const oi = this.openInterestUsd.get(symbol) ?? existing?.derivatives.openInterestUsd ?? 0;
      const previousOi = existing?.derivatives.openInterestUsd;
      const oiChange =
        previousOi != null && previousOi > 0 && oi > 0 && oi !== previousOi
          ? (oi / previousOi - 1) * 100
          : (existing?.derivatives.openInterestChange ?? null);
      const liquidations = this.liquidation.get(symbol) ?? 0;
      const derivatives = {
        openInterestUsd: oi || null,
        openInterestChange: oiChange,
        fundingRate: this.funding.get(symbol) ?? null,
        liquidationsUsd: liquidations || null,
        liquidationStatus: this.liquidationObserved.has(symbol) ? ("ready" as const) : this.status === "live" ? ("collecting" as const) : ("unavailable" as const),
      };
      const price5m = pct(at(1));
      const score = scoreMarket(baseline.multiplier, price5m, oiChange, liquidations);
      return [
        {
          symbol,
          baseAsset: symbol.replace("USDT", ""),
          price,
          priceChanges: { "5m": price5m, "15m": pct(at(3)), "1h": pct(at(12)), "24h": Number(ticker.priceChangePercent) },
          volumeUsd: volume,
          baselines: {
            "5m": baseline,
            "15m": this.completeBaseline("15m", series.slice(-3).reduce((sum, item) => sum + item.volume, 0), this.comparableVolumes(series, 3)),
            "1h": this.completeBaseline("1h", series.slice(-12).reduce((sum, item) => sum + item.volume, 0), this.comparableVolumes(series, 12)),
          },
          derivatives,
          score,
          condition: classifyCondition(price5m, baseline.multiplier, derivatives),
          explanation: explainMarket(price5m, baseline.multiplier, derivatives),
          updatedAt: Date.now(),
        },
      ];
    });
    this.instruments = rankMarkets(raw, this.previousRanks);
    this.previousRanks = new Map(this.instruments.map((item) => [item.symbol, item.rank]));
    this.lastPublishAt = Date.now();
    this.emit();
  }

  private async refresh() {
    try {
      const [tickers, premiums] = await Promise.all([
        this.request<Ticker[]>("/fapi/v1/ticker/24hr"),
        this.request<Array<{ symbol: string; lastFundingRate: string }>>("/fapi/v1/premiumIndex"),
      ]);
      this.tickerMap = new Map(tickers.map((ticker) => [ticker.symbol, ticker]));
      this.funding = new Map(premiums.map((premium) => [premium.symbol, Number(premium.lastFundingRate) * 100]));

      if (!this.wsHealthy()) {
        this.diagnostic("[Binance] WebSocket unhealthy; syncing recent 5m candles from REST", true);
        await this.syncRecentCandlesFromRest();
      }

      const oiRows = await Promise.all(
        this.symbols.map(async (symbol) => [symbol, await this.request<{ openInterest: string }>(`/fapi/v1/openInterest?symbol=${symbol}`)] as const),
      );

      for (const [symbol, ticker] of this.tickerMap) {
        if (!this.symbols.includes(symbol)) continue;
        this.patchLatestCandle(symbol, Number(ticker.lastPrice));
      }

      for (const [symbol, row] of oiRows) {
        const series = this.candles.get(symbol) ?? [];
        const ticker = this.tickerMap.get(symbol);
        const lastPrice = Number(ticker?.lastPrice ?? series.at(-1)?.close ?? 0);
        this.openInterestUsd.set(symbol, Number(row.openInterest ?? 0) * lastPrice);
      }

      this.publishFromCache();
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.status = "live";
        this.message = "Live Binance USDⓈ-M futures data";
      }
      this.diagnostic(`[Scanner] Publishing snapshot for ${this.instruments.length} symbols; Binance ticker, open interest, and funding are current.`);
    } catch (error) {
      this.status = "unavailable";
      this.message = error instanceof Error ? error.message : "Provider unavailable";
      console.error("[Binance] Refresh failed; preserving last known snapshot", error);
      this.emit();
    }
  }

  getSnapshot(): MarketSnapshot {
    return {
      mode: "live",
      status: this.status,
      updatedAt: Date.now(),
      instruments: this.instruments,
      message: this.message,
      source: "binance",
      sourceLabel: "USDⓈ-M Futures · Binance",
    };
  }

  async getCandles(symbol: string, timeframe: Timeframe, query: CandleQuery = {}): Promise<Candle[]> {
    const limit = Math.min(query.limit ?? MAX_CANDLE_HISTORY, MAX_CANDLE_HISTORY);
    const interval = BINANCE_INTERVAL[timeframe];
    const merged = new Map<number, Candle>();
    let endTime = query.before;
    for (let page = 0; page < 8 && merged.size < limit; page += 1) {
      const batch = Math.min(1_500, limit - merged.size);
      const end = endTime != null ? `&endTime=${endTime}` : "";
      const rows = await this.request<Kline[]>(`/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${batch}${end}`);
      if (!rows.length) break;
      const pageRows = rows.map((row) => ({
        time: row[0],
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[7]),
      }));
      for (const candle of pageRows) merged.set(candle.time, candle);
      const oldest = pageRows[0]!.time;
      if (endTime != null && oldest >= endTime) break;
      endTime = oldest - 1;
      if (pageRows.length < batch) break;
    }
    return [...merged.values()].sort((a, b) => a.time - b.time).slice(-limit);
  }
}
