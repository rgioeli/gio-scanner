import { patternConfig } from "./config";
import { findBreakoutRetest } from "./detectors/breakout";
import { findDoubleBottom, findDoubleTop } from "./detectors/double";
import { findBearFlag, findBearPennant, findBullFlag, findBullPennant } from "./detectors/flags";
import { findGartley, findCypher } from "./detectors/harmonics";
import { findHeadAndShoulders, findInverseHeadAndShoulders } from "./detectors/head-shoulders";
import {
  findAscendingTriangle,
  findDescendingTriangle,
  findFallingWedge,
  findRisingWedge,
  findSymmetricalTriangle,
} from "./detectors/triangles";
import { atr } from "./geometry";
import { carryIdentity } from "./identity";
import { applyLifecycle, isDeadFormation, isPpaiFormation, shouldResurrect } from "./lifecycle";
import { pivotsForScale } from "./pivots";
import { sanitizeCandles, splitForming } from "./sanitize";
import { isFamilyEnabled } from "./specs";
import type { DetectedPattern, DetectorContext, FindPatternsInput, FindPatternsResult } from "./types";
import { applyAuditToPattern } from "./ppai/geometry-audit";
import { isCurrent } from "./ppai/window";
import { PPAI_SCAN_LOOKBACK } from "@/lib/timeframes";
import {
  ALL_PIVOT_SCALES,
  clusterCandidates,
  contextAtr,
  logDebug,
  scanWindowsFor,
  windowFitsFamily,
  type DebugRow,
} from "./ppai/scan";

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
    return !classic.some(
      (c) => (c.type === "bull_flag" || c.type === "bear_flag") && c.direction === p.direction && intervalsTouch(c, p),
    );
  });
  return withoutPennantDup.filter((p) => {
    if (CLASSIC_CONTINUATION.has(p.type)) return true;
    const clash = classic.some((c) => intervalsTouch(c, p));
    if (!clash) return true;
    if (GENERIC_BREAK.has(p.type)) return false;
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
  const { closed: allClosed, forming } = splitForming(candles);
  const fullClosed = allClosed.slice(-PPAI_SCAN_LOOKBACK);
  if (fullClosed.length < 12) return empty;
  const vol = contextAtr(fullClosed);
  const previous = input.previous ?? [];
  const lastTime = fullClosed[fullClosed.length - 1]!.time;
  const found: DetectedPattern[] = [];
  const debug: DebugRow[] = [];
  const windows = scanWindowsFor(input.timeframe).filter((w) => w <= fullClosed.length);
  if (fullClosed.length >= 24 && fullClosed.length < 64 && !windows.includes(fullClosed.length)) {
    windows.push(fullClosed.length);
  }
  const windowSet = windows.length ? windows : [Math.min(96, fullClosed.length)];

  for (const windowBars of windowSet) {
    const offset = fullClosed.length - windowBars;
    const windowClosed = fullClosed.slice(offset);
    for (const scale of ALL_PIVOT_SCALES) {
      const pivots = pivotsForScale(windowClosed, scale, vol).map((p) => ({ ...p, index: p.index + offset }));
      const ctx: DetectorContext = {
        symbol: input.symbol,
        timeframe: input.timeframe,
        candles,
        closed: fullClosed,
        forming,
        pivots,
        atr: vol,
        config: patternConfig,
        contextAtr: vol,
        windowBars,
        pivotScale: scale,
      };
      for (const detect of detectors) {
        for (const item of asList(detect(ctx))) {
          if (!input.includeDisabledFamilies && !isFamilyEnabled(item.type)) continue;
          if (!windowFitsFamily(item.type, windowBars)) continue;
          if (!isCurrent(item, fullClosed, input.timeframe)) {
            debug.push({ family: item.type, status: "REJECTED", reason: "not current", confidence: item.quality, scale, window: windowBars });
            continue;
          }
          const audited = applyAuditToPattern(item, fullClosed, vol);
          if (!audited) {
            debug.push({ family: item.type, status: "REJECTED", reason: "geometry audit failed", confidence: item.quality, scale, window: windowBars });
            continue;
          }
          const prior = previous.find((p) => p.id === item.id);
          if (prior && isDeadFormation(prior.formation) && !shouldResurrect(prior, lastTime)) {
            found.push(prior);
            continue;
          }
          const stamped = {
            ...audited,
            geometry: {
              ...audited.geometry,
              patternId: audited.id,
              patternType: audited.type,
              symbol: audited.symbol,
              timeframe: audited.timeframe,
            },
          };
          found.push(applyLifecycle(carryIdentity(previous, stamped), ctx));
          debug.push({
            family: audited.type,
            status: "ELIGIBLE",
            reason: `${scale} ${windowBars}b q${audited.quality}`,
            confidence: audited.quality,
            scale,
            window: windowBars,
          });
        }
      }
    }
  }

  const clustered = clusterCandidates(found);
  const kept = preferClassicContinuation(clustered);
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
  const display = [...activeCandidates, ...validatedPatterns].sort((a, b) => b.quality - a.quality);
  logDebug(debug, display[0]?.type ?? "NO_PATTERN");
  return {
    patterns: display,
    primary: display[0] ?? null,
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
export { atr };
