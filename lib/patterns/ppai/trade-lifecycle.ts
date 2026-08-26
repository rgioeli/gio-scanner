import type { Candle } from "@/lib/types";
import { atr } from "@/lib/patterns/geometry";
import type { FrozenTrade, PpaiLifecycle, PpaiSetup, TradeEvent, TradeHealth, TradeState } from "./types";

export function tradeStateToLifecycle(state: TradeState): PpaiLifecycle {
  if (state === "ACTIVE" || state === "WEAKENING") return "IN_PLAY";
  if (state === "TARGET_HIT") return "TARGET_HIT";
  if (state === "STOPPED" || state === "STRUCTURALLY_INVALIDATED" || state === "AMBIGUOUS_INTRABAR") return "INVALIDATED";
  if (state === "SUPERSEDED") return "SUPERSEDED";
  if (state === "EXPIRED") return "EXPIRED";
  if (state === "WAITING_ENTRY") return "AWAITING_CONFIRMATION";
  return "SCANNING";
}

export function isResolvedTrade(state: TradeState | undefined): boolean {
  return (
    state === "STOPPED" ||
    state === "TARGET_HIT" ||
    state === "STRUCTURALLY_INVALIDATED" ||
    state === "EXPIRED" ||
    state === "SUPERSEDED" ||
    state === "AMBIGUOUS_INTRABAR"
  );
}

export function nextStepCopy(setup: PpaiSetup): string {
  const tf = setup.timeframe;
  const confirm = setup.frozen?.confirmationPrice ?? setup.pattern.confirmationPrice;
  const long = setup.pattern.direction === "bullish";
  const state = setup.tradeState ?? (setup.lifecycle === "IN_PLAY" ? "ACTIVE" : "NO_TRADE");
  if (state === "ACTIVE") {
    return long
      ? "Trade remains active while price stays above structural invalidation."
      : "Trade remains active while price stays below structural invalidation.";
  }
  if (state === "WEAKENING") {
    return long
      ? "Price is losing the breakout area; setup is weakening."
      : "Price is reclaiming the breakdown area; setup is weakening.";
  }
  if (state === "STRUCTURALLY_INVALIDATED") return "The original thesis has failed.";
  if (state === "STOPPED") return "Stop was reached.";
  if (state === "TARGET_HIT") return "Target was reached.";
  if (state === "SUPERSEDED") return "Original setup was superseded by new market structure.";
  if (state === "EXPIRED") return "Setup expired.";
  if (state === "AMBIGUOUS_INTRABAR") return "Stop and target traded on the same candle; recorded conservatively as a stop.";
  if (setup.pattern.confirmation === "CONFIRMED" && (state === "NO_TRADE" || setup.lifecycle === "VALIDATED")) {
    if (setup.tradeQuality === "NO_TRADE" && setup.tradeReason) return setup.tradeReason;
    return "Pattern confirmed, but no attractive entry is available.";
  }
  if (setup.lifecycle === "FORMING" || setup.lifecycle === "CANDIDATE") {
    if (setup.pattern.type === "cypher") {
      return setup.pattern.formation === "VALIDATED"
        ? setup.pattern.whatNeedsToHappen
        : "Waiting for D completion inside the projected PRZ.";
    }
    return "Price needs to continue respecting the projected structure.";
  }
  if (setup.lifecycle === "AWAITING_CONFIRMATION" || (setup.lifecycle === "VALIDATED" && setup.pattern.confirmation !== "CONFIRMED")) {
    if (confirm == null) return `Needs a ${tf} close through the confirmation boundary.`;
    return `Needs a ${tf} close ${long ? "above" : "below"} ${confirm}.`;
  }
  return setup.pattern.whatNeedsToHappen;
}

function appendEvent(events: TradeEvent[], event: TradeEvent): TradeEvent[] {
  if (events.some((e) => e.type === event.type && e.timestamp === event.timestamp)) return events;
  return [...events, event];
}

function indexOfTime(candles: Candle[], time: number): number {
  const exact = candles.findIndex((c) => c.time === time);
  if (exact >= 0) return exact;
  let best = 0;
  for (let i = 0; i < candles.length; i++) {
    if (candles[i]!.time <= time) best = i;
  }
  return best;
}

/** Chronological stop/target replay. Same-bar touch of both is conservative STOPPED. */
export function replayHardOutcomes(
  frozen: FrozenTrade,
  candles: Candle[],
): { state: TradeState; index: number; price: number; ambiguous: boolean } | null {
  const short = frozen.direction === "SHORT";
  const fromIndex = frozen.confirmationCandleIndex ?? indexOfTime(candles, frozen.confirmedAt);
  for (let i = fromIndex; i < candles.length; i++) {
    const c = candles[i]!;
    const hitStop = short ? c.high >= frozen.stop : c.low <= frozen.stop;
    const hitTarget = short ? c.low <= frozen.target : c.high >= frozen.target;
    if (hitStop && hitTarget) {
      return { state: "AMBIGUOUS_INTRABAR", index: i, price: frozen.stop, ambiguous: true };
    }
    if (hitStop) return { state: "STOPPED", index: i, price: frozen.stop, ambiguous: false };
    if (hitTarget) return { state: "TARGET_HIT", index: i, price: frozen.target, ambiguous: false };
  }
  return null;
}

function structuralHealth(frozen: FrozenTrade, candles: Candle[], vol: number): { health: TradeHealth; state: TradeState | null; reason: string } {
  const fromIndex = frozen.confirmationCandleIndex ?? indexOfTime(candles, frozen.confirmedAt);
  const last = candles.at(-1);
  if (!last || last.time <= frozen.confirmedAt) return { health: frozen.tradeHealth ?? "HEALTHY", state: null, reason: "" };
  const short = frozen.direction === "SHORT";
  const confirm = frozen.confirmationPrice ?? frozen.entry;
  const structural = frozen.structuralInvalidation ?? frozen.invalidation ?? frozen.stop;
  const closedAfter = candles.filter((_, i) => i > fromIndex);
  const reclaim = closedAfter.filter((c) => (short ? c.close > confirm + vol * 0.18 : c.close < confirm - vol * 0.18)).length;
  const throughStructure = closedAfter.some((c) => (short ? c.close >= structural : c.close <= structural));
  if (throughStructure && reclaim) {
    return {
      health: "STRUCTURALLY_INVALIDATED",
      state: "STRUCTURALLY_INVALIDATED",
      reason: "Price closed through structural invalidation after reclaiming the confirmation area.",
    };
  }
  if (reclaim >= 1) {
    return {
      health: short ? "FAILED_BREAKDOWN" : "FAILED_BREAKOUT",
      state: "WEAKENING",
      reason: short ? "Price reclaimed the breakdown area." : "Price lost the breakout area.",
    };
  }
  return { health: "HEALTHY", state: null, reason: "" };
}

export function advanceActiveTrade(setup: PpaiSetup, candles: Candle[]): PpaiSetup {
  const frozen = setup.frozen;
  if (!frozen) return setup;
  const vol = atr(candles) || 1;
  const events = frozen.events ?? [];
  const hard = replayHardOutcomes(frozen, candles);
  if (hard) {
    const state: TradeState = hard.state === "AMBIGUOUS_INTRABAR" ? "STOPPED" : hard.state;
    const type = state === "TARGET_HIT" ? "TARGET_HIT" : "STOP_HIT";
    const nextFrozen: FrozenTrade = {
      ...frozen,
      tradeState: hard.state === "AMBIGUOUS_INTRABAR" ? "AMBIGUOUS_INTRABAR" : state,
      tradeHealth: state === "TARGET_HIT" ? frozen.tradeHealth ?? "HEALTHY" : "STRUCTURALLY_INVALIDATED",
      ambiguousIntrabar: hard.ambiguous,
      events: appendEvent(events, {
        type: hard.ambiguous ? "AMBIGUOUS_INTRABAR" : type,
        timestamp: candles[hard.index]!.time,
        candleIndex: hard.index,
        price: hard.price,
        reason: hard.ambiguous ? "Same candle touched stop and target; conservative stop." : state === "TARGET_HIT" ? "Target traded." : "Hard stop traded.",
      }),
    };
    const lifecycle = tradeStateToLifecycle(nextFrozen.tradeState ?? state);
    const next: PpaiSetup = {
      ...setup,
      frozen: nextFrozen,
      lifecycle,
      tradeState: nextFrozen.tradeState,
      visible: false,
      pattern: {
        ...setup.pattern,
        confirmation: "CONFIRMED",
        whatNeedsToHappen: "",
      },
    };
    next.nextStep = nextStepCopy(next);
    next.pattern = { ...next.pattern, whatNeedsToHappen: next.nextStep };
    return next;
  }

  const health = structuralHealth(frozen, candles, vol);
  const tradeState: TradeState = health.state ?? frozen.tradeState ?? "ACTIVE";
  let nextEvents = events;
  if (health.state === "WEAKENING" || health.health === "FAILED_BREAKDOWN" || health.health === "FAILED_BREAKOUT") {
    nextEvents = appendEvent(events, {
      type: "TRADE_WEAKENING",
      timestamp: candles.at(-1)!.time,
      candleIndex: candles.length - 1,
      price: candles.at(-1)!.close,
      reason: health.reason,
    });
  }
  if (health.state === "STRUCTURALLY_INVALIDATED") {
    nextEvents = appendEvent(nextEvents, {
      type: "STRUCTURAL_INVALIDATION",
      timestamp: candles.at(-1)!.time,
      candleIndex: candles.length - 1,
      price: candles.at(-1)!.close,
      reason: health.reason,
    });
  }
  const nextFrozen: FrozenTrade = {
    ...frozen,
    tradeState,
    tradeHealth: health.health,
    events: nextEvents,
  };
  const next: PpaiSetup = {
    ...setup,
    frozen: nextFrozen,
    lifecycle: tradeStateToLifecycle(tradeState),
    tradeState,
    visible: !isResolvedTrade(tradeState),
    pattern: {
      ...setup.pattern,
      confirmation: "CONFIRMED",
      geometry: frozen.geometry,
      confirmationPrice: frozen.confirmationPrice ?? frozen.entry,
      invalidationPrice: frozen.stop,
      patternTarget: frozen.target,
      whatNeedsToHappen: "",
    },
  };
  next.nextStep = nextStepCopy(next);
  next.pattern = { ...next.pattern, whatNeedsToHappen: next.nextStep };
  return next;
}

export function applySupersessionEvidence(setup: PpaiSetup, opposingConfirmed: boolean, candles: Candle[]): PpaiSetup {
  if (!setup.frozen || isResolvedTrade(setup.tradeState ?? setup.frozen.tradeState)) return setup;
  if (!opposingConfirmed) return setup;
  const health = setup.frozen.tradeHealth;
  if (health !== "FAILED_BREAKOUT" && health !== "FAILED_BREAKDOWN" && health !== "WEAKENING") {
    const next = advanceActiveTrade(setup, candles);
    if ((next.frozen?.tradeHealth ?? "HEALTHY") === "HEALTHY") {
      const weakened: PpaiSetup = {
        ...next,
        tradeState: "WEAKENING",
        frozen: {
          ...next.frozen!,
          tradeState: "WEAKENING",
          tradeHealth: "WEAKENING",
          events: appendEvent(next.frozen!.events ?? [], {
            type: "TRADE_WEAKENING",
            timestamp: candles.at(-1)?.time ?? Date.now(),
            candleIndex: candles.length - 1,
            price: candles.at(-1)?.close ?? 0,
            reason: "Opposing structure is developing, but original levels are not violated.",
          }),
        },
      };
      weakened.nextStep = nextStepCopy(weakened);
      weakened.pattern = { ...weakened.pattern, confirmation: "CONFIRMED", whatNeedsToHappen: weakened.nextStep };
      return weakened;
    }
    return next;
  }
  if (health === "FAILED_BREAKOUT" || health === "FAILED_BREAKDOWN") {
    const frozen = setup.frozen;
    const nextFrozen: FrozenTrade = {
      ...frozen,
      tradeState: "SUPERSEDED",
      tradeHealth: "STRUCTURALLY_INVALIDATED",
      events: appendEvent(frozen.events ?? [], {
        type: "SUPERSEDED",
        timestamp: candles.at(-1)?.time ?? Date.now(),
        candleIndex: candles.length - 1,
        price: candles.at(-1)?.close ?? 0,
        reason: "Opposing pattern plus failed break of original structure.",
      }),
    };
    const next: PpaiSetup = {
      ...setup,
      frozen: nextFrozen,
      lifecycle: "SUPERSEDED",
      tradeState: "SUPERSEDED",
      visible: false,
      pattern: { ...setup.pattern, confirmation: "CONFIRMED", formation: "SUPERSEDED", whatNeedsToHappen: "" },
    };
    next.nextStep = nextStepCopy(next);
    next.pattern = { ...next.pattern, whatNeedsToHappen: next.nextStep };
    return next;
  }
  return setup;
}
