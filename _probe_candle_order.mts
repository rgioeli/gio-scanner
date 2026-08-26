import { fetchMarginPadChartCandles } from "./lib/data/providers/marginpad-provider.ts";
import { MA_HISTORY_BARS } from "./lib/strategies/ma/config.ts";

for (const tf of ["1m", "5m", "15m", "1d"] as const) {
  const candles = await fetchMarginPadChartCandles("BTCUSDT", tf, { limit: MA_HISTORY_BARS });
  let bad: { i: number; t: number; p: number } | null = null;
  for (let i = 1; i < candles.length; i++) {
    if (candles[i]!.time <= candles[i - 1]!.time) {
      bad = { i, t: candles[i]!.time, p: candles[i - 1]!.time };
      break;
    }
  }
  const secs = candles.map((c) => Math.floor(c.time / 1000));
  let badSec: { i: number; t: number; p: number } | null = null;
  for (let i = 1; i < secs.length; i++) {
    if (secs[i]! <= secs[i - 1]!) {
      badSec = { i, t: secs[i]!, p: secs[i - 1]! };
      break;
    }
  }
  console.log(
    JSON.stringify({
      tf,
      n: candles.length,
      firstMs: candles[0]?.time,
      lastMs: candles.at(-1)?.time,
      ascending: !bad,
      bad,
      badSec,
      head: candles.slice(0, 2).map((c) => ({ ms: c.time, s: Math.floor(c.time / 1000) })),
      tail: candles.slice(-2).map((c) => ({ ms: c.time, s: Math.floor(c.time / 1000) })),
    }),
  );
}
