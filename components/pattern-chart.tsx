"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createChart, type IChartApi, type ISeriesApi, type Logical, type UTCTimestamp } from "lightweight-charts";
import { toChartBars } from "@/lib/data/candle-series";
import type { Candle } from "@/lib/types";
import { shortPivotLabel } from "@/lib/patterns/copy";
import { chartLabel, patternTheme } from "@/lib/patterns/style";
import type { OverlayItem, OverlayRender, DisplayMode } from "@/lib/patterns/display";
import type { DetectedPattern } from "@/lib/patterns/types";

function applyVisibleWindow(
  scale: { fitContent: () => void; setVisibleLogicalRange: (range: { from: number; to: number }) => void } | undefined,
  barCount: number,
  mode: DisplayMode,
  ensureFrom?: number | null,
) {
  const pad = 20;
  if (!scale || barCount < 1) return;
  const right = barCount + pad;
  if (mode === "history" || barCount <= 8) {
    scale.setVisibleLogicalRange({ from: 0, to: right });
    return;
  }
  const defaultLeft = Math.max(0, barCount - 96);
  const left = ensureFrom != null ? Math.max(0, Math.min(defaultLeft, ensureFrom - 6)) : defaultLeft;
  const cappedLeft = right - left > 240 ? right - 240 : left;
  scale.setVisibleLogicalRange({ from: cappedLeft, to: right });
}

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
  const exact = candles.findIndex((c) => c.time === time);
  if (exact >= 0) return exact;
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
  displayMode = "focus",
  analysisReady = true,
  onSelect,
  onVisibleRange,
  ensureFromTime,
}: {
  candles: Candle[];
  patterns: DetectedPattern[];
  overlays?: OverlayItem[];
  selectedId: string | null;
  highlight: boolean;
  seriesKey: string;
  displayMode?: DisplayMode;
  analysisReady?: boolean;
  onSelect: (pattern: DetectedPattern) => void;
  onVisibleRange: (from: number, to: number) => void;
  ensureFromTime?: number | null;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  const ensureFromRef = useRef<number | null | undefined>(ensureFromTime);
  const fittedPatternFrom = useRef<number | null>(null);
  const onRange = useRef(onVisibleRange);
  const ignoreRange = useRef(false);
  const rangeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSentRange = useRef<{ from: number; to: number } | null>(null);
  const fittedKey = useRef<string | null>(null);
  const prevFirstTime = useRef<number | null>(null);
  const prevCount = useRef(0);
  const displayModeRef = useRef(displayMode);
  useEffect(() => {
    displayModeRef.current = displayMode;
  }, [displayMode]);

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
  useEffect(() => {
    ensureFromRef.current = ensureFromTime;
  }, [ensureFromTime]);

  const toPoint = useCallback((time: number, price: number): Pt | null => {
    const s = series.current;
    const c = chart.current;
    const data = candlesRef.current;
    if (!s || !c || !data.length) return null;
    const logical = timeToLogical(time, data);
    const scale = c.timeScale();
    let xNum: number | null = scale.logicalToCoordinate(logical as Logical);
    if (xNum == null) {
      const range = scale.getVisibleLogicalRange();
      if (range) {
        const left = scale.logicalToCoordinate(range.from);
        const right = scale.logicalToCoordinate(range.to);
        const span = Number(range.to) - Number(range.from);
        if (left != null && right != null && Math.abs(span) > 1e-6) {
          xNum = left + ((logical - Number(range.from)) / span) * (right - left);
        }
      }
    }
    let yNum: number | null = s.priceToCoordinate(price);
    if (yNum == null) {
      const mid = data[Math.min(data.length - 1, Math.max(0, Math.round(logical)))]!.close;
      const yMid = s.priceToCoordinate(mid);
      const probe = mid * (price >= mid ? 1.01 : 0.99);
      const yProbe = s.priceToCoordinate(probe);
      if (yMid != null && yProbe != null && probe !== mid) {
        yNum = yMid + ((price - mid) / (probe - mid)) * (yProbe - yMid);
      }
    }
    if (xNum == null || yNum == null || !Number.isFinite(xNum) || !Number.isFinite(yNum)) return null;
    return { x: xNum, y: yNum };
  }, []);

  const refresh = useCallback(() => {
    if (wrap.current && host.current) setPane(measurePane(wrap.current, host.current));
    const logical = chart.current?.timeScale().getVisibleLogicalRange();
    const bars = logical ? Number(logical.to) - Number(logical.from) : 80;
    const items = overlays?.length
      ? overlays
      : patterns.map((pattern) => ({ pattern, render: "full" as OverlayRender, showLevels: true, cluster: [pattern] }));
    setShapes(buildShapes(items, selectedId, highlight, toPoint, bars, pane.width || host.current?.clientWidth || 800));
  }, [patterns, overlays, selectedId, highlight, toPoint, pane.width]);

  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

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
    let lastWidth = host.current.clientWidth;
    const ro = new ResizeObserver(() => {
      const width = host.current?.clientWidth ?? 800;
      instance.applyOptions({ width });
      if (lastWidth < 40 && width >= 40 && prevCount.current > 2) {
        applyVisibleWindow(
          instance.timeScale(),
          prevCount.current,
          displayModeRef.current,
          ensureFromRef.current != null ? timeToLogical(ensureFromRef.current, candlesRef.current) : null,
        );
      }
      lastWidth = width;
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
      ignoreRange.current = true;
      series.current.setData([]);
      prevFirstTime.current = null;
      prevCount.current = 0;
      lastSentRange.current = null;
      if (isNewSeries) fittedKey.current = null;
      requestAnimationFrame(() => {
        ignoreRange.current = false;
      });
      return;
    }

    const bars = toChartBars(candles);
    if (!bars.length) return;

    const firstTime = bars[0]!.time * 1000;
    const last = bars[bars.length - 1]!;
    const wasEmpty = prevCount.current === 0;
    const sameWindow =
      !isNewSeries &&
      !wasEmpty &&
      prevCount.current === bars.length &&
      prevFirstTime.current === firstTime;

    if (sameWindow && last.time === Math.floor((candles.at(-1)?.time ?? 0) / 1_000)) {
      ignoreRange.current = true;
      series.current.update({
        time: last.time as UTCTimestamp,
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
      });
      prevCount.current = bars.length;
      prevFirstTime.current = firstTime;
      requestAnimationFrame(() => {
        ignoreRange.current = false;
        refreshRef.current();
      });
      return;
    }

    if (!isNewSeries && prevCount.current >= 48 && bars.length < Math.max(48, Math.floor(prevCount.current * 0.5))) {
      return;
    }
    const logical = scale?.getVisibleLogicalRange();
    const prepended = !isNewSeries && prevFirstTime.current != null && firstTime < prevFirstTime.current;
    const extra = prepended ? bars.length - prevCount.current : 0;
    const followingLive = Boolean(!isNewSeries && logical && prevCount.current > 0 && Number(logical.to) >= prevCount.current - 2);
    const added = !isNewSeries && !prepended && prevCount.current > 0 ? bars.length - prevCount.current : 0;

    ignoreRange.current = true;
    series.current.setData(
      bars.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );

    if (isNewSeries || wasEmpty) {
      lastSentRange.current = null;
      fittedPatternFrom.current = null;
      applyVisibleWindow(
        scale,
        bars.length,
        displayMode,
        ensureFromTime != null ? timeToLogical(ensureFromTime, candles) : null,
      );
      fittedKey.current = seriesKey;
    } else if (logical && extra > 0) {
      scale?.setVisibleLogicalRange({ from: logical.from + extra, to: logical.to + extra });
    } else if (logical && followingLive && added > 0) {
      scale?.setVisibleLogicalRange({ from: logical.from + added, to: logical.to + added });
    } else if (logical) {
      scale?.setVisibleLogicalRange(logical);
    }

    prevFirstTime.current = firstTime;
    prevCount.current = bars.length;
    requestAnimationFrame(() => {
      ignoreRange.current = false;
      refreshRef.current();
      if (isNewSeries || extra > 0 || added > 0) emitViewport(true);
    });
  }, [candles, seriesKey, emitViewport, displayMode]);

  useEffect(() => {
    const scale = chart.current?.timeScale();
    const count = prevCount.current;
    if (!scale || count < 2) return;
    ignoreRange.current = true;
    applyVisibleWindow(
      scale,
      count,
      displayMode,
      ensureFromTime != null ? timeToLogical(ensureFromTime, candlesRef.current) : null,
    );
    requestAnimationFrame(() => {
      ignoreRange.current = false;
      emitViewport(true);
      refreshRef.current();
    });
  }, [displayMode, emitViewport]);

  useEffect(() => {
    const scale = chart.current?.timeScale();
    const count = prevCount.current;
    if (!scale || count < 2 || ensureFromTime == null) return;
    if (fittedPatternFrom.current === ensureFromTime) return;
    fittedPatternFrom.current = ensureFromTime;
    ignoreRange.current = true;
    applyVisibleWindow(scale, count, displayModeRef.current, timeToLogical(ensureFromTime, candlesRef.current));
    requestAnimationFrame(() => {
      ignoreRange.current = false;
      refreshRef.current();
    });
  }, [ensureFromTime]);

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
        viewBox={`0 0 ${Math.max(pane.width, 1)} ${Math.max(pane.height, 1)}`}
        shapeRendering="geometricPrecision"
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
            {shape.fills.map((poly, index) => (
              <polygon
                key={`fill-${index}`}
                points={poly.points}
                fill={poly.fill}
                stroke="none"
                className="coin-hit"
                onClick={() => onSelect(shape.pattern)}
              />
            ))}
            {shape.zones.map((zone, index) => (
              <rect
                key={`zone-${index}`}
                x={zone.x}
                y={zone.y}
                width={zone.w}
                height={zone.h}
                fill={zone.fill}
                stroke={zone.stroke}
                strokeWidth="1"
                strokeDasharray={zone.dashed ? "4 3" : undefined}
                opacity="0.9"
              />
            ))}
            {shape.lines.map((line, index) => (
              <g key={index}>
                <line
                  x1={line.x1}
                  y1={line.y1}
                  x2={line.x2}
                  y2={line.y2}
                  stroke={line.color}
                  strokeWidth={line.dashed ? 1.4 : 1.75}
                  strokeOpacity={line.dashed ? 0.78 : 0.95}
                  strokeDasharray={line.dashed ? "5 4" : undefined}
                />
                {line.tag ? (
                  <text x={line.x2 + 6} y={line.tagY ?? line.y2 + 4} fill={line.color} fontSize="10" fontWeight="600" opacity="0.92">
                    {line.tag}
                  </text>
                ) : null}
              </g>
            ))}
            {shape.points.map((point, index) => {
              const tag = shortPivotLabel(point.label);
              return (
                <g key={index}>
                  <circle cx={point.x} cy={point.y} r={5} fill={shape.stroke} stroke="#0b0f14" strokeWidth="1.15" />
                  {tag ? (
                    <text x={point.x} y={point.y + 3} textAnchor="middle" fill="#0b0f14" fontSize="8" fontWeight="700">
                      {tag}
                    </text>
                  ) : null}
                  {point.caption ? (
                    <text x={point.x + 8} y={point.labelY ?? point.y - 8} fill={shape.text} fontSize="10" fontWeight="600" opacity="0.92">
                      {point.caption}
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
              </g>
            )}
            {shape.captions.map((caption, index) => (
              <g key={index}>
                {caption.leader ? (
                  <line x1={caption.leader.x1} y1={caption.leader.y1} x2={caption.x - 4} y2={caption.y - 3} stroke={shape.text} strokeWidth="0.8" opacity="0.45" />
                ) : null}
                <text x={caption.x} y={caption.y} fill={shape.text} fontSize="10" fontWeight="600" opacity="0.9">
                  {caption.text}
                </text>
              </g>
            ))}
          </g>
        ))}
      </svg>
      {analysisReady && patterns.length === 0 && (!overlays || overlays.length === 0) && (
        <div className="coin-empty-tag">No meaningful pattern developing on this view</div>
      )}
    </div>
  );
}

function capRender(render: OverlayRender, _bars: number, selected: boolean): OverlayRender {
  if (selected || render === "full") return "full";
  return render;
}

function publicLineTag(tag?: string) {
  if (!tag) return undefined;
  if (/^(impulse|flag-|triangle-|wedge-|N-proj)/i.test(tag)) return undefined;
  return tag;
}

function roleCaption(role?: string) {
  if (!role) return "";
  const map: Record<string, string> = {
    IMPULSE_START: "Impulse Start",
    IMPULSE_END: "Impulse End",
    UPPER_1: "Flag Upper",
    UPPER_2: "Flag Upper",
    LOWER_1: "Flag Lower",
    LOWER_2: "Flag Lower",
    LEFT_SHOULDER: "LS",
    RIGHT_SHOULDER: "RS",
    HEAD: "Head",
    TOP_1: "T1",
    TOP_2: "T2",
    BOTTOM_1: "B1",
    BOTTOM_2: "B2",
    NECKLINE: "Neckline",
    BREAKOUT: "Breakout",
    RETEST: "Retest",
  };
  return map[role] ?? "";
}

function placeLabels(items: { x: number; y: number }[]) {
  const used: number[] = [];
  return items.map((item) => {
    let y = item.y;
    while (used.some((prev) => Math.abs(prev - y) < 13)) y -= 13;
    used.push(y);
    return y;
  });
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
    const render = capRender(item.render, visibleBars, active);
    const sourceAnchors = pattern.geometry.anchors?.length
      ? pattern.geometry.anchors.map((a) => ({ time: a.timestamp, price: a.exactPrice, label: a.role, caption: roleCaption(a.role) }))
      : pattern.pivots.map((p) => ({ time: p.time, price: p.price, label: p.label, caption: "" }));
    const markerPts: Array<Pt & { label?: string; caption?: string }> = [];
    for (const pv of sourceAnchors) {
      const pt = toPoint(pv.time, pv.price);
      if (pt) markerPts.push({ ...pt, label: pv.label, caption: pv.caption });
    }
    const lastPt = markerPts.at(-1);
    if (render === "marker") {
      const anchor = lastPt ?? markerPts[0];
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
        fills: [],
        zones: [],
        lines: [],
        points: [],
        captions: [],
        label: null,
        marker: anchor ? { x: anchor.x, y: anchor.y, diamond, title: chartLabel(pattern).replace("PPAi · ", "") } : null,
      };
    }

    const lines: { x1: number; y1: number; x2: number; y2: number; color: string; dashed?: boolean; tag?: string; tagY?: number; arrow?: boolean }[] = [];
    const geo = pattern.geometry;
    const drawLines = [
      ...(geo.actualLines ?? geo.lines.filter((l) => l.role !== "projection")),
      ...(geo.projectedLines ?? geo.lines.filter((l) => l.role === "projection")),
    ];
    for (const line of drawLines) {
      if (render === "simple" && line.role !== "structure") continue;
      const a = toPoint(line.from.time, line.from.price);
      const b = toPoint(line.to.time, line.to.price);
      if (!a || !b) continue;
      lines.push({
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        color: toneColor(line.tone, theme.stroke),
        dashed: line.style === "dashed",
        tag: publicLineTag(line.tag),
        arrow: line.arrow,
      });
    }
    const tagYs = placeLabels(lines.filter((l) => l.tag).map((l) => ({ x: l.x2, y: l.y2 + 4 })));
    let tagI = 0;
    for (const line of lines) {
      if (!line.tag) continue;
      line.tagY = tagYs[tagI++];
    }

    const mapPoly = (pts: { timestamp: number; price: number }[]) => {
      const mapped = pts.map((p) => toPoint(p.timestamp, p.price)).filter((p): p is Pt => Boolean(p));
      return mapped.length >= 3 ? mapped.map((p) => `${p.x},${p.y}`).join(" ") : "";
    };
    const fills: { points: string; fill: string }[] = [];
    if (render === "full") {
      let actual = mapPoly(pattern.geometry.actualFillPolygon ?? []);
      if (!actual) {
        const up = drawLines.find((l) => l.tag === "flag-upper" || l.tag === "pennant-upper" || l.tag === "triangle-upper" || l.tag === "wedge-upper");
        const lo = drawLines.find((l) => l.tag === "flag-lower" || l.tag === "pennant-lower" || l.tag === "triangle-lower" || l.tag === "wedge-lower");
        if (up && lo) {
          actual = mapPoly([
            { timestamp: up.from.time, price: up.from.price },
            { timestamp: up.to.time, price: up.to.price },
            { timestamp: lo.to.time, price: lo.to.price },
            { timestamp: lo.from.time, price: lo.from.price },
          ]);
        }
      }
      if (actual) fills.push({ points: actual, fill: theme.fill });
      const projected = mapPoly(pattern.geometry.projectedFillPolygon ?? []);
      if (projected) fills.push({ points: projected, fill: theme.projectedFill });
      else {
        const upP = drawLines.find((l) => l.tag === "flag-upper-projected" || l.tag === "pennant-upper-projected" || l.tag === "triangle-upper-projected" || l.tag === "wedge-upper-projected");
        const loP = drawLines.find((l) => l.tag === "flag-lower-projected" || l.tag === "pennant-lower-projected" || l.tag === "triangle-lower-projected" || l.tag === "wedge-lower-projected");
        if (upP && loP) {
          const fallback = mapPoly([
            { timestamp: upP.from.time, price: upP.from.price },
            { timestamp: upP.to.time, price: upP.to.price },
            { timestamp: loP.to.time, price: loP.to.price },
            { timestamp: loP.from.time, price: loP.from.price },
          ]);
          if (fallback) fills.push({ points: fallback, fill: theme.projectedFill });
        }
      }
    }

    const zones = (pattern.geometry.zones ?? [])
      .map((zone) => {
        const a = toPoint(zone.fromTime, zone.high);
        const b = toPoint(zone.toTime, zone.low);
        if (!a || !b) return null;
        const fill =
          zone.role === "resistance" || zone.role === "support"
            ? "rgba(139,124,247,0.08)"
            : zone.role === "prz"
              ? "rgba(139,124,247,0.07)"
              : "rgba(139,124,247,0.06)";
        return {
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          w: Math.abs(b.x - a.x),
          h: Math.max(2, Math.abs(b.y - a.y)),
          fill,
          stroke: theme.stroke,
          dashed: zone.style === "dashed",
        };
      })
      .filter((z): z is NonNullable<typeof z> => Boolean(z));

    const points = markerPts.map((p, i) => ({ ...p, labelY: undefined as number | undefined, i }));
    const captionYs = placeLabels(points.filter((p) => p.caption).map((p) => ({ x: p.x, y: p.y - 10 })));
    let capI = 0;
    for (const point of points) {
      if (!point.caption) continue;
      point.labelY = captionYs[capI++];
    }

    const captions = (pattern.geometry.captions ?? [])
      .map((caption) => {
        const pt = toPoint(caption.time, caption.price);
        if (!pt) return null;
        return { x: pt.x + 10, y: pt.y - 12, text: caption.text, leader: { x1: pt.x, y1: pt.y } };
      })
      .filter((row): row is { x: number; y: number; text: string; leader: { x1: number; y1: number } } => Boolean(row));
    const placed = placeLabels(captions);
    captions.forEach((c, i) => {
      c.y = placed[i]!;
    });

    const labelPt = points.at(-1) ?? points[0];
    return {
      id: pattern.id,
      pattern,
      fill: theme.fill,
      stroke: theme.stroke,
      text: theme.text,
      dashed,
      active,
      dim,
      fills,
      zones,
      lines,
      points: render === "full" ? points : points.slice(0, 3),
      captions,
      label: labelPt ? { x: Math.min(labelPt.x + 12, paneWidth - 120), y: labelPt.y - 22, title: chartLabel(pattern) } : null,
      marker: null,
    };
  });
}
