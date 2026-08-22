# Market Activity Scanner

A beginner-friendly perpetual-futures activity scanner. It explains unusual volume, short-term price movement, open interest, funding, and liquidation context without producing buy or sell signals.

## Run locally

```bash
npm install
copy .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. Defaults:

- `DATA_MODE=live`
- `DATA_PROVIDER=marginpad`

Set `DATA_MODE=demo` (or `DATA_PROVIDER=demo`) only when you explicitly need simulated data. Live mode never silently falls back to demo.

## Selected live provider: MarginPad

**Why MarginPad**

| Option | Verdict |
| --- | --- |
| **MarginPad** | Chosen default. Free keyless market data, batch screener (~140 coins), funding, open interest, paginated 5m OHLCV, multi-exchange liquidation feed. Verified reachable from a U.S. runtime. |
| Binance USDⓈ-M | Kept as an optional adapter (`DATA_PROVIDER=binance`). Returns HTTP **451** from restricted U.S. locations. |
| Bybit | Public market API returned **403** country block from the same U.S. runtime. |
| Loris Tools | Free tier is effectively BTC/ETH-only — too narrow for a 50-coin scanner. |
| Xoomar Pulse | Strong free funding/OI batches, but no practical OHLCV/volume baseline for this scanner. |
| Coinfuty | Useful futures metrics via MCP, but awkward as a primary Next.js REST provider and history timeframes lack 5m bars. |

**Free tier**

- Market-data endpoints are **keyless** (no credit card).
- Documented IP budget about **60 requests/minute** (`X-RateLimit-*` headers).
- Optional free paper-trading API key is **not required** for the scanner.

**API key required:** No (for default live MarginPad mode)

### Metrics supported (MarginPad)

| Metric | Support |
| --- | --- |
| Price | Yes — screener / live price |
| Volume (5m USD) | Yes — from 5m OHLCV (`vol × close`) |
| OHLCV (5m / 15m / 1h / 4h) | Yes — `/api/v1/klines` with pagination for history |
| Open interest (USD) | Yes — screener + `/api/v1/open-interest` |
| OI change | Yes when the provider or consecutive snapshots supply it; otherwise `null` → UI “Unavailable from this provider” |
| Funding | Yes — screener funding field |
| Liquidations | Yes — session totals from `/api/v1/feed` (observed after collector start; no fabricated history) |

**Coins:** Top liquid symbols from the MarginPad screener (default **50**, configurable).

**Update frequency:** Server refresh every `SCANNER_UPDATE_INTERVAL_MS` (default **10s**), with paced requests (~1.1s gap) so steady-state traffic stays under ~60/min.

**Architecture**

```text
MarginPad (or Binance / Demo)
        ↓
Provider adapter
        ↓
Normalized MarketSnapshot
        ↓
Scanner engine
        ↓
SSE `/api/market/stream`
        ↓
Next.js UI
```

The browser never calls MarginPad/Binance directly and never receives provider secrets.

### Shared live feed

One collector owns the MarginPad connection for the whole Node process. Every browser tab and every user receives the same `MarketSnapshot` over SSE. The collector also writes a durable snapshot (`.data` or `SCANNER_DATA_DIR`) so a refresh, new tab, or process restart restores the last market state instead of resetting to “Collecting baseline”.

If the **host stops or sleeps the Node process** after idle (common on free PaaS), memory is gone. History still restores from disk **if that directory is on a persistent volume**. `/tmp` is wiped on sleep — do not use it in production.

Run one always-on instance. For Docker, mount a volume at `/app/.data`.

### Volume baseline

The collector bootstraps ~14 days of 5-minute candles per monitored symbol (paginated MarginPad klines), then compares the current 5m/15m/1h windows with the same clock window on each prior day. The UI shows `Collecting baseline` until all 14 comparable periods exist. History is never fabricated.

### Liquidations

Totals only include events observed from the MarginPad feed since the collector started. Coins without an observed event stay `Collecting` while live; they are never filled with synthetic liquidation history.

## Switching modes and providers

| Setting | Effect |
| --- | --- |
| `DATA_MODE=live` + `DATA_PROVIDER=marginpad` | Default live path (U.S.-friendly) |
| `DATA_MODE=live` + `DATA_PROVIDER=binance` | Direct Binance futures adapter (may be geo-blocked) |
| `DATA_MODE=demo` or `DATA_PROVIDER=demo` | Explicit simulated preview data |

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATA_MODE` | `live` | `live` or explicit `demo` |
| `DATA_PROVIDER` | `marginpad` | `marginpad`, `binance`, or `demo` |
| `MARGINPAD_REST_URL` | `https://marginpad.io` | MarginPad API origin |
| `BINANCE_REST_URL` | `https://fapi.binance.com` | Binance USDⓈ-M REST (optional provider) |
| `BINANCE_WS_URL` | `wss://fstream.binance.com/stream` | Binance stream URL (optional provider) |
| `SCANNER_SYMBOL_LIMIT` | `50` | Monitored symbols |
| `SCANNER_UPDATE_INTERVAL_MS` | `10000` | Server aggregation cadence |
| `SCANNER_DATA_DIR` | `.data` (then temp fallback) | Durable snapshot/history files |
| `COURSE_*_URL` | empty | Reserved course lesson links |

## Production/Docker

```bash
docker build -t volume-scanner .
docker run --rm -p 3000:3000 --env-file .env.local volume-scanner
```

Run a single persistent Node/Docker instance. The collector process holds the live feed; disk under `.data` is the shared backup so tabs and users stay in sync.

## Quality checks

```bash
npm run lint
npm run typecheck
npm test
npm run build
```
