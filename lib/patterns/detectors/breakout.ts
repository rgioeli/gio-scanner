import { pivot, weightedMatch } from "../copy";
import { anchorFromPivot, finiteLevel, levelLine, logicalTimestamp, sealGeometry } from "../drawing";
import { structureId } from "../identity";
import { zoneTouches } from "../boundaries";
import type { DetectedPattern, DetectorContext } from "../types";

export function findBreakoutRetest(ctx: DetectorContext): DetectedPattern[] {
  const { closed, atr: vol, config, symbol, timeframe, pivots } = ctx;
  if (closed.length < 20) return [];
  const byId = new Map<string, DetectedPattern>();
  const look = Math.min(closed.length, ctx.windowBars ?? 96);
  const from = closed.length - look;
  const windowPivots = pivots.filter((p) => p.index >= from);
  const highs = windowPivots.filter((p) => p.kind === "high").map((p) => p.price);
  const lows = windowPivots.filter((p) => p.kind === "low").map((p) => p.price);
  const res = zoneTouches(highs, vol, 0.4);
  const sup = zoneTouches(lows, vol, 0.4);

  const tryLevel = (level: number, bullish: boolean, touches: number) => {
    if (touches < 2) return;
    const afterFirst = closed.slice(from);
    let breakBar: (typeof closed)[number] | undefined;
    for (const c of afterFirst) {
      const beyond = bullish ? c.close > level + vol * 0.18 : c.close < level - vol * 0.18;
      if (beyond) {
        breakBar = c;
        break;
      }
    }
    if (!breakBar) return;
    const afterBreak = closed.filter((c) => c.time > breakBar!.time).slice(0, 15);
    const retest = afterBreak.find((c) => Math.abs((bullish ? c.low : c.high) - level) <= vol * 0.4);
    const last = closed[closed.length - 1]!;
    const hold = bullish ? last.close >= level : last.close <= last.close && last.close <= level + vol * 0.2;
    const holdOk = bullish ? last.close >= level - vol * 0.1 : last.close <= level + vol * 0.1;
    const type = bullish ? (retest ? "breakout_retest" : "breakout") : retest ? "breakdown_retest" : "breakdown";
    const quality = weightedMatch([
      { name: "Level touches", score: Math.min(100, 50 + touches * 18), note: `${touches} touches` },
      { name: "Break displacement", score: 80, note: "Closed beyond zone" },
      { name: "Retest", score: retest ? 86 : 58, note: retest ? "Returned to level" : "Awaiting retest" },
    ]);
    if (quality < config.minCandidateQuality) return;
    const left = pivot(closed[from]!.time, level, bullish ? "high" : "low", from, "L");
    const mid = pivot(breakBar.time, level, bullish ? "high" : "low", closed.findIndex((c) => c.time === breakBar!.time), "B");
    const right = pivot(last.time, level, bullish ? "high" : "low", closed.length - 1, "R");
    const range = vol * 4;
    const timeAt = (i: number) => logicalTimestamp(closed, i);
    const breakIdx = closed.findIndex((c) => c.time === breakBar!.time);
    const retestIdx = retest ? closed.findIndex((c) => c.time === retest.time) : null;
    const confirmGeo = finiteLevel("confirmation", level, bullish ? "close beyond resistance" : "close beyond support", breakIdx, closed.length - 1, timeAt);
    const invGeo = finiteLevel("invalidation", bullish ? level - vol * 0.6 : level + vol * 0.6, "close back through opposite side of zone", from, closed.length - 1, timeAt);
    const tgtGeo = finiteLevel("target", bullish ? level + range : level - range, "zone height / ATR measured move", breakIdx, closed.length - 1, timeAt);
    const item: DetectedPattern = {
      id: structureId(type, [left, mid]),
      symbol,
      timeframe,
      type,
      category: "structural",
      direction: bullish ? "bullish" : "bearish",
      formation: retest && holdOk ? "VALIDATED" : "FORMING",
      confirmation: retest && holdOk ? "CONFIRMED" : "AWAITING_CONFIRMATION",
      quality,
      formationProgress: retest ? 88 : 58,
      startTime: left.time,
      endTime: right.time,
      pivots: [left, mid, right],
      confirmationPrice: level,
      breakoutPrice: breakBar.close,
      invalidationPrice: bullish ? level - vol * 0.6 : level + vol * 0.6,
      patternTarget: bullish ? level + range : level - range,
      patternTargetLow: null,
      patternTargetHigh: null,
      nearbyResistance: bullish ? null : level,
      nearbySupport: bullish ? level : null,
      przLow: null,
      przHigh: null,
      potentialEntryLow: level,
      potentialEntryHigh: level,
      explanation: retest
        ? "Break of a tested level followed by a retest of that zone."
        : "Break of a tested level. PPAi is awaiting a retest.",
      whyDetected: [`${touches} prior touches`, bullish ? "close above resistance" : "close below support"],
      whatNeedsToHappen: retest ? "Retest hold on a closed candle." : "Wait for a retest of the broken level.",
      whatWouldInvalidate: ["close back through the opposite side of the level"],
      confirmationRequirement: `Level ${level.toFixed(4)}`,
      breakdown: [{ name: "Break", score: 80, note: "Zone" }],
      geometry: sealGeometry({
        drawingComplete: true,
        patternStartIndex: from,
        latestObservedIndex: closed.length - 1,
        projectionEndIndex: closed.length - 1,
        anchors: [
          anchorFromPivot(left, "ZONE_START"),
          anchorFromPivot(mid, "BREAKOUT"),
          ...(retest && retestIdx != null && retestIdx >= 0
            ? [anchorFromPivot(pivot(retest.time, bullish ? retest.low : retest.high, bullish ? "low" : "high", retestIdx, "RETEST"), "RETEST")]
            : []),
        ],
        lines: [
          { from: left, to: right, style: "solid", role: "structure", tone: "structure" },
          levelLine(confirmGeo, bullish ? "high" : "low", "breakout", retest ? "Breakout confirmed" : "Breakout confirmed · awaiting retest"),
          levelLine(invGeo, bullish ? "low" : "high", "invalidation", `Structural invalidation ${invGeo.price.toFixed(4)}`),
          levelLine(tgtGeo, bullish ? "high" : "low", "target", `Potential target ${tgtGeo.price.toFixed(4)}`),
        ],
        actualFillPolygon: [],
        projectedFillPolygon: [],
        captions: [{ time: last.time, price: last.close, text: retest ? "Breakout Confirmed" : "Breakout Confirmed · Awaiting Retest" }],
        zones: [{
          low: level - vol * 0.25,
          high: level + vol * 0.25,
          fromTime: left.time,
          toTime: last.time,
          fromIndex: from,
          toIndex: closed.length - 1,
          role: bullish ? "resistance" : "support",
          style: "solid",
        }],
        confirmationGeometry: confirmGeo,
        invalidationGeometry: invGeo,
        targetGeometry: tgtGeo,
      }),
      stage: retest ? 8 : 4,
      stageCount: 9,
      detectedAt: left.time,
      events: [],
    };
    void hold;
    const priorItem = byId.get(item.id);
    if (!priorItem || item.quality >= priorItem.quality) byId.set(item.id, item);
  };

  if (res) tryLevel(res.level, true, res.count);
  if (sup) tryLevel(sup.level, false, sup.count);
  return [...byId.values()];
}
