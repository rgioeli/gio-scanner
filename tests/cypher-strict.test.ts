import { describe, expect, it } from "vitest";
import { evaluateCypher } from "../lib/patterns/detectors/cypher";
import { evaluateGartley } from "../lib/patterns/detectors/gartley";
import { evaluatePpai } from "../lib/patterns/ppai/evaluate";
import { formationLabel } from "../lib/patterns/copy";
import type { Pivot } from "../lib/patterns/types";
import { trend, candle } from "./fixtures";

function p(label: string, time: number, price: number, kind: Pivot["kind"], index: number): Pivot {
  return { label, time, price, kind, index };
}

const X = p("X", 1, 100, "low", 0);
const A = p("A", 2, 160, "high", 10);
function bAt(ratio: number) {
  return p("B", 3, A.price - ratio * (A.price - X.price), "low", 20);
}
function cAt(ratio: number) {
  return p("C", 4, X.price + ratio * (A.price - X.price), "high", 30);
}
const B = bAt(0.49);
const C = cAt(1.272);
const D = p("D", 5, C.price - 0.786 * Math.abs(C.price - X.price), "low", 40);

describe("strict Cypher", () => {
  it("A B = 0.382 PASS", () => {
    expect(evaluateCypher(X, A, bAt(0.382), C, 3).math.checks.find((c) => c.name === "B/XA")?.pass).toBe(true);
  });

  it("B B = 0.618 PASS", () => {
    expect(evaluateCypher(X, A, bAt(0.618), C, 3).math.checks.find((c) => c.name === "B/XA")?.pass).toBe(true);
  });

  it("C B = 0.70 FAIL", () => {
    const r = evaluateCypher(X, A, bAt(0.7), C, 3);
    expect(r.math.checks.find((c) => c.name === "B/XA")?.pass).toBe(false);
    expect(r.ok).toBe(false);
  });

  it("D C = 1.13 standard PASS", () => {
    expect(evaluateCypher(X, A, B, cAt(1.13), 3).math.checks.find((c) => c.name === "C/XA")?.pass).toBe(true);
  });

  it("E C = 1.414 PASS", () => {
    expect(evaluateCypher(X, A, B, cAt(1.414), 3).math.checks.find((c) => c.name === "C/XA")?.pass).toBe(true);
  });

  it("F C = 1.224 standard PASS", () => {
    const r = evaluateCypher(X, A, B, cAt(1.224), 3);
    expect(r.math.checks.find((c) => c.name === "C/XA")?.pass).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.math.cypherProfileUsed).toBe("CYPHER_STANDARD");
  });

  it("G C = 1.224 strict-1272 FAIL", () => {
    const r = evaluateCypher(X, A, B, cAt(1.224), 3, undefined, "CYPHER_STRICT_1272");
    expect(r.math.checks.find((c) => c.name === "C/XA")?.pass).toBe(false);
    expect(r.ok).toBe(false);
  });

  it("H bullish C does not exceed A FAIL", () => {
    expect(evaluateCypher(X, A, B, p("C", 4, 150, "high", 30), 3).ok).toBe(false);
    expect(evaluateCypher(X, A, B, p("C", 4, 150, "high", 30), 3).math.geometryValid).toBe(false);
  });

  it("I D actual = 0.786 XC PASS", () => {
    const r = evaluateCypher(X, A, B, C, 3, D);
    expect(r.math.checks.find((c) => c.name === "D/XC")?.pass).toBe(true);
    expect(r.ok).toBe(true);
  });

  it("J D outside configured tolerance FAIL", () => {
    expect(evaluateCypher(X, A, B, C, 3, p("D", 5, 150, "low", 40)).ok).toBe(false);
  });

  it("K valid XABC, D absent is FORMING with projected D", () => {
    const r = evaluateCypher(X, A, B, C, 3);
    expect(r.ok).toBe(true);
    expect(r.stage).toBeLessThan(6);
    const xc = Math.abs(C.price - X.price);
    expect(r.projectedD).toBeCloseTo(C.price - 0.786 * xc, 6);
    expect(r.math.actualDRatio).toBeNull();
  });

  it("L valid XABCD is validated stage", () => {
    const r = evaluateCypher(X, A, B, C, 3, D);
    expect(r.ok).toBe(true);
    expect(r.stage).toBe(6);
  });

  it("M D validated but no reversal confirmation is not IN PLAY", () => {
    const rows = [...trend(0, 40, 100, 0.4, true), candle(40 * 60_000, 116, 117, 115, 116)];
    const pattern = {
      id: "cypher",
      symbol: "BTCUSDT",
      timeframe: "15m" as const,
      type: "cypher" as const,
      category: "harmonic" as const,
      direction: "bullish" as const,
      formation: "VALIDATED" as const,
      confirmation: "NONE" as const,
      quality: 80,
      formationProgress: 100,
      startTime: 1,
      endTime: 5,
      pivots: [X, A, B, C, D],
      confirmationPrice: B.price,
      breakoutPrice: null,
      invalidationPrice: X.price,
      patternTarget: A.price,
      patternTargetLow: null,
      patternTargetHigh: null,
      nearbyResistance: null,
      nearbySupport: null,
      przLow: 110,
      przHigh: 120,
      potentialEntryLow: 110,
      potentialEntryHigh: 120,
      explanation: "",
      whyDetected: [],
      whatNeedsToHappen: "Waiting for reversal",
      whatWouldInvalidate: [],
      confirmationRequirement: "",
      breakdown: [],
      geometry: { drawingComplete: true, anchors: [], lines: [], actualFillPolygon: [], projectedFillPolygon: [], zones: [], captions: [{ time: B.time, price: B.price, text: "B · 0.490 XA ✓" }] },
      stage: 6,
      stageCount: 6,
      detectedAt: 1,
      events: [],
    };
    const result = evaluatePpai({ symbol: "BTCUSDT", timeframe: "15m", candles: rows, candidates: [pattern] });
    expect(result.setup?.lifecycle).not.toBe("IN_PLAY");
    expect(formationLabel(pattern, result.setup?.lifecycle, result.setup?.tradeState)).toMatch(/Validated|Forming|Cypher/i);
  });

  it("accepts screenshot-like B 0.602 and C 1.224 under standard", () => {
    const r = evaluateCypher(X, A, bAt(0.602), cAt(1.224), 3);
    expect(r.math.checks.find((c) => c.name === "B/XA")?.pass).toBe(true);
    expect(r.math.checks.find((c) => c.name === "C/XA")?.pass).toBe(true);
    expect(r.ok).toBe(true);
  });

  it("does not accept Gartley geometry as a Cypher", () => {
    const gx = p("X", 1, 100, "low", 0);
    const ga = p("A", 2, 200, "high", 10);
    const gb = p("B", 3, 138.2, "low", 20);
    const gc = p("C", 4, 169.1, "high", 30);
    expect(evaluateGartley(gx, ga, gb, gc, 4).ok).toBe(true);
    expect(evaluateCypher(gx, ga, gb, gc, 4).ok).toBe(false);
  });

  it("rejects B outside 0.382–0.618 and C outside 1.13–1.414", () => {
    expect(evaluateCypher(X, A, p("B", 3, 155, "low", 20), C, 3).ok).toBe(false);
    expect(evaluateCypher(X, A, p("B", 3, 105, "low", 20), C, 3).ok).toBe(false);
    expect(evaluateCypher(X, A, B, p("C", 4, 250, "high", 30), 3).ok).toBe(false);
  });
});
