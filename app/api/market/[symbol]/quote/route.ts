import { runtimeConfig } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const base = symbol.replace(/USDT$/i, "").toUpperCase();
  const response = await fetch(`${runtimeConfig.marginpadRestUrl}/api/bot/v1/price?symbol=${encodeURIComponent(base)}`, {
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    return Response.json({ price: null }, { status: 200, headers: { "Cache-Control": "no-store" } });
  }
  const payload = (await response.json()) as { price?: number; data?: { price?: number } };
  const price = Number(payload.price ?? payload.data?.price);
  return Response.json(
    { price: Number.isFinite(price) && price > 0 ? price : null, source: "marginpad-kline-feed" },
    { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } },
  );
}
