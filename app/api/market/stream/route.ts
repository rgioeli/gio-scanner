import { getCollector, peekCollector } from "@/lib/data/collector";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  peekCollector();
  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const sendSnapshot = (snapshot: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`));
        } catch {
          unsubscribe();
        }
      };
      const sendFrom = (collector: ReturnType<typeof peekCollector>) => {
        if (!collector) return;
        sendSnapshot(collector.getSnapshot());
      };

      sendFrom(peekCollector());
      void getCollector().then((collector) => {
        sendFrom(collector);
        unsubscribe = collector.subscribe?.(() => sendFrom(collector)) ?? (() => {});
      });
    },
    cancel() {
      unsubscribe();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform, no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
