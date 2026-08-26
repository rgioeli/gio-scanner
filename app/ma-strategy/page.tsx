import { Suspense } from "react";
import { MaStrategyWorkspace } from "@/components/ma-strategy-workspace";
import { isTimeframe } from "@/lib/timeframes";
import type { Timeframe } from "@/lib/types";

export default async function MaStrategyPage({
  searchParams,
}: {
  searchParams: Promise<{ symbol?: string; tf?: string }>;
}) {
  const params = await searchParams;
  const symbol = (params.symbol ?? "BTCUSDT").toUpperCase();
  const tf = params.tf && isTimeframe(params.tf) ? (params.tf as Timeframe) : "15m";
  return (
    <Suspense fallback={<div className="ma-app"><div className="ma-empty">Loading MA strategy…</div></div>}>
      <MaStrategyWorkspace initialSymbol={symbol} initialTf={tf} />
    </Suspense>
  );
}
