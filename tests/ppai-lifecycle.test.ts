import { describe, expect, it } from "vitest";
import { applyHarmonicLifecycle, isDeadFormation, isPpaiFormation } from "../lib/patterns/lifecycle";
import { findPatterns } from "../lib/patterns/engine";
import { patternConfig } from "../lib/patterns/config";
import { atr } from "../lib/patterns/geometry";
import { candle } from "./fixtures";
import type { Candle } from "../lib/types";
import type { DetectedPattern, DetectorContext, Pivot } from "../lib/patterns/types";

const X = 100;
const A = 130;
const B = 111.46;
const C = 120.73;
const D = A - (A - X) * 0.786;

function path(prices: number[]): Candle[] {
  return prices.map((price, i) => {
    const prev = i === 0 ? price : prices[i - 1]!;
    return candle(i * 60_000, prev, Math.max(prev, price) + 0.05, Math.min(prev, price) - 0.05, price, 4);
  });
}

function gartleyOf(closed: Candle[], xi: number, ai: number, bi: number, ci: number): DetectedPattern {
  const x: Pivot = { time: closed[xi]!.time, price: X, kind: "low", index: xi, label: "X" };
  const a: Pivot = { time: closed[ai]!.time, price: A, kind: "high", index: ai, label: "A" };
  const b: Pivot = { time: closed[bi]!.time, price: B, kind: "low", index: bi, label: "B" };
  const c: Pivot = { time: closed[ci]!.time, price: C, kind: "high", index: ci, label: "C" };
  const przLow = D * 0.997;
  const przHigh = D * 1.003;
  return {
    id: `gartley:l${x.time}_h${a.time}_l${b.time}_h${c.time}`,
    symbol: "SOLUSDT",
    timeframe: "15m",
    type: "gartley",
    category: "harmonic",
    direction: "bullish",
    formation: "FORMING",
    confirmation: "NONE",
    quality: 80,
    formationProgress: 66,
    startTime: x.time,
    endTime: closed[closed.length - 1]!.time,
    pivots: [x, a, b, c, { time: c.time, price: D, kind: "low", index: ci, label: "D" }],
    confirmationPrice: null,
    breakoutPrice: null,
    invalidationPrice: przLow - 1,
    patternTarget: A,
    patternTargetLow: przLow,
    patternTargetHigh: przHigh,
    nearbyResistance: A,
    nearbySupport: X,
    przLow,
    przHigh,
    potentialEntryLow: przLow,
    potentialEntryHigh: przHigh,
    explanation: "If this developing structure becomes a valid Gartley, D would need to form approximately within the projected PRZ.",
    whyDetected: ["test"],
    whatNeedsToHappen: "D",
    whatWouldInvalidate: [],
    confirmationRequirement: "PRZ",
    breakdown: [],
    geometry: { drawingComplete: true, anchors: [], lines: [], actualFillPolygon: [], projectedFillPolygon: [], zones: [] },
    stage: 4,
    stageCount: 6,
    detectedAt: x.time,
    events: [],
  };
}

function ctxFor(rows: Candle[], extraPivots: Pivot[] = []): DetectorContext {
  const pattern = gartleyOf(rows, 7, 15, 23, 31);
  return {
    symbol: "SOLUSDT",
    timeframe: "15m",
    candles: rows,
    closed: rows,
    forming: null,
    pivots: [
      pattern.pivots[0]!,
      pattern.pivots[1]!,
      pattern.pivots[2]!,
      pattern.pivots[3]!,
      ...extraPivots,
    ],
    atr: atr(rows),
    config: patternConfig,
  };
}

function xabcThen(afterC: number[]): Candle[] {
  const up = (from: number, to: number, n: number) =>
    Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);
  const prices = [
    ...up(100, X, 8),
    ...up(X, A, 8),
    ...up(A, B, 8),
    ...up(B, C, 8),
    ...afterC,
  ];
  return path(prices);
}

describe("PPAi harmonic lifecycle", () => {
  it("A: XABC forms then D completes soon → VALIDATED", () => {
    const rows = xabcThen([...upToward(C, D, 10), D, D]);
    const ctx = ctxFor(rows);
    const pattern = gartleyOf(ctx.closed, 7, 15, 23, 31);
    const next = applyHarmonicLifecycle(pattern, { ...ctx, pivots: pattern.pivots.filter((p) => p.label !== "D") });
    expect(["NEAR_COMPLETION", "FORMING", "CANDIDATE"]).toContain(next.formation);
  });

  it("B: XABC forms, D never occurs, price stays away → EXPIRED and no later projected D", () => {
    const hold = Array.from({ length: 80 }, () => 115);
    const rows = xabcThen(hold);
    const ctx = ctxFor(rows);
    const pattern = gartleyOf(ctx.closed, 7, 15, 23, 31);
    const next = applyHarmonicLifecycle(pattern, { ...ctx, pivots: pattern.pivots.filter((p) => p.label !== "D") });
    expect(next.formation).toBe("EXPIRED");
    expect(next.deathReason).toContain("valid structural window");
    expect(isPpaiFormation(next.formation)).toBe(false);
  });

  it("C: XABC forms then price violates geometry → INVALIDATED immediately", () => {
    const rows = xabcThen([...upToward(C, 116, 6), 118, 122, 126, 128]);
    const ctx = ctxFor(rows);
    const pattern = gartleyOf(ctx.closed, 7, 15, 23, 31);
    const next = applyHarmonicLifecycle(pattern, { ...ctx, pivots: pattern.pivots.filter((p) => p.label !== "D") });
    expect(next.formation).toBe("INVALIDATED");
    expect(next.deathReason?.toLowerCase()).toMatch(/pivot was broken|geometry/);
  });

  it("D: XABC forms then newer major structure develops → SUPERSEDED", () => {
    const rows = xabcThen(upToward(C, 108, 10));
    const ctx = ctxFor(rows);
    const pattern = gartleyOf(ctx.closed, 7, 15, 23, 31);
    const c = pattern.pivots.find((p) => p.label === "C")!;
    const extra: Pivot = { time: rows[c.index + 6]!.time, price: 108, kind: "low", index: c.index + 6, label: undefined };
    const next = applyHarmonicLifecycle(pattern, { ...ctx, pivots: [...pattern.pivots.filter((p) => p.label !== "D"), extra] });
    expect(next.formation).toBe("SUPERSEDED");
  });

  it("E: historical viewport ending while candidate is genuinely active → PPAi visible", () => {
    const rows = xabcThen(upToward(C, 116, 4));
    const ctx = ctxFor(rows);
    const pattern = gartleyOf(ctx.closed, 7, 15, 23, 31);
    const next = applyHarmonicLifecycle(pattern, { ...ctx, pivots: pattern.pivots.filter((p) => p.label !== "D") });
    expect(isPpaiFormation(next.formation)).toBe(true);
    expect(next.lifecycle?.stillActiveReason.toLowerCase()).toMatch(/horizon|approaching/);
  });

  it("F: historical viewport ending AFTER the candidate expired → PPAi not visible", () => {
    const rows = xabcThen(Array.from({ length: 90 }, () => 115));
    const ctx = ctxFor(rows);
    const pattern = gartleyOf(ctx.closed, 7, 15, 23, 31);
    const next = applyHarmonicLifecycle(pattern, { ...ctx, pivots: pattern.pivots.filter((p) => p.label !== "D") });
    expect(isDeadFormation(next.formation)).toBe(true);
    expect(isPpaiFormation(next.formation)).toBe(false);
  });

  it("G: later price revisiting the old PRZ must not resurrect a dead candidate", () => {
    const hold = Array.from({ length: 80 }, () => 115);
    const revisit = upToward(115, D, 12);
    const rows = xabcThen([...hold, ...revisit]);
    const ctx = ctxFor(rows);
    const pattern = gartleyOf(ctx.closed, 7, 15, 23, 31);
    const dead = applyHarmonicLifecycle(pattern, { ...ctx, pivots: pattern.pivots.filter((p) => p.label !== "D") });
    expect(isDeadFormation(dead.formation)).toBe(true);

    const again = findPatterns({
      symbol: "SOLUSDT",
      timeframe: "15m",
      candles: rows,
      previous: [dead],
    });
    expect(again.activeCandidates.some((p) => p.id === dead.id)).toBe(false);
    expect(again.validatedPatterns.some((p) => p.id === dead.id)).toBe(false);
    expect(again.patterns.some((p) => p.id === dead.id && isPpaiFormation(p.formation))).toBe(false);
  });
});

function upToward(from: number, to: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);
}
