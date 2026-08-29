"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Search } from "lucide-react";
import {
  applyClientLivePrice,
  ensureClientCandles,
  prependClientHistory,
  prefetchClientTimeframes,
  readClientCandles,
  refreshClientTail,
} from "@/lib/data/client-candle-store";
import {
  MA_CHART_BOOTSTRAP_BARS,
  MA_CHART_HISTORY_BARS,
  MA_CHART_PREPEND_BARS,
  MA_HISTORY_BARS,
  MA_REQUIRED_CLOSED_BARS,
} from "@/lib/strategies/ma/config";
import { evaluateMaStrategy } from "@/lib/strategies/ma/evaluate";
import { countClosedCandles } from "@/lib/strategies/ma/readiness";
import { higherTfContext, mtfDirectionMap } from "@/lib/strategies/ma/summary";
import { longTermLabel, shortTermLabel, stateDirection, stateLabel, stateTone } from "@/lib/strategies/ma/state";
import type { MaStrategyResult } from "@/lib/strategies/ma/types";
import { evaluateMaBounce } from "@/lib/strategies/ma-bounce/evaluate";
import type { MaBounceResult } from "@/lib/strategies/ma-bounce/types";
import { ALL_TIMEFRAMES, TIMEFRAME_MS } from "@/lib/timeframes";
import type { Candle, MarketInstrument, MarketSnapshot, Timeframe } from "@/lib/types";

const MaChart = dynamic(() => import("@/components/ma-chart").then((m) => m.MaChart), { ssr: false });

type DirectionMap = ReturnType<typeof mtfDirectionMap>;
type ContextTag = ReturnType<typeof higherTfContext>;

function money(value: number | null) {
  if (value == null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value < 1 ? 4 : 2,
  }).format(value);
}

function pairStatus(rel: MaStrategyResult["relationships"][number]) {
  if (rel.relationship === "UNKNOWN") return { mark: "…", text: "Loading" };
  if (rel.relationship === "ABOVE") {
    return {
      mark: "✓",
      text:
        rel.lastCrossDirection === "BULLISH" && rel.barsSinceCross != null
          ? `Bullish · crossed ${rel.barsSinceCross} bars ago`
          : "Above",
    };
  }
  if (rel.relationship === "BELOW") {
    return {
      mark: rel.approaching ? "◌" : "✓",
      text:
        rel.approaching
          ? `${rel.distancePct?.toFixed(2) ?? "—"}% away · converging`
          : rel.lastCrossDirection === "BEARISH" && rel.barsSinceCross != null
            ? `Bearish · crossed ${rel.barsSinceCross} bars ago`
            : "Below",
    };
  }
  return { mark: "=", text: "Equal" };
}

function predictionCopy(result: MaStrategyResult | null): string {
  if (!result) return "Loading…";
  if (!result.ready) return result.reason ?? "Loading MA history";
  return stateLabel(result.state);
}

function pricePosLine(result: MaStrategyResult): string[] {
  const p = result.pricePosition;
  return [
    p.above21 == null ? "21 · —" : p.above21 ? "Above 21" : "Below 21",
    p.above50 == null ? "50 · —" : p.above50 ? "Above 50" : "Below 50",
    p.above100 == null ? "100 · —" : p.above100 ? "Above 100" : "Below 100",
    p.above200 == null ? "200 · —" : p.above200 ? "Above 200" : "Below 200",
  ];
}

export function MaStrategyWorkspace({ initialSymbol, initialTf }: { initialSymbol: string; initialTf: Timeframe }) {
  const router = useRouter();
  const search = useSearchParams();
  const [symbol, setSymbol] = useState(initialSymbol.toUpperCase());
  const [timeframe, setTimeframe] = useState<Timeframe>(initialTf);
  const [instruments, setInstruments] = useState<MarketInstrument[]>([]);
  const [query, setQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [selected, setSelected] = useState<MaStrategyResult | null>(null);
  const [bounce, setBounce] = useState<MaBounceResult | null>(null);
  const [results, setResults] = useState<MaStrategyResult[]>([]);
  const [directionMap, setDirectionMap] = useState<DirectionMap | null>(null);
  const [context, setContext] = useState<ContextTag>({ tag: "NONE", detail: "" });
  const [hydrated, setHydrated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const candleTf = useRef<Timeframe>(timeframe);
  const seriesEpoch = useRef(0);
  const historyReady = useRef(false);
  const lastEval = useRef<string | null>(null);
  const appliedUrl = useRef(`${initialSymbol.toUpperCase()}:${initialTf}`);
  const prependInflight = useRef(false);
  const hydratedAt = useRef(0);
  const atMaxHistory = candles.length >= MA_CHART_HISTORY_BARS;

  useEffect(() => {
    const sym = (search.get("symbol") ?? initialSymbol).toUpperCase();
    const tfRaw = search.get("tf") ?? initialTf;
    const tf = (ALL_TIMEFRAMES.includes(tfRaw as Timeframe) ? tfRaw : "15m") as Timeframe;
    const id = `${sym}:${tf}`;
    if (appliedUrl.current === id) return;
    appliedUrl.current = id;
    seriesEpoch.current += 1;
    candleTf.current = tf;
    historyReady.current = false;
    lastEval.current = null;
    setSymbol(sym);
    setTimeframe(tf);
    setSelected(null);
    setHydrated(false);
    setLoading(true);
    const cached = readClientCandles(sym, tf);
    if (cached.length >= 48) {
      setCandles(cached);
      historyReady.current = true;
      setHydrated(true);
      hydratedAt.current = Date.now();
      setLoading(false);
    } else {
      setCandles([]);
    }
  }, [search, initialSymbol, initialTf]);

  useEffect(() => {
    let active = true;
    const apply = (snap: MarketSnapshot) => {
      if (!active) return;
      setInstruments(snap.instruments ?? []);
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
        /* ignore */
      }
    });
    return () => {
      active = false;
      window.clearInterval(poll);
      source.close();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const epoch = seriesEpoch.current;
    candleTf.current = timeframe;
    lastEval.current = null;
    setError(null);
    setLoading(true);
    historyReady.current = false;
    prependInflight.current = false;

    const cached = readClientCandles(symbol, timeframe);
    if (cached.length >= 48) {
      setCandles(cached);
      setHydrated(true);
      hydratedAt.current = Date.now();
      if (countClosedCandles(cached) >= MA_REQUIRED_CLOSED_BARS) {
        historyReady.current = true;
        setLoading(false);
      }
    }

    void (async () => {
      // Same bar budget for every coin/TF: strategy + chart share MA_HISTORY_BARS.
      const rows = await ensureClientCandles(symbol, timeframe, MA_CHART_BOOTSTRAP_BARS);
      if (cancelled || epoch !== seriesEpoch.current || candleTf.current !== timeframe) return;
      if (!rows.length) {
        setError("Market data temporarily unavailable");
        setLoading(false);
        return;
      }
      setCandles(rows);
      setHydrated(true);
      hydratedAt.current = Date.now();
      setLoading(false);
      historyReady.current =
        countClosedCandles(rows) >= MA_REQUIRED_CLOSED_BARS || rows.length >= MA_HISTORY_BARS;

      // Defer secondary TF warm-up so it does not contend with the active chart fill.
      window.setTimeout(() => {
        if (cancelled || epoch !== seriesEpoch.current) return;
        prefetchClientTimeframes(symbol, timeframe, MA_HISTORY_BARS);
      }, 4_000);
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

  const onVisibleRange = useCallback(
    (from: number, to: number) => {
      if (!hydrated || !candles.length || atMaxHistory || prependInflight.current) return;
      // Let the strategy window settle before chasing older MarginPad pages.
      if (Date.now() - hydratedAt.current < 5_000) return;
      if (candles.length < MA_HISTORY_BARS) return;
      const oldest = candles[0];
      const newest = candles[candles.length - 1];
      if (!oldest || !newest) return;
      // fitContent / full-history view makes `from` sit on the oldest bar and would
      // otherwise kick off an automatic 5k-bar hydrate that freezes the page.
      const visibleSpan = Math.max(to - from, 1);
      const seriesSpan = Math.max(newest.time - oldest.time, 1);
      if (visibleSpan > seriesSpan * 0.82) return;
      if (from > oldest.time + 3 * TIMEFRAME_MS[timeframe]) return;

      const cached = readClientCandles(symbol, timeframe);
      if (cached.length > candles.length && cached[0]!.time < oldest.time) {
        setCandles(cached);
        return;
      }

      prependInflight.current = true;
      const epoch = seriesEpoch.current;
      void prependClientHistory(symbol, timeframe, oldest.time - 1, MA_CHART_PREPEND_BARS)
        .then((rows) => {
          if (epoch !== seriesEpoch.current || candleTf.current !== timeframe || !rows.length) return;
          setCandles(rows);
        })
        .finally(() => {
          prependInflight.current = false;
        });
    },
    [hydrated, candles, atMaxHistory, symbol, timeframe],
  );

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
    if (!hydrated || candles.length < 24) return;
    const last = candles[candles.length - 1]!;
    const closedTime = candles.length > 1 ? candles[candles.length - 2]!.time : last.time;
    const closedCount = countClosedCandles(candles);
    // Ignore history-length churn from background prepends for strategy re-eval keying on live bar.
    const key = `${symbol}:${timeframe}:${seriesEpoch.current}:${closedTime}:${last.high}:${last.low}:${last.close}:${closedCount >= MA_REQUIRED_CLOSED_BARS ? "ready" : closedCount}`;
    if (lastEval.current === key) return;
    lastEval.current = key;
    const result = evaluateMaStrategy({
      symbol,
      timeframe,
      candles,
      loading: closedCount < MA_REQUIRED_CLOSED_BARS && !historyReady.current,
      providerError: Boolean(error),
    });
    setSelected(result);
  }, [candles, symbol, timeframe, hydrated, error]);

  useEffect(() => {
    if (!hydrated || countClosedCandles(candles) < 60) return;
    let cancelled = false;
    // Bounce needs 1m/5m/15m/30m — wait so it does not starve the active chart bootstrap.
    const start = window.setTimeout(() => {
      void (async () => {
        const c1 = timeframe === "1m" ? candles : await ensureClientCandles(symbol, "1m", MA_HISTORY_BARS);
        if (cancelled || !c1.length) return;
        const [r5, r15, r30] = await Promise.all([
          timeframe === "5m" && selected
            ? Promise.resolve(selected)
            : ensureClientCandles(symbol, "5m", MA_HISTORY_BARS).then((rows) =>
                evaluateMaStrategy({ symbol, timeframe: "5m", candles: rows }),
              ),
          timeframe === "15m" && selected
            ? Promise.resolve(selected)
            : ensureClientCandles(symbol, "15m", MA_HISTORY_BARS).then((rows) =>
                evaluateMaStrategy({ symbol, timeframe: "15m", candles: rows }),
              ),
          timeframe === "30m" && selected
            ? Promise.resolve(selected)
            : ensureClientCandles(symbol, "30m", MA_HISTORY_BARS).then((rows) =>
                evaluateMaStrategy({ symbol, timeframe: "30m", candles: rows }),
              ),
        ]);
        if (cancelled) return;
        setBounce(
          evaluateMaBounce({
            symbol,
            candles1m: c1,
            htf: { "5m": r5, "15m": r15, "30m": r30 },
          }),
        );
      })();
    }, 2_500);
    return () => {
      cancelled = true;
      window.clearTimeout(start);
    };
    // Re-run on symbol/TF hydrate — not on every live candle tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, timeframe, hydrated, selected?.ready]);

  const refreshMtf = useCallback(async (sym: string, selectedTf: Timeframe, epoch: number) => {
    const next: MaStrategyResult[] = [];
    // Sequential: parallel 7× history fetches starve the active chart on MarginPad.
    for (const tf of ALL_TIMEFRAMES) {
      if (epoch !== seriesEpoch.current) return;
      const cached = readClientCandles(sym, tf);
      let rows = cached;
      if (countClosedCandles(cached) < MA_REQUIRED_CLOSED_BARS) {
        rows = await ensureClientCandles(sym, tf, MA_HISTORY_BARS);
        // One retry only for collapsed tips (not merely slightly short).
        if (countClosedCandles(rows) < 48) {
          rows = await ensureClientCandles(sym, tf, MA_HISTORY_BARS);
        }
      }
      if (!rows.length) continue;
      next.push(evaluateMaStrategy({ symbol: sym, timeframe: tf, candles: rows }));
      if (epoch !== seriesEpoch.current) return;
      setResults(next.slice());
      setDirectionMap(mtfDirectionMap(next));
      setContext(higherTfContext(selectedTf, next));
    }
  }, []);

  useEffect(() => {
    if (!hydrated || loading) return;
    const epoch = seriesEpoch.current;
    // Wait until the active chart has had a chance to finish its first fill.
    const start = window.setTimeout(() => {
      void refreshMtf(symbol, timeframe, epoch);
    }, 3_000);
    const timer = window.setInterval(() => {
      for (const tf of ALL_TIMEFRAMES) {
        if (tf === candleTf.current) continue;
        void refreshClientTail(symbol, tf);
      }
      void refreshMtf(symbol, candleTf.current, seriesEpoch.current);
    }, 30_000);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
    };
  }, [symbol, refreshMtf, timeframe, hydrated, loading]);

  useEffect(() => {
    if (!selected) return;
    setDirectionMap((prev) => {
      const base = prev?.rows ?? ALL_TIMEFRAMES.map((tf) => ({
        timeframe: tf,
        state: "INSUFFICIENT_DATA" as const,
        label: "…",
        direction: "neutral" as const,
        tone: "INSUFFICIENT_DATA" as const,
        readiness: undefined,
        requiredClosedBars: undefined,
        availableClosedBars: undefined,
      }));
      const rows = base.map((row) =>
        row.timeframe === timeframe
          ? {
              timeframe,
              state: selected.state,
              label: selected.ready
                ? stateLabel(selected.state)
                : (selected.strongestCurrentEvent?.label ?? selected.reason ?? stateLabel(selected.state)),
              direction: stateDirection(selected.state),
              tone: selected.state,
              readiness: selected.readiness,
              requiredClosedBars: selected.requiredClosedBars,
              availableClosedBars: selected.availableClosedBars,
            }
          : row,
      );
      const bullish = rows.filter((r) => r.direction === "bullish").length;
      const bearish = rows.filter((r) => r.direction === "bearish").length;
      return { rows, bullish, bearish, neutral: rows.length - bullish - bearish };
    });
    const merged = results.length
      ? results.map((r) => (r.timeframe === timeframe ? selected : r))
      : [selected];
    setContext(higherTfContext(timeframe, merged));
  }, [selected, timeframe, results]);

  const navigate = (sym: string, tf: Timeframe) => {
    if (sym === symbol && tf === timeframe) return;
    router.replace(`/ma-strategy?symbol=${encodeURIComponent(sym)}&tf=${tf}`);
  };

  const filteredCoins = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = instruments.length
      ? instruments
      : [{ symbol, baseAsset: symbol.replace("USDT", ""), price: 0 } as MarketInstrument];
    if (!q) return list.slice(0, 40);
    return list.filter((i) => `${i.baseAsset} ${i.symbol}`.toLowerCase().includes(q)).slice(0, 40);
  }, [instruments, query, symbol]);

  const instrument = instruments.find((i) => i.symbol === symbol);
  const base = instrument?.baseAsset ?? symbol.replace(/USDT$/i, "");
  const livePrice = selected?.price ?? candles.at(-1)?.close ?? instrument?.price ?? null;
  const prediction = predictionCopy(selected);

  return (
    <div className="ma-app">
      <header className="ma-top">
        <Link href="/">
          <ArrowLeft size={16} /> Scanner
        </Link>
        <div className="ma-symbol-picker">
          <button type="button" className="ma-symbol-btn" onClick={() => setPickerOpen((v) => !v)}>
            <b>
              {base} / USDT
            </b>
            <span>{money(livePrice)}</span>
          </button>
          {pickerOpen && (
            <div className="ma-picker-panel">
              <label className="ma-search">
                <Search size={14} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search coin…"
                  autoFocus
                />
              </label>
              <ul>
                {filteredCoins.map((item) => (
                  <li key={item.symbol}>
                    <button
                      type="button"
                      onClick={() => {
                        setPickerOpen(false);
                        setQuery("");
                        navigate(item.symbol, timeframe);
                      }}
                    >
                      <b>{item.baseAsset}</b>
                      <span>{item.symbol}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <Link className="ma-link" href={`/coin/${symbol}`}>
          Open chart workspace
        </Link>
      </header>

      <div className="ma-tf-strip" role="tablist" aria-label="Timeframes">
        {ALL_TIMEFRAMES.map((tf) => {
          const row = directionMap?.rows.find((r) => r.timeframe === tf);
          const tone = row ? stateTone(row.state as MaStrategyResult["state"]) : "neutral";
          return (
            <button
              key={tf}
              type="button"
              role="tab"
              aria-selected={tf === timeframe}
              className={`ma-tf ${tf === timeframe ? "active" : ""} tone-${tone}`}
              onClick={() => navigate(symbol, tf)}
            >
              <b>{tf}</b>
              <span>{row?.label ?? (loading ? "…" : "—")}</span>
            </button>
          );
        })}
      </div>

      <div className="ma-layout">
        <main className="ma-main">
          {error ? <div className="ma-empty">{error}</div> : null}
          {loading && !candles.length ? <div className="ma-empty">Loading live candles…</div> : null}
          {candles.length ? (
            <>
              <MaChart
                seriesKey={`${symbol}:${timeframe}`}
                candles={candles}
                result={selected}
                bounce={timeframe === "1m" ? bounce : null}
                onVisibleRange={onVisibleRange}
              />
              {atMaxHistory ? <p className="ma-note">Maximum historical range reached (5,000 candles)</p> : null}
              <section className="ma-map">
                <h2>MA Direction Map</h2>
                <div className="ma-map-grid">
                  {(directionMap?.rows ?? ALL_TIMEFRAMES.map((tf) => ({
                    timeframe: tf,
                    state: "INSUFFICIENT_DATA" as const,
                    label: "…",
                    direction: "neutral" as const,
                  }))).map((row) => (
                    <button
                      key={row.timeframe}
                      type="button"
                      className={`ma-map-cell tone-${stateTone(row.state as MaStrategyResult["state"])} ${row.timeframe === timeframe ? "active" : ""}`}
                      onClick={() => navigate(symbol, row.timeframe)}
                    >
                      <b>{row.timeframe}</b>
                      <span>{row.label}</span>
                    </button>
                  ))}
                </div>
                <p className="ma-map-summary">
                  Bullish: {directionMap?.bullish ?? 0} / 7 · Bearish: {directionMap?.bearish ?? 0} / 7 · Neutral:{" "}
                  {directionMap?.neutral ?? 7} / 7
                </p>
                {context.tag === "HIGHER_TIMEFRAMES_ALIGNED" ? (
                  <p className="ma-context aligned">Higher timeframes aligned — {context.detail}</p>
                ) : null}
                {context.tag === "COUNTER_TREND_CROSS" ? (
                  <p className="ma-context counter">Counter-trend cross — {context.detail}</p>
                ) : null}
              </section>
            </>
          ) : null}
        </main>

        <aside className="ma-side">
          <div className="ma-side-head">
            <p className="eyebrow">MA STRATEGY</p>
            <h1>
              {base} / USDT · {timeframe}
            </h1>
            <p className={`ma-state tone-${selected ? stateTone(selected.state) : "neutral"}`}>{prediction}</p>
            {!selected?.ready && selected?.reason ? <p className="ma-note">{selected.reason}</p> : null}
          </div>

          {selected?.ready ? (
            <>
              {bounce && bounce.lifecycle !== "NONE" ? (
                <section className="ma-structure">
                  <h2>1m Entry</h2>
                  <div className="ma-structure-row">
                    <span>State</span>
                    <b>
                      {bounce.direction?.toUpperCase() ?? "—"} {bounce.lifecycle}
                      {bounce.quality ? ` · ${bounce.quality}` : ""}
                    </b>
                  </div>
                  <div className="ma-structure-row">
                    <span>Setup</span>
                    <b>{bounce.setupType ?? "—"}</b>
                  </div>
                  <div className="ma-structure-row">
                    <span>Zone</span>
                    <b>{bounce.zone?.label ?? "—"}</b>
                  </div>
                  <div className="ma-structure-row">
                    <span>HTF</span>
                    <b>{bounce.htfContext.label}</b>
                  </div>
                  {bounce.qualityFactors.length ? (
                    <ul className="ma-bounce-factors">
                      {bounce.qualityFactors.map((f) => (
                        <li key={f.label} className={f.met ? "met" : ""}>
                          {f.met ? "✓" : "✕"} {f.label}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="ma-note">Deterministic MA bounce setup — not a trade recommendation.</p>
                </section>
              ) : null}

              <section className="ma-structure">
                <h2>Structure</h2>
                <div className="ma-structure-row">
                  <span>Overall</span>
                  <b className={`tone-${stateTone(selected.state)}`}>
                    {selected.ready
                      ? stateLabel(selected.state)
                      : (selected.reason ?? selected.strongestCurrentEvent?.label ?? stateLabel(selected.state))}
                  </b>
                </div>
                <div className="ma-structure-row">
                  <span>Long-term</span>
                  <b>{longTermLabel(selected.longTermAlignment)}</b>
                </div>
                <div className="ma-structure-row">
                  <span>Short-term</span>
                  <b>{shortTermLabel(selected.shortTermStack)}</b>
                </div>
                <div className="ma-structure-row ma-structure-price">
                  <span>Price position</span>
                  <ul>
                    {pricePosLine(selected).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
                <p className="ma-note">Structure description only — not a trade signal.</p>
              </section>

              <section className="ma-pairs">
                <h2>Relationships</h2>
                {selected.relationships
                  .filter((r) => r.id !== "21/50")
                  .map((rel) => {
                    const st = pairStatus(rel);
                    return (
                      <div key={rel.id} className="ma-pair-row">
                        <div>
                          <b>
                            {st.mark} {rel.id}
                          </b>
                          <span>{st.text}</span>
                        </div>
                        {rel.distancePct != null ? (
                          <small>
                            {rel.distancePct.toFixed(2)}% · {rel.distanceAtr != null ? `${rel.distanceAtr.toFixed(2)} ATR` : ""}
                            {rel.converging ? " · converging" : ""}
                            {rel.potentialCross !== "NONE" ? " · potential forming" : ""}
                          </small>
                        ) : null}
                      </div>
                    );
                  })}
              </section>

              <section className="ma-progress">
                <h2>Strategy Progress</h2>
                <p>
                  {selected.conditionProgress.met} / {selected.conditionProgress.total} conditions
                </p>
                <ul>
                  {selected.conditionProgress.labels.map((row) => (
                    <li key={row.label} className={row.met ? "met" : ""}>
                      {row.met ? "✓" : "✕"} {row.label}
                    </li>
                  ))}
                </ul>
                <p className="ma-note">
                  Perfect stack: {selected.perfectBullishStack ? "Bullish ✓" : selected.perfectBearishStack ? "Bearish ✓" : "Not yet"}
                </p>
              </section>

              <section className="ma-values">
                <h2>Current MAs ({selected.maType})</h2>
                <ul>
                  <li>21 · {selected.values.ma21?.toFixed(selected.price && selected.price < 1 ? 6 : 2) ?? "—"}</li>
                  <li>50 · {selected.values.ma50?.toFixed(selected.price && selected.price < 1 ? 6 : 2) ?? "—"}</li>
                  <li>100 · {selected.values.ma100?.toFixed(selected.price && selected.price < 1 ? 6 : 2) ?? "—"}</li>
                  <li>200 · {selected.values.ma200?.toFixed(selected.price && selected.price < 1 ? 6 : 2) ?? "—"}</li>
                </ul>
              </section>
            </>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
