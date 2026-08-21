import { getCollector } from "@/lib/data/collector";

export const runtime = "nodejs";
export async function GET() { const collector = await getCollector(); return Response.json(collector.getSnapshot(), { headers: { "Cache-Control": "no-store" } }); }
