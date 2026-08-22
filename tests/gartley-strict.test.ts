import { describe, expect, it } from "vitest";
import { evaluateGartley } from "../lib/patterns/detectors/gartley";
import type { Pivot } from "../lib/patterns/types";

function p(label: string, time: number, price: number, kind: Pivot["kind"], index: number): Pivot {
  return { label, time, price, kind, index };
}

const X = p("X", 1, 100, "low", 0);
const A = p("A", 2, 200, "high", 10);
const B = p("B", 3, 138.2, "low", 20);
const C = p("C", 4, 169.1, "high", 30);
const D = p("D", 5, 121.4, "low", 40);

describe("strict Gartley", () => {
  it("accepts a valid bullish XABC PPAi and projects PRZ without using D", () => {
    const r = evaluateGartley(X, A, B, C, 4);
    expect(r.ok).toBe(true);
    expect(r.math.checks.find((c) => c.name === "AB/XA")?.pass).toBe(true);
    expect(r.math.prz.low).toBeLessThan(r.math.prz.high);
    expect(r.math.checks.find((c) => c.name === "AD/XA")?.note).toContain("pending");
  });

  it("accepts a valid bearish Gartley", () => {
    const r = evaluateGartley(p("X", 1, 200, "high", 0), p("A", 2, 100, "low", 10), p("B", 3, 161.8, "high", 20), p("C", 4, 130.9, "low", 30), 4, p("D", 5, 178.6, "high", 40));
    expect(r.math.geometryValid).toBe(true);
  });

  it("rejects invalid B, C, D, geometry, and Gartley-looking noise", () => {
    expect(evaluateGartley(X, A, p("B", 3, 190, "low", 20), C, 4).ok).toBe(false);
    expect(evaluateGartley(X, A, B, p("C", 4, 210, "high", 30), 4).ok).toBe(false);
    expect(evaluateGartley(X, A, B, C, 4, p("D", 5, 50, "low", 40)).ok).toBe(false);
    expect(evaluateGartley(X, A, B, p("C", 4, 169.1, "low", 30), 4).math.geometryValid).toBe(false);
  });

  it("validates complete D only when ratios and PRZ pass", () => {
    const good = evaluateGartley(X, A, B, C, 4, D);
    const bad = evaluateGartley(X, A, B, C, 4, p("D", 5, 90, "low", 40));
    expect(good.math.checks.find((c) => c.name === "AD/XA")?.value).toBeCloseTo(0.786, 2);
    expect(bad.ok).toBe(false);
  });
});
