"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createChart, type IChartApi, type ISeriesApi, type Logical, type UTCTimestamp } from "lightweight-charts";
import type { Candle } from "@/lib/types";
import { chartLabel, patternTheme } from "@/lib/patterns/style";
import type { OverlayItem, OverlayRender } from "@/lib/patterns/display";
import type { DetectedPattern } from "@/lib/patterns/types";

type Pt = { x: number; y: number };
type Pane = { left: number; top: number; width: number; height: number };

function isPpai(pattern: DetectedPattern) {
  return pattern.formation === "CANDIDATE" || pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION";
}

function nearestIndex(time: number, candles: Candle[]) {
  if (!candles.length) return 0;
  let best = 0;
  let dist = Math.abs(candles[0]!.time - time);
  for (let i = 1; i < candles.length; i++) {
    const d = Math.abs(candles[i]!.time - time);
    if (d < dist) {
      best = i;
      dist = d;
    }
  }
  return best;
}

function measurePane(wrap: HTMLElement, host: HTMLElement): Pane {
  const canvases = [...host.querySelectorAll("canvas")];
  const plot = canvases.find((c) => c.width > 100 && c.height > 100) ?? canvases[0];
  if (!plot) return { left: 0, top: 0, width: host.clientWidth, height: host.clientHeight };
  const wr = wrap.getBoundingClientRect();
  const cr = plot.getBoundingClientRect();
  return { left: cr.left - wr.left, top: cr.top - wr.top, width: cr.width, height: cr.height };
}

export function PatternChart({
  candles,
  patterns,
  overlays,
  selectedId,
  highlight,
  seriesKey,
  onSelect,
  onVisibleRange,
}: {
  candles: Candle[];
  patterns: DetectedPattern[];
  overlays?: OverlayItem[];
  selectedId: string | null;
  highlight: boolean;
  seriesKey: string;
  onSelect: (pattern: DetectedPattern) => void;
  onVisibleRange: (from: number, to: number) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  const onRange = useRef(onVisibleRange);
  const ignoreRange = useRef(false);
  const rangeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fittedKey = useRef<string | null>(null);
  const prevFirstTime = useRef<number | null>(null);
  const prevCount = useRef(0);

  const emitViewport = useCallback((immediate = false) => {
    const range = chart.current?.timeScale().getVisibleRange();
    if (!range || ignoreRange.current) return;
    const from = Number(range.from) * 1000;
    const to = Number(range.to) * 1000;
    if (rangeTimer.current) clearTimeout(rangeTimer.current);
    const send = () => onRange.current(from, to);
    if (immediate) send();
    else rangeTimer.current = setTimeout(send, 500);
  }, []);
  const [pane, setPane] = useState<Pane>({ left: 0, top: 0, width: 0, height: 520 });
  const [shapes, setShapes] = useState<ReturnType<typeof buildShapes>>([]);

  useEffect(() => {
    onRange.current = onVisibleRange;
  }, [onVisibleRange]);
  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);

  const toPoint = useCallback((time: number, price: number): Pt | null => {
    const s = series.current;
    const c = chart.current;
    const data = candlesRef.current;
    if (!s || !c || !data.length) return null;
    const index = nearestIndex(time, data);
    const x = c.timeScale().logicalToCoordinate(index as Logical);
    const y = s.priceToCoordinate(price);
    if (x == null || y == null) return null;
    return { x, y };
  }, []);

  const refresh = useCallback(() => {
    if (wrap.current && host.current) setPane(measurePane(wrap.current, host.current));
    const logical = chart.current?.timeScale().getVisibleLogicalRange();
    const bars = logical ? Number(logical.to) - Number(logical.from) : 80;
    const items = overlays?.length
      ? overlays
      : patterns.map((pattern) => ({ pattern, render: "full" as OverlayRender, showLevels: true, cluster: [pattern] }));
    setShapes(buildShapes(items, selectedId, highlight, toPoint, bars));
  }, [patterns, overlays, selectedId, highlight, toPoint]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    if (!host.current) return;
    const instance = createChart(host.current, {
      layout: { background: { color: "#0b0f14" }, textColor: "#9aa4b2" },
      grid: { vertLines: { color: "#1d2630" }, horzLines: { color: "#1d2630" } },
      rightPriceScale: { borderColor: "#2a3541", minimumWidth: 64 },
      timeScale: { borderColor: "#2a3541", timeVisible: true, secondsVisible: false },
      handleScroll: { mouseWheel: true, pressedMouseMove: true },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true },
      height: 520,
      width: host.current.clientWidth || 800,
    });
    const candleSeries = instance.addCandlestickSeries({
      upColor: "#22c55e",
      downColor: "#f43f5e",
      borderVisible: false,
      wickUpColor: "#22c55e",
      wickDownColor: "#f43f5e",
    });
    chart.current = instance;
    series.current = candleSeries;
    const redraw = () => refreshRef.current();
    let raf = 0;
    const redrawSoon = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        redraw();
      });
    };
    const dragging = { current: false };
    const ro = new ResizeObserver(() => {
      instance.applyOptions({ width: host.current?.clientWidth ?? 800 });
      redrawSoon();
    });
    ro.observe(host.current);
    instance.timeScale().subscribeVisibleLogicalRangeChange(() => {
      redrawSoon();
      if (!dragging.current) emitViewport(false);
    });
    const el = host.current;
    const onPointerDown = () => {
      dragging.current = true;
      if (rangeTimer.current) {
        clearTimeout(rangeTimer.current);
        rangeTimer.current = null;
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!event.buttons) return;
      dragging.current = true;
      redrawSoon();
    };
    const onPointerUp = () => {
      const wasDragging = dragging.current;
      dragging.current = false;
      redrawSoon();
      if (wasDragging) emitViewport(false);
    };
    const onWheel = () => {
      redrawSoon();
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
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", onPointerUp);
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("pointerup", onPointerUp);
      ro.disconnect();
      instance.remove();
      chart.current = null;
      series.current = null;
    };
  }, [emitViewport]);

  useEffect(() => {
    if (!series.current || !candles.length) return;
    const scale = chart.current?.timeScale();
    const logical = scale?.getVisibleLogicalRange();
    const firstTime = candles[0]!.time;
    const prepended =
      fittedKey.current === seriesKey &&
      prevFirstTime.current != null &&
      firstTime < prevFirstTime.current;
    const extra = prepended ? candles.length - prevCount.current : 0;

    ignoreRange.current = true;
    series.current.setData(
      candles.map((c) => ({
        time: Math.floor(c.time / 1000) as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );

    const isNewSeries = fittedKey.current !== seriesKey;
    if (isNewSeries) {
      scale?.fitContent();
      fittedKey.current = seriesKey;
    } else if (logical && extra > 0) {
      scale?.setVisibleLogicalRange({ from: logical.from + extra, to: logical.to + extra });
    } else if (logical) {
      scale?.setVisibleLogicalRange(logical);
    }

    prevFirstTime.current = firstTime;
    prevCount.current = candles.length;
    requestAnimationFrame(() => {
      ignoreRange.current = false;
      refreshRef.current();
      if (isNewSeries || extra > 0) emitViewport(true);
    });
  }, [candles, seriesKey, emitViewport]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <div ref={wrap} className="coin-chart">
      <div ref={host} className="coin-chart-host" />
      <svg
        className="coin-chart-overlay"
        style={{ left: pane.left, top: pane.top, width: pane.width, height: pane.height }}
        width={pane.width}
        height={pane.height}
      >
        {shapes.map((shape) => (
          <g key={shape.id} opacity={shape.dim ? 0.2 : 1}>
            {shape.marker && (
              <g className="coin-hit" onClick={() => onSelect(shape.pattern)}>
                <polygon points={shape.marker.diamond} fill={shape.stroke} stroke="#0b0f14" strokeWidth="1.2" />
                <text x={shape.marker.x + 10} y={shape.marker.y + 4} fill={shape.text} fontSize="11" fontWeight="700">
                  ◆ {shape.marker.title}
                </text>
              </g>
            )}
            {shape.polygon && (
              <polygon
                points={shape.polygon}
                fill={shape.fill}
                stroke={shape.stroke}
                strokeWidth={shape.active ? 2.5 : 1.7}
                strokeDasharray={shape.dashed ? "7 5" : undefined}
                className="coin-hit"
                onClick={() => onSelect(shape.pattern)}
              />
            )}
            {shape.lines.map((line, index) => (
              <line
                key={index}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke={line.color}
                strokeWidth={shape.active ? 2.2 : 1.6}
                strokeDasharray={line.dashed ? "6 4" : undefined}
              />
            ))}
            {shape.points.map((point, index) => (
              <g key={index}>
                <circle cx={point.x} cy={point.y} r={point.label ? 8 : 3.5} fill={shape.stroke} stroke="#0b0f14" strokeWidth="1.4" />
                {point.label ? (
                  <text x={point.x} y={point.y + 3} textAnchor="middle" fill="#0b0f14" fontSize="9" fontWeight="700">
                    {point.label}
                  </text>
                ) : null}
              </g>
            ))}
            {shape.label && (
              <g className="coin-hit" onClick={() => onSelect(shape.pattern)}>
                <text x={shape.label.x} y={shape.label.y} fill={shape.text} fontSize="12" fontWeight="700">
                  {shape.label.title}
                </text>
                <text x={shape.label.x} y={shape.label.y + 14} fill={shape.text} fontSize="11">
                  Quality: {shape.pattern.quality}
                </text>
              </g>
            )}
          </g>
        ))}
      </svg>
      {patterns.length === 0 && (!overlays || overlays.length === 0) && <div className="coin-empty-tag">No meaningful pattern developing on this view</div>}
    </div>
  );
}

function capRender(render: OverlayRender, bars: number, selected: boolean): OverlayRender {
  if (selected) return render === "marker" ? "full" : render;
  if (bars >= 140) return render === "full" ? "simple" : "marker";
  if (bars >= 48 && render === "full") return "simple";
  return render;
}

function buildShapes(
  items: OverlayItem[],
  selectedId: string | null,
  highlight: boolean,
  toPoint: (time: number, price: number) => Pt | null,
  visibleBars: number,
) {
  return items.map((item) => {
    const pattern = item.pattern;
    const theme = patternTheme(pattern);
    const dashed = isPpai(pattern);
    const active = pattern.id === selectedId;
    const dim = Boolean(highlight && selectedId && !active);
    const render = capRender(item.render, visibleBars, active);
    const pts: Array<Pt & { label?: string }> = [];
    for (const pv of pattern.pivots) {
      const pt = toPoint(pv.time, pv.price);
      if (pt) pts.push({ ...pt, label: pv.label });
    }
    const lastPt = pts.at(-1);
    if (render === "marker") {
      const anchor = lastPt ?? pts[0];
      const diamond = anchor
        ? `${anchor.x},${anchor.y - 7} ${anchor.x + 6},${anchor.y} ${anchor.x},${anchor.y + 7} ${anchor.x - 6},${anchor.y}`
        : "";
      return {
        id: pattern.id,
        pattern,
        fill: theme.fill,
        stroke: theme.stroke,
        text: theme.text,
        dashed,
        active,
        dim,
        polygon: "",
        lines: [],
        points: [],
        label: null,
        marker: anchor ? { x: anchor.x, y: anchor.y, diamond, title: chartLabel(pattern).replace("PPAi · ", "") } : null,
      };
    }

    const lines: { x1: number; y1: number; x2: number; y2: number; color: string; dashed?: boolean }[] = [];
    for (const line of pattern.geometry.lines) {
      if (render === "simple" && line.role !== "structure") continue;
      const from = toPoint(line.from.time, line.from.price);
      const to = toPoint(line.to.time, line.to.price);
      if (!from || !to) continue;
      lines.push({
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        color: theme.stroke,
        dashed: dashed || line.style === "dashed",
      });
    }

    let polygon = "";
    if (render === "full" && pattern.category === "harmonic") {
      const body = pts.filter((p) => p.label !== "D").slice(0, 5);
      if (body.length >= 3) polygon = body.map((p) => `${p.x},${p.y}`).join(" ");
    } else if (render === "full" && pattern.geometry.zones.length) {
      const zone = pattern.geometry.zones[0]!;
      const a = toPoint(zone.fromTime, zone.high);
      const b = toPoint(zone.toTime, zone.high);
      const c = toPoint(zone.toTime, zone.low);
      const d = toPoint(zone.fromTime, zone.low);
      if (a && b && c && d) polygon = `${a.x},${a.y} ${b.x},${b.y} ${c.x},${c.y} ${d.x},${d.y}`;
    } else if (render === "full" && pts.length >= 3) {
      polygon = pts.map((row) => `${row.x},${row.y}`).join(" ");
    }

    if (item.showLevels && render === "full") {
      const right = pts[pts.length - 1];
      const left = pts[0];
      const level = (price: number | null, color: string) => {
        if (price == null || !left || !right) return;
        const p = toPoint(pattern.endTime, price);
        if (!p) return;
        lines.push({ x1: left.x, y1: p.y, x2: right.x + 24, y2: p.y, color, dashed: true });
      };
      level(pattern.confirmationPrice, "#4ade80");
      level(pattern.patternTarget, "#4ade80");
      level(pattern.invalidationPrice, "#f43f5e");
    }

    const labelPt = pts[0];
    return {
      id: pattern.id,
      pattern,
      fill: theme.fill,
      stroke: theme.stroke,
      text: theme.text,
      dashed,
      active,
      dim,
      polygon,
      lines,
      points: render === "full" ? pts : pts.slice(0, 3),
      label: labelPt ? { x: labelPt.x, y: labelPt.y - 22, title: chartLabel(pattern) } : null,
      marker: null,
    };
  });
}
