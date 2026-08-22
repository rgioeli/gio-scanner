import { getCollector } from "@/lib/data/collector";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const collector = await getCollector();
  return Response.json(collector.getSnapshot(), { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
}
