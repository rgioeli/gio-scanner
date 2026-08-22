import { analysisWeights, mtfAuthority } from "@/lib/patterns/config";
import { findPatterns } from "@/lib/patterns/engine";
import type { DetectedPattern } from "@/lib/patterns/types";
import { ANALYSIS_LOOKBACK, ALL_TIMEFRAMES } from "@/lib/timeframes";
import type { Candle, MarketInstrument, Timeframe } from "@/lib/types";
import { classifyRegime, regimeBias, timeframeRole, type MarketRegime } from "./regime";

export type Bias = "LONG_BIAS" | "SHORT_BIAS" | "WAIT" | "NO_TRADE";

export interface TfSlice {
  timeframe: Timeframe;
  candles: Candle[];
}

export interface AnalyzeResult {
  bias: Bias;
  headline: string;
  regime: MarketRegime;
  why: string[];
  missing: string;
  invalidation: number | null;
  confirmation: number | null;
  patternTarget: number | null;
  nearbyObstacle: number | null;
  potentialRr: number | null;
  stopNote: string;
  pattern: DetectedPattern | null;
  mtf: { timeframe: Timeframe; role: string; label: string }[];
}

function patternWeight(p: DetectedPattern | null): number {
  if (!p) return 0;
  if (p.quality < 55) return analysisWeights.weakCandidate;
  if (p.confirmation === "CONFIRMED") return analysisWeights.confirmed;
  if (p.formation === "VALIDATED") return analysisWeights.validated;
  if (p.formation === "NEAR_COMPLETION") return analysisWeights.nearCompletion;
  if (p.quality >= 75) return analysisWeights.strongPpai;
  return analysisWeights.weakCandidate;
}

function directionalScore(p: DetectedPattern | null): number {
  if (!p) return 0;
  const w = patternWeight(p);
  return p.direction === "bullish" ? w : p.direction === "bearish" ? -w : 0;
}

export function analyzeSymbol(
  instrument: MarketInstrument | null,
  slices: TfSlice[],
): AnalyzeResult {
  const byTf = new Map(slices.map((s) => [s.timeframe, s.candles.slice(-ANALYSIS_LOOKBACK[s.timeframe])]));
  const mtf = ALL_TIMEFRAMES.map((timeframe) => {
    const candles = byTf.get(timeframe) ?? [];
    const regime = classifyRegime(candles);
    const { primary } = findPatterns({ symbol: instrument?.symbol ?? "", timeframe, candles });
    const label = primary
      ? primary.formation === "VALIDATED"
        ? primary.type.replaceAll("_", " ")
        : `PPAi ${primary.type.replaceAll("_", " ")}`
      : regime.replaceAll("_", " ");
    return { timeframe, role: timeframeRole[timeframe], label, regime, primary, candles };
  });

  const h4 = mtf.find((t) => t.timeframe === "4h");
  const h1 = mtf.find((t) => t.timeframe === "1h");
  const m15 = mtf.find((t) => t.timeframe === "15m");
  const setup = m15?.primary ?? h1?.primary ?? mtf.find((t) => t.primary)?.primary ?? null;
  const regime = h4?.regime ?? h1?.regime ?? "TRANSITION";

  const volMult = instrument?.baselines["5m"].multiplier ?? null;
  const oi = instrument?.derivatives.openInterestChange ?? null;
  const funding = instrument?.derivatives.fundingRate ?? null;

  let ht = 0;
  for (const row of mtf) {
    ht += regimeBias(row.regime) * mtfAuthority[row.timeframe];
  }

  const gateRegime = regime === "HIGH_VOLATILITY" ? "fail-soft" : "ok";
  const htAlign = (h4 && h1 && regimeBias(h4.regime) !== 0 && regimeBias(h4.regime) === regimeBias(h1.regime)) ? "align" : "conflict";
  const patScore = directionalScore(setup);
  const participation = (volMult ?? 1) >= 2 ? 1 : (volMult ?? 1) >= 1.3 ? 0.4 : 0;
  const extended = setup && setup.confirmation === "CONFIRMED" && setup.breakoutPrice
    ? Math.abs((instrument?.price ?? setup.breakoutPrice) - setup.breakoutPrice) / (setup.breakoutPrice || 1) > 0.04
    : false;
  const inv = setup?.invalidationPrice ?? null;
  const entry = setup?.confirmationPrice ?? instrument?.price ?? null;
  const target = setup?.patternTarget ?? null;
  const obstacle = setup?.direction === "bullish" ? setup?.nearbyResistance ?? null : setup?.nearbySupport ?? null;
  let reward = 0;
  let risk = 0;
  if (entry && inv && target) {
    risk = Math.abs(entry - inv);
    const realistic = obstacle && setup
      ? setup.direction === "bullish"
        ? Math.min(target, obstacle)
        : Math.max(target, obstacle)
      : target;
    reward = Math.abs(realistic - entry);
  }
  const rr = risk > 0 ? reward / risk : null;
  const atrBuf = setup ? Math.abs((setup.confirmationPrice ?? 0) * 0.001) : 0;

  let bias: Bias = "NO_TRADE";
  if (!setup || patternWeight(setup) === 0) bias = "NO_TRADE";
  else if (setup.formation !== "VALIDATED" && setup.confirmation !== "CONFIRMED") bias = "WAIT";
  else if (htAlign === "conflict" && Math.abs(ht) < 0.8) bias = "WAIT";
  else if (extended) bias = "NO_TRADE";
  else if (rr !== null && rr < 1.2) bias = "NO_TRADE";
  else if (gateRegime === "fail-soft" && participation < 0.4) bias = "NO_TRADE";
  else if (patScore > 0.4 && ht >= 0) bias = "LONG_BIAS";
  else if (patScore < -0.4 && ht <= 0) bias = "SHORT_BIAS";
  else if (setup) bias = "WAIT";

  if (setup && patternWeight(setup) < 1 && bias !== "NO_TRADE") bias = "WAIT";

  const why = [
    `4H ${h4?.regime.replaceAll("_", " ") ?? "unavailable"}`,
    `1H ${h1?.regime.replaceAll("_", " ") ?? "unavailable"}`,
    setup
      ? `15M ${setup.type.replaceAll("_", " ")} match ${setup.quality}/100 formation ${setup.formationProgress}%`
      : "15M no meaningful pattern developing",
    volMult != null ? `Volume ${volMult.toFixed(1)}× normal` : "Volume vs normal unavailable",
    oi != null ? `Open interest ${oi > 0 ? "+" : ""}${oi.toFixed(1)}%` : "Open interest unavailable",
    funding != null ? `Funding ${funding.toFixed(3)}%` : "Funding unavailable",
  ];
  if (setup?.formation === "VALIDATED" && (h4?.regime === "TRENDING_DOWN" && setup.direction === "bullish")) {
    why.push("Pattern is counter-trend versus the 4H regime — lower confidence");
  }

  const headline =
    bias === "WAIT"
      ? "WATCH — Setup forming"
      : bias === "NO_TRADE"
        ? "NO TRADE — No acceptable setup"
        : bias === "LONG_BIAS"
          ? "LONG BIAS — Structure aligned"
          : "SHORT BIAS — Structure aligned";

  return {
    bias,
    headline,
    regime,
    why,
    missing: setup?.whatNeedsToHappen ?? "A clearer structure on the setup timeframe.",
    invalidation: inv,
    confirmation: setup?.confirmationPrice ?? null,
    patternTarget: target,
    nearbyObstacle: obstacle,
    potentialRr: rr,
    stopNote: inv
      ? `Structural invalidation ${inv.toFixed(4)}${atrBuf ? ` with a small volatility buffer ~${atrBuf.toFixed(4)}` : ""}`
      : "No meaningful structural stop.",
    pattern: setup,
    mtf: mtf.map(({ timeframe, role, label }) => ({ timeframe, role, label })),
  };
}
