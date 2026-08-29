import { canonicalizeCandles, klineTimeToMs } from "@/lib/data/candle-series";
import { providerLabels, runtimeConfig } from "@/lib/config";
import { loadCollectorState, saveCollectorState, type PersistedCollectorState } from "@/lib/data/shared-store";
import { classifyCondition, explainMarket, rankMarkets, scoreMarket, volumeBaseline } from "@/lib/scanner";
import { MAX_CANDLE_HISTORY, MARGINPAD_INTERVAL, TIMEFRAME_MS } from "@/lib/timeframes";
import type { Candle, CandleQuery, MarketInstrument, MarketProvider, MarketSnapshot, Timeframe } from "@/lib/types";

type ScreenerRow = { s: string; p: number; chg: number; vol: number; f: number; oi: number };
type FundingRow = { s: string; funding: number; price: number; chg24h: number; oiUsd: number };
type OiRow = { s: string; oiUsd: number; oiChg24h: number | null; price: number; chg24h: number };
type MpCandle = { time: number; open: number; high: number; low: number; close: number; vol: number };
type LiqEvent = { ts: number; exchange: string; symbol: string; side: string; price: number; qty: number; notional: number };

type Envelope<T> = { ok?: boolean; data?: T; error?: { message?: string }; ts?: number };

const INTERVAL = MARGINPAD_INTERVAL;
const REQUEST_GAP_MS = 1_050;
const KLINE_PAGES_TARGET = 5;
const KLINE_REFRESH_BATCH = 4;
const HISTORY_TARGET = 4_100;
const FAST_PUBLISH_EVERY = 5;
const MAX_RETRIES = 3;
const EQUITY_DENYLIST = new Set([
  "SOXL", "SOXS", "AAPL", "AMZN", "TSLA", "NVDA", "MSFT", "META", "GOOG", "GOOGL", "AMD", "NFLX", "SPY", "QQQ",
  "SNDK", "SPCX", "SKHYNIX", "SKHY", "SAMSUNG", "SNXX", "DRAM", "KORU", "CRCL", "XAU", "XAUT", "XAG", "XPT", "XPD",
]);

function isDeniedBase(base: string) {
  return EQUITY_DENYLIST.has(base.toUpperCase());
}

function toFiveMinuteCandle(row: MpCandle): Candle {
  const close = Number(row.close);
  const baseVolume = Number(row.vol);
  return {
    time: klineTimeToMs(Number(row.time)),
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close,
    volume: Number.isFinite(baseVolume) && Number.isFinite(close) ? baseVolume * close : 0,
  };
}

export function resampleFiveMinuteBars(rows: Candle[], timeframe: Timeframe): Candle[] {
  const bucket = TIMEFRAME_MS[timeframe];
  if (bucket <= TIMEFRAME_MS["5m"]) return rows;
  const grouped = new Map<number, Candle>();
  for (const row of rows) {
    const time = Math.floor(row.time / bucket) * bucket;
    const prev = grouped.get(time);
    if (!prev) {
      grouped.set(time, { ...row, time });
      continue;
    }
    prev.high = Math.max(prev.high, row.high);
    prev.low = Math.min(prev.low, row.low);
    prev.close = row.close;
    prev.volume += row.volume;
  }
  return [...grouped.values()].sort((a, b) => a.time - b.time);
}

async function fetchKlinePage(base: string, interval: string, endMs?: number): Promise<Candle[]> {
  const endSec = endMs != null ? Math.floor(klineTimeToMs(endMs) / 1_000) : undefined;
  const qs =
    endSec != null
      ? `interval=${encodeURIComponent(interval)}&end=${endSec}`
      : `interval=${encodeURIComponent(interval)}`;
  try {
    const response = await fetch(
      `${runtimeConfig.marginpadRestUrl}/api/v1/klines?symbol=${encodeURIComponent(base)}&${qs}`,
      { cache: "no-store", headers: { accept: "application/json" } },
    );
    if (!response.ok) return [];
    const text = await response.text();
    if (!text.trim()) return [];
    const payload = JSON.parse(text) as Envelope<MpCandle[]> | MpCandle[];
    const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
    return rows.map(toFiveMinuteCandle).sort((a, b) => a.time - b.time);
  } catch {
    return [];
  }
}

function chartKlinePages(timeframe: Timeframe, limit: number, pagingOlder: boolean): number {
  if (limit <= 24) return 1;
  // MarginPad tip pages are typically ~1000 bars. Strategy windows fit in one tip pull.
  if (!pagingOlder && limit <= 1_000) return 1;
  if (pagingOlder && limit <= 1_000) return 2;
  const minForLimit = Math.max(2, Math.ceil(limit / 900) + 1);
  if (timeframe === "1d") return Math.min(40, Math.max(4, minForLimit));
  if (timeframe === "4h" || timeframe === "1h") return Math.min(50, Math.max(4, minForLimit));
  return Math.min(40, minForLimit);
}

export async function fetchMarginPadChartCandles(
  symbol: string,
  timeframe: Timeframe,
  query: CandleQuery = {},
): Promise<Candle[]> {
  const limit = Math.min(query.limit ?? MAX_CANDLE_HISTORY, MAX_CANDLE_HISTORY);

  // MarginPad's native interval=30 returns hourly-spaced bars (same payload as 60).
  // Treating those as 30m creates a gap between every bar and collapses history to 1 candle.
  // Prefer 15m→30m (≈500 bars from a 1000-bar tip page). Fall back to 5m only if needed.
  if (timeframe === "30m") {
    const from15 = await fetchMarginPadChartCandles(symbol, "15m", {
      before: query.before,
      limit: Math.min(MAX_CANDLE_HISTORY, Math.max(limit * 2, 540)),
    });
    let rebuilt = canonicalizeCandles(resampleFiveMinuteBars(from15, "30m"), "30m");
    // Only pay for a 5m rebuild when 15m clearly cannot fill the strategy window.
    if (rebuilt.length < Math.min(limit, 48)) {
      await new Promise((resolve) => setTimeout(resolve, 80));
      const from5 = await fetchMarginPadChartCandles(symbol, "5m", {
        before: query.before,
        limit: Math.min(MAX_CANDLE_HISTORY, Math.max(limit * 6, 1_000)),
      });
      const alt = canonicalizeCandles(resampleFiveMinuteBars(from5, "30m"), "30m");
      if (alt.length > rebuilt.length) rebuilt = alt;
    }
    return rebuilt.slice(-limit);
  }

  const base = symbol.replace(/USDT$/i, "").toUpperCase();
  const interval = MARGINPAD_INTERVAL[timeframe];
  const fetched: Candle[] = [];
  const seen = new Set<number>();

  let end = query.before;
  let pages = 0;
  const maxPages = chartKlinePages(timeframe, limit, end != null);
  while (fetched.length < limit && pages < maxPages) {
    if (pages > 0) await new Promise((resolve) => setTimeout(resolve, limit <= 600 ? 15 : 60));
    let page = await fetchKlinePage(base, interval, end);
    // Older-page misses are common on MarginPad; fail fast instead of multi-second retries.
    if (!page.length && end != null && pages === 0) break;
    if (!page.length && end != null) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      page = await fetchKlinePage(base, interval, end);
    }
    pages += 1;
    if (!page.length) break;
    let added = 0;
    for (const candle of page) {
      if (seen.has(candle.time)) continue;
      seen.add(candle.time);
      fetched.push(candle);
      added += 1;
    }
    fetched.sort((a, b) => a.time - b.time);
    // Stop once the canonical tip covers the request — don't chase empty older pages.
    if (canonicalizeCandles(fetched, timeframe).length >= limit) break;
    const oldest = page[0]!.time;
    const newest = page[page.length - 1]!.time;
    const span = Math.max(TIMEFRAME_MS[timeframe], newest - oldest);
    if (end != null && oldest - TIMEFRAME_MS[timeframe] >= end && added === 0) break;
    end = oldest - (added === 0 ? span : TIMEFRAME_MS[timeframe]);
    if (added === 0) break;
    if (page.length < 20) break;
  }

  const series = canonicalizeCandles(fetched, timeframe).slice(-limit);
  // If a native interval is sparse/gapped (provider quirk), rebuild from the next finer TF.
  if (
    timeframe !== "1m" &&
    timeframe !== "5m" &&
    series.length < Math.min(48, Math.floor(limit * 0.35))
  ) {
    const finer: Timeframe | null =
      timeframe === "15m" ? "5m" : timeframe === "1h" ? "15m" : timeframe === "4h" ? "1h" : timeframe === "1d" ? "4h" : null;
    if (finer) {
      const source = await fetchMarginPadChartCandles(symbol, finer, {
        before: query.before,
        limit: Math.min(MAX_CANDLE_HISTORY, limit * Math.ceil(TIMEFRAME_MS[timeframe] / TIMEFRAME_MS[finer]) + 16),
      });
      const rebuilt = canonicalizeCandles(resampleFiveMinuteBars(source, timeframe), timeframe).slice(-limit);
      if (rebuilt.length > series.length) return rebuilt;
    }
  }
  return series;
}

class MarginPadHttpError extends Error {
  status: number;
  path: string;
  constructor(status: number, path: string) {
    super(`MarginPad request failed (${status}) for ${path}`);
    this.status = status;
    this.path = path;
  }
}

export class MarginPadProvider implements MarketProvider {
  private instruments: MarketInstrument[] = [];
  private previousRanks = new Map<string, number>();
  private candles = new Map<string, Candle[]>();
  private interval: ReturnType<typeof setInterval> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private status: MarketSnapshot["status"] = "connecting";
  private message = "Connecting to MarginPad public market data…";
  private bases: string[] = [];
  private screener = new Map<string, ScreenerRow>();
  private funding = new Map<string, number>();
  private openInterestUsd = new Map<string, number>();
  private openInterestChange = new Map<string, number | null>();
  private change24h = new Map<string, number>();
  private prices = new Map<string, number>();
  private liquidation = new Map<string, number>();
  private liquidationObserved = new Set<string>();
  private listeners = new Set<() => void>();
  private lastDiagnosticAt = 0;
  private lastRequestAt = 0;
  private candleCursor = 0;
  private backfillRunning = false;
  private noKlines = new Set<string>();
  private lastPersistAt = 0;
  private publishedAt = 0;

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

  private async throttle() {
    const wait = REQUEST_GAP_MS - (Date.now() - this.lastRequestAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.lastRequestAt = Date.now();
  }

  private async request<T>(path: string, attempt = 1): Promise<T> {
    await this.throttle();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    let response: Response;
    try {
      response = await fetch(`${runtimeConfig.marginpadRestUrl}${path}`, {
        cache: "no-store",
        signal: controller.signal,
        headers: { accept: "application/json" },
      });
    } catch (error) {
      clearTimeout(timer);
      const message = error instanceof Error ? error.message : "network error";
      if (attempt < MAX_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
        return this.request<T>(path, attempt + 1);
      }
      throw new Error(`MarginPad unreachable (${message}) for ${path}`);
    }
    clearTimeout(timer);
    if (response.status === 429 || response.status >= 500) {
      if (attempt < MAX_RETRIES) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1_000 : attempt * 1_500;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        return this.request<T>(path, attempt + 1);
      }
    }
    if (!response.ok) throw new MarginPadHttpError(response.status, path);
    const payload = (await response.json()) as Envelope<T> | T;
    if (payload && typeof payload === "object" && "ok" in payload) {
      const envelope = payload as Envelope<T>;
      if (envelope.ok === false) throw new Error(envelope.error?.message ?? `MarginPad error for ${path}`);
      return envelope.data as T;
    }
    return payload as T;
  }

  private async fetchKlines(base: string, query = "interval=5"): Promise<MpCandle[]> {
    if (this.noKlines.has(base)) return [];
    try {
      const rows = await this.request<MpCandle[]>(`/api/v1/klines?symbol=${encodeURIComponent(base)}&${query}`);
      return Array.isArray(rows) ? rows : [];
    } catch (error) {
      if (error instanceof MarginPadHttpError && error.status === 404) {
        // Only native 5m 404s mean the symbol has no history. Other intervals are resampled from 5m.
        if (query.includes("interval=5") && !query.includes("interval=15") && !query.includes("interval=30")) {
          this.noKlines.add(base);
          this.diagnostic(`[MarginPad] No klines for ${base}; keeping price-only row`, true);
        }
        return [];
      }
      throw error;
    }
  }

  async start() {
    this.stopped = false;
    try {
      const restored = await this.hydrate();
      if (restored) {
        this.status = "live";
        this.message = "Live MarginPad multi-exchange market data";
        this.emit();
        void this.persist(true);
        console.info(`[MarginPad] Restored ${this.instruments.length} symbols from shared store`);
      }
      await this.bootstrapUniverse();
      this.interval = setInterval(() => void this.refresh(), runtimeConfig.updateIntervalMs);
      void (async () => {
        await this.enrichLatestCandles();
        await this.backfillHistory();
      })();
    } catch (error) {
      this.status = "unavailable";
      this.message = error instanceof Error ? error.message : "Provider unavailable";
      console.error("[MarginPad] Provider unavailable", error);
      this.emit();
      if (!this.stopped) this.retryTimer = setTimeout(() => void this.start(), 5_000);
    }
  }

  stop() {
    this.stopped = true;
    if (this.interval) clearInterval(this.interval);
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  private toSymbol(base: string) {
    return `${base.toUpperCase()}USDT`;
  }

  private candleBucket(timeMs = Date.now()) {
    return Math.floor(timeMs / 300_000) * 300_000;
  }

  private toCandle(row: MpCandle): Candle {
    const close = Number(row.close);
    const baseVolume = Number(row.vol);
    return {
      time: klineTimeToMs(Number(row.time)),
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close,
      volume: Number.isFinite(baseVolume) && Number.isFinite(close) ? baseVolume * close : 0,
    };
  }

  private seedStubCandle(base: string) {
    const price = this.prices.get(base);
    if (!Number.isFinite(price) || !price || price <= 0) return;
    const symbol = this.toSymbol(base);
    if (this.candles.get(symbol)?.length) return;
    const time = this.candleBucket();
    this.candles.set(symbol, [{ time, open: price, high: price, low: price, close: price, volume: 0 }]);
  }

  private mergeCandles(symbol: string, rows: MpCandle[]) {
    const items = this.candles.get(symbol) ?? [];
    for (const row of rows) {
      const next = this.toCandle(row);
      const existing = items.findIndex((item) => item.time === next.time);
      if (existing >= 0) items[existing] = next;
      else items.push(next);
    }
    items.sort((a, b) => a.time - b.time);
    this.candles.set(symbol, items.slice(-HISTORY_TARGET));
  }

  private async loadLatestCandles(base: string) {
    const rows = await this.fetchKlines(base, "interval=5");
    if (rows.length) this.mergeCandles(this.toSymbol(base), rows);
  }

  private async loadOlderCandles(base: string, pages: number) {
    if (this.noKlines.has(base)) return;
    const symbol = this.toSymbol(base);
    const existing = this.candles.get(symbol) ?? [];
    let end = existing.length ? existing[0]!.time - 1 : undefined;
    for (let page = 0; page < pages; page++) {
      if (this.stopped) return;
      const query = end != null ? `interval=5&end=${end}` : "interval=5";
      const rows = await this.fetchKlines(base, query);
      if (!rows.length) break;
      this.mergeCandles(symbol, rows);
      const oldest = rows.reduce((min, row) => Math.min(min, Number(row.time)), Number.POSITIVE_INFINITY);
      const nextEnd = Math.floor(oldest * 1_000) - 1;
      if (!Number.isFinite(oldest) || (end != null && nextEnd >= end)) break;
      end = nextEnd;
      if (rows.length < 50) break;
    }
  }

  private selectBases(screenerRows: ScreenerRow[], oiCoins: OiRow[], fundingCoins: FundingRow[]) {
    const screenerBases = new Set(screenerRows.map((row) => row.s.toUpperCase()));
    const oiBases = new Set(oiCoins.map((row) => row.s.toUpperCase()));
    const fundingBases = new Set(fundingCoins.map((row) => row.s.toUpperCase()));

    // Prefer OI leaders that also appear on the screener — those almost always have klines.
    const oiRanked = oiCoins
      .filter((row) => row.s && Number(row.oiUsd) > 0 && !isDeniedBase(row.s) && screenerBases.has(row.s.toUpperCase()))
      .sort((a, b) => Number(b.oiUsd) - Number(a.oiUsd));

    if (oiRanked.length >= Math.min(10, runtimeConfig.symbolLimit)) {
      return oiRanked.slice(0, runtimeConfig.symbolLimit).map((row) => row.s.toUpperCase());
    }

    const preferred = screenerRows.filter((row) => {
      const base = row.s.toUpperCase();
      if (isDeniedBase(base)) return false;
      return oiBases.has(base) || fundingBases.has(base);
    });
    const pool = preferred.length >= Math.min(10, runtimeConfig.symbolLimit)
      ? preferred
      : screenerRows.filter((row) => !isDeniedBase(row.s));
    return pool.slice(0, runtimeConfig.symbolLimit).map((row) => row.s.toUpperCase());
  }

  private async bootstrapUniverse() {
    this.status = "connecting";
    this.message = "Connecting to MarginPad public market data…";
    this.emit();

    const screener = await this.request<{ rows: ScreenerRow[] }>("/api/v1/screener");
    const fundingPayload = await this.request<{ coins: FundingRow[] }>("/api/v1/funding").catch((error) => {
      console.warn("[MarginPad] Funding bootstrap skipped", error);
      return { coins: [] as FundingRow[] };
    });
    const oiPayload = await this.request<{ coins: OiRow[] }>("/api/v1/open-interest").catch((error) => {
      console.warn("[MarginPad] Open-interest bootstrap skipped", error);
      return { coins: [] as OiRow[] };
    });

    for (const row of fundingPayload.coins ?? []) {
      const base = row.s.toUpperCase();
      if (Number.isFinite(Number(row.funding))) this.funding.set(base, Number(row.funding));
      if (Number.isFinite(Number(row.price))) this.prices.set(base, Number(row.price));
      if (Number.isFinite(Number(row.oiUsd))) this.openInterestUsd.set(base, Number(row.oiUsd));
      if (Number.isFinite(Number(row.chg24h))) this.change24h.set(base, Number(row.chg24h));
    }
    for (const row of oiPayload.coins ?? []) {
      const base = row.s.toUpperCase();
      if (Number.isFinite(Number(row.oiUsd))) this.openInterestUsd.set(base, Number(row.oiUsd));
      if (row.oiChg24h != null && Number.isFinite(Number(row.oiChg24h))) this.openInterestChange.set(base, Number(row.oiChg24h));
      if (Number.isFinite(Number(row.price))) this.prices.set(base, Number(row.price));
      if (Number.isFinite(Number(row.chg24h))) this.change24h.set(base, Number(row.chg24h));
    }

    const screenerRows = [...(screener.rows ?? [])]
      .filter((row) => row.s && Number(row.vol) > 0)
      .sort((a, b) => Number(b.vol) - Number(a.vol));

    for (const row of screenerRows) {
      const base = row.s.toUpperCase();
      this.screener.set(base, row);
      if (Number.isFinite(Number(row.p))) this.prices.set(base, Number(row.p));
      if (Number.isFinite(Number(row.f))) this.funding.set(base, Number(row.f));
      if (Number.isFinite(Number(row.oi))) this.openInterestUsd.set(base, Number(row.oi));
      if (Number.isFinite(Number(row.chg))) this.change24h.set(base, Number(row.chg));
    }

    if (!this.bases.length) {
      this.bases = this.selectBases(screenerRows, oiPayload.coins ?? [], fundingPayload.coins ?? []);
    }
    console.info(
      `[MarginPad] Monitoring ${this.bases.length} symbols (screener=${screenerRows.length}, oi=${oiPayload.coins?.length ?? 0}, funding=${fundingPayload.coins?.length ?? 0})`,
    );

    for (const base of this.bases) this.seedStubCandle(base);
    this.publish();
    console.info(`[MarginPad] Published fast live snapshot for ${this.instruments.length} symbols`);
  }

  private async enrichLatestCandles() {
    let loaded = 0;
    for (const base of this.bases) {
      if (this.stopped) return;
      try {
        await this.loadLatestCandles(base);
        if (!this.noKlines.has(base)) loaded += 1;
        if (loaded > 0 && (loaded % FAST_PUBLISH_EVERY === 0 || base === this.bases.at(-1))) this.publish();
      } catch (error) {
        console.warn(`[MarginPad] Latest klines skipped for ${base}:`, error instanceof Error ? error.message : error);
      }
    }
    try {
      await this.ingestLiquidations();
      this.publish();
    } catch (error) {
      console.warn("[MarginPad] Liquidation feed skipped during enrich:", error instanceof Error ? error.message : error);
    }
    console.info(`[MarginPad] Live candle enrichment complete for ${loaded}/${this.bases.length} symbols`);
  }

  private async backfillHistory() {
    if (this.backfillRunning || this.stopped) return;
    this.backfillRunning = true;
    try {
      let completed = 0;
      for (const base of this.bases) {
        if (this.stopped) return;
        const existing = this.candles.get(this.toSymbol(base))?.length ?? 0;
        if (existing >= HISTORY_TARGET) {
          completed += 1;
          continue;
        }
        try {
          await this.loadOlderCandles(base, KLINE_PAGES_TARGET - 1);
          completed += 1;
          if (completed % FAST_PUBLISH_EVERY === 0 || completed === this.bases.length) this.publish();
        } catch (error) {
          console.warn(`[MarginPad] History backfill skipped for ${base}:`, error instanceof Error ? error.message : error);
        }
      }
      console.info(`[MarginPad] History backfill finished for ${completed}/${this.bases.length} symbols`);
      this.publish();
      void this.persist(true);
    } finally {
      this.backfillRunning = false;
    }
  }

  private async ingestLiquidations() {
    const payload = await this.request<{ events?: LiqEvent[] } | LiqEvent[]>("/api/v1/feed");
    const events = Array.isArray(payload) ? payload : (payload.events ?? []);
    for (const event of events) {
      const base = String(event.symbol ?? "").toUpperCase();
      if (!base || !this.bases.includes(base)) continue;
      const notional = Number(event.notional);
      if (!Number.isFinite(notional) || notional <= 0) continue;
      this.liquidation.set(base, (this.liquidation.get(base) ?? 0) + notional);
      this.liquidationObserved.add(base);
    }
  }

  private async refreshLatestCandles() {
    if (!this.bases.length) return;
    let attempts = 0;
    let refreshed = 0;
    while (refreshed < KLINE_REFRESH_BATCH && attempts < this.bases.length) {
      if (this.stopped) return;
      const base = this.bases[this.candleCursor % this.bases.length]!;
      this.candleCursor += 1;
      attempts += 1;
      if (this.noKlines.has(base)) continue;
      try {
        const rows = await this.fetchKlines(base, "interval=5");
        if (rows.length) {
          this.mergeCandles(this.toSymbol(base), rows.slice(-24));
          refreshed += 1;
        }
      } catch (error) {
        console.warn(`[MarginPad] Candle refresh skipped for ${base}:`, error instanceof Error ? error.message : error);
      }
    }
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
    // Same clock-time windows across days. 7 days is enough to publish; 14 is ideal.
    return comparableVolumes.length >= 7 ? baseline : { ...baseline, normalVolume: null, multiplier: null };
  }

  private publish() {
    const raw = this.bases.flatMap((base) => {
      const symbol = this.toSymbol(base);
      const series = this.candles.get(symbol) ?? [];
      if (!series.length) return [];
      const latest = series.at(-1)!;
      const livePrice = this.prices.get(base);
      const price = Number.isFinite(livePrice) && (livePrice ?? 0) > 0 ? (livePrice as number) : latest.close;
      const at = (steps: number) => series.at(-1 - steps)?.close ?? price;
      const pct = (then: number) => (price / then - 1) * 100;
      const volume = latest.volume;
      const baseline = this.completeBaseline("5m", volume, this.comparableVolumes(series, 1));
      const oiRaw = this.openInterestUsd.get(base);
      const oi = oiRaw != null && Number.isFinite(oiRaw) ? oiRaw : null;
      const oiChangeRaw = this.openInterestChange.get(base);
      const oiChange = oiChangeRaw != null && Number.isFinite(oiChangeRaw) ? oiChangeRaw : null;
      const fundingRaw = this.funding.get(base);
      const fundingRate = fundingRaw != null && Number.isFinite(fundingRaw) ? fundingRaw : null;
      const liquidations = this.liquidation.get(base) ?? 0;
      const derivatives = {
        openInterestUsd: oi,
        openInterestChange: oiChange,
        fundingRate,
        liquidationsUsd: liquidations || null,
        liquidationStatus: this.liquidationObserved.has(base)
          ? ("ready" as const)
          : ("collecting" as const),
      };
      const price5m = series.length > 1 ? pct(at(1)) : null;
      const score = scoreMarket(baseline.multiplier, price5m, oiChange, liquidations);
      return [
        {
          symbol,
          baseAsset: base,
          price,
          priceChanges: {
            "5m": price5m,
            "15m": series.length > 3 ? pct(at(3)) : null,
            "1h": series.length > 12 ? pct(at(12)) : null,
            "24h": this.change24h.has(base) ? (this.change24h.get(base) ?? null) : null,
          },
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
    this.status = "live";
    this.publishedAt = Date.now();
    this.message = this.backfillRunning
      ? "Live MarginPad data — collecting volume baselines…"
      : "Live MarginPad multi-exchange market data";
    this.emit();
    void this.persist();
  }

  private async hydrate() {
    const state = await loadCollectorState();
    if (!state?.bases.length || !state.snapshot.instruments.length) return false;
    this.bases = state.bases;
    this.previousRanks = new Map(state.previousRanks);
    this.candles = new Map(state.candles);
    this.prices = new Map(state.prices);
    this.funding = new Map(state.funding);
    this.openInterestUsd = new Map(state.openInterestUsd);
    this.openInterestChange = new Map(state.openInterestChange);
    this.change24h = new Map(state.change24h);
    this.liquidation = new Map(state.liquidation);
    this.liquidationObserved = new Set(state.liquidationObserved);
    this.noKlines = new Set(state.noKlines);
    this.instruments = state.snapshot.instruments;
    this.status = state.snapshot.status === "unavailable" ? "live" : state.snapshot.status;
    this.message = state.snapshot.message ?? this.message;
    this.publishedAt = state.snapshot.updatedAt;
    return true;
  }

  private exportState(): PersistedCollectorState {
    return {
      version: 1,
      savedAt: Date.now(),
      bases: this.bases,
      previousRanks: [...this.previousRanks.entries()],
      candles: [...this.candles.entries()],
      prices: [...this.prices.entries()],
      funding: [...this.funding.entries()],
      openInterestUsd: [...this.openInterestUsd.entries()],
      openInterestChange: [...this.openInterestChange.entries()],
      change24h: [...this.change24h.entries()],
      liquidation: [...this.liquidation.entries()],
      liquidationObserved: [...this.liquidationObserved],
      noKlines: [...this.noKlines],
      snapshot: this.getSnapshot(),
    };
  }

  private async persist(force = false) {
    if (!this.instruments.length) return;
    if (!force && Date.now() - this.lastPersistAt < 1_000) return;
    this.lastPersistAt = Date.now();
    try {
      await saveCollectorState(this.exportState());
    } catch (error) {
      console.warn("[MarginPad] Failed to persist shared state", error);
    }
  }

  private async refresh() {
    try {
      const screener = await this.request<{ rows: ScreenerRow[] }>("/api/v1/screener");

      for (const row of screener.rows ?? []) {
        const base = row.s.toUpperCase();
        this.screener.set(base, row);
        if (Number.isFinite(Number(row.p))) this.prices.set(base, Number(row.p));
        if (Number.isFinite(Number(row.f))) this.funding.set(base, Number(row.f));
        if (Number.isFinite(Number(row.chg))) this.change24h.set(base, Number(row.chg));
        const previousOi = this.openInterestUsd.get(base);
        const nextOi = Number(row.oi);
        if (Number.isFinite(nextOi)) {
          if (previousOi && previousOi > 0 && nextOi !== previousOi) this.openInterestChange.set(base, (nextOi / previousOi - 1) * 100);
          this.openInterestUsd.set(base, nextOi);
        }
      }

      try {
        const oiPayload = await this.request<{ coins: OiRow[] }>("/api/v1/open-interest");
        for (const row of oiPayload.coins ?? []) {
          const base = row.s.toUpperCase();
          if (Number.isFinite(Number(row.oiUsd))) this.openInterestUsd.set(base, Number(row.oiUsd));
          if (row.oiChg24h != null && Number.isFinite(Number(row.oiChg24h))) this.openInterestChange.set(base, Number(row.oiChg24h));
          if (Number.isFinite(Number(row.price))) this.prices.set(base, Number(row.price));
          if (Number.isFinite(Number(row.chg24h))) this.change24h.set(base, Number(row.chg24h));
        }
      } catch (error) {
        console.warn("[MarginPad] Open-interest refresh skipped", error);
      }

      await this.ingestLiquidations();
      await this.refreshLatestCandles();
      this.publish();
      this.diagnostic(`[Scanner] MarginPad snapshot for ${this.instruments.length} symbols`);
    } catch (error) {
      this.status = this.instruments.length ? "reconnecting" : "unavailable";
      this.message = error instanceof Error ? error.message : "Provider unavailable";
      console.error("[MarginPad] Refresh failed; preserving last known snapshot", error);
      this.emit();
    }
  }

  getSnapshot(): MarketSnapshot {
    return {
      mode: "live",
      status: this.status,
      updatedAt: this.publishedAt || Date.now(),
      instruments: this.instruments,
      message: this.message,
      source: "marginpad",
      sourceLabel: providerLabels.marginpad,
    };
  }

  private resampleFromFiveMinute(rows: Candle[], timeframe: Timeframe): Candle[] {
    const bucket = TIMEFRAME_MS[timeframe];
    if (bucket <= TIMEFRAME_MS["5m"]) return rows;
    const grouped = new Map<number, Candle>();
    for (const row of rows) {
      const time = Math.floor(row.time / bucket) * bucket;
      const prev = grouped.get(time);
      if (!prev) {
        grouped.set(time, { ...row, time });
        continue;
      }
      prev.high = Math.max(prev.high, row.high);
      prev.low = Math.min(prev.low, row.low);
      prev.close = row.close;
      prev.volume += row.volume;
    }
    return [...grouped.values()].sort((a, b) => a.time - b.time);
  }

  async getCandles(symbol: string, timeframe: Timeframe, query: CandleQuery = {}): Promise<Candle[]> {
    const base = symbol.replace(/USDT$/i, "").toUpperCase();
    this.noKlines.delete(base);
    if (!query.before) {
      try {
        await this.loadLatestCandles(base);
      } catch {
        /* serve whatever history we already have */
      }
    }
    const limit = Math.min(query.limit ?? 240, MAX_CANDLE_HISTORY);
    const ratio = Math.max(1, Math.round(TIMEFRAME_MS[timeframe] / TIMEFRAME_MS["5m"]));
    const need = Math.min(MAX_CANDLE_HISTORY, Math.max(limit * ratio, 80));
    let source = [...(this.candles.get(symbol) ?? [])];
    if (query.before) source = source.filter((candle) => candle.time < query.before!);
    const stub = source.length <= 1 && (source[0]?.volume ?? 0) === 0;
    if (stub || source.length < Math.min(need, 40)) {
      const fetched: Candle[] = [];
      let end = query.before;
      while (fetched.length < need) {
        const qs = end != null ? `interval=5&end=${end}` : "interval=5";
        const rows = await this.fetchKlines(base, qs);
        if (!rows.length) break;
        const page = rows.map((row) => this.toCandle(row)).sort((a, b) => a.time - b.time);
        for (const candle of page) {
          if (!fetched.some((item) => item.time === candle.time)) fetched.push(candle);
        }
        fetched.sort((a, b) => a.time - b.time);
        const oldest = page[0]!.time;
        const nextEnd = oldest - 1;
        if (end != null && nextEnd >= end) break;
        end = nextEnd;
        if (page.length < 40) break;
      }
      if (fetched.length) source = fetched;
    }
    const series = this.resampleFromFiveMinute(source, timeframe);
    if (series.length) return series.slice(-limit);
    return fetchMarginPadChartCandles(symbol, timeframe, query);
  }
}
