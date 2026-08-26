import { MA_EVENT_PRIORITY, MA_TF_WEIGHT } from "./config";
import type { Timeframe } from "@/lib/types";
import type { MaCrossEvent, MaPairSnapshot, MaStrategyResult, MaStrategyState } from "./types";
import { stateDirection, stateLabel } from "./state";

function just(events: MaCrossEvent[], id: string) {
  return events.find((e) => e.id === id && e.status === "CONFIRMED" && e.recency === "JUST_CROSSED");
}

function freshestConfirmedAge(events: MaCrossEvent[]): number | null {
  const ages = events.filter((e) => e.status === "CONFIRMED" && (e.recency === "JUST_CROSSED" || e.recency === "RECENT")).map((e) => e.barsAgo);
  if (!ages.length) return null;
  return Math.min(...ages);
}

export function strongestEventForResult(result: MaStrategyResult): NonNullable<MaStrategyResult["strongestCurrentEvent"]> {
  const { state, crossEvents, relationships } = result;
  const dir = stateDirection(state);
  const label = stateLabel(state);
  const age = freshestConfirmedAge(crossEvents);

  const withAge = (priority: number) => priority - (age == null ? 0 : Math.min(12, age * 0.4));

  if (state === "PERFECT_BULLISH_STACK" || state === "PERFECT_BEARISH_STACK") {
    return {
      kind: state,
      label,
      direction: dir,
      priority: withAge(MA_EVENT_PRIORITY.PERFECT_STACK),
    };
  }

  if (state === "BEARISH_SHIFT") {
    return {
      kind: state,
      label,
      direction: "bearish",
      priority: withAge(MA_EVENT_PRIORITY.BEARISH_SHIFT),
    };
  }
  if (state === "BULLISH_SHIFT") {
    return {
      kind: state,
      label,
      direction: "bullish",
      priority: withAge(MA_EVENT_PRIORITY.BULLISH_SHIFT),
    };
  }
  if (state === "BULLISH_RECOVERY") {
    return {
      kind: state,
      label,
      direction: "bullish",
      priority: withAge(MA_EVENT_PRIORITY.BULLISH_RECOVERY),
    };
  }
  if (state === "BEARISH_RECOVERY") {
    return {
      kind: state,
      label,
      direction: "bearish",
      priority: withAge(MA_EVENT_PRIORITY.BEARISH_RECOVERY),
    };
  }

  const c100200 = just(crossEvents, "100/200");
  if (c100200) {
    return {
      kind: "CROSS_100_200_JUST",
      label: `100/200 Cross ${c100200.direction === "BULLISH" ? "↑" : "↓"}`,
      direction: c100200.direction === "BULLISH" ? "bullish" : "bearish",
      pairId: "100/200",
      priority: withAge(MA_EVENT_PRIORITY.CROSS_100_200_JUST),
    };
  }

  const p100 = relationships.find((r) => r.id === "100/200");
  if (p100?.approaching) {
    return {
      kind: "APPROACHING_100_200",
      label: `100/200 Near`,
      direction: p100.currentFast != null && p100.currentSlow != null && p100.currentFast < p100.currentSlow ? "bullish" : "bearish",
      pairId: "100/200",
      priority: MA_EVENT_PRIORITY.APPROACHING_100_200,
    };
  }

  if (state === "BULLISH_200_ALIGNMENT" || state === "BEARISH_200_ALIGNMENT") {
    return {
      kind: state,
      label,
      direction: dir,
      // Static alignment ranks below fresh transitions.
      priority: MA_EVENT_PRIORITY[state] - (age == null ? 8 : Math.min(16, age * 0.25)),
    };
  }

  const other = crossEvents.find((e) => e.status === "CONFIRMED" && (e.recency === "JUST_CROSSED" || e.recency === "RECENT"));
  if (other) {
    return {
      kind: "OTHER_RECENT_CROSS",
      label: `${other.id} Cross ${other.direction === "BULLISH" ? "↑" : "↓"}`,
      direction: other.direction === "BULLISH" ? "bullish" : "bearish",
      pairId: other.id,
      priority: withAge(MA_EVENT_PRIORITY.OTHER_RECENT_CROSS),
    };
  }

  const approaching = relationships.find((r) => r.approaching);
  if (approaching) {
    return {
      kind: "APPROACHING_OTHER",
      label: `${approaching.id} Near`,
      direction: approaching.currentFast != null && approaching.currentSlow != null && approaching.currentFast < approaching.currentSlow ? "bullish" : "bearish",
      pairId: approaching.id,
      priority: MA_EVENT_PRIORITY.APPROACHING_OTHER,
    };
  }

  if (state === "MIXED") {
    return {
      kind: "MIXED",
      label,
      direction: "neutral",
      priority: MA_EVENT_PRIORITY.MIXED,
    };
  }

  if (state === "INSUFFICIENT_DATA") {
    return {
      kind: "NEUTRAL",
      label: result.reason ?? "Loading MA history",
      direction: "neutral",
      priority: MA_EVENT_PRIORITY.NEUTRAL,
    };
  }

  return {
    kind: "NEUTRAL",
    label: "No Setup",
    direction: "neutral",
    priority: MA_EVENT_PRIORITY.NEUTRAL,
  };
}

export function rankScore(priority: number, timeframe: Timeframe, eventAge: number | null): number {
  const agePenalty = eventAge == null ? 0 : Math.min(18, eventAge * 0.35);
  return priority * MA_TF_WEIGHT[timeframe] - agePenalty;
}

export function compactBadge(label: string, timeframe: Timeframe, direction: "bullish" | "bearish" | "neutral"): string {
  if (label === "No Setup") return "No Setup";
  if (/Loading MA history|MA200 unavailable|Provider error|Stale candle|Collecting/i.test(label)) {
    return label.startsWith("Loading") ? label : label;
  }
  const arrow = direction === "bullish" ? "↑" : direction === "bearish" ? "↓" : "◌";
  return `${arrow} ${timeframe} ${label}`
    .toUpperCase()
    .replace("PERFECT BULLISH STACK", "PERFECT BULL")
    .replace("PERFECT BEARISH STACK", "PERFECT BEAR")
    .replace("BULLISH 200 ALIGNMENT", "BULL 200 ALIGN")
    .replace("BEARISH 200 ALIGNMENT", "BEAR 200 ALIGN")
    .replace("BEARISH SHIFT", "BEARISH SHIFT")
    .replace("BULLISH SHIFT", "BULLISH SHIFT")
    .replace("BULLISH RECOVERY", "BULLISH RECOVERY")
    .replace("BEARISH RECOVERY", "BEARISH RECOVERY");
}

export function matchesFilter(result: MaStrategyResult, filter: string): boolean {
  if (filter === "any") return result.strongestCurrentEvent?.kind !== "NEUTRAL" && result.state !== "INSUFFICIENT_DATA";
  if (filter === "none") return result.strongestCurrentEvent?.kind === "NEUTRAL" || result.state === "NEUTRAL" || result.state === "MIXED";
  if (filter === "bullish") return result.strongestCurrentEvent?.direction === "bullish";
  if (filter === "bearish") return result.strongestCurrentEvent?.direction === "bearish";
  if (filter === "approaching" || filter === "shift") {
    return (
      result.state === "BEARISH_SHIFT" ||
      result.state === "BULLISH_SHIFT" ||
      result.state === "BULLISH_RECOVERY" ||
      result.state === "BEARISH_RECOVERY" ||
      result.relationships.some((r) => r.approaching)
    );
  }
  if (filter === "recent_cross") {
    return result.crossEvents.some((e) => e.status === "CONFIRMED" && (e.recency === "JUST_CROSSED" || e.recency === "RECENT"));
  }
  if (filter === "cross_100_200") {
    return (
      result.crossEvents.some((e) => e.id === "100/200" && e.status === "CONFIRMED" && e.recency !== "OLD") ||
      Boolean(result.relationships.find((r) => r.id === "100/200")?.approaching)
    );
  }
  if (filter === "full_alignment") {
    return (
      result.state === "BULLISH_200_ALIGNMENT" ||
      result.state === "BEARISH_200_ALIGNMENT" ||
      result.state === "PERFECT_BULLISH_STACK" ||
      result.state === "PERFECT_BEARISH_STACK"
    );
  }
  if (filter === "perfect_stack") return result.perfectBullishStack || result.perfectBearishStack;
  return true;
}

export type { MaPairSnapshot, MaStrategyState };
