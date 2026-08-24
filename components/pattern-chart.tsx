"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createChart, type IChartApi, type ISeriesApi, type Logical, type UTCTimestamp } from "lightweight-charts";
import type { Candle } from "@/lib/types";
import { shortPivotLabel } from "@/lib/patterns/copy";
import { chartLabel, patternTheme } from "@/lib/patterns/style";
import type { OverlayItem, OverlayRender } from "@/lib/patterns/display";
import type { DetectedPattern } from "@/lib/patterns/types";

type Pt = { x: number; y: number };
type Pane = { left: number; top: number; width: number; height: number };

function isPpai(pattern: DetectedPattern) {
  return pattern.formation === "CANDIDATE" || pattern.formation === "FORMING" || pattern.formation === "NEAR_COMPLETION";
}

function timeToLogical(time: number, candles: Candle[]) {
  if (!candles.length) return 0;
  if (candles.length === 1) return 0;
  const first = candles[0]!.time;
  const last = candles[candles.length - 1]!.time;
  const step = (last - first) / (candles.length - 1) || 1;
  if (time <= first) return (time - first) / step;
  if (time >= last) return candles.length - 1 + (time - last) / step;
  let lo = 0;
  let hi = candles.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (candles[mid]!.time <= time) lo = mid;
    else hi = mid;
  }
  const t0 = candles[lo]!.time;
  const t1 = candles[hi]!.time;
  if (t1 === t0) return lo;
  return lo + (time - t0) / (t1 - t0);
}

function toneColor(tone: string | undefined, fallback: string) {
  if (tone === "target") return "#4ade80";
  if (tone === "invalidation") return "#f43f5e";
  if (tone === "breakout") return "#c4b5fd";
  if (tone === "projection") return "#a78bfa";
  return fallback;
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
  const lastSentRange = useRef<{ from: number; to: number } | null>(null);
  const fittedKey = useRef<string | null>(null);
  const prevFirstTime = useRef<number | null>(null);
  const prevCount = useRef(0);

  const emitViewport = useCallback((immediate = false) => {
    const range = chart.current?.timeScale().getVisibleRange();
    if (!range || ignoreRange.current) return;
    const from = Number(range.from) * 1000;
    const to = Number(range.to) * 1000;
    if (rangeTimer.current) clearTimeout(rangeTimer.current);
    const send = () => {
      const prev = lastSentRange.current;
      const span = Math.max(to - from, 1);
      if (prev && Math.abs(prev.from - from) / span < 0.025 && Math.abs(prev.to - to) / span < 0.025) return;
      lastSentRange.current = { from, to };
      onRange.current(from, to);
    };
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
    const logical = timeToLogical(time, data);
    const x = c.timeScale().logicalToCoordinate(logical as Logical);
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
    setShapes(buildShapes(items, selectedId, highlight, toPoint, bars, pane.width || host.current?.clientWidth || 800));
  }, [patterns, overlays, selectedId, highlight, toPoint]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    if (!host.current) return;
    const instance = createChart(host.current, {
      layout: { background: { color: "#0b0f14" }, textColor: "#9aa4b2" },
      grid: { vertLines: { color: "#1d2630" }, horzLines: { color: "#1d2630" } },
      rightPriceScale: { borderColor: "#2a3541", minimumWidth: 64 },
      timeScale: {
        borderColor: "#2a3541",
        timeVisible: true,
        secondsVisible: false,
        shiftVisibleRangeOnNewBar: false,
      },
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
    if (!series.current) return;
    const scale = chart.current?.timeScale();
    const isNewSeries = fittedKey.current !== seriesKey;

    if (!candles.length) {
      if (isNewSeries) {
        ignoreRange.current = true;
        series.current.setData([]);
        fittedKey.current = seriesKey;
        prevFirstTime.current = null;
        prevCount.current = 0;
        lastSentRange.current = null;
        requestAnimationFrame(() => {
          ignoreRange.current = false;
        });
      }
      return;
    }

    const firstTime = candles[0]!.time;
    const last = candles[candles.length - 1]!;
    const sameWindow =
      !isNewSeries &&
      prevCount.current === candles.length &&
      prevFirstTime.current === firstTime;

    if (sameWindow) {
      ignoreRange.current = true;
      series.current.update({
        time: Math.floor(last.time / 1000) as UTCTimestamp,
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
      });
      requestAnimationFrame(() => {
        ignoreRange.current = false;
        refreshRef.current();
      });
      return;
    }

    const logical = scale?.getVisibleLogicalRange();
    const prepended = !isNewSeries && prevFirstTime.current != null && firstTime < prevFirstTime.current;
    const extra = prepended ? candles.length - prevCount.current : 0;
    const followingLive = Boolean(!isNewSeries && logical && prevCount.current > 0 && Number(logical.to) >= prevCount.current - 2);
    const added = !isNewSeries && !prepended && prevCount.current > 0 ? candles.length - prevCount.current : 0;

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

    if (isNewSeries) {
      lastSentRange.current = null;
      scale?.fitContent();
      fittedKey.current = seriesKey;
    } else if (logical && extra > 0) {
      scale?.setVisibleLogicalRange({ from: logical.from + extra, to: logical.to + extra });
    } else if (logical && followingLive && added > 0) {
      scale?.setVisibleLogicalRange({ from: logical.from + added, to: logical.to + added });
    } else if (logical) {
      scale?.setVisibleLogicalRange(logical);
    }

    prevFirstTime.current = firstTime;
    prevCount.current = candles.length;
    requestAnimationFrame(() => {
      ignoreRange.current = false;
      refreshRef.current();
      if (isNewSeries || extra > 0 || added > 0) emitViewport(true);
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
                stroke="none"
                className="coin-hit"
                onClick={() => onSelect(shape.pattern)}
              />
            )}
            {shape.lines.map((line, index) => (
              <g key={index}>
                {line.arrow ? (
                  <defs>
                    <marker id={`${shape.id}-arrow-${index}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill={line.color} />
                    </marker>
                  </defs>
                ) : null}
                <line
                  x1={line.x1}
                  y1={line.y1}
                  x2={line.x2}
                  y2={line.y2}
                  stroke={line.color}
                  strokeWidth={line.arrow ? (shape.active ? 2.4 : 1.8) : shape.active ? 2.2 : 1.6}
                  strokeDasharray={line.dashed ? "6 4" : undefined}
                  markerEnd={line.arrow ? `url(#${shape.id}-arrow-${index})` : undefined}
                />
                {line.tag ? (
                  <text x={line.x2 + 6} y={line.y2 + 4} fill={line.color} fontSize="10" fontWeight="700">
                    {line.tag}
                  </text>
                ) : null}
              </g>
            ))}
            {shape.points.map((point, index) => {
              const tag = shortPivotLabel(point.label);
              const r = !tag ? 3.5 : tag.length > 1 ? 11 : 9;
              return (
                <g key={index}>
                  <circle cx={point.x} cy={point.y} r={r} fill={shape.stroke} stroke="#0b0f14" strokeWidth="1.4" />
                  {tag ? (
                    <text x={point.x} y={point.y + 4} textAnchor="middle" fill="#0b0f14" fontSize={tag.length > 1 ? 9 : 11} fontWeight="800">
                      {tag}
                    </text>
                  ) : null}
                </g>
              );
            })}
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
            {shape.captions.map((caption, index) => (
              <text key={index} x={caption.x} y={caption.y} fill={shape.text} fontSize="10" fontWeight="600" opacity="0.9">
                {caption.text}
              </text>
            ))}
          </g>
        ))}
      </svg>
      {patterns.length === 0 && (!overlays || overlays.length === 0) && <div className="coin-empty-tag">No meaningful pattern developing on this view</div>}
    </div>
  );
}

function capRender(render: OverlayRender, bars: number, selected: boolean, _pattern: DetectedPattern): OverlayRender {
  if (selected) return "full";
  if (bars >= 220) return render === "full" ? "simple" : "marker";
  return render;
}

function buildShapes(
  items: OverlayItem[],
  selectedId: string | null,
  highlight: boolean,
  toPoint: (time: number, price: number) => Pt | null,
  visibleBars: number,
  paneWidth: number,
) {
  return items.map((item) => {
    const pattern = item.pattern;
    const theme = patternTheme(pattern);
    const dashed = isPpai(pattern);
    const active = pattern.id === selectedId;
    const dim = Boolean(highlight && selectedId && !active);
    const render = capRender(item.render, visibleBars, active, pattern);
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
        captions: [],
        label: null,
        marker: anchor ? { x: anchor.x, y: anchor.y, diamond, title: chartLabel(pattern).replace("PPAi · ", "") } : null,
      };
    }

    const lines: { x1: number; y1: number; x2: number; y2: number; color: string; dashed?: boolean; tag?: string; arrow?: boolean }[] = [];
    const maxSpan = Math.max(paneWidth * 0.72, 80);
    for (const line of pattern.geometry.lines) {
      if (render === "simple" && line.role !== "structure") continue;
      const a = toPoint(line.from.time, line.from.price);
      const b = toPoint(line.to.time, line.to.price);
      if (!a || !b) continue;
      if (Math.abs(b.x - a.x) > maxSpan) continue;
      lines.push({
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        color: toneColor(line.tone, theme.stroke),
        dashed: line.style === "dashed",
        tag: line.tag,
        arrow: line.arrow,
      });
    }

    let polygon = "";
    const structure = pattern.geometry.lines.filter((line) => line.role === "structure");
    if (render === "full" && pattern.category === "harmonic") {
      const body = pts.filter((p) => p.label !== "D").slice(0, 5);
      if (body.length >= 3) polygon = body.map((p) => `${p.x},${p.y}`).join(" ");
    } else if (render === "full" && structure.length >= 2) {
      const upper = structure.length >= 3 ? structure[1]! : structure[0]!;
      const lower = structure.length >= 3 ? structure[2]! : structure[1]!;
      const a = toPoint(upper.from.time, upper.from.price);
      const b = toPoint(upper.to.time, upper.to.price);
      const c = toPoint(lower.to.time, lower.to.price);
      const d = toPoint(lower.from.time, lower.from.price);
      if (a && b && c && d && Math.abs(b.x - a.x) <= maxSpan) polygon = `${a.x},${a.y} ${b.x},${b.y} ${c.x},${c.y} ${d.x},${d.y}`;
    } else if (render === "full" && pattern.geometry.zones.length) {
      const zone = pattern.geometry.zones[0]!;
      const a = toPoint(zone.fromTime, zone.high);
      const b = toPoint(zone.toTime, zone.high);
      const c = toPoint(zone.toTime, zone.low);
      const d = toPoint(zone.fromTime, zone.low);
      if (a && b && c && d && Math.abs(b.x - a.x) <= maxSpan) polygon = `${a.x},${a.y} ${b.x},${b.y} ${c.x},${c.y} ${d.x},${d.y}`;
    } else if (render === "full" && pts.length >= 3) {
      const xs = pts.map((p) => p.x);
      if (Math.max(...xs) - Math.min(...xs) <= maxSpan) polygon = pts.map((row) => `${row.x},${row.y}`).join(" ");
    }

    const clustered = (() => {
      if (!pts.length) return pts;
      const latest = Math.max(...pts.map((p) => p.x));
      const kept = pts.filter((p) => latest - p.x <= maxSpan);
      return kept.length ? kept : pts.slice(-4);
    })();

    const hasOwnLevels = pattern.geometry.lines.some((line) => line.tag);
    if (item.showLevels && render === "full" && !hasOwnLevels) {
      const right = clustered[clustered.length - 1];
      const left = clustered[0];
      const level = (price: number | null, color: string, tag: string) => {
        if (price == null || !left || !right) return;
        if (Math.abs(right.x - left.x) > maxSpan) return;
        const p = toPoint(pattern.endTime, price);
        if (!p) return;
        lines.push({ x1: left.x, y1: p.y, x2: right.x + 48, y2: p.y, color, dashed: true, tag });
      };
      level(pattern.patternTarget, "#4ade80", "Take profit");
      level(pattern.invalidationPrice, "#f43f5e", "Stop loss");
    }

    const captions = (pattern.geometry.captions ?? [])
      .map((caption) => {
        const pt = toPoint(caption.time, caption.price);
        return pt ? { x: pt.x, y: pt.y + 16, text: caption.text } : null;
      })
      .filter((row): row is { x: number; y: number; text: string } => Boolean(row));

    const labelPt = clustered.at(-1) ?? clustered[0];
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
      points: render === "full" ? clustered : clustered.slice(0, 3),
      captions,
      label: labelPt ? { x: labelPt.x, y: labelPt.y - 22, title: chartLabel(pattern) } : null,
      marker: null,
    };
  });
}
