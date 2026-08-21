# Market Activity Scanner

A beginner-friendly Binance USDⓈ-M futures activity scanner. It explains unusual volume, short-term price movement, open interest, funding, and liquidation context without producing buy or sell signals.

## Run locally

```bash
npm install
copy .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. The default is `DATA_MODE=live`, which connects to Binance's public USDⓈ-M futures market-data services. Set `DATA_MODE=demo` only when you explicitly need simulated data.

## Live data

The v1 provider uses Binance public USDⓈ-M Futures market data, so no API key or secret is needed. The collector selects the top 50 liquid USDT contracts, consumes a server-side combined 5-minute kline and `!forceOrder@arr` liquidation stream, refreshes ticker, open interest, and funding data server-side, and broadcasts a single shared SSE snapshot to connected browsers. The browser receives normalized scanner data only; it does not connect to Binance and no `NEXT_PUBLIC_*` secrets are used.

The first live session bootstraps 14 days of 5-minute OHLCV candles per monitored symbol, then compares the current 5m/15m/1h windows with the same time window on each prior day. The UI shows `Collecting baseline` until all 14 comparable periods are present. Liquidation totals only include events observed by the collector since it started, and remain `Collecting` until an event is observed—no historical liquidations are fabricated.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATA_MODE` | `live` | `live` (default) or explicit `demo` provider |
| `BINANCE_REST_URL` | `https://fapi.binance.com` | Binance USDⓈ-M REST base URL |
| `BINANCE_WS_URL` | `wss://fstream.binance.com/stream` | Binance streaming URL |
| `SCANNER_SYMBOL_LIMIT` | `50` | Number of liquid USDT perpetuals monitored |
| `SCANNER_UPDATE_INTERVAL_MS` | `10000` | Server aggregation cadence |
| `COURSE_*_URL` | empty | Reserved links for future course lessons |

## Production/Docker

```bash
docker build -t volume-scanner .
docker run --rm -p 3000:3000 --env-file .env.local volume-scanner
```

Run a single persistent Node/Docker instance for v1. Its collector uses in-memory state, so shared state/horizontal scaling is deliberately deferred.

## Quality checks

```bash
npm run lint
npm run typecheck
npm test
npm run build
```
