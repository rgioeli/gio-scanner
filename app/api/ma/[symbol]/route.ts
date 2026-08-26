import { getMaSymbolDetail } from "@/lib/strategies/ma/scan";
import { higherTfContext, mtfDirectionMap } from "@/lib/strategies/ma/summary";
import { isTimeframe } from "@/lib/timeframes";
import type { Timeframe } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ symbol: string }> }) {
  try {
    const { symbol: raw } = await params;
    const symbol = raw.toUpperCase();
    const url = new URL(request.url);
    const tfRaw = url.searchParams.get("tf") ?? "15m";
    const timeframe: Timeframe = isTimeframe(tfRaw) ? tfRaw : "15m";
    const detail = await getMaSymbolDetail(symbol, timeframe);
    const map = mtfDirectionMap(detail.results);
    const context = higherTfContext(timeframe, detail.results);
    return Response.json(
      {
        symbol,
        timeframe,
        selected: detail.selected,
        results: detail.results,
        summary: detail.summary,
        candles: detail.candles,
        directionMap: map,
        context,
      },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "detail failed" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
