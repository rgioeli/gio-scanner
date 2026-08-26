import type { Timeframe } from "@/lib/types";
import { ALL_TIMEFRAMES } from "@/lib/timeframes";
import { compactBadge, rankScore } from "./score";
import { stateDirection, stateLabel } from "./state";
import type { MaCoinSummary, MaScanFilter, MaStrategyResult } from "./types";
import { matchesFilter } from "./score";

export function buildCoinSummary(symbol: string, results: MaStrategyResult[]): MaCoinSummary {
  const timeframeStates: MaCoinSummary["timeframeStates"] = {};
  let best: { result: MaStrategyResult; score: number } | null = null;

  for (const result of results) {
    const dir = stateDirection(result.state);
    timeframeStates[result.timeframe] = {
      state: result.state,
      label: result.ready ? stateLabel(result.state) : (result.strongestCurrentEvent?.label ?? stateLabel(result.state)),
      direction: dir,
      readiness: result.readiness,
      requiredClosedBars: result.requiredClosedBars,
      availableClosedBars: result.availableClosedBars,
    };
    if (!result.ready) continue;
    const age =
      result.crossEvents.find((e) => e.status === "CONFIRMED" && (e.recency === "JUST_CROSSED" || e.recency === "RECENT"))
        ?.barsAgo ?? result.crossEvents.find((e) => e.status === "CONFIRMED")?.barsAgo ?? null;
    const priority = result.strongestCurrentEvent?.priority ?? 0;
    const score = rankScore(priority, result.timeframe, age);
    if (!best || score > best.score) best = { result, score };
  }

  if (!best || (best.result.strongestCurrentEvent?.kind ?? "NEUTRAL") === "NEUTRAL") {
    return {
      symbol,
      strongestEvent: "NEUTRAL",
      strongestLabel: "No Setup",
      strongestTimeframe: null,
      direction: "neutral",
      state: "NEUTRAL",
      eventAge: null,
      priority: 0,
      timeframeStates,
    };
  }

  const r = best.result;
  const event = r.strongestCurrentEvent!;
  return {
    symbol,
    strongestEvent: event.kind,
    strongestLabel: compactBadge(stateLabel(r.state), r.timeframe, event.direction),
    strongestTimeframe: r.timeframe,
    direction: event.direction,
    state: r.state,
    eventAge:
      r.crossEvents.find((e) => e.status === "CONFIRMED" && (e.recency === "JUST_CROSSED" || e.recency === "RECENT"))
        ?.barsAgo ?? null,
    priority: event.priority,
    timeframeStates,
  };
}

export function filterSummaries(rows: MaCoinSummary[], filter: MaScanFilter, bySymbolResults?: Map<string, MaStrategyResult[]>): MaCoinSummary[] {
  if (filter === "any") return rows.filter((r) => r.strongestEvent !== "NEUTRAL");
  if (filter === "none") return rows.filter((r) => r.strongestEvent === "NEUTRAL");
  if (filter === "bullish") return rows.filter((r) => r.direction === "bullish");
  if (filter === "bearish") return rows.filter((r) => r.direction === "bearish");
  if (!bySymbolResults) {
    if (filter === "full_alignment") {
      return rows.filter(
        (r) =>
          r.state === "BULLISH_200_ALIGNMENT" ||
          r.state === "BEARISH_200_ALIGNMENT" ||
          r.state.includes("PERFECT_"),
      );
    }
    if (filter === "perfect_stack") return rows.filter((r) => r.state.includes("PERFECT_"));
    if (filter === "approaching" || filter === "shift") {
      return rows.filter((r) => /SHIFT|RECOVERY/i.test(r.state) || /NEAR/i.test(r.strongestLabel));
    }
    if (filter === "cross_100_200") return rows.filter((r) => /100\/200/i.test(r.strongestLabel));
    if (filter === "recent_cross") return rows.filter((r) => /CROSS|SHIFT|RECOVERY/i.test(r.strongestLabel));
    return rows;
  }
  return rows.filter((row) => {
    const results = bySymbolResults.get(row.symbol) ?? [];
    return results.some((r) => matchesFilter(r, filter));
  });
}

export function mtfDirectionMap(results: MaStrategyResult[]) {
  const order = ALL_TIMEFRAMES;
  const rows = order.map((tf) => {
    const hit = results.find((r) => r.timeframe === tf);
    return {
      timeframe: tf as Timeframe,
      state: hit?.state ?? "INSUFFICIENT_DATA",
      label: hit
        ? hit.ready
          ? stateLabel(hit.state)
          : (hit.strongestCurrentEvent?.label ?? hit.reason ?? stateLabel(hit.state))
        : "Loading MA history",
      direction: hit ? stateDirection(hit.state) : ("neutral" as const),
      tone: hit?.state ?? "INSUFFICIENT_DATA",
      readiness: hit?.readiness,
      requiredClosedBars: hit?.requiredClosedBars,
      availableClosedBars: hit?.availableClosedBars,
    };
  });
  const bullish = rows.filter((r) => r.direction === "bullish").length;
  const bearish = rows.filter((r) => r.direction === "bearish").length;
  const neutral = rows.length - bullish - bearish;
  return { rows, bullish, bearish, neutral };
}

export function higherTfContext(selected: Timeframe, results: MaStrategyResult[]) {
  const order = ALL_TIMEFRAMES;
  const idx = order.indexOf(selected);
  const higher = order.slice(idx + 1);
  const selectedResult = results.find((r) => r.timeframe === selected);
  if (!selectedResult) return { tag: "NONE" as const, detail: "" };
  const selDir = stateDirection(selectedResult.state);
  if (selDir === "neutral") return { tag: "NONE" as const, detail: "" };
  const higherDirs = higher
    .map((tf) => results.find((r) => r.timeframe === tf))
    .filter(Boolean)
    .map((r) => stateDirection(r!.state));
  if (!higherDirs.length) return { tag: "NONE" as const, detail: "" };
  const aligned = higherDirs.filter((d) => d === selDir).length;
  const opposed = higherDirs.filter((d) => d !== "neutral" && d !== selDir).length;
  if (aligned >= 2 && opposed === 0) return { tag: "HIGHER_TIMEFRAMES_ALIGNED" as const, detail: `${aligned} higher TFs ${selDir}` };
  if (opposed >= 2) return { tag: "COUNTER_TREND_CROSS" as const, detail: `${opposed} higher TFs oppose` };
  return { tag: "MIXED" as const, detail: "Mixed higher-timeframe context" };
}
