import { getCollector, peekCollector } from "@/lib/data/collector";
import { getCachedChartCandles } from "@/lib/data/chart-candle-cache";
import { isTimeframe } from "@/lib/timeframes";
import type { Timeframe } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ symbol: string }> }) {
  try {
    const { symbol } = await params;
    const url = new URL(request.url);
    const tf = url.searchParams.get("timeframe");
    const timeframe: Timeframe = isTimeframe(tf) ? tf : "5m";
    const before = url.searchParams.get("before");
    const limit = url.searchParams.get("limit");
    const query = {
      before: before ? Number(before) : undefined,
      limit: limit ? Number(limit) : undefined,
    };
    let candles = await getCachedChartCandles(symbol.toUpperCase(), timeframe, query);
    if (!candles.length) {
      const collector = peekCollector() ?? (await getCollector().catch(() => undefined));
      if (collector) candles = await collector.getCandles(symbol.toUpperCase(), timeframe, query);
    }
    return Response.json(candles, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    });
  } catch {
    return Response.json([], {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    });
  }
}
