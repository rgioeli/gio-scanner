import { getCollector } from "@/lib/data/collector";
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
  const collector = await getCollector();
  const candles = await collector.getCandles(symbol.toUpperCase(), timeframe, {
    before: before ? Number(before) : undefined,
    limit: limit ? Number(limit) : undefined,
  });
  return Response.json(candles, {
    headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
  });
}
