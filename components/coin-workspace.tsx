"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { PatternSidebar } from "@/components/pattern-sidebar";
import dynamic from "next/dynamic";
import type { AnalyzeResult } from "@/lib/analysis/bias-engine";
import { formationLabel, patternName } from "@/lib/patterns/copy";
import { planDisplay, type DisplayMode } from "@/lib/patterns/display";
import { findPatterns } from "@/lib/patterns/engine";
import type { DetectedPattern } from "@/lib/patterns/types";
import { ALL_TIMEFRAMES, ANALYSIS_LOOKBACK, MAX_CANDLE_HISTORY, VIEWPORT_BUFFER } from "@/lib/timeframes";
import type { Candle, MarketInstrument, MarketSnapshot, Timeframe } from "@/lib/types";

const PatternChart = dynamic(() => import("@/components/pattern-chart").then((m) => m.PatternChart), { ssr: false });

const UNAVAILABLE = "Unavailable";

function money(value: number | null) {
  if (value == null || !Number.isFinite(value)) return UNAVAILABLE;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: value < 1 ? 4 : 2 }).format(value);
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

  const loadCandles = useCallback(async (tf: Timeframe, before?: number, append = false) => {
    const limit = append ? 400 : ANALYSIS_LOOKBACK[tf];
    const qs = new URLSearchParams({ timeframe: tf, limit: String(limit) });
    if (before) qs.set("before", String(before));
    const rows = (await fetch(`/api/market/${symbol}/candles?${qs}`).then((r) => r.json())) as Candle[];
    setCandles((current) => {
      const merged = new Map<number, Candle>();
      for (const c of append ? current : []) merged.set(c.time, c);
      for (const c of rows) merged.set(c.time, c);
      const next = [...merged.values()].sort((a, b) => a.time - b.time).slice(-MAX_CANDLE_HISTORY);
      return next;
    });
  }, [symbol]);

  useEffect(() => {
    let active = true;
    fetch("/api/market")
      .then((r) => r.json())
      .then((snap: MarketSnapshot) => {
        if (!active) return;
        setInstrument(snap.instruments.find((item) => item.symbol === symbol) ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [symbol]);

  // Live candle polling; state updates after fetch, not during render.
  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      const limit = ANALYSIS_LOOKBACK[timeframe];
      const qs = new URLSearchParams({ timeframe, limit: String(limit) });
      const rows = (await fetch(`/api/market/${symbol}/candles?${qs}`).then((r) => r.json())) as Candle[];
      if (cancelled) return;
      setCandles((current) => {
        const merged = new Map<number, Candle>();
        for (const c of rows) merged.set(c.time, c);
        for (const c of current) if (!merged.has(c.time) && c.time < (rows[0]?.time ?? 0)) merged.set(c.time, c);
        return [...merged.values()].sort((a, b) => a.time - b.time).slice(-MAX_CANDLE_HISTORY);
      });
    };
    void pull();
    const timer = setInterval(() => void pull(), 10_000);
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
  }, [symbol, candles.length]);

  const runDetect = useCallback((window: Candle[], from: number, to: number) => {
    if (window.length < 8) return;
    const lookback = candles.filter((c) => c.time < from).slice(-VIEWPORT_BUFFER);
    const result = findPatterns({
      symbol,
      timeframe,
      candles: [...lookback, ...window],
      previous: previous.current,
      previousPrimaryId: previousPrimary.current,
      debugLifecycle: process.env.NODE_ENV === "development",
    });
    const inView = result.patterns.filter((p) => p.endTime >= from && p.startTime <= to);
    previous.current = [...result.deadCandidates, ...result.validatedPatterns, ...result.activeCandidates];
    previousPrimary.current = inView.find((p) => p.id === result.primary?.id)?.id ?? inView[0]?.id ?? null;
    setPatterns(inView);
    setPrimary(inView.find((p) => p.id === previousPrimary.current) ?? inView[0] ?? null);
  }, [candles, symbol, timeframe]);

  useEffect(() => {
    previous.current = [];
    previousPrimary.current = null;
    setPatterns([]);
    setPrimary(null);
    setSelected(null);
  }, [symbol, timeframe]);

  const onVisibleRange = useCallback(
    (from: number, to: number) => {
      const window = candles.filter((c) => c.time >= from && c.time <= to);
      runDetect(window, from, to);
      const oldest = candles[0];
      if (oldest && from <= oldest.time + 3 * 60_000 && !atMax) {
        void loadCandles(timeframe, oldest.time - 1, true);
      }
    },
    [candles, runDetect, atMax, loadCandles, timeframe],
  );

  const visibleCards = useMemo(() => {
    return patterns.filter((p) => {
      const ppai = p.formation === "CANDIDATE" || p.formation === "FORMING" || p.formation === "NEAR_COMPLETION";
      if (ppai && !showPpai) return false;
      if (!ppai && !showPatterns) return false;
      if (filter === "bullish") return p.direction === "bullish";
      if (filter === "bearish") return p.direction === "bearish";
      if (filter === "harmonic") return p.category === "harmonic";
      return true;
    });
  }, [patterns, filter, showPatterns, showPpai]);

  const displayPlan = useMemo(() => {
    const last = candles[candles.length - 1];
    return planDisplay(visibleCards, displayMode, selected?.id ?? null, 80, last?.time ?? 0, last?.close ?? 0);
  }, [visibleCards, displayMode, selected, candles]);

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

  const links = courseLinks;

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
          <button key={tf} className={tf === timeframe ? "active" : ""} onClick={() => { setTimeframe(tf); setAnalysis(null); }}>
            {tf}
          </button>
        ))}
        <button type="button" className={displayMode === "focus" ? "active" : ""} onClick={() => setDisplayMode("focus")}>Focus</button>
        <button type="button" className={displayMode === "history" ? "active" : ""} onClick={() => setDisplayMode("history")}>History</button>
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
            <div><p>Volume vs normal</p><b>{instrument?.baselines["5m"].multiplier ? `${instrument.baselines["5m"].multiplier.toFixed(1)}×` : UNAVAILABLE}</b></div>
            <div><p>OI change</p><b>{instrument?.derivatives.openInterestChange == null ? UNAVAILABLE : `${instrument.derivatives.openInterestChange.toFixed(1)}%`}</b></div>
            <div><p>Funding</p><b>{instrument?.derivatives.fundingRate == null ? UNAVAILABLE : `${instrument.derivatives.fundingRate.toFixed(3)}%`}</b></div>
          </div>
          {displayPlan.overlays.length > 0 && (
            <div className="coin-cards">
              {displayPlan.overlays.map((card) => (
                <button key={card.pattern.id} type="button" className={selected?.id === card.pattern.id ? "active" : ""} onClick={() => openPattern(card.pattern)}>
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
        </div>
        <PatternSidebar
          pattern={selected ?? displayPlan.primary}
          others={(displayPlan.overlays.find((o) => o.pattern.id === (selected ?? displayPlan.primary)?.id)?.cluster ?? []).filter((p) => p.id !== (selected ?? displayPlan.primary)?.id)}
          highlight={highlight}
          onClose={() => setSelected(null)}
          onHighlight={() => setHighlight((v) => !v)}
          onSelectOther={openPattern}
        />
      </div>
    </div>
  );
}
