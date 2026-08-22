import { getCollector } from "@/lib/data/collector";
import type { Timeframe } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const collector = await getCollector();
  const timeframe = (["5m", "15m", "1h", "4h"].includes(new URL(_.url).searchParams.get("timeframe") ?? "")
    ? new URL(_.url).searchParams.get("timeframe")
    : "5m") as Timeframe;
  return Response.json(await collector.getCandles(symbol.toUpperCase(), timeframe), {
    headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
  });
}
