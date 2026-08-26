"use client";

import { useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronRight,
  Flame,
  Info,
  Search,
  Signal,
  WifiOff,
  X,
} from "lucide-react";
import type {
  Candle,
  MarketCondition,
  MarketInstrument,
  MarketSnapshot,
  Timeframe,
} from "@/lib/types";
import type { MaCoinSummary, MaScanFilter } from "@/lib/strategies/ma/types";
import { stateTone } from "@/lib/strategies/ma/state";
import type { MaBounceSummary } from "@/lib/strategies/ma-bounce/types";

const MA_FILTERS: { id: MaScanFilter | "off"; label: string }[] = [
  { id: "off", label: "All" },
  { id: "any", label: "Any MA Setup" },
  { id: "bullish", label: "Bullish MA" },
  { id: "bearish", label: "Bearish MA" },
  { id: "shift", label: "MA Shift / Recovery" },
  { id: "approaching", label: "Approaching Cross" },
  { id: "recent_cross", label: "Recent Cross" },
  { id: "cross_100_200", label: "100/200 Cross" },
  { id: "full_alignment", label: "200 Alignment" },
  { id: "perfect_stack", label: "Perfect Stack" },
];
const conditionStyle: Record<MarketCondition, string> = {
  QUIET: "slate",
  ACTIVE: "blue",
  WATCH: "violet",
  MOMENTUM: "green",
  "HIGH RISK": "orange",
  "LIQUIDATION EVENT": "red",
};
const conditionIcon: Record<MarketCondition, string> = {
  QUIET: "💤",
  ACTIVE: "●",
  WATCH: "👀",
  MOMENTUM: "🔥",
  "HIGH RISK": "⚠",
  "LIQUIDATION EVENT": "🩸",
};
const formatMoney = (value: number | null, compact = true) =>
  value === null
    ? "—"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        notation: compact ? "compact" : "standard",
        maximumFractionDigits: value < 1 ? 4 : 2,
      }).format(value);
const formatNumber = (value: number | null, digits = 2) =>
  value === null || !Number.isFinite(value) ? "—" : value.toFixed(digits);
const formatPercent = (value: number | null, digits = 1) =>
  value === null ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;
function MetricLabel({ label, help }: { label: string; help: string }) {
  return (
    <span className="metric-label">
      {label}
      <span className="tip" tabIndex={0} aria-label={`${label}: ${help}`}>
        <Info size={13} />
        <span className="tip-content">{help}</span>
      </span>
    </span>
  );
}
function Change({ value }: { value: number | null }) {
  return (
    <span
      className={
        value === null
          ? "neutral"
          : value > 0
            ? "positive"
            : value < 0
              ? "negative"
              : "neutral"
      }
    >
      {value !== null &&
        value !== 0 &&
        (value > 0 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
      {formatPercent(value)}
    </span>
  );
}
function Status({ snapshot }: { snapshot: MarketSnapshot | null }) {
  const status = snapshot?.status ?? "connecting";
  const copy =
    status === "demo"
      ? "DEMO MODE"
      : status === "live"
        ? "LIVE"
        : status === "reconnecting"
          ? "RECONNECTING…"
          : status === "unavailable"
            ? "PROVIDER UNAVAILABLE"
            : "CONNECTING…";
  return (
    <span className={`status ${status}`} suppressHydrationWarning>
      <i />
      {copy}
    </span>
  );
}
const UNAVAILABLE = "Unavailable from this provider";
function liquidationText(item: MarketInstrument) {
  if (item.derivatives.liquidationsUsd !== null)
    return formatMoney(item.derivatives.liquidationsUsd);
  if (item.derivatives.liquidationStatus === "ready")
    return "No events observed";
  if (item.derivatives.liquidationStatus === "collecting") return "Collecting";
  return UNAVAILABLE;
}
function fundingText(item: MarketInstrument) {
  return item.derivatives.fundingRate === null
    ? UNAVAILABLE
    : formatPercent(item.derivatives.fundingRate, 3);
}
function oiChangeNode(item: MarketInstrument) {
  return item.derivatives.openInterestChange === null ? (
    <span className="neutral">{UNAVAILABLE}</span>
  ) : (
    <Change value={item.derivatives.openInterestChange} />
  );
}
function oiValueText(item: MarketInstrument) {
  return item.derivatives.openInterestUsd === null
    ? UNAVAILABLE
    : formatMoney(item.derivatives.openInterestUsd);
}

const SNAPSHOT_CACHE_KEY = "gio-scanner:last-snapshot:v2";

function isStubSnapshot(snapshot: MarketSnapshot) {
  if (!snapshot.instruments.length) return true;
  const ready = snapshot.instruments.filter((item) => item.baselines["5m"].multiplier != null).length;
  return ready / snapshot.instruments.length < 0.25;
}

function snapshotReadyCount(snapshot: MarketSnapshot) {
  return snapshot.instruments.filter((item) => item.baselines["5m"].multiplier != null).length;
}

function mergeSnapshots(current: MarketSnapshot, incoming: MarketSnapshot): MarketSnapshot {
  const prev = new Map(current.instruments.map((item) => [item.symbol, item]));
  const instruments = incoming.instruments.map((item) => {
    const old = prev.get(item.symbol);
    if (!old) return item;
    const incomingBlank = item.baselines["5m"].multiplier == null && old.baselines["5m"].multiplier != null;
    const incomingScoreDrop = old.score.total >= 8 && item.score.total < old.score.total * 0.35;
    if (!incomingBlank && !incomingScoreDrop) return item;
    return {
      ...item,
      baselines: old.baselines,
      score: old.score,
      condition: old.condition,
      explanation: old.explanation,
      rank: old.rank,
      rankEvent: old.rankEvent,
    };
  });
  return { ...incoming, instruments };
}

function readCachedSnapshot(): MarketSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_CACHE_KEY);
    if (!raw) return null;
    const snapshot = JSON.parse(raw) as MarketSnapshot;
    return snapshot?.instruments?.length ? snapshot : null;
  } catch {
    return null;
  }
}

function writeCachedSnapshot(snapshot: MarketSnapshot) {
  try {
    if (snapshot.instruments.length) window.localStorage.setItem(SNAPSHOT_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    /* ignore quota / private mode */
  }
}

export function ScannerDashboard() {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [maFilter, setMaFilter] = useState<MaScanFilter | "off">("off");
  const [maBySymbol, setMaBySymbol] = useState<Record<string, MaCoinSummary>>({});
  const [bounceBySymbol, setBounceBySymbol] = useState<Record<string, MaBounceSummary>>({});
  const [minimumVolume, setMinimumVolume] = useState(0);
  const [eventState, setEventState] = useState<"connecting" | "connected" | "failed">("connecting");
  useEffect(() => {
    let active = true;
    let errors = 0;
    const cached = readCachedSnapshot();
    if (cached) {
      queueMicrotask(() => {
        if (!active) return;
        setSnapshot(cached);
        setEventState("connected");
      });
    }
    const applySnapshot = (data: MarketSnapshot) => {
      if (!active) return;
      setSnapshot((current) => {
        if (!data.instruments.length && current?.instruments.length) return current;
        if (data.status === "connecting" && current?.instruments.length) return current;
        if (
          current &&
          !isStubSnapshot(current) &&
          isStubSnapshot(data) &&
          Date.now() - (current.updatedAt || 0) < 30 * 60_000
        ) {
          return current;
        }
        if (
          current &&
          snapshotReadyCount(data) + 8 < snapshotReadyCount(current) &&
          Date.now() - (current.updatedAt || 0) < 15 * 60_000
        ) {
          const merged = mergeSnapshots(current, data);
          if (merged.instruments.length) writeCachedSnapshot(merged);
          return merged;
        }
        if (data.instruments.length) writeCachedSnapshot(data);
        return data;
      });
    };
    fetch("/api/market")
      .then((response) => response.json())
      .then((data) => applySnapshot(data as MarketSnapshot))
      .catch(() => {
        if (active) setEventState((state) => (state === "connected" ? state : "failed"));
      });
    const poll = window.setInterval(() => {
      if (!active) return;
      fetch("/api/market")
        .then((response) => response.json())
        .then((data) => {
          const snapshot = data as MarketSnapshot;
          applySnapshot(snapshot);
          if (snapshot.instruments.length) setEventState("connected");
        })
        .catch(() => undefined);
    }, 2_000);
    const source = new EventSource("/api/market/stream");
    source.addEventListener("snapshot", (event) => {
      errors = 0;
      applySnapshot(JSON.parse(event.data) as MarketSnapshot);
      setEventState("connected");
    });
    source.onerror = () => {
      errors += 1;
      if (errors >= 5 && active) setEventState("failed");
    };
    return () => {
      active = false;
      window.clearInterval(poll);
      source.close();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const pullMa = () => {
      const qs = maFilter !== "off" && maFilter !== "any" ? `?filter=${maFilter}` : "?filter=any";
      fetch(`/api/ma/scan${qs}`)
        .then((r) => r.json())
        .then((data: { summaries?: MaCoinSummary[] }) => {
          if (!active || !Array.isArray(data.summaries)) return;
          const next: Record<string, MaCoinSummary> = {};
          for (const row of data.summaries) next[row.symbol] = row;
          setMaBySymbol(next);
        })
        .catch(() => undefined);
    };
    pullMa();
    const timer = window.setInterval(pullMa, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [maFilter]);

  useEffect(() => {
    let active = true;
    const pullBounce = () => {
      fetch("/api/ma-bounce/scan")
        .then((r) => r.json())
        .then((data: { summaries?: MaBounceSummary[] }) => {
          if (!active || !Array.isArray(data.summaries)) return;
          const next: Record<string, MaBounceSummary> = {};
          for (const row of data.summaries) next[row.symbol] = row;
          setBounceBySymbol(next);
        })
        .catch(() => undefined);
    };
    pullBounce();
    const timer = window.setInterval(pullBounce, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const rows = useMemo(
    () => {
      const list = (snapshot?.instruments ?? []).filter((item) => {
        const match = `${item.baseAsset} ${item.symbol}`
          .toLowerCase()
          .includes(query.toLowerCase());
        const volume = item.volumeUsd >= minimumVolume;
        const multiplier = item.baselines["5m"].multiplier ?? 0;
        const filterMatch =
          filter === "All" ||
          (filter === "High Volume" && item.volumeUsd >= 25_000_000) ||
          (filter === "Volume Surge" && multiplier >= 2.2) ||
          (filter === "Momentum" && item.condition === "MOMENTUM") ||
          (filter === "Declining" && (item.priceChanges["5m"] ?? 0) < 0) ||
          (filter === "Liquidations" &&
            (item.derivatives.liquidationsUsd ?? 0) > 0);
        if (!match || !volume || !filterMatch) return false;
        if (maFilter === "off") return true;
        const ma = maBySymbol[item.symbol];
        if (!ma) return maFilter === "none";
        if (maFilter === "any") return ma.strongestEvent !== "NEUTRAL";
        if (maFilter === "none") return ma.strongestEvent === "NEUTRAL";
        if (maFilter === "bullish") return ma.direction === "bullish";
        if (maFilter === "bearish") return ma.direction === "bearish";
        if (maFilter === "approaching" || maFilter === "shift") {
          return /SHIFT|RECOVERY/i.test(ma.state) || /NEAR/i.test(ma.strongestLabel);
        }
        if (maFilter === "recent_cross") return /CROSS|SHIFT|RECOVERY/i.test(ma.strongestLabel);
        if (maFilter === "cross_100_200") return /100\/200/i.test(ma.strongestLabel);
        if (maFilter === "full_alignment") {
          return ma.state.includes("200_ALIGNMENT") || ma.state.includes("PERFECT_");
        }
        if (maFilter === "perfect_stack") return ma.state.includes("PERFECT_");
        return true;
      });
      if (maFilter === "off") {
        return [...list].sort(
          (a, b) => (bounceBySymbol[b.symbol]?.priority ?? 0) - (bounceBySymbol[a.symbol]?.priority ?? 0),
        );
      }
      return [...list].sort((a, b) => (maBySymbol[b.symbol]?.priority ?? 0) - (maBySymbol[a.symbol]?.priority ?? 0));
    },
    [snapshot, query, filter, minimumVolume, maFilter, maBySymbol, bounceBySymbol],
  );
  const unavailable =
    snapshot?.status === "unavailable" || eventState === "failed";
  return (
    <div className="scanner-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Activity size={19} />
          </div>
          <span>Market Activity Scanner</span>
          <small>BEGINNER MODE</small>
        </div>
        <div className="topbar-right">
          <Status snapshot={snapshot} />
          <a className="ma-nav" href="/ma-strategy">
            MA Strategy
          </a>
          <span className="market-type">
            {snapshot?.sourceLabel ?? "Live market data"}
          </span>
        </div>
      </header>
      {snapshot?.mode === "demo" && (
        <div className="demo-banner">
          <Flame size={16} /> DEMO DATA — NOT LIVE MARKET DATA{" "}
          <span>Prices and rankings are simulated for product preview.</span>
        </div>
      )}
      <section className="hero">
        <div>
          <p className="eyebrow">LIVE MARKET SCANNER</p>
          <h1>Where is the market unusually active right now?</h1>
          <p>
            Start with volume, then use price, open interest, and liquidations
            to understand the context.
          </p>
        </div>
        <div className="hero-note">
          <Signal size={18} />
          <span>
            This is an observation tool
            <br />
            not a buy or sell signal.
          </span>
        </div>
      </section>
      <section className="toolbar" aria-label="Scanner filters">
        <label className="search">
          <Search size={17} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search BTC, SOL, DOGE…"
            aria-label="Search coins"
          />
        </label>
        <div className="filter-group">
          {[
            "All",
            "High Volume",
            "Volume Surge",
            "Momentum",
            "Declining",
            "Liquidations",
          ].map((name) => (
            <button
              key={name}
              className={filter === name && maFilter === "off" ? "filter active" : "filter"}
              onClick={() => {
                setFilter(name);
                setMaFilter("off");
              }}
            >
              {name}
            </button>
          ))}
          {MA_FILTERS.filter((f) => f.id !== "off").map((item) => (
            <button
              key={item.id}
              className={maFilter === item.id ? "filter active" : "filter"}
              onClick={() => {
                setMaFilter(item.id);
                setFilter("All");
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="min-volume">
          Min. volume{" "}
          <select
            value={minimumVolume}
            onChange={(event) => setMinimumVolume(Number(event.target.value))}
            aria-label="Minimum volume"
          >
            <option value={0}>Any</option>
            <option value={5_000_000}>$5M</option>
            <option value={25_000_000}>$25M</option>
            <option value={100_000_000}>$100M</option>
          </select>
        </label>
      </section>
      {unavailable && rows.length > 0 && (
        <div className="stale-banner">
          <AlertTriangle size={16} />{" "}
          {snapshot?.message ??
            "Provider unavailable. Showing the last known market snapshot."}
        </div>
      )}
      {unavailable && rows.length === 0 ? (
        <div className="state-panel">
          <WifiOff size={28} />
          <h2>Market data is currently unavailable</h2>
          <p>
            {snapshot?.message ??
              "The scanner is reconnecting to its data provider. Please try again shortly."}
          </p>
        </div>
      ) : !snapshot || snapshot.status === "connecting" ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <div className="state-panel">
          <Search size={28} />
          <h2>No coins match these filters</h2>
          <p>Try broadening your search or lowering the minimum volume.</p>
        </div>
      ) : (
        <>
          <section className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Coin</th>
                  <th>Price</th>
                  <th>
                    <MetricLabel
                      label="5m"
                      help="How much price changed in the last 5 minutes."
                    />
                  </th>
                  <th>
                    <MetricLabel
                      label="15m"
                      help="How much price changed in the last 15 minutes."
                    />
                  </th>
                  <th>
                    <MetricLabel
                      label="1h"
                      help="How much price changed in the last hour."
                    />
                  </th>
                  <th>
                    <MetricLabel
                      label="Volume (5m)"
                      help="How much is being traded in this five-minute period."
                    />
                  </th>
                  <th>
                    <MetricLabel
                      label="Vol. vs normal"
                      help="Trading activity compared with similar recent five-minute periods."
                    />
                  </th>
                  <th>
                    <MetricLabel
                      label="OI change"
                      help="Whether the total value of open futures positions has increased or decreased."
                    />
                  </th>
                  <th>
                    <MetricLabel
                      label="Funding"
                      help="A periodic payment between long and short perpetual-futures traders."
                    />
                  </th>
                  <th>
                    <MetricLabel
                      label="Liquidations"
                      help="Leveraged positions forced to close because margin requirements were not met."
                    />
                  </th>
                  <th>Condition</th>
                  <th>
                    <MetricLabel
                      label="MA Strategy"
                      help="Strongest current moving-average strategy event across timeframes. Click to open the MA Strategy page."
                    />
                  </th>
                  <th>
                    <MetricLabel
                      label="1m Entry"
                      help="Fresh 1-minute MA bounce or reclaim with higher-timeframe context. Click to open the 1m MA Strategy chart."
                    />
                  </th>
                  <th aria-label="Open details" />
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => (
                  <MarketRow
                    key={item.symbol}
                    item={item}
                    ma={maBySymbol[item.symbol]}
                    bounce={bounceBySymbol[item.symbol]}
                    onOpen={() => router.push(`/coin/${item.symbol}`)}
                    onOpenMa={(tf) =>
                      router.push(`/ma-strategy?symbol=${item.symbol}&tf=${tf ?? "15m"}`)
                    }
                    onOpenBounce={() =>
                      router.push(`/ma-strategy?symbol=${item.symbol}&tf=1m`)
                    }
                  />
                ))}
              </tbody>
            </table>
          </section>
          <section className="cards" aria-label="Market scanner results">
            {rows.map((item) => (
              <MarketCard
                key={item.symbol}
                item={item}
                ma={maBySymbol[item.symbol]}
                bounce={bounceBySymbol[item.symbol]}
                onOpen={() => router.push(`/coin/${item.symbol}`)}
                onOpenMa={(tf) =>
                  router.push(`/ma-strategy?symbol=${item.symbol}&tf=${tf ?? "15m"}`)
                }
                onOpenBounce={() =>
                  router.push(`/ma-strategy?symbol=${item.symbol}&tf=1m`)
                }
              />
            ))}
          </section>
        </>
      )}
      <footer>
        Market data is for educational and informational purposes only. Unusual
        activity does not guarantee that price will continue in the same
        direction.
      </footer>
    </div>
  );
}
function LoadingState() {
  return (
    <div className="state-panel loading">
      <div className="spinner" />
      <h2>Preparing the activity scanner</h2>
      <p>Loading market data and building comparable volume baselines…</p>
    </div>
  );
}
function Condition({ value }: { value: MarketCondition }) {
  return (
    <span className={`condition ${conditionStyle[value]}`}>
      {conditionIcon[value]} {value}
    </span>
  );
}
function RankEvent({ item }: { item: MarketInstrument }) {
  if (!item.rankEvent) return <span className="rank">#{item.rank}</span>;
  return (
    <span className="rank">
      <b>#{item.rank}</b>
      <small className={item.rankEvent.delta > 0 ? "positive" : "negative"}>
        {item.rankEvent.enteredTopFive
          ? "🔥 Top 5"
          : `${item.rankEvent.delta > 0 ? "↑" : "↓"} ${Math.abs(item.rankEvent.delta)} spots`}
      </small>
    </span>
  );
}
function BounceBadge({
  bounce,
  onOpen,
}: {
  bounce?: MaBounceSummary;
  onOpen: () => void;
}) {
  const open = (event: MouseEvent | KeyboardEvent) => {
    event.stopPropagation();
    event.preventDefault();
    onOpen();
  };
  if (!bounce || bounce.badgeLabel === "No 1m entry" || bounce.lifecycle === "NONE" || bounce.lifecycle === "WATCHING") {
    return (
      <span
        role="link"
        tabIndex={0}
        className="ma-badge bounce-badge none"
        onClick={open}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") open(event);
        }}
      >
        No 1m entry
      </span>
    );
  }
  const tone =
    bounce.lifecycle === "ARMED"
      ? "armed"
      : bounce.lifecycle === "TESTING"
        ? "testing"
        : bounce.direction === "long"
          ? "long"
          : bounce.direction === "short"
            ? "short"
            : "neutral";
  const prominent = bounce.promoteHome ? "promote" : "soft";
  return (
    <span
      role="link"
      tabIndex={0}
      className={`ma-badge bounce-badge tone-${tone} ${prominent}`}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") open(event);
      }}
      title={bounce.zoneLabel ?? undefined}
    >
      {bounce.badgeLabel}
    </span>
  );
}

function MaBadge({
  ma,
  onOpen,
}: {
  ma?: MaCoinSummary;
  onOpen: (tf?: Timeframe | null) => void;
}) {
  const open = (event: MouseEvent | KeyboardEvent) => {
    event.stopPropagation();
    event.preventDefault();
    onOpen(ma?.strongestTimeframe ?? "15m");
  };
  if (!ma || ma.strongestEvent === "NEUTRAL") {
    return (
      <span
        role="link"
        tabIndex={0}
        className="ma-badge none"
        onClick={open}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") open(event);
        }}
      >
        No Setup
      </span>
    );
  }
  return (
    <span
      role="link"
      tabIndex={0}
      className={`ma-badge tone-${stateTone(ma.state)}`}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") open(event);
      }}
    >
      {ma.strongestLabel}
    </span>
  );
}

function MarketRow({
  item,
  ma,
  bounce,
  onOpen,
  onOpenMa,
  onOpenBounce,
}: {
  item: MarketInstrument;
  ma?: MaCoinSummary;
  bounce?: MaBounceSummary;
  onOpen: () => void;
  onOpenMa: (tf?: Timeframe | null) => void;
  onOpenBounce: () => void;
}) {
  const baseline = item.baselines["5m"];
  return (
    <tr
      onClick={onOpen}
      tabIndex={0}
      onKeyDown={(event) => event.key === "Enter" && onOpen()}
    >
      <td>
        <RankEvent item={item} />
      </td>
      <td>
        <div className="coin">
          <span>{item.baseAsset.slice(0, 1)}</span>
          <b>{item.baseAsset}</b>
          <small>/{item.symbol.replace(item.baseAsset, "")}</small>
        </div>
      </td>
      <td>
        <strong>{formatMoney(item.price, false)}</strong>
      </td>
      <td>
        <Change value={item.priceChanges["5m"]} />
      </td>
      <td>
        <Change value={item.priceChanges["15m"]} />
      </td>
      <td>
        <Change value={item.priceChanges["1h"]} />
      </td>
      <td>{formatMoney(item.volumeUsd)}</td>
      <td>
        <b>
          {baseline.multiplier
            ? `${formatNumber(baseline.multiplier, 1)}×`
            : `Collecting ${baseline.sampleCount}/7 days`}
        </b>
        <small>{baseline.multiplier ? "vs. same time, prior days" : "needs 7 daily samples"}</small>
      </td>
      <td>{oiChangeNode(item)}</td>
      <td>{fundingText(item)}</td>
      <td>{liquidationText(item)}</td>
      <td>
        <Condition value={item.condition} />
      </td>
      <td>
        <MaBadge ma={ma} onOpen={onOpenMa} />
      </td>
      <td>
        <BounceBadge bounce={bounce} onOpen={onOpenBounce} />
      </td>
      <td>
        <ChevronRight size={18} className="chevron" />
      </td>
    </tr>
  );
}
function MarketCard({
  item,
  ma,
  bounce,
  onOpen,
  onOpenMa,
  onOpenBounce,
}: {
  item: MarketInstrument;
  ma?: MaCoinSummary;
  bounce?: MaBounceSummary;
  onOpen: () => void;
  onOpenMa: (tf?: Timeframe | null) => void;
  onOpenBounce: () => void;
}) {
  return (
    <button className="market-card" onClick={onOpen}>
      <div className="card-head">
        <div className="coin">
          <span>{item.baseAsset.slice(0, 1)}</span>
          <b>{item.baseAsset}</b>
          <small>#{item.rank}</small>
        </div>
        <Condition value={item.condition} />
      </div>
      <div className="card-price">
        <strong>{formatMoney(item.price, false)}</strong>
        <Change value={item.priceChanges["5m"]} />
      </div>
      <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
        <MaBadge ma={ma} onOpen={onOpenMa} />
        <BounceBadge bounce={bounce} onOpen={onOpenBounce} />
      </div>
      <div className="card-grid">
        <span>
          <small>Volume (5m)</small>
          {formatMoney(item.volumeUsd)}
        </span>
        <span>
          <small>Vs. normal</small>
          {item.baselines["5m"].multiplier
            ? `${formatNumber(item.baselines["5m"].multiplier, 1)}×`
            : `Collecting ${item.baselines["5m"].sampleCount}/7`}
        </span>
        <span>
          <small>OI change</small>
          {oiChangeNode(item)}
        </span>
        <span>
          <small>Liquidations</small>
          {liquidationText(item)}
        </span>
      </div>
      <p>{item.explanation}</p>
    </button>
  );
}
function DetailPanel({
  item,
  onClose,
}: {
  item: MarketInstrument;
  onClose: () => void;
}) {
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [candles, setCandles] = useState<Candle[]>([]);
  useEffect(() => {
    fetch(`/api/market/${item.symbol}/candles?timeframe=${timeframe}`)
      .then((response) => response.json())
      .then(setCandles)
      .catch(() => setCandles([]));
  }, [item.symbol, timeframe]);
  const bullets = [
    `Price is ${formatPercent(item.priceChanges["5m"])} over the last 5 minutes`,
    `Volume is ${item.baselines["5m"].multiplier ? `${formatNumber(item.baselines["5m"].multiplier, 1)}× the same 5m window over the last ${item.baselines["5m"].sampleCount} days` : `still collecting a baseline (${item.baselines["5m"].sampleCount}/7 daily samples)`}`,
    `Open interest is ${item.derivatives.openInterestChange === null ? UNAVAILABLE.toLowerCase() : formatPercent(item.derivatives.openInterestChange)}`,
    item.derivatives.liquidationsUsd !== null
      ? `${formatMoney(item.derivatives.liquidationsUsd)} in liquidations occurred`
      : item.derivatives.liquidationStatus === "ready"
        ? "No liquidation events have been observed for this coin yet"
        : item.derivatives.liquidationStatus === "collecting"
          ? "Liquidations are still being collected"
          : UNAVAILABLE,
  ];
  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`${item.baseAsset} details`}
    >
      <aside className="detail">
        <button className="close" onClick={onClose} aria-label="Close details">
          <X size={20} />
        </button>
        <div className="detail-title">
          <div className="coin">
            <span>{item.baseAsset.slice(0, 1)}</span>
            <div>
              <b>{item.baseAsset} / USDT</b>
              <small>Perpetual futures market data</small>
            </div>
          </div>
          <Condition value={item.condition} />
        </div>
        <div className="detail-price">
          <strong>{formatMoney(item.price, false)}</strong>
          <Change value={item.priceChanges["24h"]} />
        </div>
        <div className="changes">
          {(["5m", "15m", "1h", "24h"] as const).map((period) => (
            <span key={period}>
              <small>{period}</small>
              <Change value={item.priceChanges[period]} />
            </span>
          ))}
        </div>
        <div className="chart-head">
          <b>Price chart</b>
          <div>
            {(["5m", "15m", "1h", "4h"] as Timeframe[]).map((period) => (
              <button
                key={period}
                className={period === timeframe ? "active" : ""}
                onClick={() => setTimeframe(period)}
              >
                {period}
              </button>
            ))}
          </div>
        </div>
        <CandleChart candles={candles} />
        <section className="why">
          <p className="eyebrow">
            {item.condition === "MOMENTUM"
              ? "🔥 UNUSUAL ACTIVITY"
              : "MARKET CONTEXT"}
          </p>
          <h2>Why is this coin interesting?</h2>
          <ul>
            {bullets.map((bullet) => (
              <li key={bullet}>{bullet}</li>
            ))}
          </ul>
          <p className="explanation">{item.explanation}</p>
        </section>
        <section className="detail-metrics">
          <Metric
            title="Volume"
            value={formatMoney(item.volumeUsd)}
            note="How much is being traded."
          />
          <Metric
            title="Normal volume"
            value={
              item.baselines["5m"].normalVolume === null
                ? `Collecting ${item.baselines["5m"].sampleCount}/7 days`
                : formatMoney(item.baselines["5m"].normalVolume)
            }
            note="Typical volume at this same 5-minute clock time over prior days."
          />
          <Metric
            title="Volume multiplier"
            value={
              item.baselines["5m"].multiplier
                ? `${formatNumber(item.baselines["5m"].multiplier, 1)}×`
                : `Collecting ${item.baselines["5m"].sampleCount}/7 days`
            }
            note="How unusual this 5-minute window is versus the same time on prior days."
          />
          <Metric
            title="Open interest"
            value={oiValueText(item)}
            note="Total value of futures positions still open."
          />
          <Metric
            title="Funding"
            value={fundingText(item)}
            note="A periodic payment between long and short traders."
          />
          <Metric
            title="Liquidations"
            value={liquidationText(item)}
            note="Positions that were forcibly closed."
          />
        </section>
        <div className="learn">
          <BookOpen size={17} />
          <span>Learning resources can be linked here:</span>
          <a href="#volume">Learn Volume</a>
          <a href="#open-interest">Learn Open Interest</a>
          <a href="#funding">Learn Funding</a>
        </div>
      </aside>
    </div>
  );
}
function Metric({
  title,
  value,
  note,
}: {
  title: string;
  value: string;
  note: string;
}) {
  return (
    <div>
      <small>{title}</small>
      <b>{value}</b>
      <span>{note}</span>
    </div>
  );
}
function CandleChart({ candles }: { candles: Candle[] }) {
  if (!candles.length)
    return <div className="chart-empty">Loading chart data…</div>;
  const width = 700;
  const height = 210;
  const low = Math.min(...candles.map((item) => item.low));
  const high = Math.max(...candles.map((item) => item.high));
  const range = high - low || 1;
  const y = (value: number) => 15 + ((high - value) / range) * (height - 30);
  const gap = width / candles.length;
  return (
    <div className="chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Candlestick price chart"
      >
        {[0.2, 0.5, 0.8].map((fraction) => (
          <line
            key={fraction}
            x1="0"
            x2={width}
            y1={height * fraction}
            y2={height * fraction}
            className="grid-line"
          />
        ))}
        {candles.map((candle, index) => {
          const x = index * gap + gap / 2;
          const green = candle.close >= candle.open;
          return (
            <g
              key={candle.time}
              className={green ? "candle up" : "candle down"}
            >
              <line x1={x} x2={x} y1={y(candle.high)} y2={y(candle.low)} />
              <rect
                x={x - Math.max(1, gap * 0.28)}
                y={y(Math.max(candle.open, candle.close))}
                width={Math.max(2, gap * 0.56)}
                height={Math.max(1, Math.abs(y(candle.open) - y(candle.close)))}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
