"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { IChartApi, ISeriesApi, Logical, UTCTimestamp } from "lightweight-charts";
import {
  Crosshair,
  Spline,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { Candle } from "@/lib/types";
import {
  FIB_EXTENSION_LEVELS,
  FIB_RETRACEMENT_LEVELS,
  type ChartDrawing,
  type ChartPoint,
  type DrawTool,
  fibExtensionPrice,
  fibRetracementPrice,
  formatFibLevel,
  newDrawingId,
  pointsNeeded,
} from "@/lib/chart/drawings";

type Pt = { x: number; y: number };
type MenuState = { id: string; x: number; y: number };

function timeToLogical(timeSec: number, candles: Candle[]): number {
  if (!candles.length) return 0;
  if (candles.length === 1) return 0;
  const times = candles.map((c) => Math.floor(c.time / 1000));
  const first = times[0]!;
  const last = times[times.length - 1]!;
  const step = (last - first) / (candles.length - 1) || 1;
  if (timeSec <= first) return (timeSec - first) / step;
  if (timeSec >= last) return candles.length - 1 + (timeSec - last) / step;
  let lo = 0;
  let hi = times.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= timeSec) lo = mid;
    else hi = mid;
  }
  const t0 = times[lo]!;
  const t1 = times[hi]!;
  if (t1 === t0) return lo;
  return lo + (timeSec - t0) / (t1 - t0);
}

function shiftPoint(p: ChartPoint, dTime: number, dPrice: number): ChartPoint {
  return { time: p.time + dTime, price: p.price + dPrice };
}

function shiftDrawing(d: ChartDrawing, dTime: number, dPrice: number): ChartDrawing {
  if (d.kind === "trend" || d.kind === "fib-retracement") {
    return { ...d, a: shiftPoint(d.a, dTime, dPrice), b: shiftPoint(d.b, dTime, dPrice) };
  }
  return {
    ...d,
    a: shiftPoint(d.a, dTime, dPrice),
    b: shiftPoint(d.b, dTime, dPrice),
    c: shiftPoint(d.c, dTime, dPrice),
  };
}

function FibIcon({ active }: { active?: boolean }) {
  const stroke = active ? "#e4e4e7" : "#a1a1aa";
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
      <path d="M3 14.5 L14.5 3.5" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
      <path d="M4 12.2 H14" stroke={stroke} strokeWidth="1.1" opacity="0.9" />
      <path d="M4.5 10 H13.5" stroke={stroke} strokeWidth="1.1" opacity="0.75" />
      <path d="M5 7.8 H13" stroke={stroke} strokeWidth="1.1" opacity="0.6" />
      <path d="M5.5 5.6 H12.5" stroke={stroke} strokeWidth="1.1" opacity="0.45" />
      <circle cx="3" cy="14.5" r="1.4" fill={stroke} />
      <circle cx="14.5" cy="3.5" r="1.4" fill={stroke} />
    </svg>
  );
}

function ExtIcon({ active }: { active?: boolean }) {
  const stroke = active ? "#e4e4e7" : "#a1a1aa";
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
      <path d="M3 13 L8 5 L13 10" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 5 L15 5" stroke={stroke} strokeWidth="1.2" strokeDasharray="2.5 2" opacity="0.7" />
      <path d="M4 15 H15" stroke={stroke} strokeWidth="1.1" opacity="0.55" />
      <path d="M4 11.5 H15" stroke={stroke} strokeWidth="1.1" opacity="0.7" />
      <path d="M4 8 H15" stroke={stroke} strokeWidth="1.1" opacity="0.85" />
      <circle cx="3" cy="13" r="1.3" fill={stroke} />
      <circle cx="8" cy="5" r="1.3" fill={stroke} />
      <circle cx="13" cy="10" r="1.3" fill={stroke} />
    </svg>
  );
}

const TOOLS: {
  id: DrawTool;
  label: string;
  hint: string;
  Icon?: LucideIcon;
  Custom?: typeof FibIcon;
}[] = [
  { id: "cursor", label: "Cursor", hint: "Pan and zoom", Icon: Crosshair },
  { id: "trend", label: "Trend line", hint: "Click two points", Icon: Spline },
  { id: "fib-retracement", label: "Fib retracement", hint: "Click impulse start, then end", Custom: FibIcon },
  { id: "fib-extension", label: "Fib extension", hint: "Click A, B, then C", Custom: ExtIcon },
];

export function MaChartDrawTools({
  chart,
  series,
  candles,
  seriesKey,
  tick,
}: {
  chart: IChartApi | null;
  series: ISeriesApi<"Candlestick"> | null;
  candles: Candle[];
  seriesKey: string;
  tick: number;
}) {
  const overlayId = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<DrawTool>("cursor");
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [draft, setDraft] = useState<ChartPoint[]>([]);
  const [hover, setHover] = useState<ChartPoint | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dragging, setDragging] = useState(false);
  const [frame, setFrame] = useState(0);
  const candlesRef = useRef(candles);
  const toolRef = useRef(tool);
  const draftRef = useRef(draft);
  const drawingsRef = useRef(drawings);
  const selectedRef = useRef(selectedId);
  const dragRef = useRef<{
    id: string;
    origin: ChartDrawing;
    start: ChartPoint;
  } | null>(null);

  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);
  useEffect(() => {
    toolRef.current = tool;
  }, [tool]);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  useEffect(() => {
    drawingsRef.current = drawings;
  }, [drawings]);
  useEffect(() => {
    selectedRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    setDrawings([]);
    setDraft([]);
    setHover(null);
    setSelectedId(null);
    setMenu(null);
    setTool("cursor");
    dragRef.current = null;
  }, [seriesKey]);

  useEffect(() => {
    setFrame((n) => n + 1);
  }, [tick, candles.length]);

  const toScreen = useCallback(
    (point: ChartPoint): Pt | null => {
      if (!chart || !series || !candlesRef.current.length) return null;
      const scale = chart.timeScale();
      let x: number | null = scale.timeToCoordinate(point.time as UTCTimestamp);
      if (x == null) {
        const logical = timeToLogical(point.time, candlesRef.current);
        x = scale.logicalToCoordinate(logical as Logical);
        if (x == null) {
          const range = scale.getVisibleLogicalRange();
          if (range) {
            const left = scale.logicalToCoordinate(range.from);
            const right = scale.logicalToCoordinate(range.to);
            const span = Number(range.to) - Number(range.from);
            if (left != null && right != null && Math.abs(span) > 1e-6) {
              x = left + ((logical - Number(range.from)) / span) * (right - left);
            }
          }
        }
      }
      let y: number | null = series.priceToCoordinate(point.price);
      if (y == null) {
        const data = candlesRef.current;
        const mid = data[Math.floor(data.length / 2)]!.close;
        const yMid = series.priceToCoordinate(mid);
        const probe = mid * (point.price >= mid ? 1.01 : 0.99);
        const yProbe = series.priceToCoordinate(probe);
        if (yMid != null && yProbe != null && probe !== mid) {
          y = yMid + ((point.price - mid) / (probe - mid)) * (yProbe - yMid);
        }
      }
      if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x, y };
    },
    [chart, series],
  );

  const fromScreen = useCallback(
    (x: number, y: number): ChartPoint | null => {
      if (!chart || !series || !candlesRef.current.length) return null;
      const price = series.coordinateToPrice(y);
      if (price == null || !Number.isFinite(price)) return null;
      const scale = chart.timeScale();
      const time = scale.coordinateToTime(x);
      if (typeof time === "number") {
        return { time, price };
      }
      const logical = scale.coordinateToLogical(x);
      if (logical == null) return null;
      const data = candlesRef.current;
      const idx = Math.min(data.length - 1, Math.max(0, Math.round(Number(logical))));
      const base = data[idx]!;
      const step =
        data.length > 1
          ? (data[data.length - 1]!.time - data[0]!.time) / (data.length - 1) / 1000
          : 60;
      const frac = Number(logical) - idx;
      return { time: Math.floor(base.time / 1000) + frac * step, price };
    },
    [chart, series],
  );

  const setChartInteractive = useCallback(
    (interactive: boolean) => {
      if (!chart) return;
      chart.applyOptions({
        handleScroll: {
          mouseWheel: true,
          pressedMouseMove: interactive,
          horzTouchDrag: interactive,
        },
        handleScale: { axisPressedMouseMove: interactive, mouseWheel: true },
        crosshair: {
          vertLine: { visible: interactive, labelVisible: interactive },
          horzLine: { visible: interactive, labelVisible: interactive },
        },
      });
    },
    [chart],
  );

  useEffect(() => {
    setChartInteractive(tool === "cursor" && !dragging);
  }, [tool, dragging, setChartInteractive]);

  const deleteById = useCallback((id: string) => {
    setDrawings((prev) => prev.filter((d) => d.id !== id));
    setSelectedId((cur) => (cur === id ? null : cur));
    setMenu(null);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDraft([]);
        setHover(null);
        setTool("cursor");
        setSelectedId(null);
        setMenu(null);
        dragRef.current = null;
        setDragging(false);
        return;
      }
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const id = selectedRef.current;
      if (!id) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      e.preventDefault();
      deleteById(id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleteById]);

  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
    };
  }, []);

  const finishIfReady = useCallback((points: ChartPoint[], active: DrawTool) => {
    const need = pointsNeeded(active);
    if (points.length < need) {
      setDraft(points);
      return;
    }
    const id = newDrawingId();
    if (active === "trend" && points[0] && points[1]) {
      setDrawings((prev) => [...prev, { id, kind: "trend", a: points[0]!, b: points[1]! }]);
    } else if (active === "fib-retracement" && points[0] && points[1]) {
      setDrawings((prev) => [...prev, { id, kind: "fib-retracement", a: points[0]!, b: points[1]! }]);
    } else if (active === "fib-extension" && points[0] && points[1] && points[2]) {
      setDrawings((prev) => [
        ...prev,
        { id, kind: "fib-extension", a: points[0]!, b: points[1]!, c: points[2]! },
      ]);
    }
    setDraft([]);
    setHover(null);
    setSelectedId(id);
    setTool("cursor");
  }, []);

  const hitTest = useCallback(
    (x: number, y: number): string | null => {
      const thresh = 9;
      for (let i = drawingsRef.current.length - 1; i >= 0; i--) {
        const d = drawingsRef.current[i]!;
        if (d.kind === "trend") {
          const a = toScreen(d.a);
          const b = toScreen(d.b);
          if (!a || !b) continue;
          if (distToSegment(x, y, a.x, a.y, b.x, b.y) <= thresh) return d.id;
          continue;
        }
        const anchors = d.kind === "fib-extension" ? [d.a, d.b, d.c] : [d.a, d.b];
        for (const p of anchors) {
          const s = toScreen(p);
          if (s && Math.hypot(s.x - x, s.y - y) <= thresh + 2) return d.id;
        }
        if (d.kind === "fib-retracement") {
          const a = toScreen(d.a);
          const b = toScreen(d.b);
          if (!a || !b) continue;
          const x0 = Math.min(a.x, b.x);
          const x1 = Math.max(a.x, b.x);
          const width = Math.max(x1 - x0, 48);
          if (x < x0 - 6 || x > x0 + width + 6) continue;
          for (const level of FIB_RETRACEMENT_LEVELS) {
            const price = fibRetracementPrice(d.a.price, d.b.price, level);
            const yLvl = series?.priceToCoordinate(price);
            if (yLvl != null && Math.abs(y - yLvl) <= thresh) return d.id;
          }
        } else {
          const a = toScreen(d.a);
          const b = toScreen(d.b);
          const c = toScreen(d.c);
          if (!a || !b || !c) continue;
          const x0 = Math.min(c.x, Math.max(a.x, b.x));
          const x1 = Math.max(c.x + 120, x0 + 140);
          if (x < x0 - 6 || x > x1 + 6) continue;
          for (const level of FIB_EXTENSION_LEVELS) {
            const price = fibExtensionPrice(d.a.price, d.b.price, d.c.price, level);
            const yLvl = series?.priceToCoordinate(price);
            if (yLvl != null && Math.abs(y - yLvl) <= thresh) return d.id;
          }
        }
      }
      return null;
    },
    [series, toScreen],
  );

  useEffect(() => {
    if (!chart) return;
    const onClick = (param: { point?: { x: number; y: number } | undefined }) => {
      if (toolRef.current !== "cursor" || dragRef.current) return;
      if (!param.point) {
        setSelectedId(null);
        setMenu(null);
        return;
      }
      const id = hitTest(param.point.x, param.point.y);
      if (!id) {
        setSelectedId(null);
        setMenu(null);
      }
    };
    chart.subscribeClick(onClick);
    return () => chart.unsubscribeClick(onClick);
  }, [chart, hitTest]);

  const localPoint = useCallback((e: { clientX: number; clientY: number }) => {
    const rect = hostRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }, []);

  const onOverlayPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button === 2) return;
      const local = localPoint(e);
      if (!local) return;

      if (toolRef.current !== "cursor") {
        e.preventDefault();
        e.stopPropagation();
        const point = fromScreen(local.x, local.y);
        if (!point) return;
        finishIfReady([...draftRef.current, point], toolRef.current);
        return;
      }

      const id = hitTest(local.x, local.y);
      setMenu(null);
      if (!id) {
        setSelectedId(null);
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      const origin = drawingsRef.current.find((d) => d.id === id);
      const start = fromScreen(local.x, local.y);
      if (!origin || !start) return;
      setSelectedId(id);
      dragRef.current = { id, origin, start };
      setDragging(true);
      setChartInteractive(false);
      hostRef.current?.setPointerCapture(e.pointerId);
    },
    [finishIfReady, fromScreen, hitTest, localPoint, setChartInteractive],
  );

  const onOverlayPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const local = localPoint(e);
      if (!local) return;

      if (toolRef.current !== "cursor") {
        const point = fromScreen(local.x, local.y);
        if (point) setHover(point);
        return;
      }

      const drag = dragRef.current;
      if (!drag) return;
      const cur = fromScreen(local.x, local.y);
      if (!cur) return;
      const moved = shiftDrawing(drag.origin, cur.time - drag.start.time, cur.price - drag.start.price);
      setDrawings((prev) => prev.map((d) => (d.id === drag.id ? moved : d)));
    },
    [fromScreen, localPoint],
  );

  const onOverlayPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setDragging(false);
      setChartInteractive(toolRef.current === "cursor");
      try {
        hostRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        /* already released */
      }
    },
    [setChartInteractive],
  );

  const onContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const local = localPoint(e);
      if (!local) return;
      const id = hitTest(local.x, local.y);
      if (!id) {
        setMenu(null);
        setSelectedId(null);
        return;
      }
      setSelectedId(id);
      setMenu({ id, x: local.x, y: local.y });
    },
    [hitTest, localPoint],
  );

  void frame;

  const previewPoints = useMemo(() => {
    if (!draft.length && !hover) return [] as ChartPoint[];
    if (hover) return [...draft, hover];
    return draft;
  }, [draft, hover]);

  const deleteSelected = () => {
    if (!selectedId) return;
    deleteById(selectedId);
  };

  const drawingActive = tool !== "cursor";
  const need = pointsNeeded(tool);
  const status =
    drawingActive && need > 0
      ? `Place point ${draft.length + 1} of ${need}${tool === "fib-extension" ? " (A → B → C)" : ""}`
      : selectedId
        ? dragging
          ? "Moving drawing"
          : "Selected · drag to move · Del / right-click to delete"
        : null;

  return (
    <>
      <aside className="ma-draw-toolbar" aria-label="Chart drawing tools">
        {TOOLS.map((t) => {
          const active = tool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              className={`ma-draw-btn ${active ? "active" : ""}`}
              title={`${t.label} — ${t.hint}`}
              aria-label={t.label}
              aria-pressed={active}
              onClick={() => {
                setTool(t.id);
                setDraft([]);
                setHover(null);
                setMenu(null);
                if (t.id !== "cursor") setSelectedId(null);
              }}
            >
              {t.Custom ? <t.Custom active={active} /> : t.Icon ? <t.Icon size={18} strokeWidth={1.75} /> : null}
            </button>
          );
        })}
        <div className="ma-draw-sep" />
        <button
          type="button"
          className="ma-draw-btn danger"
          title="Delete selected drawing"
          aria-label="Delete selected drawing"
          onClick={deleteSelected}
          disabled={!selectedId}
        >
          <Trash2 size={17} strokeWidth={1.75} />
        </button>
      </aside>

      <div
        ref={hostRef}
        className={`ma-draw-overlay ${drawingActive ? "drawing" : ""} ${dragging ? "dragging" : ""}`}
        onPointerDown={onOverlayPointerDown}
        onPointerMove={onOverlayPointerMove}
        onPointerUp={onOverlayPointerUp}
        onPointerCancel={onOverlayPointerUp}
        onPointerLeave={() => {
          if (!dragRef.current) setHover(null);
        }}
        onContextMenu={onContextMenu}
      >
        <svg className="ma-draw-svg" aria-hidden>
          <defs>
            <linearGradient id={`${overlayId}-fib`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(251,191,36,0.16)" />
              <stop offset="100%" stopColor="rgba(56,189,248,0.08)" />
            </linearGradient>
          </defs>
          {drawings.map((d) => (
            <DrawingShape
              key={d.id}
              drawing={d}
              toScreen={toScreen}
              selected={d.id === selectedId}
            />
          ))}
          {previewPoints.length >= 2 && tool === "trend" ? (
            <TrendPreview points={previewPoints} toScreen={toScreen} />
          ) : null}
          {previewPoints.length >= 2 && tool === "fib-retracement" ? (
            <FibRetracementShape
              a={previewPoints[0]!}
              b={previewPoints[1]!}
              toScreen={toScreen}
              selected
              preview
            />
          ) : null}
          {previewPoints.length >= 3 && tool === "fib-extension" ? (
            <FibExtensionShape
              a={previewPoints[0]!}
              b={previewPoints[1]!}
              c={previewPoints[2]!}
              toScreen={toScreen}
              selected
              preview
            />
          ) : null}
          {previewPoints.map((p, i) => {
            const s = toScreen(p);
            if (!s) return null;
            return <circle key={`p${i}`} cx={s.x} cy={s.y} r={3.5} className="ma-draw-anchor" />;
          })}
        </svg>

        {menu ? (
          <div
            className="ma-draw-menu"
            style={{ left: menu.x, top: menu.y }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => deleteById(menu.id)}
            >
              Delete
            </button>
          </div>
        ) : null}
      </div>

      {status ? <div className="ma-draw-status">{status}</div> : null}
    </>
  );
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function TrendPreview({
  points,
  toScreen,
}: {
  points: ChartPoint[];
  toScreen: (p: ChartPoint) => Pt | null;
}) {
  const a = toScreen(points[0]!);
  const b = toScreen(points[points.length - 1]!);
  if (!a || !b) return null;
  return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="ma-draw-trend preview" />;
}

function DrawingShape({
  drawing,
  toScreen,
  selected,
}: {
  drawing: ChartDrawing;
  toScreen: (p: ChartPoint) => Pt | null;
  selected: boolean;
}) {
  if (drawing.kind === "trend") {
    const a = toScreen(drawing.a);
    const b = toScreen(drawing.b);
    if (!a || !b) return null;
    return (
      <g className={selected ? "selected" : undefined}>
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="ma-draw-trend hit" />
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="ma-draw-trend" />
        {selected ? (
          <>
            <circle cx={a.x} cy={a.y} r={3.5} className="ma-draw-anchor" />
            <circle cx={b.x} cy={b.y} r={3.5} className="ma-draw-anchor" />
          </>
        ) : null}
      </g>
    );
  }
  if (drawing.kind === "fib-retracement") {
    return <FibRetracementShape a={drawing.a} b={drawing.b} toScreen={toScreen} selected={selected} />;
  }
  return (
    <FibExtensionShape
      a={drawing.a}
      b={drawing.b}
      c={drawing.c}
      toScreen={toScreen}
      selected={selected}
    />
  );
}

function FibRetracementShape({
  a,
  b,
  toScreen,
  selected,
  preview,
}: {
  a: ChartPoint;
  b: ChartPoint;
  toScreen: (p: ChartPoint) => Pt | null;
  selected: boolean;
  preview?: boolean;
}) {
  const pa = toScreen(a);
  const pb = toScreen(b);
  if (!pa || !pb) return null;
  const x0 = Math.min(pa.x, pb.x);
  const x1 = Math.max(pa.x, pb.x);
  const width = Math.max(x1 - x0, 48);
  return (
    <g className={`${selected ? "selected" : ""} ${preview ? "preview" : ""}`}>
      <line x1={pa.x} y1={pa.y} x2={pb.x} y2={pb.y} className="ma-draw-trend muted hit" />
      <line x1={pa.x} y1={pa.y} x2={pb.x} y2={pb.y} className="ma-draw-trend muted" />
      {FIB_RETRACEMENT_LEVELS.map((level) => {
        const price = fibRetracementPrice(a.price, b.price, level);
        const y = toScreen({ time: a.time, price })?.y;
        if (y == null) return null;
        const keyLevel = level === 0.5 || level === 0.618 || level === 0 || level === 1;
        return (
          <g key={level}>
            <line
              x1={x0}
              y1={y}
              x2={x0 + width}
              y2={y}
              className={`ma-draw-fib-line hit ${keyLevel ? "key" : ""}`}
            />
            <line
              x1={x0}
              y1={y}
              x2={x0 + width}
              y2={y}
              className={`ma-draw-fib-line ${keyLevel ? "key" : ""}`}
            />
            <text x={x0 + width + 6} y={y + 3} className="ma-draw-fib-label">
              {formatFibLevel(level)} ({price.toPrecision(6)})
            </text>
          </g>
        );
      })}
      {selected || preview ? (
        <>
          <circle cx={pa.x} cy={pa.y} r={3.5} className="ma-draw-anchor" />
          <circle cx={pb.x} cy={pb.y} r={3.5} className="ma-draw-anchor" />
        </>
      ) : null}
    </g>
  );
}

function FibExtensionShape({
  a,
  b,
  c,
  toScreen,
  selected,
  preview,
}: {
  a: ChartPoint;
  b: ChartPoint;
  c: ChartPoint;
  toScreen: (p: ChartPoint) => Pt | null;
  selected: boolean;
  preview?: boolean;
}) {
  const pa = toScreen(a);
  const pb = toScreen(b);
  const pc = toScreen(c);
  if (!pa || !pb || !pc) return null;
  const x0 = Math.min(pc.x, Math.max(pa.x, pb.x));
  const x1 = Math.max(pc.x + 120, x0 + 140);
  return (
    <g className={`${selected ? "selected" : ""} ${preview ? "preview" : ""}`}>
      <polyline
        points={`${pa.x},${pa.y} ${pb.x},${pb.y} ${pc.x},${pc.y}`}
        className="ma-draw-trend muted hit"
        fill="none"
      />
      <polyline
        points={`${pa.x},${pa.y} ${pb.x},${pb.y} ${pc.x},${pc.y}`}
        className="ma-draw-trend muted"
        fill="none"
      />
      {FIB_EXTENSION_LEVELS.map((level) => {
        const price = fibExtensionPrice(a.price, b.price, c.price, level);
        const y = toScreen({ time: c.time, price })?.y;
        if (y == null) return null;
        const keyLevel = level === 1 || level === 1.618 || level === 2.618;
        return (
          <g key={level}>
            <line
              x1={x0}
              y1={y}
              x2={x1}
              y2={y}
              className={`ma-draw-fib-line ext hit ${keyLevel ? "key" : ""}`}
            />
            <line
              x1={x0}
              y1={y}
              x2={x1}
              y2={y}
              className={`ma-draw-fib-line ext ${keyLevel ? "key" : ""}`}
            />
            <text x={x1 + 6} y={y + 3} className="ma-draw-fib-label">
              {formatFibLevel(level)} ({price.toPrecision(6)})
            </text>
          </g>
        );
      })}
      {selected || preview ? (
        <>
          <circle cx={pa.x} cy={pa.y} r={3.5} className="ma-draw-anchor" />
          <circle cx={pb.x} cy={pb.y} r={3.5} className="ma-draw-anchor" />
          <circle cx={pc.x} cy={pc.y} r={3.5} className="ma-draw-anchor" />
          <text x={pa.x + 6} y={pa.y - 6} className="ma-draw-fib-label">
            A
          </text>
          <text x={pb.x + 6} y={pb.y - 6} className="ma-draw-fib-label">
            B
          </text>
          <text x={pc.x + 6} y={pc.y - 6} className="ma-draw-fib-label">
            C
          </text>
        </>
      ) : null}
    </g>
  );
}
