import { scannerConfig } from "./config";
import type { DerivativesData, MarketCondition, MarketInstrument, MarketScore, VolumeBaseline } from "./types";

const round = (value: number) => Math.round(value * 100) / 100;
export const median = (values: number[]) => { const sorted = values.filter(Number.isFinite).sort((a, b) => a - b); if (!sorted.length) return null; const mid = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2; };
const MAX_VOLUME_MULTIPLIER = 20;
export const volumeBaseline = (timeframe: "5m" | "15m" | "1h", currentVolume: number, comparableVolumes: number[]): VolumeBaseline => {
  const normalVolume = median(comparableVolumes);
  const raw = normalVolume && normalVolume > 0 && comparableVolumes.length >= 3 ? currentVolume / normalVolume : null;
  const multiplier = raw != null && Number.isFinite(raw) && raw > 0 && raw <= MAX_VOLUME_MULTIPLIER ? raw : null;
  return { timeframe, normalVolume, multiplier, sampleCount: comparableVolumes.length };
};
export const scoreMarket = (volumeMultiplier: number | null, price5m: number | null, oiChange: number | null, liquidations: number | null, acceleration = 0): MarketScore => {
  const { weights } = scannerConfig;
  const volume = Math.min(100, Math.max(0, ((volumeMultiplier ?? 0) - 1) * 28)) * weights.volume / 100;
  const price = Math.min(100, Math.abs(price5m ?? 0) * 14) * weights.price / 100;
  const openInterest = Math.min(100, Math.abs(oiChange ?? 0) * 12) * weights.openInterest / 100;
  const accelerationScore = Math.min(100, Math.max(0, acceleration) * 35) * weights.acceleration / 100;
  const liquidationScore = Math.min(100, (liquidations ?? 0) / scannerConfig.thresholds.liquidationUsd * 25) * weights.liquidations / 100;
  return { total: round(volume + price + openInterest + accelerationScore + liquidationScore), volume: round(volume), price: round(price), openInterest: round(openInterest), acceleration: round(accelerationScore), liquidations: round(liquidationScore) };
};
export const classifyCondition = (price5m: number | null, volumeMultiplier: number | null, derivatives: DerivativesData): MarketCondition => {
  const t = scannerConfig.thresholds; const absMove = Math.abs(price5m ?? 0); const liq = derivatives.liquidationsUsd ?? 0;
  if (liq >= t.liquidationUsd) return "LIQUIDATION EVENT";
  if (absMove >= t.highRiskMove && (volumeMultiplier ?? 0) >= t.highRiskVolume) return "HIGH RISK";
  if ((volumeMultiplier ?? 0) >= t.momentumVolume && absMove >= t.momentumPrice && Math.abs(derivatives.openInterestChange ?? 0) >= t.momentumOi) return "MOMENTUM";
  if ((volumeMultiplier ?? 0) >= t.watchVolume) return "WATCH";
  if ((volumeMultiplier ?? 0) >= t.activeVolume) return "ACTIVE";
  return "QUIET";
};
export const explainMarket = (price5m: number | null, volumeMultiplier: number | null, derivatives: DerivativesData) => {
  const price = price5m ?? 0; const oi = derivatives.openInterestChange;
  if ((derivatives.liquidationsUsd ?? 0) >= scannerConfig.thresholds.liquidationUsd) return "Large liquidation activity is occurring. Leveraged positions are being forced out of the market, which can increase volatility.";
  if (price > 0 && (volumeMultiplier ?? 0) >= 2 && (oi ?? 0) > 0) return "Price is moving higher while trading activity and open interest are increasing. This may suggest unusually strong participation, but it does not guarantee the move will continue.";
  if (price > 0 && (volumeMultiplier ?? 0) >= 2 && (oi ?? 0) < 0) return "Price is moving higher while open interest is falling. Some of the move could be coming from existing positions closing rather than new positions entering.";
  if (price < 0 && (volumeMultiplier ?? 0) >= 2 && (oi ?? 0) > 0) return "Price is falling while volume and open interest are increasing. This can indicate strong market participation while price moves lower.";
  if ((volumeMultiplier ?? 0) >= 2) return "Trading activity is unusually high compared with this coin's normal recent activity. It may be worth investigating the market context.";
  return "Activity is currently close to this coin's recent normal range. This can change as new trading activity arrives.";
};
export const rankMarkets = (instruments: Omit<MarketInstrument, "rank" | "rankEvent">[], previousRanks = new Map<string, number>()) => instruments.sort((a, b) => b.score.total - a.score.total).map((item, index) => {
  const rank = index + 1; const previousRank = previousRanks.get(item.symbol); const delta = previousRank ? previousRank - rank : 0;
  return { ...item, rank, rankEvent: previousRank && previousRank !== rank ? { previousRank, currentRank: rank, delta, enteredTopFive: rank <= 5 && previousRank > 5, at: Date.now() } : null };
});
