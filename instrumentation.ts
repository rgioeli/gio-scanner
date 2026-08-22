export async function register() {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") return;
  const { peekCollector } = await import("@/lib/data/collector");
  peekCollector();
}
