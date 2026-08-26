"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { PatternSidebar } from "@/components/pattern-sidebar";
import dynamic from "next/dynamic";
import {
  applyClientLivePrice,
  ensureClientCandles,
  prependClientHistory,
  prefetchClientTimeframes,
  readClientCandles,
  refreshClientTail,
} from "@/lib/data/client-candle-store";
import type { AnalyzeResult } from "@/lib/analysis/bias-engine";
import { formationConfidenceCopy, formationLabel, patternName } from "@/lib/patterns/copy";
import type { DisplayMode } from "@/lib/patterns/display";
import { evaluatePpai, overlayPlan } from "@/lib/patterns/ppai/evaluate";
import { markResolved, resolvedSet, setRuntimeSetup } from "@/lib/patterns/ppai/store";
import type { PpaiSetup } from "@/lib/patterns/ppai/types";
import type { DetectedPattern } from "@/lib/patterns/types";
import { ALL_TIMEFRAMES, MAX_CANDLE_HISTORY, TIMEFRAME_MS } from "@/lib/timeframes";
import type { Candle, MarketInstrument, MarketSnapshot, Timeframe } from "@/lib/types";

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
  const [setup, setSetup] = useState<PpaiSetup | null>(null);
  const [scanningMessage, setScanningMessage] = useState("Scanning current market structure.");
  const [selected, setSelected] = useState<DetectedPattern | null>(null);
  const [highlight, setHighlight] = useState(false);
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [mtf, setMtf] = useState<{ timeframe: Timeframe; label: string; confidence: number | null }[]>([]);
  const previousSetup = useRef<PpaiSetup | null>(null);
  const lastEval = useRef<{ key: string; close: number } | null>(null);
  const lastRange = useRef<{ from: number; to: number } | null>(null);
  const instrumentRef = useRef<MarketInstrument | null>(null);
  const candleTf = useRef<Timeframe>(timeframe);
  const seriesEpoch = useRef(0);
  const historyReady = useRef(false);
  const [hydrated, setHydrated] = useState(false);
  const [ppaiReady, setPpaiReady] = useState(false);

  useEffect(() => {
    instrumentRef.current = instrument;
  }, [instrument]);

  const switchTimeframe = (tf: Timeframe) => {
    if (tf === timeframe) return;
    seriesEpoch.current += 1;
    candleTf.current = tf;
    previousSetup.current = null;
    lastEval.current = null;
    lastRange.current = null;
    setTimeframe(tf);
    setSetup(null);
    setSelected(null);
    setHighlight(false);
    setAnalysis(null);
    const cached = readClientCandles(symbol, tf);
    if (cached.length >= 24) {
      historyReady.current = true;
      setCandles(cached);
      setHydrated(true);
      setPpaiReady(false);
      setScanningMessage("Scanning current market structure.");
    } else {
      historyReady.current = false;
      setHydrated(false);
      setPpaiReady(false);
      setScanningMessage("Loading candle history…");
    }
  };

  const loadCandles = useCallback(
    async (tf: Timeframe, before?: number, append = false) => {
      const epoch = seriesEpoch.current;
      const rows = append && before
        ? await prependClientHistory(symbol, tf, before)
        : await ensureClientCandles(symbol, tf);
      if (epoch !== seriesEpoch.current || candleTf.current !== tf || !rows.length) return;
      setCandles(rows);
    },
    [symbol],
  );

  useEffect(() => {
    let active = true;
    const apply = (snap: MarketSnapshot) => {
      if (!active) return;
      const row = snap.instruments.find((item) => item.symbol === symbol) ?? null;
      setInstrument(row);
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
  }, [symbol]);

  useEffect(() => {
    let cancelled = false;
    const epoch = seriesEpoch.current;
    candleTf.current = timeframe;
    lastEval.current = null;
    previousSetup.current = null;
    const cached = readClientCandles(symbol, timeframe);
    if (cached.length >= 24) {
      historyReady.current = true;
      setCandles(cached);
      setHydrated(true);
    } else {
      historyReady.current = false;
    }

    void (async () => {
      const rows = await ensureClientCandles(symbol, timeframe);
      if (cancelled || epoch !== seriesEpoch.current || candleTf.current !== timeframe) return;
      if (!rows.length) {
        setScanningMessage("Market data temporarily insufficient for pattern analysis.");
        return;
      }
      setCandles(rows);
      if (rows.length < 24) {
        setScanningMessage("Market data temporarily insufficient for pattern analysis.");
        return;
      }
      historyReady.current = true;
      setHydrated(true);
      prefetchClientTimeframes(symbol, timeframe);
    })();

    const timer = window.setInterval(() => {
      if (!historyReady.current || candleTf.current !== timeframe) return;
      void refreshClientTail(symbol, timeframe).then((rows) => {
        if (cancelled || candleTf.current !== timeframe || !rows.length) return;
        setCandles(rows);
      });
    }, 2_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [symbol, timeframe]);

  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    const pullQuote = async () => {
      const payload = (await fetch(`/api/market/${symbol}/quote`)
        .then((r) => r.json())
        .catch(() => null)) as { price?: number } | null;
      if (cancelled || !payload?.price || candleTf.current !== timeframe) return;
      setCandles(applyClientLivePrice(symbol, timeframe, payload.price));
    };
    void pullQuote();
    const timer = window.setInterval(() => void pullQuote(), 1_500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [symbol, timeframe, hydrated]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows: { timeframe: Timeframe; label: string; confidence: number | null }[] = [];
      for (const tf of ["4h", "1h", "15m", "1d", "5m"] as Timeframe[]) {
        const data = await ensureClientCandles(symbol, tf, 200);
        if (!Array.isArray(data)) continue;
        const result = evaluatePpai({ symbol, timeframe: tf, candles: data });
        rows.push({
          timeframe: tf,
          label: result.setup ? formationLabel(result.setup.pattern, result.setup.lifecycle, result.setup.tradeState) : "No actionable PPAi setup",
          confidence: result.setup ? Math.round(result.setup.formationConfidence) : null,
        });
      }
      if (!cancelled) setMtf(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  useEffect(() => {
    if (!hydrated || candles.length < 24) {
      return;
    }
    const last = candles[candles.length - 1]!;
    const closedTime = candles.length > 1 ? candles[candles.length - 2]!.time : last.time;
    const key = `${symbol}:${timeframe}:${seriesEpoch.current}:${closedTime}:${last.high}:${last.low}:${last.close}`;
    const prev = lastEval.current;
    if (prev && prev.key === key) return;
    lastEval.current = { key, close: last.close };
    const result = evaluatePpai({
      symbol,
      timeframe,
      candles,
      previous: previousSetup.current,
      resolvedFingerprints: resolvedSet(symbol, timeframe),
      allowLiveEvidence: true,
      generation: seriesEpoch.current,
    });
    if (result.setup && ["TARGET_HIT", "INVALIDATED", "EXPIRED", "SUPERSEDED"].includes(result.setup.lifecycle)) {
      markResolved(symbol, timeframe, result.setup.fingerprint);
      void fetch("/api/ppai/predictions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: `${result.setup.fingerprint}:${result.setup.frozen?.confirmedAt ?? last.time}`,
          fingerprint: result.setup.fingerprint,
          symbol,
          timeframe,
          patternType: result.setup.pattern.type,
          firstDisplayedAt: last.time,
          confidenceAtDisplay: result.setup.formationConfidence,
          confidenceHistory: [],
          lifecycle: result.setup.lifecycle,
          resolved: true,
        }),
      }).catch(() => undefined);
    }
    previousSetup.current = result.setup;
    if (result.setup) setRuntimeSetup(result.setup);
    setSetup(result.setup);
    setScanningMessage(result.scanningMessage);
    setPpaiReady(true);
    setSelected((current) => (current && result.setup && current.id !== result.setup.patternId ? null : current));
  }, [candles, symbol, timeframe, hydrated]);

  const onVisibleRange = useCallback(
    (from: number, to: number) => {
      if (!hydrated || !candles.length) return;
      lastRange.current = { from, to };
      const oldest = candles[0];
      if (oldest && from <= oldest.time + 3 * TIMEFRAME_MS[timeframe] && !atMax) {
        void loadCandles(timeframe, oldest.time - 1, true);
      }
    },
    [candles, atMax, loadCandles, timeframe, hydrated],
  );

  const chartPatterns = useMemo(() => {
    if (!ppaiReady || !showPatterns || !showPpai || !setup?.pattern) return [] as DetectedPattern[];
    return [setup.pattern];
  }, [setup, showPatterns, showPpai, ppaiReady]);

  const overlays = useMemo(
    () => overlayPlan(ppaiReady && showPatterns && showPpai ? setup : null),
    [setup, showPatterns, showPpai, ppaiReady],
  );
  const focus = selected ?? setup?.pattern ?? overlays[0]?.pattern ?? null;

  const openPattern = (item: DetectedPattern) => {
    setSelected(item);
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

  return (
    <div className="coin-app">
      <header className="coin-top">
        <Link href="/">
          <ArrowLeft size={16} /> Scanner
        </Link>
        <div>
          <b>{instrument?.baseAsset ?? symbol.replace("USDT", "")} / USDT</b>
          <span>{candles.length ? money(candles[candles.length - 1]!.close) : instrument ? money(instrument.price) : "Loading…"}</span>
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
        <button className="analyze" onClick={() => void analyze()} disabled={analyzing}>
          {analyzing ? "Analyzing…" : "Analyze"}
        </button>
      </div>
      <div className="coin-layout">
        <div className="coin-main">
          <PatternChart
            candles={candles}
            patterns={chartPatterns}
            overlays={overlays}
            selectedId={selected?.id ?? overlays[0]?.pattern.id ?? null}
            highlight={highlight}
            seriesKey={`${symbol}-${timeframe}`}
            displayMode={displayMode}
            analysisReady={ppaiReady}
            ensureFromTime={setup?.pattern.startTime ?? null}
            onSelect={openPattern}
            onVisibleRange={onVisibleRange}
          />
          {atMax && <p className="coin-note">Maximum historical range reached</p>}
          <div className="coin-mtf">
            {mtf.map((row) => (
              <div key={row.timeframe}>
                <b>{row.timeframe}</b>
                <p>{row.label}</p>
                {row.confidence != null ? (
                  <span className="mtf-conf">
                    <i style={{ width: `${row.confidence}%` }} />
                    Confidence {row.confidence}%
                  </span>
                ) : null}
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
          {setup?.pattern && showPatterns && showPpai && (
            <div className="coin-cards">
              <button
                type="button"
                className={selected?.id === setup.pattern.id ? "active" : ""}
                onClick={() => openPattern(setup.pattern)}
              >
                <b>{patternName(setup.pattern.type)}</b>
                <span>{formationLabel(setup.pattern, setup.lifecycle, setup.tradeState)}</span>
                <small>{formationConfidenceCopy(setup.formationConfidence)}</small>
              </button>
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
              <p>What is missing: {setup?.nextStep ?? analysis.missing}</p>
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
          setup={setup}
          scanningMessage={scanningMessage}
          highlight={highlight}
          onClose={() => setSelected(null)}
          onHighlight={() => setHighlight((v) => !v)}
        />
      </div>
    </div>
  );
}
