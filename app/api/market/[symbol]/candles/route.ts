import { getCollector } from "@/lib/data/collector";
import { fetchMarginPadChartCandles } from "@/lib/data/providers/marginpad-provider";
import { isTimeframe } from "@/lib/timeframes";
import type { Timeframe } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ symbol: string }> }) {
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
  // Chart requests always merge a fresh MarginPad kline page. Collector cache can lag
  // several minutes behind the forming bar, which froze the coin page.
  let candles = await fetchMarginPadChartCandles(symbol.toUpperCase(), timeframe, query);
  if (!candles.length) {
    const collector = await getCollector();
    candles = await collector.getCandles(symbol.toUpperCase(), timeframe, query);
  }
  return Response.json(candles, {
    headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
  });
}
