import { describe, expect, it } from "vitest";
import { evaluateCypher } from "../lib/patterns/detectors/cypher";
import { evaluateGartley } from "../lib/patterns/detectors/gartley";
import type { Pivot } from "../lib/patterns/types";

function p(label: string, time: number, price: number, kind: Pivot["kind"], index: number): Pivot {
  return { label, time, price, kind, index };
}

const X = p("X", 1, 100, "low", 0);
const A = p("A", 2, 160, "high", 10);
const B = p("B", 3, 130.6, "low", 20);
const C = p("C", 4, 176.32, "high", 30);
const D = p("D", 5, 116.33, "low", 40);

describe("strict Cypher", () => {
  it("accepts valid bullish XABC with C beyond A", () => {
    const r = evaluateCypher(X, A, B, C, 3);
    expect(r.ok).toBe(true);
    expect(r.math.checks.find((c) => c.name === "C/XA")?.pass).toBe(true);
    expect(C.price).toBeGreaterThan(A.price);
  });

  it("rejects B outside 0.382–0.618 XA, C outside 1.13–1.414, and C that does not extend A", () => {
    expect(evaluateCypher(X, A, p("B", 3, 155, "low", 20), C, 3).ok).toBe(false);
    expect(evaluateCypher(X, A, p("B", 3, 105, "low", 20), C, 3).ok).toBe(false);
    expect(evaluateCypher(X, A, B, p("C", 4, 162, "high", 30), 3).ok).toBe(false);
    expect(evaluateCypher(X, A, B, p("C", 4, 250, "high", 30), 3).ok).toBe(false);
    expect(evaluateCypher(X, A, B, p("C", 4, 150, "high", 30), 3).math.geometryValid).toBe(false);
  });

  it("does not accept Gartley geometry as a Cypher", () => {
    const gx = p("X", 1, 100, "low", 0);
    const ga = p("A", 2, 200, "high", 10);
    const gb = p("B", 3, 138.2, "low", 20);
    const gc = p("C", 4, 169.1, "high", 30);
    expect(evaluateGartley(gx, ga, gb, gc, 4).ok).toBe(true);
    expect(evaluateCypher(gx, ga, gb, gc, 4).ok).toBe(false);
  });

  it("validates D near 0.786 XC and rejects a wrong D", () => {
    expect(evaluateCypher(X, A, B, C, 3, D).math.checks.find((c) => c.name === "D/XC")?.pass).toBe(true);
    expect(evaluateCypher(X, A, B, C, 3, p("D", 5, 150, "low", 40)).ok).toBe(false);
  });
});
