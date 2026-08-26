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
import type { MaStrategyResult } from "@/lib/strategies/ma/types";
import type { MaBounceResult } from "@/lib/strategies/ma-bounce/types";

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
  bounce = null,
}: {
  seriesKey: string;
  candles: Candle[];
  result: MaStrategyResult | null;
  bounce?: MaBounceResult | null;
}) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candleSeries = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lines = useRef<Record<string, ISeriesApi<"Line"> | null>>({
    ma21: null,
    ma50: null,
    ma100: null,
    ma200: null,
    zoneHigh: null,
    zoneLow: null,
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
    lines.current.zoneHigh = instance.addLineSeries({
      color: "rgba(56, 189, 248, 0.55)",
      lineWidth: 1,
      lineStyle: 2,
      title: "Zone high",
    });
    lines.current.zoneLow = instance.addLineSeries({
      color: "rgba(56, 189, 248, 0.55)",
      lineWidth: 1,
      lineStyle: 2,
      title: "Zone low",
    });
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
    const out: {
      time: UTCTimestamp;
      position: "belowBar" | "aboveBar";
      color: string;
      shape: "arrowUp" | "arrowDown" | "circle";
      text: string;
    }[] = [];

    if (result) {
      const recent = result.crossEvents.filter(
        (e) => e.status === "CONFIRMED" && (e.recency === "JUST_CROSSED" || e.recency === "RECENT") && e.id !== "21/50",
      );
      for (const e of recent) {
        const bar = candles.find((c) => c.time === e.timestamp) ?? candles[e.index];
        if (!bar) continue;
        const bull = e.direction === "BULLISH";
        out.push({
          time: Math.floor(bar.time / 1000) as UTCTimestamp,
          position: bull ? "belowBar" : "aboveBar",
          color: bull ? "#4ade80" : "#fb7185",
          shape: bull ? "arrowUp" : "arrowDown",
          text: `${e.id.replace("/", "×")} ${bull ? "↑" : "↓"}`,
        });
      }
    }

    if (bounce?.zone && bounce.touchTimestamp != null) {
      out.push({
        time: Math.floor(bounce.touchTimestamp / 1000) as UTCTimestamp,
        position: bounce.direction === "long" ? "belowBar" : "aboveBar",
        color: "#fbbf24",
        shape: "circle",
        text: "Touch",
      });
    }
    if (bounce?.zone && bounce.confirmTimestamp != null) {
      const long = bounce.direction === "long";
      out.push({
        time: Math.floor(bounce.confirmTimestamp / 1000) as UTCTimestamp,
        position: long ? "belowBar" : "aboveBar",
        color: long ? "#22c55e" : "#f43f5e",
        shape: long ? "arrowUp" : "arrowDown",
        text: bounce.setupType === "RECLAIM" ? "Reclaim" : "Bounce Confirmed",
      });
    }
    return out;
  }, [candles, result, bounce]);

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

    const zoneBand = (): { high: LinePoint[]; low: LinePoint[] } => {
      if (!bounce?.zone || bounce.touchTimestamp == null) return { high: [], low: [] };
      const startMs = bounce.touchTimestamp - 8 * 60_000;
      const endMs = (bounce.confirmTimestamp ?? bounce.touchTimestamp) + 8 * 60_000;
      const high: LinePoint[] = [];
      const low: LinePoint[] = [];
      for (const c of candles) {
        if (c.time < startMs || c.time > endMs) continue;
        const t = Math.floor(c.time / 1000) as UTCTimestamp;
        high.push({ time: t, value: bounce.zone.zoneHigh });
        low.push({ time: t, value: bounce.zone.zoneLow });
      }
      return { high, low };
    };
    const band = zoneBand();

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
      lines.current.zoneHigh?.setData(band.high);
      lines.current.zoneLow?.setData(band.low);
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
    lines.current.zoneHigh?.setData(band.high);
    lines.current.zoneLow?.setData(band.low);
    candleSeries.current.setMarkers(markers as never);

    if (isNewSeries || wasEmpty) {
      fittedKey.current = seriesKey;
      scale?.fitContent();
    } else if (logical && extra > 0) {
      scale?.setVisibleLogicalRange({ from: logical.from + extra, to: logical.to + extra });
    } else if (logical) {
      scale?.setVisibleLogicalRange(logical);
    }

    prevFirstTime.current = firstTime;
    prevCount.current = bars.length;
  }, [candles, markers, seriesKey, bounce]);

  return (
    <div className="ma-chart-wrap">
      <div className="ma-legend">
        <span style={{ color: MA_COLORS.ma21 }}>MA21</span>
        <span style={{ color: MA_COLORS.ma50 }}>MA50</span>
        <span style={{ color: MA_COLORS.ma100 }}>MA100</span>
        <span style={{ color: MA_COLORS.ma200 }}>MA200</span>
        {bounce?.zone ? <span style={{ color: "rgba(56,189,248,0.9)" }}>{bounce.zone.label}</span> : null}
      </div>
      <div ref={host} className="ma-chart-host" />
    </div>
  );
}
