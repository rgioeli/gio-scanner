export async function register() {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getCollector } = await import("@/lib/data/collector");
  await getCollector();
}
