import { describe, expect, it } from "vitest";
import { clusterPatterns, displayRelevance, planDisplay } from "../lib/patterns/display";
import type { DetectedPattern } from "../lib/patterns/types";

function stub(partial: Partial<DetectedPattern> & Pick<DetectedPattern, "id" | "type" | "formation" | "quality" | "startTime" | "endTime">): DetectedPattern {
  return {
    symbol: "BTCUSDT",
    timeframe: "1h",
    category: partial.type === "gartley" || partial.type === "cypher" ? "harmonic" : "continuation",
    direction: "bullish",
    confirmation: "NONE",
    formationProgress: 70,
    pivots: [
      { time: partial.startTime, price: 100, kind: "low", index: 0, label: "X" },
      { time: partial.endTime, price: 110, kind: "high", index: 10, label: "C" },
    ],
    confirmationPrice: 110,
    breakoutPrice: null,
    invalidationPrice: 90,
    patternTarget: 120,
    patternTargetLow: null,
    patternTargetHigh: null,
    nearbyResistance: null,
    nearbySupport: null,
    przLow: 105,
    przHigh: 108,
    potentialEntryLow: null,
    potentialEntryHigh: null,
    explanation: "",
    whyDetected: [],
    whatNeedsToHappen: "",
    whatWouldInvalidate: [],
    confirmationRequirement: "",
    breakdown: [],
    geometry: { lines: [], zones: [] },
    stage: 4,
    stageCount: 6,
    detectedAt: partial.startTime,
    events: [],
    ...partial,
  };
}

describe("display relevance", () => {
  it("Focus Mode selects strongest relevant current pattern and PPAi outranks old history", () => {
    const now = 1_000_000;
    const ppai = stub({ id: "pennant", type: "bull_pennant", formation: "FORMING", quality: 84, startTime: now - 20_000, endTime: now });
    const old = stub({ id: "old-g", type: "gartley", formation: "VALIDATED", quality: 88, startTime: now - 900_000, endTime: now - 800_000, confirmation: "CONFIRMED" });
    expect(displayRelevance(ppai, now, 110)).toBeGreaterThan(displayRelevance(old, now, 110));
    const plan = planDisplay([old, ppai], "focus", null, 40, now, 110);
    expect(plan.primary?.id).toBe("pennant");
    expect(plan.overlays.find((o) => o.pattern.id === "pennant")?.render).toBe("full");
    expect(plan.overlays.find((o) => o.pattern.id === "old-g")?.render).toBe("marker");
  });

  it("History Mode displays markers and clicking expands exactly one pattern", () => {
    const now = 50_000;
    const a = stub({ id: "a", type: "gartley", formation: "VALIDATED", quality: 80, startTime: 1, endTime: 10 });
    const b = stub({ id: "b", type: "cypher", formation: "VALIDATED", quality: 77, startTime: 20, endTime: 30 });
    const history = planDisplay([a, b], "history", null, 80, now, 100);
    expect(history.overlays.every((o) => o.render === "marker")).toBe(true);
    const expanded = planDisplay([a, b], "history", "a", 80, now, 100);
    expect(expanded.overlays.filter((o) => o.render === "full")).toHaveLength(1);
    expect(expanded.overlays.find((o) => o.render === "full")?.pattern.id).toBe("a");
    expect(expanded.overlays.find((o) => o.pattern.id === "a")?.showLevels).toBe(true);
    const collapsed = planDisplay([a, b], "history", null, 80, now, 100);
    expect(collapsed.overlays.find((o) => o.pattern.id === "a")?.render).toBe("marker");
    expect(collapsed.overlays.find((o) => o.pattern.id === "a")?.showLevels).toBe(false);
  });

  it("overlapping detections cluster and a competing interpretation can be selected", () => {
    const g = stub({ id: "g", type: "gartley", formation: "FORMING", quality: 84, startTime: 10, endTime: 40 });
    const c = stub({ id: "c", type: "cypher", formation: "FORMING", quality: 79, startTime: 12, endTime: 38 });
    const w = stub({ id: "w", type: "falling_wedge", formation: "FORMING", quality: 74, startTime: 11, endTime: 39 });
    const clusters = clusterPatterns([g, c, w]);
    expect(clusters).toHaveLength(1);
    const plan = planDisplay([g, c, w], "focus", "c", 40, 40, 100);
    expect(plan.overlays[0]?.pattern.id).toBe("c");
    expect(plan.overlays[0]?.cluster.map((p) => p.id).sort()).toEqual(["c", "g", "w"]);
  });
});
