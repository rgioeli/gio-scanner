import { evaluateSymbolBounce, scanMaBounceUniverse } from "@/lib/strategies/ma-bounce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const symbol = url.searchParams.get("symbol")?.toUpperCase();
    if (symbol) {
      const result = await evaluateSymbolBounce(symbol);
      return Response.json(
        { result, updatedAt: Date.now() },
        { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } },
      );
    }
    const symbols = url.searchParams.get("symbols")?.split(",").map((s) => s.trim()).filter(Boolean);
    const payload = await scanMaBounceUniverse({ symbols });
    return Response.json(payload, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    });
  } catch (error) {
    return Response.json(
      {
        summaries: [],
        updatedAt: Date.now(),
        count: 0,
        error: error instanceof Error ? error.message : "bounce scan failed",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
