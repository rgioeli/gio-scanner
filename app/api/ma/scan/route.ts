import { scanMaStrategyUniverse } from "@/lib/strategies/ma/scan";
import type { MaScanFilter } from "@/lib/strategies/ma/types";
import { isTimeframe } from "@/lib/timeframes";
import type { Timeframe } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FILTERS = new Set([
  "any",
  "bullish",
  "bearish",
  "approaching",
  "shift",
  "recent_cross",
  "cross_100_200",
  "full_alignment",
  "perfect_stack",
  "none",
]);

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const filterRaw = url.searchParams.get("filter") ?? "any";
    const filter = (FILTERS.has(filterRaw) ? filterRaw : "any") as MaScanFilter;
    const tfs = url.searchParams.get("timeframes");
    const timeframes = tfs
      ? tfs
          .split(",")
          .map((t) => t.trim())
          .filter(isTimeframe)
      : undefined;
    const symbols = url.searchParams.get("symbols")?.split(",").map((s) => s.trim()).filter(Boolean);
    const payload = await scanMaStrategyUniverse({ filter, timeframes: timeframes as Timeframe[] | undefined, symbols });
    return Response.json(payload, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    });
  } catch (error) {
    return Response.json(
      { summaries: [], updatedAt: Date.now(), count: 0, error: error instanceof Error ? error.message : "scan failed" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
