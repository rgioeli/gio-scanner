import { runtimeConfig } from "@/lib/config";
import { CoinWorkspace } from "@/components/coin-workspace";

export default async function CoinPage({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  return <CoinWorkspace key={symbol.toUpperCase()} symbol={symbol.toUpperCase()} courseLinks={runtimeConfig.courseLinks} />;
}
