import { analyzeSymbol } from "@/lib/analysis/bias-engine";
import { getCollector } from "@/lib/data/collector";
import { ANALYSIS_LOOKBACK, ALL_TIMEFRAMES } from "@/lib/timeframes";
import type { Timeframe } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const collector = await getCollector();
  const snapshot = collector.getSnapshot();
  const instrument = snapshot.instruments.find((item) => item.symbol === symbol.toUpperCase()) ?? null;
  const slices = await Promise.all(
    ALL_TIMEFRAMES.map(async (timeframe: Timeframe) => ({
      timeframe,
      candles: await collector.getCandles(symbol.toUpperCase(), timeframe, { limit: ANALYSIS_LOOKBACK[timeframe] }),
    })),
  );
  return Response.json(analyzeSymbol(instrument, slices), {
    headers: { "Cache-Control": "no-store" },
  });
}
