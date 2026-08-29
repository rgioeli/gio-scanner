"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { toChartBars } from "@/lib/data/candle-series";
import type { Candle } from "@/lib/types";
import { maOverlaySeries } from "@/lib/strategies/ma/evaluate";
import type { MaStrategyResult } from "@/lib/strategies/ma/types";
import type { MaBounceResult } from "@/lib/strategies/ma-bounce/types";
import { MaChartDrawTools } from "@/components/ma-chart-draw-tools";

const MA_COLORS = {
  ma21: "#38bdf8",
  ma50: "#a78bfa",
  ma100: "#fbbf24",
  ma200: "#f43f5e",
};

type LinePoint = { time: UTCTimestamp; value: number };

function toLine(series: (number | null)[], times: number[]): LinePoint[] {
  const out: LinePoint[] = [];
  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    if (v == null) continue;
    out.push({ time: Math.floor(times[i]! / 1000) as UTCTimestamp, value: v });
  }
  return out.sort((a, b) => a.time - b.time);
}

function byTimeAsc<T extends { time: number }>(rows: T[]): T[] {
  return rows.slice().sort((a, b) => a.time - b.time);
}

function lastPoint(points: LinePoint[]): LinePoint | null {
  return points.length ? points[points.length - 1]! : null;
}

export function MaChart({
  seriesKey,
  candles,
  result,
  bounce = null,
  onVisibleRange,
}: {
  seriesKey: string;
  candles: Candle[];
  result: MaStrategyResult | null;
  bounce?: MaBounceResult | null;
  onVisibleRange?: (fromMs: number, toMs: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candleSeries = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const [chartApi, setChartApi] = useState<IChartApi | null>(null);
  const [seriesApi, setSeriesApi] = useState<ISeriesApi<"Candlestick"> | null>(null);
  const [drawTick, setDrawTick] = useState(0);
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
  const prevLastTime = useRef<number | null>(null);
  const prevCount = useRef(0);
  const onRange = useRef(onVisibleRange);
  const ignoreRange = useRef(false);
  const rangeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSentRange = useRef<{ from: number; to: number } | null>(null);
  const drawRaf = useRef(0);

  const bumpDrawings = useCallback(() => {
    if (drawRaf.current) return;
    drawRaf.current = requestAnimationFrame(() => {
      drawRaf.current = 0;
      setDrawTick((n) => n + 1);
    });
  }, []);

  useEffect(() => {
    onRange.current = onVisibleRange;
  }, [onVisibleRange]);

  const emitViewport = useCallback((immediate = false) => {
    try {
      const api = chart.current;
      if (!api || ignoreRange.current || !onRange.current) return;
      const range = api.timeScale().getVisibleRange();
      if (!range) return;
      const from = Number(range.from) * 1000;
      const to = Number(range.to) * 1000;
      if (!Number.isFinite(from) || !Number.isFinite(to)) return;
      if (rangeTimer.current) clearTimeout(rangeTimer.current);
      const send = () => {
        try {
          const prev = lastSentRange.current;
          const span = Math.max(to - from, 1);
          if (prev && Math.abs(prev.from - from) / span < 0.025 && Math.abs(prev.to - to) / span < 0.025) return;
          lastSentRange.current = { from, to };
          onRange.current?.(from, to);
        } catch {
          /* chart may be mid-teardown while switching TF */
        }
      };
      if (immediate) send();
      else rangeTimer.current = setTimeout(send, 400);
    } catch {
      /* lightweight-charts throws "Value is null" when range is unavailable */
    }
  }, []);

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
    setChartApi(instance);
    setSeriesApi(candleSeries.current);
    fittedKey.current = null;
    prevFirstTime.current = null;
    prevLastTime.current = null;
    prevCount.current = 0;
    lastSentRange.current = null;

    const ro = new ResizeObserver(() => {
      if (!host.current) return;
      instance.applyOptions({ width: host.current.clientWidth });
      bumpDrawings();
    });
    ro.observe(host.current);

    const dragging = { current: false };
    instance.timeScale().subscribeVisibleLogicalRangeChange(() => {
      bumpDrawings();
      if (!dragging.current) emitViewport(false);
    });
    const el = host.current;
    const onPointerDown = () => {
      dragging.current = true;
    };
    const onPointerMove = () => {
      if (dragging.current) bumpDrawings();
    };
    const onPointerUp = () => {
      const was = dragging.current;
      dragging.current = false;
      if (was) {
        bumpDrawings();
        emitViewport(false);
      }
    };
    const onWheel = () => {
      bumpDrawings();
      emitViewport(false);
    };
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointercancel", onPointerUp);
    el.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("pointerup", onPointerUp);

    return () => {
      if (rangeTimer.current) clearTimeout(rangeTimer.current);
      if (drawRaf.current) cancelAnimationFrame(drawRaf.current);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", onPointerUp);
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("pointerup", onPointerUp);
      ro.disconnect();
      instance.remove();
      chart.current = null;
      candleSeries.current = null;
      setChartApi(null);
      setSeriesApi(null);
      lines.current = { ma21: null, ma50: null, ma100: null, ma200: null, zoneHigh: null, zoneLow: null };
    };
  }, [bumpDrawings, emitViewport]);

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
    return byTimeAsc(out);
  }, [candles, result, bounce]);

  useEffect(() => {
    if (!candleSeries.current || !candles.length) return;
    const bars = toChartBars(candles).map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    if (!bars.length) return;

    const firstTime = bars[0]!.time;
    const last = bars[bars.length - 1]!;
    const isNewSeries = fittedKey.current !== seriesKey;
    const wasEmpty = prevCount.current === 0;
    const sameFormingBar =
      !isNewSeries &&
      !wasEmpty &&
      prevCount.current === bars.length &&
      prevFirstTime.current === firstTime &&
      prevLastTime.current === last.time;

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
      return { high: byTimeAsc(high), low: byTimeAsc(low) };
    };
    const band = zoneBand();

    const applyMaTip = () => {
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
      candleSeries.current?.setMarkers(markers as never);
    };

    // Live tip only: update/append without resetting the whole series (keeps viewport stable).
    const appended =
      !isNewSeries &&
      !wasEmpty &&
      prevFirstTime.current === firstTime &&
      bars.length > prevCount.current &&
      bars.length - prevCount.current <= 3 &&
      prevLastTime.current != null &&
      last.time > prevLastTime.current;

    if (sameFormingBar || appended) {
      if (appended) {
        for (let i = prevCount.current; i < bars.length; i++) {
          candleSeries.current.update(bars[i]!);
        }
      } else {
        candleSeries.current.update(last);
      }
      applyMaTip();
      if (appended) {
        const scale = chart.current?.timeScale();
        const logical = scale?.getVisibleLogicalRange();
        const delta = bars.length - prevCount.current;
        if (logical && delta > 0) {
          const nearLiveEdge = logical.to >= prevCount.current - 3;
          if (nearLiveEdge) {
            scale?.setVisibleLogicalRange({ from: logical.from + delta, to: logical.to + delta });
          }
        }
        prevLastTime.current = last.time;
        prevCount.current = bars.length;
        bumpDrawings();
      }
      return;
    }

    const scale = chart.current?.timeScale();
    const logical = scale?.getVisibleLogicalRange();
    const prepended = !isNewSeries && prevFirstTime.current != null && firstTime < prevFirstTime.current;
    const extra = prepended ? bars.length - prevCount.current : 0;
    const appendedFull = !isNewSeries && !wasEmpty && !prepended && bars.length > prevCount.current;
    const nearLiveEdge = logical != null && logical.to >= prevCount.current - 3;

    ignoreRange.current = true;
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
    } else if (logical && appendedFull && nearLiveEdge) {
      const delta = bars.length - prevCount.current;
      scale?.setVisibleLogicalRange({ from: logical.from + delta, to: logical.to + delta });
    } else if (logical) {
      scale?.setVisibleLogicalRange(logical);
    }

    prevFirstTime.current = firstTime;
    prevLastTime.current = last.time;
    prevCount.current = bars.length;
    requestAnimationFrame(() => {
      ignoreRange.current = false;
      bumpDrawings();
    });
  }, [bumpDrawings, candles, markers, seriesKey, bounce]);

  return (
    <div className="ma-chart-wrap">
      <div className="ma-legend">
        <span style={{ color: MA_COLORS.ma21 }}>MA21</span>
        <span style={{ color: MA_COLORS.ma50 }}>MA50</span>
        <span style={{ color: MA_COLORS.ma100 }}>MA100</span>
        <span style={{ color: MA_COLORS.ma200 }}>MA200</span>
        {bounce?.zone ? <span style={{ color: "rgba(56,189,248,0.9)" }}>{bounce.zone.label}</span> : null}
      </div>
      <div className="ma-chart-body">
        <div className="ma-chart-stage">
          <div ref={host} className="ma-chart-host" />
          <MaChartDrawTools
            chart={chartApi}
            series={seriesApi}
            candles={candles}
            seriesKey={seriesKey}
            tick={drawTick}
          />
        </div>
      </div>
    </div>
  );
}
