import { atr } from "@/lib/patterns/geometry";
import { splitForming } from "@/lib/patterns/sanitize";
import type { Candle, Timeframe } from "@/lib/types";
import { ALL_CROSS_PAIRS, MA_HISTORY_BARS, MA_REQUIRED_CLOSED_BARS, MA_TYPE, type MaHistoryReadiness } from "./config";
import { closesFromCandles, currentMaValues, maSeries, maSlope, maSlopePct, periodValue } from "./calculate";
import { classifyRecency, detectPotentialCross, findLastConfirmedCross, pairId, toCrossEvent } from "./crosses";
import { distanceMetrics, isApproachingCross } from "./proximity";
import { maHistoryStatus, readinessDisplayLabel } from "./readiness";
import { strongestEventForResult } from "./score";
import { classifyMaStrategy } from "./state";
import type { MaPairSnapshot, MaRelationship, MaStrategyResult, MaValues } from "./types";

function relationship(fast: number | null, slow: number | null): MaRelationship | "UNKNOWN" {
  if (fast == null || slow == null) return "UNKNOWN";
  if (Math.abs(fast - slow) < 1e-12) return "EQUAL";
  return fast > slow ? "ABOVE" : "BELOW";
}

function buildConditions(values: MaValues, rels: MaPairSnapshot[], side: "bullish" | "bearish") {
  const labels =
    side === "bullish"
      ? [
          { label: "21 > 100", met: relationship(values.ma21, values.ma100) === "ABOVE" },
          { label: "50 > 100", met: relationship(values.ma50, values.ma100) === "ABOVE" },
          { label: "21 > 200", met: relationship(values.ma21, values.ma200) === "ABOVE" },
          { label: "50 > 200", met: relationship(values.ma50, values.ma200) === "ABOVE" },
          { label: "100 > 200", met: relationship(values.ma100, values.ma200) === "ABOVE" },
          { label: "Bullish convergence", met: rels.some((r) => r.approaching && r.currentFast != null && r.currentSlow != null && r.currentFast < r.currentSlow) },
        ]
      : [
          { label: "21 < 100", met: relationship(values.ma21, values.ma100) === "BELOW" },
          { label: "50 < 100", met: relationship(values.ma50, values.ma100) === "BELOW" },
          { label: "21 < 200", met: relationship(values.ma21, values.ma200) === "BELOW" },
          { label: "50 < 200", met: relationship(values.ma50, values.ma200) === "BELOW" },
          { label: "100 < 200", met: relationship(values.ma100, values.ma200) === "BELOW" },
          { label: "Bearish convergence", met: rels.some((r) => r.approaching && r.currentFast != null && r.currentSlow != null && r.currentFast > r.currentSlow) },
        ];
  return {
    labels,
    met: labels.filter((l) => l.met).length,
    total: labels.length,
    list: labels.filter((l) => l.met).map((l) => l.label),
  };
}

function emptyResult(
  symbol: string,
  timeframe: Timeframe,
  closedBars: number,
  price: number | null,
  timestamp: number,
  lastClosedTimestamp: number | null,
  readiness: MaHistoryReadiness,
  reason: string,
): MaStrategyResult {
  const classified = classifyMaStrategy({
    ready: false,
    values: { ma21: null, ma50: null, ma100: null, ma200: null },
    price,
    crossEvents: [],
  });
  const label = readinessDisplayLabel(readiness, closedBars, MA_REQUIRED_CLOSED_BARS);
  return {
    symbol,
    timeframe,
    maType: MA_TYPE,
    ready: false,
    readiness,
    requiredClosedBars: MA_REQUIRED_CLOSED_BARS,
    availableClosedBars: closedBars,
    lastClosedTimestamp,
    reason,
    price,
    atr: null,
    closedBars,
    values: { ma21: null, ma50: null, ma100: null, ma200: null },
    ma21: null,
    ma50: null,
    ma100: null,
    ma200: null,
    relationships: [],
    crossEvents: [],
    bullishConditions: [],
    bearishConditions: [],
    conditionProgress: { met: 0, total: 6, labels: [] },
    state: classified.overallState,
    overallState: classified.overallState,
    longTermAlignment: classified.longTermAlignment,
    shortTermStack: classified.shortTermStack,
    pricePosition: classified.pricePosition,
    alignmentCount: 0,
    perfectBullishStack: false,
    perfectBearishStack: false,
    strongestCurrentEvent: { kind: readiness, label, direction: "neutral", priority: 0 },
    timestamp,
  };
}

export function evaluateMaStrategy(input: {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  providerError?: boolean;
  loading?: boolean;
}): MaStrategyResult {
  const { symbol, timeframe } = input;
  const { closed, forming } = splitForming(input.candles);
  const closedSeries = closed.slice(-MA_HISTORY_BARS);
  const liveSeries = (forming ? [...closedSeries, forming] : closedSeries).slice(-MA_HISTORY_BARS);
  const timestamp = liveSeries.at(-1)?.time ?? Date.now();
  const lastClosedTimestamp = closedSeries.at(-1)?.time ?? null;
  const history = maHistoryStatus(input.candles, {
    providerError: input.providerError,
    loading: input.loading,
  });

  if (!history.ready) {
    return emptyResult(
      symbol,
      timeframe,
      history.availableClosedBars,
      liveSeries.at(-1)?.close ?? null,
      timestamp,
      lastClosedTimestamp,
      history.readiness,
      history.reason ?? readinessDisplayLabel(history.readiness, history.availableClosedBars, history.requiredClosedBars),
    );
  }

  const closedCloses = closesFromCandles(closedSeries);
  const liveCloses = closesFromCandles(liveSeries);
  const lastClosed = closedCloses.length - 1;
  const lastLive = liveCloses.length - 1;
  const price = liveCloses[lastLive]!;
  const vol = atr(liveSeries, 14) || 1;

  const closedByPeriod: Record<number, (number | null)[]> = {
    21: maSeries(closedCloses, 21),
    50: maSeries(closedCloses, 50),
    100: maSeries(closedCloses, 100),
    200: maSeries(closedCloses, 200),
  };
  const liveByPeriod: Record<number, (number | null)[]> = {
    21: maSeries(liveCloses, 21),
    50: maSeries(liveCloses, 50),
    100: maSeries(liveCloses, 100),
    200: maSeries(liveCloses, 200),
  };
  const values = currentMaValues(liveCloses);

  const relationships: MaPairSnapshot[] = [];
  const crossEvents = [];

  for (const [fastPeriod, slowPeriod] of ALL_CROSS_PAIRS) {
    const fastClosed = closedByPeriod[fastPeriod]!;
    const slowClosed = closedByPeriod[slowPeriod]!;
    const fast = liveByPeriod[fastPeriod]!;
    const slow = liveByPeriod[slowPeriod]!;
    const id = pairId(fastPeriod, slowPeriod);
    const currentFast = fast[lastLive] ?? null;
    const currentSlow = slow[lastLive] ?? null;
    const lastCross = findLastConfirmedCross(fastClosed, slowClosed, lastClosed);

    let potential: ReturnType<typeof detectPotentialCross> = "NONE";
    if (forming) {
      potential = detectPotentialCross(fastClosed, slowClosed, lastClosed, currentFast, currentSlow);
    }

    const dist =
      currentFast != null && currentSlow != null
        ? distanceMetrics(currentFast, currentSlow, price, vol)
        : { distancePrice: null, distancePct: null, distanceAtr: null };

    let approaching = false;
    let converging = false;
    if (currentFast != null && currentSlow != null) {
      const bull = isApproachingCross({
        fastNow: currentFast,
        slowNow: currentSlow,
        fastSeries: fast,
        slowSeries: slow,
        endIndex: lastLive,
        price,
        atr: vol,
        direction: "bullish",
      });
      const bear = isApproachingCross({
        fastNow: currentFast,
        slowNow: currentSlow,
        fastSeries: fast,
        slowSeries: slow,
        endIndex: lastLive,
        price,
        atr: vol,
        direction: "bearish",
      });
      approaching = bull.approaching || bear.approaching;
      converging = bull.converging || bear.converging;
    }

    const barsSince = lastCross ? lastClosed - lastCross.index : null;
    relationships.push({
      id,
      fastPeriod,
      slowPeriod,
      currentFast,
      currentSlow,
      relationship: relationship(currentFast, currentSlow),
      lastCrossDirection: lastCross?.direction ?? "NONE",
      lastCrossStatus: lastCross ? "CONFIRMED" : potential !== "NONE" ? "POTENTIAL" : "NONE",
      lastCrossIndex: lastCross?.index ?? null,
      lastCrossTimestamp: lastCross ? closedSeries[lastCross.index]!.time : null,
      barsSinceCross: barsSince,
      recency: barsSince != null ? classifyRecency(barsSince, timeframe) : null,
      distancePrice: dist.distancePrice,
      distancePct: dist.distancePct,
      distanceAtr: dist.distanceAtr,
      fastSlope: maSlope(fast, lastLive),
      slowSlope: maSlope(slow, lastLive),
      fastSlopePct: maSlopePct(fast, lastLive),
      slowSlopePct: maSlopePct(slow, lastLive),
      approaching,
      converging,
      potentialCross: potential,
    });

    if (lastCross) {
      crossEvents.push(
        toCrossEvent(
          id,
          fastPeriod,
          slowPeriod,
          lastCross.direction,
          "CONFIRMED",
          lastCross.index,
          closedSeries[lastCross.index]!.time,
          lastClosed,
          timeframe,
        ),
      );
    }
    if (potential !== "NONE" && forming) {
      crossEvents.push(
        toCrossEvent(id, fastPeriod, slowPeriod, potential, "POTENTIAL", lastLive, forming.time, lastClosed, timeframe),
      );
    }
  }

  const sortedEvents = crossEvents.sort((a, b) => a.barsAgo - b.barsAgo);
  const classified = classifyMaStrategy({
    ready: true,
    values,
    price,
    crossEvents: sortedEvents,
  });

  const bull = buildConditions(values, relationships, "bullish");
  const bear = buildConditions(values, relationships, "bearish");
  const progressSide =
    classified.overallState.includes("BEAR") || classified.longTermAlignment === "BEARISH_200" ? bear : bull;

  const result: MaStrategyResult = {
    symbol,
    timeframe,
    maType: MA_TYPE,
    ready: true,
    readiness: "READY",
    requiredClosedBars: MA_REQUIRED_CLOSED_BARS,
    availableClosedBars: closedSeries.length,
    lastClosedTimestamp,
    price,
    atr: vol,
    closedBars: closedSeries.length,
    values,
    ma21: values.ma21,
    ma50: values.ma50,
    ma100: values.ma100,
    ma200: values.ma200,
    relationships,
    crossEvents: sortedEvents,
    bullishConditions: bull.list,
    bearishConditions: bear.list,
    conditionProgress: { met: progressSide.met, total: progressSide.total, labels: progressSide.labels },
    state: classified.overallState,
    overallState: classified.overallState,
    longTermAlignment: classified.longTermAlignment,
    shortTermStack: classified.shortTermStack,
    pricePosition: classified.pricePosition,
    alignmentCount: classified.alignmentCount,
    perfectBullishStack: classified.perfectBullishStack,
    perfectBearishStack: classified.perfectBearishStack,
    strongestCurrentEvent: null,
    timestamp,
  };
  result.strongestCurrentEvent = strongestEventForResult(result);
  return result;
}

export function maOverlaySeries(candles: Candle[]) {
  const { closed, forming } = splitForming(candles);
  const series = forming ? [...closed, forming] : closed;
  const closes = closesFromCandles(series);
  return {
    times: series.map((c) => c.time),
    ma21: maSeries(closes, 21),
    ma50: maSeries(closes, 50),
    ma100: maSeries(closes, 100),
    ma200: maSeries(closes, 200),
  };
}

export { periodValue };
