import { pivot, weightedMatch } from "../copy";
import { anchorFromPivot, finiteLevel, levelLine, logicalTimestamp, sealGeometry } from "../drawing";
import { atr as calcAtr } from "../geometry";
import { structureId } from "../identity";
import type { Candle } from "@/lib/types";
import type { Timeframe } from "@/lib/types";
import type { DetectedPattern, DetectorContext, Pivot } from "../types";

const SEP: Record<Timeframe, { min: number; max: number }> = {
  "1m": { min: 10, max: 48 },
  "5m": { min: 8, max: 52 },
  "15m": { min: 8, max: 56 },
  "30m": { min: 8, max: 60 },
  "1h": { min: 8, max: 64 },
  "4h": { min: 6, max: 48 },
  "1d": { min: 5, max: 36 },
};

export function findDoubleBottom(ctx: DetectorContext): DetectedPattern[] {
  return enumerateDoubles(ctx, true);
}
export function findDoubleTop(ctx: DetectorContext): DetectedPattern[] {
  return enumerateDoubles(ctx, false);
}

function enumerateDoubles(ctx: DetectorContext, bottom: boolean): DetectedPattern[] {
  const vol = ctx.atr || calcAtr(ctx.closed) || 1;
  const extremes = ctx.pivots.filter((p) => p.kind === (bottom ? "low" : "high"));
  const swings = ctx.pivots;
  if (extremes.length < 2) return [];
  const sep = SEP[ctx.timeframe];
  const out: DetectedPattern[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < extremes.length - 1; i++) {
    const a = extremes[i]!;
    const b = extremes[i + 1]!;
    const bars = b.index - a.index;
    const debug: string[] = [];
    const fail = (reason: string) => {
      debugDouble(bottom, a, b, reason, debug);
      return;
    };
    if (bars < sep.min || bars > sep.max) {
      fail(`bars between extremes ${bars} outside ${sep.min}-${sep.max}`);
      continue;
    }

    const precede = ctx.closed.slice(Math.max(0, a.index - 36), a.index + 1);
    const precedeMove = precede.length >= 8 ? precede.at(-1)!.close - precede[0]!.open : 0;
    const precedeAtr = Math.abs(precedeMove) / vol;
    const trendOk = bottom ? precedeMove <= -vol * 1.5 : precedeMove >= vol * 1.5;
    debug.push(`preceding trend ${trendOk ? "PASS" : "FAIL"} (${precedeAtr.toFixed(2)} ATR)`);
    if (!trendOk) {
      fail(bottom ? "no preceding downtrend" : "no preceding uptrend");
      continue;
    }

    const recentImpulse = ctx.closed.slice(Math.max(0, a.index - 12), a.index + 1);
    const impulseNet = recentImpulse.length ? recentImpulse.at(-1)!.close - recentImpulse[0]!.open : 0;
    if (bottom && impulseNet > vol * 2.4) {
      fail("tiny W after bullish impulse");
      continue;
    }
    if (!bottom && impulseNet < -vol * 2.4) {
      fail("tiny M after bearish impulse");
      continue;
    }

    const betweenSwings = swings.filter((p) => p.index > a.index && p.index < b.index && p.kind === (bottom ? "high" : "low"));
    if (!betweenSwings.length) {
      fail("no structural neckline pivot");
      continue;
    }
    const neckPivot = betweenSwings.reduce((best, p) => {
      const better = bottom ? p.price > best.price : p.price < best.price;
      return better ? p : best;
    });
    const avgExtreme = (a.price + b.price) / 2;
    const height = Math.abs(neckPivot.price - avgExtreme);
    debug.push(`neckline ${neckPivot.price.toFixed(4)} height ${(height / vol).toFixed(2)} ATR`);
    if (height < vol * 0.85) {
      fail("insufficient neckline depth / pattern height");
      continue;
    }

    const similarityGap = Math.abs(a.price - b.price);
    const similar = similarityGap <= Math.max(height * 0.22, vol * 0.45);
    debug.push(`peak/trough similarity ${similar ? "PASS" : "FAIL"} gap ${similarityGap.toFixed(4)}`);
    if (!similar) {
      fail("second extreme not a retest of the same region");
      continue;
    }

    const promA = prominence(ctx.closed, a, vol);
    const promB = prominence(ctx.closed, b, vol);
    if (promA < vol * 0.4 || promB < vol * 0.35) {
      fail("pivot prominence too low");
      continue;
    }

    if (!bottom) {
      const afterB = ctx.closed.slice(b.index + 1, b.index + 6);
      const continued = afterB.some((c) => c.close > Math.max(a.price, b.price) + vol * 0.35);
      if (continued) {
        fail("second top is ongoing bullish expansion");
        continue;
      }
    } else {
      const afterB = ctx.closed.slice(b.index + 1, b.index + 6);
      const continued = afterB.some((c) => c.close < Math.min(a.price, b.price) - vol * 0.35);
      if (continued) {
        fail("second bottom is ongoing bearish expansion");
        continue;
      }
    }

    const neck = neckPivot.price;
    const target = bottom ? neck + height : neck - height;
    const invalidation = bottom
      ? Math.min(a.price, b.price) - vol * 0.15
      : Math.max(a.price, b.price) + vol * 0.15;
    const after = ctx.closed.slice(b.index + 1);
    const walk = walkDoubleLifecycle(after, bottom, neck, invalidation, target);
    if (walk.resolved) {
      fail(`already ${walk.resolved}`);
      continue;
    }

    const quality = weightedMatch([
      { name: "Preceding trend", score: Math.min(100, Math.round(50 + precedeAtr * 18)), note: debug[0]! },
      { name: "Pivot prominence", score: Math.min(100, Math.round(((promA + promB) / vol) * 40)), note: "swing significance" },
      { name: "Neckline depth", score: Math.min(100, Math.round((height / vol) * 45)), note: `${(height / vol).toFixed(2)} ATR` },
      { name: "Retest similarity", score: similar ? 88 : 40, note: `gap ${similarityGap.toFixed(4)}` },
      { name: "Separation", score: bars >= sep.min + 2 ? 82 : 62, note: `${bars} bars` },
    ]);
    if (quality < 60) {
      fail(`quality ${quality} below hard floor`);
      continue;
    }

    const type = bottom ? "double_bottom" : "double_top";
    const pNeck = { ...neckPivot, label: "neck" };
    const p1 = { ...a, label: bottom ? "trough-1" : "peak-1" };
    const p2 = { ...b, label: bottom ? "trough-2" : "peak-2" };
    const id = structureId(type, [p1, pNeck, p2]);
    if (seen.has(id)) continue;
    seen.add(id);

    const confirmed = walk.confirmation != null;
    const formation = confirmed ? "VALIDATED" : "FORMING";
    const confirmation = confirmed ? "CONFIRMED" : "AWAITING_CONFIRMATION";
    debug.push(`eligibility PASS`);
    debug.push(`lifecycle ${formation}/${confirmation}`);
    if (walk.confirmation) debug.push(`confirmation candle ${walk.confirmation.time}`);
    debugDouble(bottom, a, b, "PASS", debug);

    const timeAt = (i: number) => logicalTimestamp(ctx.closed, i);
    const proj = b.index + 4;
    const confirmGeo = finiteLevel("confirmation", neck, bottom ? "close above neckline" : "close below neckline", b.index, proj, timeAt);
    const invGeo = finiteLevel("invalidation", invalidation, "beyond owned tops/bottoms plus ATR buffer", a.index, b.index, timeAt);
    const tgtGeo = finiteLevel("target", target, "pattern height from resistance/support center to neckline", b.index, proj, timeAt);
    const bandPad = vol * 0.12;
    const zone = bottom
      ? { low: Math.min(a.price, b.price) - bandPad, high: Math.max(a.price, b.price) + bandPad, fromTime: a.time, toTime: b.time, fromIndex: a.index, toIndex: b.index, role: "support" as const, style: "solid" as const }
      : { low: Math.min(a.price, b.price) - bandPad, high: Math.max(a.price, b.price) + bandPad, fromTime: a.time, toTime: b.time, fromIndex: a.index, toIndex: b.index, role: "resistance" as const, style: "solid" as const };

    out.push({
      id,
      symbol: ctx.symbol,
      timeframe: ctx.timeframe,
      type,
      category: "reversal",
      direction: bottom ? "bullish" : "bearish",
      formation,
      confirmation,
      quality,
      formationProgress: confirmed ? 100 : 72,
      startTime: a.time,
      endTime: b.time,
      pivots: [p1, pNeck, p2],
      confirmationPrice: neck,
      breakoutPrice: walk.confirmation?.close ?? null,
      invalidationPrice: invalidation,
      patternTarget: target,
      patternTargetLow: target * 0.997,
      patternTargetHigh: target * 1.003,
      nearbyResistance: bottom ? neck : Math.max(a.price, b.price),
      nearbySupport: bottom ? Math.min(a.price, b.price) : neck,
      przLow: null,
      przHigh: null,
      potentialEntryLow: neck,
      potentialEntryHigh: neck,
      explanation: bottom
        ? "Double Bottom: two similar troughs after a downtrend, with a structural neckline between them. Confirmation is a close above the neckline."
        : "Double Top: two similar peaks after an uptrend, with a structural neckline between them. Confirmation is a close below the neckline.",
      whyDetected: debug.filter((d) => !d.startsWith("FAIL")),
      whatNeedsToHappen: confirmed
        ? `Neckline ${bottom ? "breakout" : "breakdown"} already printed. Watch target ${target.toFixed(4)}.`
        : `Needs a ${ctx.timeframe} close ${bottom ? "above" : "below"} neckline ${neck.toFixed(4)}.`,
      whatWouldInvalidate: [
        `Close ${bottom ? "below" : "above"} structural invalidation ${invalidation.toFixed(4)}`,
        bottom ? "A decisive lower low destroying the W" : "A decisive higher high destroying the M",
      ],
      confirmationRequirement: `${bottom ? "Breakout" : "Breakdown"}: ${ctx.timeframe} close ${bottom ? "above" : "below"} ${neck.toFixed(4)}.`,
      breakdown: [
        { name: "Preceding trend", score: trendOk ? 85 : 20, note: debug[0]! },
        { name: "Neckline", score: Math.min(100, Math.round((height / vol) * 50)), note: `pivot ${neckPivot.time} @ ${neck.toFixed(4)}` },
        { name: "Height", score: Math.min(100, Math.round((height / vol) * 50)), note: `${(height / vol).toFixed(2)} ATR` },
        { name: "Separation", score: 80, note: `${bars} bars` },
      ],
      geometry: sealGeometry({
        drawingComplete: true,
        patternStartIndex: a.index,
        latestObservedIndex: b.index,
        projectionEndIndex: proj,
        anchors: [
          anchorFromPivot(p1, bottom ? "BOTTOM_1" : "TOP_1"),
          anchorFromPivot(pNeck, "NECKLINE"),
          anchorFromPivot(p2, bottom ? "BOTTOM_2" : "TOP_2"),
        ],
        lines: [
          { from: p1, to: pNeck, style: "solid", role: "structure", tone: "structure" },
          { from: pNeck, to: p2, style: "solid", role: "structure", tone: "structure" },
          { from: pNeck, to: { ...pNeck, time: timeAt(proj), index: proj, label: "N-proj" }, style: "dashed", role: "projection", tone: "projection" },
          levelLine(confirmGeo, bottom ? "high" : "low", "breakout", bottom ? "Potential confirmation" : "Potential confirmation"),
          levelLine(invGeo, bottom ? "low" : "high", "invalidation", `Structural invalidation ${invalidation.toFixed(4)}`),
          levelLine(tgtGeo, bottom ? "high" : "low", "target", `Potential target ${target.toFixed(4)}`),
        ],
        actualFillPolygon: [],
        projectedFillPolygon: [],
        zones: [zone],
        confirmationGeometry: confirmGeo,
        invalidationGeometry: invGeo,
        targetGeometry: tgtGeo,
      }),
      stage: confirmed ? 8 : 6,
      stageCount: 8,
      detectedAt: a.time,
      events: walk.confirmation
        ? [{ at: walk.confirmation.time, formation: "VALIDATED", confirmation: "CONFIRMED", note: `${bottom ? "breakout" : "breakdown"} close` }]
        : [],
    });
  }
  return out;
}

function prominence(closed: Candle[], p: Pivot, vol: number) {
  const slice = closed.slice(Math.max(0, p.index - 4), Math.min(closed.length, p.index + 5));
  if (!slice.length) return 0;
  const local = p.kind === "high"
    ? p.price - Math.min(...slice.map((c) => c.low))
    : Math.max(...slice.map((c) => c.high)) - p.price;
  return local || vol * 0.2;
}

export function applyDoubleChronology(pattern: DetectedPattern, closed: Candle[]): DetectedPattern {
  if (pattern.type !== "double_top" && pattern.type !== "double_bottom") return pattern;
  const neck = pattern.confirmationPrice;
  const invalidation = pattern.invalidationPrice;
  const target = pattern.patternTarget;
  if (neck == null || invalidation == null || target == null) return pattern;
  const bottom = pattern.type === "double_bottom";
  const after = closed.filter((c) => c.time > pattern.endTime);
  const walk = walkDoubleLifecycle(after, bottom, neck, invalidation, target);
  if (walk.resolved === "INVALIDATED") {
    return { ...pattern, formation: "INVALIDATED", confirmation: "FAILED" };
  }
  if (walk.resolved === "TARGET_HIT") {
    return {
      ...pattern,
      confirmation: "CONFIRMED",
      formation: "EXPIRED",
      breakoutPrice: walk.confirmation?.close ?? pattern.breakoutPrice,
      deathReason: "TARGET_HIT",
    };
  }
  if (walk.confirmation) {
    return {
      ...pattern,
      confirmation: "CONFIRMED",
      formation: "VALIDATED",
      breakoutPrice: walk.confirmation.close,
      formationProgress: 100,
    };
  }
  return pattern;
}

function walkDoubleLifecycle(after: Candle[], bottom: boolean, neck: number, invalidation: number, target: number) {
  let confirmation: Candle | null = null;
  for (const c of after) {
    if (bottom ? c.close <= invalidation : c.close >= invalidation) {
      return { confirmation: null, resolved: "INVALIDATED" as const };
    }
    if (bottom ? c.close > neck : c.close < neck) {
      confirmation = c;
      break;
    }
  }
  if (!confirmation) return { confirmation: null, resolved: null };
  const rest = after.filter((c) => c.time >= confirmation!.time);
  for (const c of rest) {
    if (bottom ? c.high >= target : c.low <= target) return { confirmation, resolved: "TARGET_HIT" as const };
    if (bottom ? c.low <= invalidation : c.high >= invalidation) return { confirmation, resolved: "INVALIDATED" as const };
  }
  return { confirmation, resolved: null };
}

function debugDouble(bottom: boolean, a: Pivot, b: Pivot, reason: string, lines: string[]) {
  if (process.env.PPAI_DOUBLE_DEBUG === "1") {
    console.debug("[ppai-double]", bottom ? "double_bottom" : "double_top", a.time, b.time, reason, lines);
  }
}
