import { applyDoubleChronology } from "@/lib/patterns/detectors/double";
import { detectPatterns } from "@/lib/patterns/detect";
import type { OverlayItem } from "@/lib/patterns/display";
import type { Candle } from "@/lib/types";
import type { DetectedPattern } from "@/lib/patterns/types";
import { ppaiConfig } from "./config";
import { hardEligible } from "./eligibility";
import { blendConfidence, expectedBehavior, observedBehavior } from "./expectations";
import { patternFingerprint } from "./fingerprint";
import { isTerminal, lifecycleFromPattern } from "./lifecycle";
import { advanceActiveTrade, applySupersessionEvidence, isResolvedTrade, nextStepCopy } from "./trade-lifecycle";
import { stabilizeGeometry } from "./projections";
import { currentSetupScore } from "./select";
import { classifyStructure } from "./structure";
import { evaluateTradeQuality } from "./trade-quality";
import type { PpaiEvaluateInput, PpaiLifecycle, PpaiResult, PpaiSetup } from "./types";
import { closedAndForming, currentAnalysisWindow, dataQualityOk, isCurrent } from "./window";

export interface EvaluateOptions extends PpaiEvaluateInput {
  candidates?: DetectedPattern[];
}

function scanning(scanningMessage = ppaiConfig.noneCopy, candidateCount = 0, generation = 0): PpaiResult {
  return { setup: null, scanningMessage, candidateCount, generation };
}

function keepHistoricalConfirmation(pattern: DetectedPattern, closed: Candle[]): DetectedPattern {
  const next = applyDoubleChronology(pattern, closed);
  const lastClosed = closed.at(-1);
  if (!lastClosed) return next;
  const confirmedAfterClose =
    next.confirmation === "CONFIRMED" &&
    ((next.events?.some((e) => e.confirmation === "CONFIRMED" && e.at > lastClosed.time) ?? false) || next.endTime > lastClosed.time);
  if (confirmedAfterClose) {
    return { ...next, confirmation: "AWAITING_CONFIRMATION", formation: next.formation === "EXPIRED" ? "EXPIRED" : "VALIDATED" };
  }
  return next;
}

function trendFrom(history: number[]): PpaiSetup["confidenceTrend"] {
  if (history.length < 2) return "flat";
  const delta = history.at(-1)! - history.at(-2)!;
  if (delta > 2) return "up";
  if (delta < -2) return "down";
  return "flat";
}

function toSetup(input: {
  symbol: string;
  timeframe: PpaiEvaluateInput["timeframe"];
  pattern: DetectedPattern;
  previous: PpaiSetup | null;
  closed: Candle[];
  allowLive: boolean;
  structure: PpaiSetup["structure"];
}): PpaiSetup {
  const fingerprint = patternFingerprint(input.pattern);
  const observed = observedBehavior(input.pattern, input.closed);
  const liveScore = input.pattern.quality + observed.delta;
  const closedScore = input.pattern.quality + (input.allowLive ? 0 : observed.delta);
  const conf = blendConfidence(closedScore, liveScore, input.allowLive);
  const trade = evaluateTradeQuality(input.pattern, input.closed);
  const qualifies = trade.quality !== "NO_TRADE" && Boolean(trade.frozen);
  let lifecycle = lifecycleFromPattern(input.pattern, qualifies);
  if (input.previous?.lifecycle === "IN_PLAY" && input.previous.frozen && qualifies) lifecycle = "IN_PLAY";
  if (lifecycle === "IN_PLAY" && !qualifies) lifecycle = "VALIDATED";
  const { pattern, geometryRevision } = stabilizeGeometry(input.pattern, input.previous);
  const history = [...(input.previous?.fingerprint === fingerprint ? input.previous.confidenceHistory : []), conf.displayed].slice(-24);
  const score = currentSetupScore({
    pattern,
    confidence: conf.displayed,
    lifecycle,
    closed: input.closed,
    expectedDelta: observed.delta,
    tradeQuality: trade.quality,
  });
  let hideStreak = input.previous?.fingerprint === fingerprint ? input.previous.hideStreak : 0;
  if (conf.displayed < ppaiConfig.hideBelow) hideStreak += 1;
  else hideStreak = 0;
  const forming =
    pattern.formation === "CANDIDATE" ||
    pattern.formation === "FORMING" ||
    pattern.formation === "NEAR_COMPLETION";
  const visible =
    forming ||
    lifecycle === "IN_PLAY" ||
    input.pattern.confirmation === "CONFIRMED" ||
    (conf.displayed >= ppaiConfig.visibleMin && hideStreak < ppaiConfig.hideForEvals);
  const frozen = lifecycle === "IN_PLAY" ? input.previous?.frozen ?? trade.frozen : null;
  const lockedPattern = frozen
    ? { ...pattern, geometry: frozen.geometry, confirmationPrice: frozen.entry, invalidationPrice: frozen.stop, patternTarget: frozen.target, confirmation: "CONFIRMED" as const }
    : pattern;
  const setup: PpaiSetup = {
    key: `${input.symbol}:${input.timeframe}`,
    symbol: input.symbol,
    timeframe: input.timeframe,
    patternId: lockedPattern.id,
    fingerprint,
    pattern: lockedPattern,
    lifecycle,
    formationConfidence: conf.displayed,
    closedConfidence: conf.closed,
    liveConfidence: conf.live,
    confidenceHistory: history,
    confidenceTrend: trendFrom(history),
    currentSetupScore: score,
    tradeQuality: lifecycle === "IN_PLAY" ? input.previous?.tradeQuality ?? trade.quality : trade.quality,
    tradeReason: trade.reason,
    why: lockedPattern.whyDetected,
    weaknesses: lockedPattern.whatWouldInvalidate,
    expected: expectedBehavior(lockedPattern),
    observed: observed.notes,
    structure: input.structure,
    visible,
    frozen,
    hideStreak,
    geometryRevision,
    tradeState: lifecycle === "IN_PLAY" ? "ACTIVE" : "NO_TRADE",
  };
  setup.nextStep = nextStepCopy(setup);
  setup.pattern = { ...setup.pattern, whatNeedsToHappen: setup.nextStep };
  return setup;
}

export function evaluatePpai(input: EvaluateOptions): PpaiResult {
  const generation = input.generation ?? 0;
  const { closed, forming } = closedAndForming(input.candles);
  const path = forming ? [...closed, forming] : closed;
  const window = currentAnalysisWindow(input.candles, input.timeframe);
  const structure = classifyStructure(window.length ? window : closed);
  const resolved = input.resolvedFingerprints ?? new Set<string>();
  let previous = input.previous ?? null;
  const allowLive = Boolean(input.allowLiveEvidence && forming);

  if (previous?.lifecycle === "IN_PLAY" && previous.frozen) {
    const active = previous;
    const advanced = advanceActiveTrade(active, path);
    if (isResolvedTrade(advanced.tradeState ?? advanced.frozen?.tradeState)) {
      resolved.add(active.fingerprint);
      return continueAfterResolve(input, advanced, resolved, closed, structure, generation);
    }
    const background =
      input.candidates ??
      detectPatterns(input.candles, {
        symbol: input.symbol,
        timeframe: input.timeframe,
        previous: [active.pattern],
        previousPrimaryId: active.patternId,
      });
    const opposing = background.some(
      (p) => p.confirmation === "CONFIRMED" && p.direction !== active.pattern.direction && p.id !== active.patternId,
    );
    const monitored = applySupersessionEvidence(advanced, opposing, path);
    if (isResolvedTrade(monitored.tradeState ?? monitored.frozen?.tradeState)) {
      resolved.add(active.fingerprint);
      return continueAfterResolve(input, monitored, resolved, closed, structure, generation);
    }
    const scoredWhileLive = scoreCandidates(background, {
      closed,
      structure,
      resolved,
      previous: monitored,
      symbol: input.symbol,
      timeframe: input.timeframe,
      allowLive,
    });
    const successor = scoredWhileLive.find(
      (s) =>
        s.fingerprint !== active.fingerprint &&
        (s.pattern.formation === "CANDIDATE" || s.pattern.formation === "FORMING" || s.pattern.formation === "NEAR_COMPLETION") &&
        s.pattern.startTime > active.pattern.endTime,
    );
    if (successor) {
      return { setup: successor, scanningMessage: "", candidateCount: background.length, generation };
    }
    return { setup: monitored, scanningMessage: "", candidateCount: background.length, generation };
  }

  const quality = dataQualityOk(window.length ? window : closed);
  if (quality) return scanning(quality, 0, generation);

  if (previous && (previous.lifecycle === "AWAITING_CONFIRMATION" || previous.lifecycle === "VALIDATED" || previous.lifecycle === "FORMING")) {
    const advanced = keepHistoricalConfirmation(previous.pattern, closed);
    if (advanced.formation === "INVALIDATED" || advanced.formation === "EXPIRED") {
      resolved.add(previous.fingerprint);
      return continueAfterResolve(input, { ...previous, pattern: advanced, lifecycle: advanced.formation === "EXPIRED" ? "TARGET_HIT" : "INVALIDATED", visible: false }, resolved, closed, structure, generation);
    }
    previous = {
      ...previous,
      pattern: advanced,
      lifecycle: lifecycleFromPattern(advanced, false),
    };
  }

  const detected =
    input.candidates ??
    detectPatterns(input.candles, {
      symbol: input.symbol,
      timeframe: input.timeframe,
      previous: previous ? [previous.pattern] : [],
      previousPrimaryId: previous?.patternId ?? null,
    });

  const scored = scoreCandidates(detected, {
    closed,
    structure,
    resolved,
    previous,
    symbol: input.symbol,
    timeframe: input.timeframe,
    allowLive,
  });

  if (!scored.length) {
    return scanning(detected.length ? ppaiConfig.noActionCopy : ppaiConfig.noneCopy, detected.length, generation);
  }
  const chosen = pickStable(scored, previous, allowLive);
  const confirmed = chosen.pattern.confirmation === "CONFIRMED";
  const formingSetup =
    chosen.pattern.formation === "CANDIDATE" ||
    chosen.pattern.formation === "FORMING" ||
    chosen.pattern.formation === "NEAR_COMPLETION" ||
    chosen.lifecycle === "CANDIDATE" ||
    chosen.lifecycle === "FORMING";
  if (!chosen.visible) {
    return scanning(ppaiConfig.noneCopy, detected.length, generation);
  }
  if (!confirmed && !formingSetup && chosen.formationConfidence < ppaiConfig.visibleMin) {
    return scanning(ppaiConfig.noneCopy, detected.length, generation);
  }
  if (!confirmed && !formingSetup && chosen.currentSetupScore < ppaiConfig.minDisplayScore) {
    return scanning(ppaiConfig.noneCopy, detected.length, generation);
  }
  if (chosen.lifecycle === "IN_PLAY" && chosen.frozen) {
    const advanced = advanceActiveTrade(chosen, path);
    if (isResolvedTrade(advanced.tradeState ?? advanced.frozen?.tradeState)) {
      resolved.add(advanced.fingerprint);
      return continueAfterResolve(input, advanced, resolved, closed, structure, generation);
    }
    return { setup: advanced, scanningMessage: "", candidateCount: detected.length, generation };
  }
  return { setup: chosen, scanningMessage: "", candidateCount: detected.length, generation };
}

function continueAfterResolve(
  input: EvaluateOptions,
  ended: PpaiSetup,
  resolved: Set<string>,
  closed: Candle[],
  structure: PpaiSetup["structure"],
  generation: number,
): PpaiResult {
  resolved.add(ended.fingerprint);
  const detected =
    input.candidates ??
    detectPatterns(input.candles, { symbol: input.symbol, timeframe: input.timeframe });
  const scored = scoreCandidates(detected, {
    closed,
    structure,
    resolved,
    previous: null,
    symbol: input.symbol,
    timeframe: input.timeframe,
    allowLive: false,
    forceRevalidate: true,
  });
  const next = scored[0];
  if (!next) {
    return scanning("Prior setup resolved. " + ppaiConfig.noneCopy, detected.length, generation);
  }
  const forming =
    next.pattern.formation === "CANDIDATE" || next.pattern.formation === "FORMING" || next.pattern.formation === "NEAR_COMPLETION";
  if (!forming && next.formationConfidence < ppaiConfig.visibleMin) {
    return scanning("Prior setup resolved. " + ppaiConfig.noneCopy, detected.length, generation);
  }
  return { setup: next, scanningMessage: "", candidateCount: detected.length, generation };
}

function scoreCandidates(
  detected: DetectedPattern[],
  ctx: {
    closed: Candle[];
    structure: PpaiSetup["structure"];
    resolved: Set<string>;
    previous: PpaiSetup | null;
    symbol: string;
    timeframe: PpaiEvaluateInput["timeframe"];
    allowLive: boolean;
    forceRevalidate?: boolean;
  },
): PpaiSetup[] {
  const out: PpaiSetup[] = [];
  for (const raw of detected) {
    const pattern = keepHistoricalConfirmation(raw, ctx.closed);
    if (pattern.formation === "INVALIDATED" || pattern.formation === "EXPIRED") continue;
    if (!isCurrent(pattern, ctx.closed, ctx.timeframe)) continue;
    const fp = patternFingerprint(pattern);
    if (ctx.resolved.has(fp)) continue;
    const elig = hardEligible(pattern, ctx.structure);
    if (process.env.PPAI_DEBUG === "1") {
      console.debug(
        "[ppai-select]",
        pattern.type,
        elig.ok ? `eligible ${pattern.quality}` : `REJECTED: ${elig.reason}`,
        "conf",
        pattern.confirmation,
        "form",
        pattern.formation,
      );
    }
    if (!elig.ok) continue;
    if (pattern.geometry?.drawingComplete === false && pattern.formation !== "CANDIDATE") continue;
    if (ctx.forceRevalidate && isTerminal(lifecycleFromPattern(pattern, false))) continue;
    const setup = toSetup({
        symbol: ctx.symbol,
        timeframe: ctx.timeframe,
        pattern,
        previous: ctx.previous?.fingerprint === fp ? ctx.previous : null,
        closed: ctx.closed,
        allowLive: ctx.allowLive,
        structure: ctx.structure,
    });
    const drawable =
      (pattern.geometry.actualLines?.some((l) => l.role === "structure") ?? false) ||
      (pattern.geometry.projectedFillPolygon?.length ?? 0) > 0 ||
      (pattern.geometry.actualFillPolygon?.length ?? 0) > 0;
    const forming = pattern.formation === "CANDIDATE" || pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION";
    if (!drawable && setup.formationConfidence < (forming ? ppaiConfig.formingVisibleMin : 60)) continue;
    const replay = evaluateTradeQuality(pattern, ctx.closed).frozen;
    if (replay) {
      const trial: PpaiSetup = {
        ...setup,
        lifecycle: "IN_PLAY",
        frozen: setup.frozen ?? replay,
        tradeState: "ACTIVE",
      };
      const ended = advanceActiveTrade(trial, ctx.closed);
      if (isResolvedTrade(ended.tradeState ?? ended.frozen?.tradeState)) continue;
    }
    out.push(setup);
  }
  out.sort((a, b) => b.currentSetupScore - a.currentSetupScore);
  return out;
}

function pickStable(scored: PpaiSetup[], previous: PpaiSetup | null, allowLive: boolean): PpaiSetup {
  const top = scored[0]!;
  if (!previous) return top;
  const current = scored.find((s) => s.fingerprint === previous.fingerprint);
  const formingTop =
    top.pattern.formation === "CANDIDATE" ||
    top.pattern.formation === "FORMING" ||
    top.pattern.formation === "NEAR_COMPLETION";
  if (formingTop && previous.lifecycle !== "IN_PLAY" && top.fingerprint !== previous.fingerprint && top.pattern.startTime >= previous.pattern.endTime) {
    return top;
  }
  if (previous.lifecycle === "IN_PLAY" && current) return current;
  if (!current) return top;
  const margin = ppaiConfig.switchMargin + (allowLive ? ppaiConfig.liveSwitchPenalty : 0);
  if (top.fingerprint !== current.fingerprint && top.currentSetupScore < current.currentSetupScore + margin) {
    return current;
  }
  return top;
}

export function overlayPlan(setup: PpaiSetup | null): OverlayItem[] {
  if (!setup?.pattern) return [];
  return [{ pattern: setup.pattern, render: "full", showLevels: true, cluster: [setup.pattern] }];
}

export function scanningCopy(lifecycle: PpaiLifecycle | null): string {
  if (lifecycle === "TARGET_HIT") return "Target reached.";
  if (lifecycle === "INVALIDATED") return "Setup invalidated.";
  if (lifecycle === "EXPIRED") return "Setup expired.";
  if (lifecycle === "SUPERSEDED") return "Setup superseded by newer structure.";
  return ppaiConfig.noneCopy;
}
