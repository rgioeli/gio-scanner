import { getCollector, peekCollector } from "@/lib/data/collector";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  peekCollector();
  const ready = getCollector();
  const collector = await Promise.race([
    ready,
    new Promise<ReturnType<typeof peekCollector>>((resolve) => {
      setTimeout(() => resolve(peekCollector()), 2_500);
    }),
  ]);
  const snapshot = (collector ?? peekCollector())?.getSnapshot() ?? {
    mode: "live" as const,
    status: "connecting" as const,
    updatedAt: Date.now(),
    instruments: [],
    message: "Connecting to the shared market feed…",
  };
  return Response.json(snapshot, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
}
