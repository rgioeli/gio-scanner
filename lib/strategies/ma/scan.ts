import { getCachedChartCandles } from "@/lib/data/chart-candle-cache";
import { getCollector, peekCollector } from "@/lib/data/collector";
import { ALL_TIMEFRAMES } from "@/lib/timeframes";
import type { Candle, Timeframe } from "@/lib/types";
import { MA_HISTORY_BARS, MA_REQUIRED_CLOSED_BARS } from "./config";
import { candleFingerprint, getCachedMaResult, getCachedMaSummary, setCachedMaResult, setCachedMaSummary } from "./cache";
import { evaluateMaStrategy } from "./evaluate";
import { countClosedCandles } from "./readiness";
import { buildCoinSummary, filterSummaries } from "./summary";
import type { MaCoinSummary, MaScanFilter, MaStrategyResult } from "./types";

async function loadCandles(
  symbol: string,
  timeframe: Timeframe,
): Promise<{ candles: Candle[]; providerError: boolean }> {
  try {
    let candles = await getCachedChartCandles(symbol, timeframe, { limit: MA_HISTORY_BARS });
    if (countClosedCandles(candles) < MA_REQUIRED_CLOSED_BARS) {
      const collector = peekCollector() ?? (await getCollector().catch(() => undefined));
      if (collector) {
        const fromCollector = await collector.getCandles(symbol, timeframe, { limit: MA_HISTORY_BARS });
        if (fromCollector.length > candles.length) candles = fromCollector;
      }
    }
    return { candles, providerError: false };
  } catch {
    return { candles: [], providerError: true };
  }
}

export async function evaluateSymbolTimeframe(symbol: string, timeframe: Timeframe): Promise<MaStrategyResult> {
  const { candles, providerError } = await loadCandles(symbol, timeframe);
  const fp = candleFingerprint(candles);
  const cached = getCachedMaResult(symbol, timeframe, fp);
  if (cached) return cached;

  // Historical fetch already completed here. Empty → provider error; short → insufficient.
  const result = evaluateMaStrategy({
    symbol,
    timeframe,
    candles,
    providerError: providerError || candles.length === 0,
    loading: false,
  });
  setCachedMaResult(symbol, timeframe, fp, result);
  return result;
}

export async function evaluateSymbolAllTimeframes(symbol: string): Promise<MaStrategyResult[]> {
  const out: MaStrategyResult[] = [];
  for (const tf of ALL_TIMEFRAMES) {
    out.push(await evaluateSymbolTimeframe(symbol, tf));
  }
  return out;
}

export async function scanMaStrategyUniverse(options?: {
  filter?: MaScanFilter;
  symbols?: string[];
  timeframes?: Timeframe[];
}): Promise<{ summaries: MaCoinSummary[]; updatedAt: number; count: number }> {
  const collector = peekCollector() ?? (await getCollector().catch(() => undefined));
  const snapshot = collector?.getSnapshot();
  const instruments = snapshot?.instruments ?? [];
  const symbols = options?.symbols?.length
    ? options.symbols.map((s) => s.toUpperCase())
    : instruments.map((i) => i.symbol);
  const timeframes = options?.timeframes?.length ? options.timeframes : ALL_TIMEFRAMES;
  const summaries: MaCoinSummary[] = [];
  const bySymbol = new Map<string, MaStrategyResult[]>();

  const queue = [...symbols];
  const workers = Array.from({ length: Math.min(4, queue.length || 1) }, async () => {
    while (queue.length) {
      const symbol = queue.shift();
      if (!symbol) break;
      const results: MaStrategyResult[] = [];
      for (const tf of timeframes) {
        results.push(await evaluateSymbolTimeframe(symbol, tf));
      }
      bySymbol.set(symbol, results);
      const summary = buildCoinSummary(symbol, results);
      setCachedMaSummary(symbol, summary);
      summaries.push(summary);
    }
  });
  await Promise.all(workers);

  const filter = options?.filter ?? "any";
  const filtered = filter === "any" ? summaries : filterSummaries(summaries, filter, bySymbol);

  filtered.sort((a, b) => b.priority - a.priority || a.symbol.localeCompare(b.symbol));
  return { summaries: filtered, updatedAt: Date.now(), count: filtered.length };
}

export async function getMaSymbolDetail(symbol: string, timeframe: Timeframe) {
  const results = await evaluateSymbolAllTimeframes(symbol);
  const selected = results.find((r) => r.timeframe === timeframe) ?? (await evaluateSymbolTimeframe(symbol, timeframe));
  const { candles } = await loadCandles(symbol, timeframe);
  return { results, selected, candles, summary: buildCoinSummary(symbol, results) };
}

export function peekMaSummaries(symbols: string[]): MaCoinSummary[] {
  return symbols.map((s) => getCachedMaSummary(s)).filter((s): s is MaCoinSummary => Boolean(s));
}
