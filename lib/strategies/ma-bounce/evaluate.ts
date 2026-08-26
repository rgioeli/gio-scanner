import { atr } from "@/lib/patterns/geometry";
import { splitForming } from "@/lib/patterns/sanitize";
import { currentMaValues, maSeries, maSlope } from "@/lib/strategies/ma/calculate";
import { closesFromCandles } from "@/lib/strategies/ma/calculate";
import type { MaStrategyResult } from "@/lib/strategies/ma/types";
import type { Candle } from "@/lib/types";
import { BOUNCE_ENTRY_TF, BOUNCE_EXTENDED_ATR } from "./config";
import { buildHtfContext, htfSupportsDirection } from "./context";
import {
  bouncePriority,
  classifyRecency,
  compactBounceBadge,
  isExtendedFromZone,
  lifecycleFromParts,
  promoteOnHome,
} from "./lifecycle";
import { candleTouchesZone, closedThroughZone, distanceToZoneAtr, isApproachingZone } from "./proximity";
import { scoreBounceQuality } from "./quality";
import { detectReclaim } from "./reclaim";
import { detectRejection } from "./rejection";
import type { BounceDirection, MaBounceResult, MaBounceSummary, MaBounceZone } from "./types";
import { buildMaZones, pickPrimaryZone } from "./zones";

function emptyHtf() {
  return buildHtfContext({}, "long");
}

function emptyResult(symbol: string, reason: string, timestamp: number): MaBounceResult {
  return {
    symbol,
    timeframe: BOUNCE_ENTRY_TF,
    ready: false,
    reason,
    lifecycle: "NONE",
    direction: null,
    setupType: null,
    quality: null,
    qualityFactors: [],
    zone: null,
    zones: [],
    htfContext: emptyHtf(),
    distanceToZoneAtr: null,
    touchIndex: null,
    touchTimestamp: null,
    confirmIndex: null,
    confirmTimestamp: null,
    barsSinceTrigger: null,
    recency: null,
    price: null,
    atr: null,
    timestamp,
  };
}

function slopesSupportive(closes: number[], direction: BounceDirection, endIndex: number): boolean {
  const s21 = maSeries(closes, 21);
  const s50 = maSeries(closes, 50);
  const slope21 = maSlope(s21, endIndex);
  const slope50 = maSlope(s50, endIndex);
  if (slope21 == null || slope50 == null) return false;
  return direction === "long" ? slope21 >= 0 && slope50 >= -1e-12 : slope21 <= 0 && slope50 <= 1e-12;
}

function evaluateDirection(input: {
  symbol: string;
  closed: Candle[];
  forming: Candle | null;
  direction: BounceDirection;
  htfResults: Partial<Record<"5m" | "15m" | "30m", MaStrategyResult | null>>;
}): MaBounceResult | null {
  const { symbol, closed, forming, direction, htfResults } = input;
  if (closed.length < 60) return null;

  const live = forming ? [...closed, forming] : closed;
  const closes = closesFromCandles(live);
  const values = currentMaValues(closes);
  const vol = atr(live, 14) || 1;
  const price = closes[closes.length - 1]!;
  const lastClosed = closed[closed.length - 1]!;
  const prevClosed = closed.length > 1 ? closed[closed.length - 2]! : null;
  const confirmIndex = closed.length - 1;
  const timestamp = lastClosed.time;

  const htf = buildHtfContext(htfResults, direction);
  if (!htfSupportsDirection(htf, direction)) return null;

  const side = direction === "long" ? "support" : "resistance";
  const zones = buildMaZones({ values, atr: vol, side });
  const zone = pickPrimaryZone(zones, price, direction);
  if (!zone) return null;

  const dist = distanceToZoneAtr(price, zone, vol);
  const priorClose = prevClosed?.close ?? price;
  const armed = isApproachingZone({ direction, price, priorClose, zone, atr: vol });

  // Testing: forming or last closed interacting
  const testingLive = forming ? candleTouchesZone(forming, zone, vol, direction) : false;
  const testingClosed = candleTouchesZone(lastClosed, zone, vol, direction);
  const testing = testingLive || testingClosed;

  let invalidated = false;
  if (prevClosed && closedThroughZone({ direction, candle: lastClosed, zone, atr: vol })) {
    // Only invalidate if we never confirmed on this bar
    invalidated = true;
  }

  const rejection = detectRejection({
    direction,
    candle: lastClosed,
    prev: prevClosed,
    zone,
    atr: vol,
  });
  const reclaim =
    prevClosed != null &&
    detectReclaim({
      direction,
      prev: prevClosed,
      candle: lastClosed,
      zone,
      atr: vol,
    });

  // Confirmation only on closed candle
  const confirmed = rejection.rejected || reclaim;
  if (confirmed) invalidated = false;

  // Also scan last few closed bars for a still-fresh confirmation
  let confirmIdx = confirmed ? confirmIndex : null;
  let touchIdx: number | null = confirmed ? confirmIndex : testingClosed ? confirmIndex : null;
  let setupType: MaBounceResult["setupType"] = null;

  if (confirmed) {
    setupType = reclaim ? "RECLAIM" : direction === "short" ? "REJECTION" : "BOUNCE";
  } else {
    // Look back for recent confirmation still in window
    for (let i = closed.length - 1; i >= Math.max(1, closed.length - 5); i--) {
      const c = closed[i]!;
      const p = closed[i - 1]!;
      const rej = detectRejection({ direction, candle: c, prev: p, zone, atr: vol });
      const rec = detectReclaim({ direction, prev: p, candle: c, zone, atr: vol });
      if (rej.rejected || rec) {
        confirmIdx = i;
        touchIdx = i;
        setupType = rec ? "RECLAIM" : direction === "short" ? "REJECTION" : "BOUNCE";
        break;
      }
    }
  }

  const barsSince = confirmIdx != null ? confirmIndex - confirmIdx : null;
  const recency = classifyRecency(barsSince);
  const hasConfirm = confirmIdx != null && recency != null && recency !== "STALE";
  const confirmCandle = confirmIdx != null ? closed[confirmIdx]! : null;
  const extended =
    hasConfirm && confirmCandle
      ? Math.abs(price - zone.center) / vol >= BOUNCE_EXTENDED_ATR
      : isExtendedFromZone(dist) && hasConfirm;

  // Post-confirm invalidation: closed back through zone
  if (hasConfirm && closedThroughZone({ direction, candle: lastClosed, zone, atr: vol })) {
    invalidated = true;
  }

  const lifecycle = lifecycleFromParts({
    hasContext: true,
    armed: armed && !hasConfirm,
    testing: testing && !hasConfirm,
    confirmed: hasConfirm,
    barsSinceTrigger: barsSince,
    extended: Boolean(extended),
    invalidated,
  });

  if (lifecycle === "NONE") return null;

  const slopesOk = slopesSupportive(closesFromCandles(closed), direction, closed.length - 1);
  const qualityPack =
    hasConfirm && zone
      ? scoreBounceQuality({
          direction,
          htf,
          zone,
          values,
          setupType: setupType ?? "BOUNCE",
          rejectionOk: true,
          fresh: recency === "NOW" || recency === "FRESH",
          extended: Boolean(extended),
          slopesRising: slopesOk,
        })
      : { quality: null as MaBounceResult["quality"], factors: [] as MaBounceResult["qualityFactors"] };

  return {
    symbol,
    timeframe: BOUNCE_ENTRY_TF,
    ready: true,
    lifecycle,
    direction,
    setupType: hasConfirm ? setupType : null,
    quality: qualityPack.quality,
    qualityFactors: qualityPack.factors,
    zone,
    zones,
    htfContext: htf,
    distanceToZoneAtr: dist,
    touchIndex: touchIdx,
    touchTimestamp: touchIdx != null ? closed[touchIdx]?.time ?? null : null,
    confirmIndex: confirmIdx,
    confirmTimestamp: confirmCandle?.time ?? null,
    barsSinceTrigger: barsSince,
    recency: hasConfirm ? recency : null,
    price,
    atr: vol,
    timestamp,
  };
}

export function evaluateMaBounce(input: {
  symbol: string;
  candles1m: Candle[];
  htf: Partial<Record<"5m" | "15m" | "30m", MaStrategyResult | null>>;
}): MaBounceResult {
  const { symbol, candles1m, htf } = input;
  const { closed, forming } = splitForming(candles1m);
  const timestamp = candles1m.at(-1)?.time ?? Date.now();
  if (closed.length < 60) {
    return emptyResult(symbol, "Insufficient 1m history for bounce detection", timestamp);
  }

  const long = evaluateDirection({ symbol, closed, forming, direction: "long", htfResults: htf });
  const short = evaluateDirection({ symbol, closed, forming, direction: "short", htfResults: htf });

  const rank = (r: MaBounceResult | null) => {
    if (!r) return -1;
    return bouncePriority({
      lifecycle: r.lifecycle,
      quality: r.quality,
      barsSinceTrigger: r.barsSinceTrigger,
      counterTrend: r.htfContext.counterTrend,
    });
  };

  const best = rank(long) >= rank(short) ? long : short;
  if (!best || best.lifecycle === "NONE") {
    return {
      ...emptyResult(symbol, "No 1m bounce entry", timestamp),
      ready: true,
      price: closed.at(-1)?.close ?? null,
      atr: atr(closed, 14) || null,
      htfContext: buildHtfContext(htf, "long"),
    };
  }
  return best;
}

export function toBounceSummary(result: MaBounceResult): MaBounceSummary {
  const badgeLabel = compactBounceBadge({
    lifecycle: result.lifecycle,
    direction: result.direction,
    setupType: result.setupType,
    recency: result.recency,
    htfLabel: result.htfContext.label,
    zoneLabel: result.zone?.label ?? null,
    distanceToZoneAtr: result.distanceToZoneAtr,
  });
  // Fix FRESH bar text in badge when bars known
  let label = badgeLabel;
  if (result.lifecycle === "FRESH" && result.barsSinceTrigger != null && result.barsSinceTrigger > 0) {
    const kind =
      result.setupType === "RECLAIM"
        ? "RECLAIM"
        : result.direction === "short"
          ? "REJECTION"
          : "BOUNCE";
    const dir = result.direction === "long" ? "LONG" : "SHORT";
    label = `1m ${dir} ${kind} · ${result.barsSinceTrigger} bar · ${result.htfContext.label}`;
  }

  return {
    symbol: result.symbol,
    lifecycle: result.lifecycle,
    direction: result.direction,
    setupType: result.setupType,
    quality: result.quality,
    zoneLabel: result.zone?.label ?? null,
    zoneMembers: result.zone?.members ?? [],
    triggerTimestamp: result.confirmTimestamp,
    barsSinceTrigger: result.barsSinceTrigger,
    recency: result.recency,
    htfLabel: result.htfContext.label,
    counterTrend: result.htfContext.counterTrend,
    distanceToZoneAtr: result.distanceToZoneAtr,
    badgeLabel: label,
    priority: bouncePriority({
      lifecycle: result.lifecycle,
      quality: result.quality,
      barsSinceTrigger: result.barsSinceTrigger,
      counterTrend: result.htfContext.counterTrend,
    }),
    promoteHome: promoteOnHome({ lifecycle: result.lifecycle, quality: result.quality }),
  };
}

export type { MaBounceZone };
