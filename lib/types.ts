export type DataMode = "live" | "demo";
export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "unavailable" | "demo";
export type MarketCondition = "QUIET" | "ACTIVE" | "WATCH" | "MOMENTUM" | "HIGH RISK" | "LIQUIDATION EVENT";
export type Timeframe = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandleQuery {
  before?: number;
  limit?: number;
}
export interface VolumeBaseline { timeframe: "5m" | "15m" | "1h"; normalVolume: number | null; multiplier: number | null; sampleCount: number }
export interface DerivativesData { openInterestUsd: number | null; openInterestChange: number | null; fundingRate: number | null; liquidationsUsd: number | null; liquidationStatus: "ready" | "collecting" | "unavailable" }
export interface RankEvent { previousRank: number; currentRank: number; delta: number; enteredTopFive: boolean; at: number }
export interface MarketScore { total: number; volume: number; price: number; openInterest: number; acceleration: number; liquidations: number }
export interface MarketInstrument {
  symbol: string; baseAsset: string; price: number; priceChanges: { "5m": number | null; "15m": number | null; "1h": number | null; "24h": number | null };
  volumeUsd: number; baselines: Record<"5m" | "15m" | "1h", VolumeBaseline>; derivatives: DerivativesData;
  score: MarketScore; condition: MarketCondition; explanation: string; rank: number; rankEvent: RankEvent | null; updatedAt: number;
}
export interface MarketSnapshot {
  mode: DataMode;
  status: ConnectionStatus;
  updatedAt: number;
  instruments: MarketInstrument[];
  message?: string;
  source?: string;
  sourceLabel?: string;
}

export interface MarketProvider {
  start(): Promise<void>;
  stop(): void;
  getSnapshot(): MarketSnapshot;
  getCandles(symbol: string, timeframe: Timeframe, query?: CandleQuery): Promise<Candle[]>;
  subscribe?(listener: () => void): () => void;
}
