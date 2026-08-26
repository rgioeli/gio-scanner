"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "@/lib/types";
import { maOverlaySeries } from "@/lib/strategies/ma/evaluate";
import type { MaCrossEvent, MaStrategyResult } from "@/lib/strategies/ma/types";

const MA_COLORS = {
  ma21: "#38bdf8",
  ma50: "#a78bfa",
  ma100: "#fbbf24",
  ma200: "#f43f5e",
};

type LinePoint = { time: UTCTimestamp; value: number };

function toCandleBars(candles: Candle[]) {
  return candles.map((c) => ({
    time: Math.floor(c.time / 1000) as UTCTimestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }));
}

function toLine(series: (number | null)[], times: number[]): LinePoint[] {
  const out: LinePoint[] = [];
  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    if (v == null) continue;
    out.push({ time: Math.floor(times[i]! / 1000) as UTCTimestamp, value: v });
  }
  return out;
}

function lastPoint(points: LinePoint[]): LinePoint | null {
  return points.length ? points[points.length - 1]! : null;
}

export function MaChart({
  seriesKey,
  candles,
  result,
}: {
  seriesKey: string;
  candles: Candle[];
  result: MaStrategyResult | null;
}) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candleSeries = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lines = useRef<Record<string, ISeriesApi<"Line"> | null>>({
    ma21: null,
    ma50: null,
    ma100: null,
    ma200: null,
  });
  const fittedKey = useRef<string | null>(null);
  const prevFirstTime = useRef<number | null>(null);
  const prevCount = useRef(0);

  useEffect(() => {
    if (!host.current) return;
    const instance = createChart(host.current, {
      layout: { background: { color: "#0b0f14" }, textColor: "#9aa4b2" },
      grid: { vertLines: { color: "#1d2630" }, horzLines: { color: "#1d2630" } },
      rightPriceScale: { borderColor: "#2a3541", autoScale: true },
      timeScale: {
        borderColor: "#2a3541",
        timeVisible: true,
        secondsVisible: false,
        shiftVisibleRangeOnNewBar: false,
        rightBarStaysOnScroll: false,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true },
      height: 460,
      width: host.current.clientWidth || 800,
    });
    candleSeries.current = instance.addCandlestickSeries({
      upColor: "#22c55e",
      downColor: "#f43f5e",
      borderVisible: false,
      wickUpColor: "#22c55e",
      wickDownColor: "#f43f5e",
    });
    lines.current.ma21 = instance.addLineSeries({ color: MA_COLORS.ma21, lineWidth: 2, title: "MA21" });
    lines.current.ma50 = instance.addLineSeries({ color: MA_COLORS.ma50, lineWidth: 2, title: "MA50" });
    lines.current.ma100 = instance.addLineSeries({ color: MA_COLORS.ma100, lineWidth: 2, title: "MA100" });
    lines.current.ma200 = instance.addLineSeries({ color: MA_COLORS.ma200, lineWidth: 2, title: "MA200" });
    chart.current = instance;
    fittedKey.current = null;
    prevFirstTime.current = null;
    prevCount.current = 0;
    const ro = new ResizeObserver(() => {
      if (!host.current) return;
      instance.applyOptions({ width: host.current.clientWidth });
    });
    ro.observe(host.current);
    return () => {
      ro.disconnect();
      instance.remove();
      chart.current = null;
    };
  }, []);

  const markers = useMemo(() => {
    if (!result) return [];
    const recent = result.crossEvents.filter(
      (e) => e.status === "CONFIRMED" && (e.recency === "JUST_CROSSED" || e.recency === "RECENT") && e.id !== "21/50",
    );
    return recent
      .map((e: MaCrossEvent) => {
        const bar = candles.find((c) => c.time === e.timestamp) ?? candles[e.index];
        if (!bar) return null;
        const bull = e.direction === "BULLISH";
        return {
          time: Math.floor(bar.time / 1000) as UTCTimestamp,
          position: bull ? ("belowBar" as const) : ("aboveBar" as const),
          color: bull ? "#4ade80" : "#fb7185",
          shape: bull ? ("arrowUp" as const) : ("arrowDown" as const),
          text: `${e.id.replace("/", "×")} ${bull ? "↑" : "↓"}`,
        };
      })
      .filter(Boolean);
  }, [candles, result]);

  useEffect(() => {
    if (!candleSeries.current || !candles.length) return;
    const bars = toCandleBars(candles);
    if (!bars.length) return;

    const firstTime = bars[0]!.time;
    const last = bars[bars.length - 1]!;
    const isNewSeries = fittedKey.current !== seriesKey;
    const wasEmpty = prevCount.current === 0;
    const sameWindow =
      !isNewSeries &&
      !wasEmpty &&
      prevCount.current === bars.length &&
      prevFirstTime.current === firstTime;

    const overlay = maOverlaySeries(candles);
    const ma21 = toLine(overlay.ma21, overlay.times);
    const ma50 = toLine(overlay.ma50, overlay.times);
    const ma100 = toLine(overlay.ma100, overlay.times);
    const ma200 = toLine(overlay.ma200, overlay.times);

    // Live tick on the same bar window: update in place, never re-anchor viewport.
    if (sameWindow) {
      candleSeries.current.update(last);
      const p21 = lastPoint(ma21);
      const p50 = lastPoint(ma50);
      const p100 = lastPoint(ma100);
      const p200 = lastPoint(ma200);
      if (p21) lines.current.ma21?.update(p21);
      if (p50) lines.current.ma50?.update(p50);
      if (p100) lines.current.ma100?.update(p100);
      if (p200) lines.current.ma200?.update(p200);
      candleSeries.current.setMarkers(markers as never);
      return;
    }

    const scale = chart.current?.timeScale();
    const logical = scale?.getVisibleLogicalRange();
    const prepended = !isNewSeries && prevFirstTime.current != null && firstTime < prevFirstTime.current;
    const extra = prepended ? bars.length - prevCount.current : 0;

    candleSeries.current.setData(bars);
    lines.current.ma21?.setData(ma21);
    lines.current.ma50?.setData(ma50);
    lines.current.ma100?.setData(ma100);
    lines.current.ma200?.setData(ma200);
    candleSeries.current.setMarkers(markers as never);

    if (isNewSeries || wasEmpty) {
      fittedKey.current = seriesKey;
      scale?.fitContent();
    } else if (logical && extra > 0) {
      // Keep the same bars in view when older history is prepended.
      scale?.setVisibleLogicalRange({ from: logical.from + extra, to: logical.to + extra });
    } else if (logical) {
      scale?.setVisibleLogicalRange(logical);
    }

    prevFirstTime.current = firstTime;
    prevCount.current = bars.length;
  }, [candles, markers, seriesKey]);

  return (
    <div className="ma-chart-wrap">
      <div className="ma-legend">
        <span style={{ color: MA_COLORS.ma21 }}>MA21</span>
        <span style={{ color: MA_COLORS.ma50 }}>MA50</span>
        <span style={{ color: MA_COLORS.ma100 }}>MA100</span>
        <span style={{ color: MA_COLORS.ma200 }}>MA200</span>
      </div>
      <div ref={host} className="ma-chart-host" />
    </div>
  );
}
