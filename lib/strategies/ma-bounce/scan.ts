import { getCachedChartCandles } from "@/lib/data/chart-candle-cache";
import { getCollector, peekCollector } from "@/lib/data/collector";
import { evaluateSymbolTimeframe } from "@/lib/strategies/ma/scan";
import { MA_HISTORY_BARS, MA_REQUIRED_CLOSED_BARS } from "@/lib/strategies/ma/config";
import { countClosedCandles } from "@/lib/strategies/ma/readiness";
import { bounceFingerprint, getCachedBounce, setCachedBounce } from "./cache";
import { evaluateMaBounce, toBounceSummary } from "./evaluate";
import type { MaBounceResult, MaBounceSummary } from "./types";

async function loadCandles(symbol: string, timeframe: "1m" | "5m" | "15m" | "30m") {
  let candles = await getCachedChartCandles(symbol, timeframe, { limit: MA_HISTORY_BARS });
  if (countClosedCandles(candles) < MA_REQUIRED_CLOSED_BARS) {
    const collector = peekCollector() ?? (await getCollector().catch(() => undefined));
    if (collector) {
      const fromCollector = await collector.getCandles(symbol, timeframe, { limit: MA_HISTORY_BARS });
      if (fromCollector.length > candles.length) candles = fromCollector;
    }
  }
  return candles;
}

export async function evaluateSymbolBounce(symbol: string): Promise<MaBounceResult> {
  const candles1m = await loadCandles(symbol, "1m");
  const fp = bounceFingerprint(candles1m);
  const cached = getCachedBounce(symbol, fp);
  if (cached) return cached;

  const [r5, r15, r30] = await Promise.all([
    evaluateSymbolTimeframe(symbol, "5m"),
    evaluateSymbolTimeframe(symbol, "15m"),
    evaluateSymbolTimeframe(symbol, "30m"),
  ]);

  const result = evaluateMaBounce({
    symbol,
    candles1m,
    htf: { "5m": r5, "15m": r15, "30m": r30 },
  });
  setCachedBounce(symbol, fp, result, toBounceSummary(result));
  return result;
}

export async function scanMaBounceUniverse(options?: {
  symbols?: string[];
}): Promise<{ summaries: MaBounceSummary[]; updatedAt: number; count: number }> {
  const collector = peekCollector() ?? (await getCollector().catch(() => undefined));
  const snapshot = collector?.getSnapshot();
  const instruments = snapshot?.instruments ?? [];
  const symbols = options?.symbols?.length
    ? options.symbols.map((s) => s.toUpperCase())
    : instruments.map((i) => i.symbol);

  const summaries: MaBounceSummary[] = [];
  const queue = [...symbols];
  const workers = Array.from({ length: Math.min(4, queue.length || 1) }, async () => {
    while (queue.length) {
      const symbol = queue.shift();
      if (!symbol) break;
      try {
        const result = await evaluateSymbolBounce(symbol);
        summaries.push(toBounceSummary(result));
      } catch {
        /* skip symbol on fetch failure */
      }
    }
  });
  await Promise.all(workers);
  summaries.sort((a, b) => b.priority - a.priority);
  return { summaries, updatedAt: Date.now(), count: summaries.length };
}
