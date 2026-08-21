import { getCollector } from "@/lib/data/collector";

export const runtime = "nodejs";
export async function GET() {
  const collector = await getCollector();
  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = () => controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(collector.getSnapshot())}\n\n`));
      send();
      unsubscribe = collector.subscribe?.(send) ?? (() => {});
    },
    cancel() {
      unsubscribe();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
