import { patternConfig } from "./config";
import { findBreakoutRetest } from "./detectors/breakout";
import { findDoubleBottom, findDoubleTop } from "./detectors/double";
import { findBearFlag, findBearPennant, findBullFlag, findBullPennant } from "./detectors/flags";
import { findGartley, findCypher } from "./detectors/harmonics";
import { findHeadAndShoulders, findInverseHeadAndShoulders } from "./detectors/head-shoulders";
import { findAscendingTriangle, findDescendingTriangle, findFallingWedge, findRisingWedge, findSymmetricalTriangle } from "./detectors/triangles";
import { atr, findPivots } from "./geometry";
import { carryIdentity } from "./identity";
import { applyLifecycle, isDeadFormation, isPpaiFormation, shouldResurrect } from "./lifecycle";
import { rankPatterns, selectPrimary } from "./rank";
import { sanitizeCandles, splitForming } from "./sanitize";
import type { DetectedPattern, DetectorContext, FindPatternsInput, FindPatternsResult } from "./types";

type Detector = (ctx: DetectorContext) => DetectedPattern | DetectedPattern[] | null;

const detectors: Detector[] = [
  findBullFlag,
  findBearFlag,
  findBullPennant,
  findBearPennant,
  findAscendingTriangle,
  findDescendingTriangle,
  findSymmetricalTriangle,
  findRisingWedge,
  findFallingWedge,
  findDoubleTop,
  findDoubleBottom,
  findHeadAndShoulders,
  findInverseHeadAndShoulders,
  findBreakoutRetest,
  findGartley,
  findCypher,
];

function asList(item: DetectedPattern | DetectedPattern[] | null): DetectedPattern[] {
  if (!item) return [];
  return Array.isArray(item) ? item : [item];
}

const CLASSIC_CONTINUATION = new Set(["bull_flag", "bear_flag", "bull_pennant", "bear_pennant"]);
const GENERIC_BREAK = new Set(["breakout", "breakdown", "breakout_retest", "breakdown_retest"]);

function intervalsTouch(a: DetectedPattern, b: DetectedPattern) {
  const grace = Math.max(a.endTime - a.startTime, 1) * 0.4;
  return a.startTime <= b.endTime && b.startTime <= a.endTime + grace;
}

function preferClassicContinuation(items: DetectedPattern[]) {
  const classic = items.filter((p) => CLASSIC_CONTINUATION.has(p.type) && p.quality >= 52);
  if (!classic.length) return items;
  const withoutPennantDup = items.filter((p) => {
    if (p.type !== "bull_pennant" && p.type !== "bear_pennant") return true;
    return !classic.some((c) => (c.type === "bull_flag" || c.type === "bear_flag") && c.direction === p.direction && intervalsTouch(c, p));
  });
  return withoutPennantDup.filter((p) => {
    if (CLASSIC_CONTINUATION.has(p.type)) return true;
    const clash = classic.some((c) => intervalsTouch(c, p));
    if (!clash) return true;
    if (GENERIC_BREAK.has(p.type)) return false;
    if (p.type === "rising_wedge" || p.type === "falling_wedge") return false;
    if (p.type === "ascending_triangle" || p.type === "descending_triangle" || p.type === "symmetrical_triangle") return false;
    return true;
  });
}

export function findPatterns(input: FindPatternsInput): FindPatternsResult {
  const empty: FindPatternsResult = {
    patterns: [],
    primary: null,
    activeCandidates: [],
    validatedPatterns: [],
    historicalCompletedPatterns: [],
    deadCandidates: [],
  };
  const candles = sanitizeCandles(input.candles);
  const { closed, forming } = splitForming(candles);
  if (closed.length < 12) return empty;
  const ctx: DetectorContext = {
    symbol: input.symbol,
    timeframe: input.timeframe,
    candles,
    closed,
    forming,
    pivots: findPivots(closed, patternConfig.pivotStrength),
    atr: atr(closed),
    config: patternConfig,
  };
  const lastTime = closed[closed.length - 1]!.time;
  const previous = input.previous ?? [];
  const found: DetectedPattern[] = [];
  const seen = new Set<string>();
  for (const detect of detectors) {
    for (const item of asList(detect(ctx))) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const prior = previous.find((p) => p.id === item.id);
      if (prior && isDeadFormation(prior.formation) && !shouldResurrect(prior, lastTime)) {
        const priorTrace = prior.lifecycle;
        found.push({
          ...prior,
          endTime: lastTime,
          lifecycle: {
            patternId: prior.id,
            x: priorTrace?.x,
            a: priorTrace?.a,
            b: priorTrace?.b,
            c: priorTrace?.c,
            projectedD: priorTrace?.projectedD ?? { low: prior.przLow, high: prior.przHigh },
            viewportEndIndex: closed.length - 1,
            barsSinceLatestPivot: priorTrace?.barsSinceLatestPivot ?? 0,
            expirationThreshold: priorTrace?.expirationThreshold ?? 0,
            recencyThreshold: priorTrace?.recencyThreshold ?? 0,
            formation: prior.formation,
            stillActiveReason: prior.deathReason ?? "same pivot structure remains dead; no resurrection",
          },
        });
        continue;
      }
      found.push(applyLifecycle(carryIdentity(previous, item), ctx));
    }
  }
  const kept = preferClassicContinuation(found);
  const activeCandidates: DetectedPattern[] = [];
  const validatedPatterns: DetectedPattern[] = [];
  const historicalCompletedPatterns: DetectedPattern[] = [];
  const deadCandidates: DetectedPattern[] = [];
  for (const item of kept) {
    if (isDeadFormation(item.formation)) deadCandidates.push(item);
    else if (item.formation === "VALIDATED") {
      validatedPatterns.push(item);
      historicalCompletedPatterns.push(item);
    } else if (isPpaiFormation(item.formation)) activeCandidates.push(item);
  }
  const display = rankPatterns([...activeCandidates, ...validatedPatterns]);
  const lastClose = closed[closed.length - 1]!.close;
  const view =
    input.viewFrom != null && input.viewTo != null
      ? { lastPrice: input.lastPrice ?? lastClose, viewFrom: input.viewFrom, viewTo: input.viewTo }
      : undefined;
  if (input.debugLifecycle || process.env.PPAI_LIFECYCLE_DEBUG === "1") {
    for (const item of display.filter((p) => p.category === "harmonic")) {
      console.debug("[ppai-lifecycle]", item.lifecycle ?? { patternId: item.id, formation: item.formation });
    }
  }
  return {
    patterns: display,
    primary: selectPrimary(display, input.previousPrimaryId, view),
    activeCandidates,
    validatedPatterns,
    historicalCompletedPatterns,
    deadCandidates,
  };
}

export { patternConfig };
export { formationLabel, patternName } from "./copy";
export { splitForming, closedPrefix, sanitizeCandles } from "./sanitize";
export { selectPrimary, rankPatterns } from "./rank";
export { isDeadFormation, isPpaiFormation } from "./lifecycle";
