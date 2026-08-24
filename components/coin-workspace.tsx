"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { PatternSidebar } from "@/components/pattern-sidebar";
import dynamic from "next/dynamic";
import type { AnalyzeResult } from "@/lib/analysis/bias-engine";
import { formationLabel, patternName } from "@/lib/patterns/copy";
import { planDisplay, type DisplayMode } from "@/lib/patterns/display";
import { findPatterns, isPpaiFormation } from "@/lib/patterns/engine";
import type { DetectedPattern } from "@/lib/patterns/types";
import { ALL_TIMEFRAMES, ANALYSIS_LOOKBACK, MAX_CANDLE_HISTORY, TIMEFRAME_MS, VIEWPORT_BUFFER } from "@/lib/timeframes";
import type { Candle, MarketInstrument, MarketSnapshot, Timeframe } from "@/lib/types";

function applyLivePrice(rows: Candle[], price: number, timeframe: Timeframe): Candle[] {
  if (!rows.length || !Number.isFinite(price) || price <= 0) return rows;
  const bucket = TIMEFRAME_MS[timeframe];
  const nowBucket = Math.floor(Date.now() / bucket) * bucket;
  const next = rows.slice();
  const last = next[next.length - 1]!;
  if (last.time >= nowBucket) {
    next[next.length - 1] = {
      ...last,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
      close: price,
    };
    return next;
  }
  next.push({
    time: nowBucket,
    open: last.close,
    high: Math.max(last.close, price),
    low: Math.min(last.close, price),
    close: price,
    volume: 0,
  });
  return next;
}

const PatternChart = dynamic(() => import("@/components/pattern-chart").then((m) => m.PatternChart), { ssr: false });

const UNAVAILABLE = "Unavailable";

function money(value: number | null) {
  if (value == null || !Number.isFinite(value)) return UNAVAILABLE;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value < 1 ? 4 : 2,
  }).format(value);
}

export function CoinWorkspace({
  symbol,
  courseLinks,
}: {
  symbol: string;
  courseLinks: { volume: string; openInterest: string; funding: string };
}) {
  const [instrument, setInstrument] = useState<MarketInstrument | null>(null);
  const [timeframe, setTimeframe] = useState<Timeframe>("15m");
  const [candles, setCandles] = useState<Candle[]>([]);
  const atMax = candles.length >= MAX_CANDLE_HISTORY;
  const [displayMode, setDisplayMode] = useState<DisplayMode>("focus");
  const [showPatterns, setShowPatterns] = useState(true);
  const [showPpai, setShowPpai] = useState(true);
  const [filter, setFilter] = useState<"all" | "bullish" | "bearish" | "harmonic">("all");
  const [patterns, setPatterns] = useState<DetectedPattern[]>([]);
  const [primary, setPrimary] = useState<DetectedPattern | null>(null);
  const [selected, setSelected] = useState<DetectedPattern | null>(null);
  const [highlight, setHighlight] = useState(false);
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [mtf, setMtf] = useState<{ timeframe: Timeframe; label: string }[]>([]);
  const previous = useRef<DetectedPattern[]>([]);
  const previousPrimary = useRef<string | null>(null);
  const lastRange = useRef<{ from: number; to: number } | null>(null);
  const [viewRange, setViewRange] = useState<{ from: number; to: number } | null>(null);
  const instrumentRef = useRef<MarketInstrument | null>(null);
  instrumentRef.current = instrument;
  const candleTf = useRef<Timeframe>(timeframe);
  const seriesEpoch = useRef(0);

  const switchTimeframe = (tf: Timeframe) => {
    if (tf === timeframe) return;
    seriesEpoch.current += 1;
    candleTf.current = tf;
    previous.current = [];
    previousPrimary.current = null;
    lastRange.current = null;
    setTimeframe(tf);
    setCandles([]);
    setViewRange(null);
    setPatterns([]);
    setPrimary(null);
    setSelected(null);
    setHighlight(false);
    setAnalysis(null);
  };

  const loadCandles = useCallback(
    async (tf: Timeframe, before?: number, append = false) => {
      const epoch = seriesEpoch.current;
      const limit = append ? 1_000 : MAX_CANDLE_HISTORY;
      const qs = new URLSearchParams({ timeframe: tf, limit: String(limit) });
      if (before) qs.set("before", String(before));
      const rows = (await fetch(`/api/market/${symbol}/candles?${qs}`).then((r) => r.json())) as Candle[];
      if (epoch !== seriesEpoch.current || candleTf.current !== tf || !Array.isArray(rows) || !rows.length) return;
      setCandles((current) => {
        const merged = new Map<number, Candle>();
        if (append) {
          for (const c of current) merged.set(c.time, c);
        }
        for (const c of rows) merged.set(c.time, c);
        const next = [...merged.values()].sort((a, b) => a.time - b.time).slice(-MAX_CANDLE_HISTORY);
        const live = instrumentRef.current?.price;
        return live ? applyLivePrice(next, live, tf) : next;
      });
    },
    [symbol],
  );

  useEffect(() => {
    let active = true;
    const apply = (snap: MarketSnapshot) => {
      if (!active) return;
      const row = snap.instruments.find((item) => item.symbol === symbol) ?? null;
      setInstrument(row);
      if (row?.price && candleTf.current === timeframe) {
        setCandles((current) => (current.length ? applyLivePrice(current, row.price, timeframe) : current));
      }
    };
    const pull = () => {
      fetch("/api/market")
        .then((r) => r.json())
        .then((snap: MarketSnapshot) => apply(snap))
        .catch(() => undefined);
    };
    pull();
    const poll = window.setInterval(pull, 2_000);
    const source = new EventSource("/api/market/stream");
    source.addEventListener("snapshot", (event) => {
      try {
        apply(JSON.parse((event as MessageEvent).data) as MarketSnapshot);
      } catch {
        /* ignore malformed frames */
      }
    });
    return () => {
      active = false;
      window.clearInterval(poll);
      source.close();
    };
  }, [symbol, timeframe]);

  useEffect(() => {
    seriesEpoch.current += 1;
    previous.current = [];
    previousPrimary.current = null;
    lastRange.current = null;
    setCandles([]);
    setViewRange(null);
    setPatterns([]);
    setPrimary(null);
    setSelected(null);
    setHighlight(false);
    setAnalysis(null);
  }, [symbol]);

  useEffect(() => {
    let cancelled = false;
    const epoch = seriesEpoch.current;
    candleTf.current = timeframe;
    const pull = async (limit: number) => {
      const qs = new URLSearchParams({ timeframe, limit: String(limit) });
      const rows = (await fetch(`/api/market/${symbol}/candles?${qs}`).then((r) => r.json())) as Candle[];
      if (cancelled || epoch !== seriesEpoch.current || candleTf.current !== timeframe) return;
      if (!Array.isArray(rows) || !rows.length) return;
      setCandles((current) => {
        const merged = new Map<number, Candle>();
        for (const c of rows) merged.set(c.time, c);
        for (const c of current) if (!merged.has(c.time)) merged.set(c.time, c);
        const next = [...merged.values()].sort((a, b) => a.time - b.time).slice(-MAX_CANDLE_HISTORY);
        const live = instrumentRef.current?.price;
        return live ? applyLivePrice(next, live, timeframe) : next;
      });
    };
    void pull(MAX_CANDLE_HISTORY);
    const timer = setInterval(() => void pull(120), 4_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [symbol, timeframe]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows: { timeframe: Timeframe; label: string }[] = [];
      for (const tf of ["4h", "1h", "15m", "5m"] as Timeframe[]) {
        const data = (await fetch(`/api/market/${symbol}/candles?timeframe=${tf}&limit=${ANALYSIS_LOOKBACK[tf]}`).then((r) => r.json())) as Candle[];
        if (!Array.isArray(data)) continue;
        const result = findPatterns({ symbol, timeframe: tf, candles: data });
        rows.push({
          timeframe: tf,
          label: result.primary ? formationLabel(result.primary) : "No meaningful pattern developing",
        });
      }
      if (!cancelled) setMtf(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  const runDetect = useCallback(
    (window: Candle[], from: number, to: number) => {
      if (window.length < 8) {
        setPatterns([]);
        setPrimary(null);
        return;
      }
      const lookback = candles.filter((c) => c.time < from).slice(-Math.max(VIEWPORT_BUFFER, 140));
      const result = findPatterns({
        symbol,
        timeframe,
        candles: [...lookback, ...window],
        previous: previous.current,
        previousPrimaryId: previousPrimary.current,
        debugLifecycle: process.env.NODE_ENV === "development",
        viewFrom: from,
        viewTo: to,
        lastPrice: window.at(-1)?.close ?? candles.at(-1)?.close,
      });
      const viewSpan = Math.max(to - from, 1);
      const inView = result.patterns.filter((p) => {
        if (p.timeframe !== timeframe) return false;
        if (p.id === result.primary?.id) {
          const overlap = Math.min(p.endTime, to) - Math.max(p.startTime, from);
          return overlap > viewSpan * 0.06;
        }
        const overlap = Math.min(p.endTime, to) - Math.max(p.startTime, from);
        const body = Math.max(p.endTime - p.startTime, 1);
        return overlap > 0 && overlap / body >= 0.3 && p.endTime >= from + viewSpan * 0.25;
      });
      previous.current = [...result.deadCandidates, ...result.validatedPatterns, ...result.activeCandidates];
      const nextPrimary = inView.find((p) => p.id === result.primary?.id) ?? inView[0] ?? null;
      previousPrimary.current = nextPrimary?.id ?? null;
      setPatterns(inView);
      setPrimary(nextPrimary);
    },
    [candles, symbol, timeframe],
  );

  const onVisibleRange = useCallback(
    (from: number, to: number) => {
      if (!candles.length) return;
      const prev = lastRange.current;
      const span = Math.max(to - from, 1);
      if (prev && Math.abs(prev.from - from) / span < 0.03 && Math.abs(prev.to - to) / span < 0.03) {
        return;
      }
      lastRange.current = { from, to };
      setViewRange({ from, to });
      runDetect(
        candles.filter((c) => c.time >= from && c.time <= to),
        from,
        to,
      );
      const oldest = candles[0];
      if (oldest && from <= oldest.time + 3 * TIMEFRAME_MS[timeframe] && !atMax) {
        void loadCandles(timeframe, oldest.time - 1, true);
      }
    },
    [candles, runDetect, atMax, loadCandles, timeframe],
  );

  const visibleCards = useMemo(() => {
    return patterns.filter((p) => {
      if (p.timeframe !== timeframe) return false;
      const ppai = isPpaiFormation(p.formation);
      if (ppai && !showPpai) return false;
      if (!ppai && !showPatterns) return false;
      if (filter === "bullish") return p.direction === "bullish";
      if (filter === "bearish") return p.direction === "bearish";
      if (filter === "harmonic") return p.category === "harmonic";
      return true;
    });
  }, [patterns, filter, showPatterns, showPpai, timeframe]);

  const displayPlan = useMemo(() => {
    const last = candles[candles.length - 1];
    const from = viewRange?.from ?? candles[0]?.time ?? 0;
    const to = viewRange?.to ?? last?.time ?? 0;
    return planDisplay(visibleCards, displayMode, selected?.id ?? primary?.id ?? null, 80, to, last?.close ?? 0, from);
  }, [visibleCards, displayMode, selected, viewRange, primary, candles.length]);

  const openPattern = (item: DetectedPattern) => {
    setSelected(item);
    previousPrimary.current = item.id;
    setPrimary(item);
  };

  const analyze = async () => {
    setAnalyzing(true);
    try {
      const result = (await fetch(`/api/market/${symbol}/analyze`, { method: "POST" }).then((r) => r.json())) as AnalyzeResult;
      setAnalysis(result);
    } finally {
      setAnalyzing(false);
    }
  };

  const focus = selected ?? displayPlan.primary;
  const others = (displayPlan.overlays.find((o) => o.pattern.id === focus?.id)?.cluster ?? []).filter((p) => p.id !== focus?.id);

  return (
    <div className="coin-app">
      <header className="coin-top">
        <Link href="/">
          <ArrowLeft size={16} /> Scanner
        </Link>
        <div>
          <b>{instrument?.baseAsset ?? symbol.replace("USDT", "")} / USDT</b>
          <span>{instrument ? money(instrument.price) : "Loading…"}</span>
        </div>
      </header>
      <div className="coin-tools">
        {ALL_TIMEFRAMES.map((tf) => (
          <button key={tf} className={tf === timeframe ? "active" : ""} onClick={() => switchTimeframe(tf)}>
            {tf}
          </button>
        ))}
        <button type="button" className={displayMode === "focus" ? "active" : ""} onClick={() => setDisplayMode("focus")}>
          Focus
        </button>
        <button type="button" className={displayMode === "history" ? "active" : ""} onClick={() => setDisplayMode("history")}>
          History
        </button>
        <label>
          <input type="checkbox" checked={showPatterns} onChange={(e) => setShowPatterns(e.target.checked)} /> Patterns
        </label>
        <label>
          <input type="checkbox" checked={showPpai} onChange={(e) => setShowPpai(e.target.checked)} /> PPAi
        </label>
        <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Pattern filter">
          <option value="all">All</option>
          <option value="bullish">Bullish</option>
          <option value="bearish">Bearish</option>
          <option value="harmonic">Harmonic</option>
        </select>
        <button className="analyze" onClick={() => void analyze()} disabled={analyzing}>
          {analyzing ? "Analyzing…" : "Analyze"}
        </button>
      </div>
      <div className="coin-layout">
        <div className="coin-main">
          <PatternChart
            candles={candles}
            patterns={visibleCards}
            overlays={displayPlan.overlays}
            selectedId={selected?.id ?? displayPlan.primary?.id ?? null}
            highlight={highlight}
            seriesKey={`${symbol}-${timeframe}`}
            onSelect={openPattern}
            onVisibleRange={onVisibleRange}
          />
          {atMax && <p className="coin-note">Maximum historical range reached</p>}
          <div className="coin-mtf">
            {mtf.map((row) => (
              <div key={row.timeframe}>
                <b>{row.timeframe}</b>
                <p>{row.label}</p>
              </div>
            ))}
          </div>
          <div className="coin-metrics">
            <div>
              <p>Volume vs normal</p>
              <b>{instrument?.baselines["5m"].multiplier ? `${instrument.baselines["5m"].multiplier.toFixed(1)}×` : UNAVAILABLE}</b>
            </div>
            <div>
              <p>OI change</p>
              <b>{instrument?.derivatives.openInterestChange == null ? UNAVAILABLE : `${instrument.derivatives.openInterestChange.toFixed(1)}%`}</b>
            </div>
            <div>
              <p>Funding</p>
              <b>{instrument?.derivatives.fundingRate == null ? UNAVAILABLE : `${instrument.derivatives.fundingRate.toFixed(3)}%`}</b>
            </div>
          </div>
          {displayPlan.overlays.length > 0 && (
            <div className="coin-cards">
              {displayPlan.overlays.map((card) => (
                <button
                  key={card.pattern.id}
                  type="button"
                  className={selected?.id === card.pattern.id ? "active" : ""}
                  onClick={() => openPattern(card.pattern)}
                >
                  <b>{patternName(card.pattern.type)}</b>
                  <span>{formationLabel(card.pattern)}</span>
                  <small>Quality {card.pattern.quality}/100</small>
                </button>
              ))}
            </div>
          )}
          {analysis && (
            <section className="coin-analyze">
              <h2>{analysis.headline}</h2>
              <p>Bias: {analysis.bias.replace("_", " ")}</p>
              <ul>
                {analysis.why.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p>What is missing: {analysis.missing}</p>
              <p>Confirmation: {analysis.confirmation != null ? money(analysis.confirmation) : "—"}</p>
              <p>Invalidation: {analysis.invalidation != null ? money(analysis.invalidation) : "—"}</p>
              <p>Pattern target: {analysis.patternTarget != null ? money(analysis.patternTarget) : "—"}</p>
              <p>Nearby structure: {analysis.nearbyObstacle != null ? money(analysis.nearbyObstacle) : "—"}</p>
              <p>{analysis.stopNote}</p>
              {analysis.potentialRr != null && <p>Potential R:R {analysis.potentialRr.toFixed(1)}</p>}
            </section>
          )}
          {(courseLinks.volume || courseLinks.openInterest || courseLinks.funding) && (
            <p className="coin-note">
              {courseLinks.volume ? <a href={courseLinks.volume}>Volume</a> : null}
              {courseLinks.openInterest ? <> · <a href={courseLinks.openInterest}>Open interest</a></> : null}
              {courseLinks.funding ? <> · <a href={courseLinks.funding}>Funding</a></> : null}
            </p>
          )}
        </div>
        <PatternSidebar
          pattern={focus}
          others={others}
          highlight={highlight}
          onClose={() => setSelected(null)}
          onHighlight={() => setHighlight((v) => !v)}
          onSelectOther={openPattern}
        />
      </div>
    </div>
  );
}
