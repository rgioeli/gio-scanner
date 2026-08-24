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
    expect(plan.overlays.filter((o) => o.render === "full")).toHaveLength(1);
    expect(plan.overlays.find((o) => o.pattern.id === "pennant")?.render).toBe("full");
    expect(plan.overlays.find((o) => o.pattern.id === "old-g")).toBeUndefined();
  });

  it("zoomed-in recent forming pattern outranks an older flag still in a wide viewport", () => {
    const now = 1_000_000;
    const wide = stub({
      id: "wide-flag",
      type: "bull_flag",
      formation: "FORMING",
      quality: 86,
      startTime: now - 400_000,
      endTime: now - 120_000,
    });
    const tight = stub({
      id: "tight-flag",
      type: "bull_flag",
      formation: "FORMING",
      quality: 78,
      startTime: now - 40_000,
      endTime: now,
      confirmationPrice: 110,
      invalidationPrice: 108,
      patternTarget: 116,
    });
    const zoomed = planDisplay([wide, tight], "focus", null, 20, now, 110, now - 50_000);
    expect(zoomed.primary?.id).toBe("tight-flag");
    expect(zoomed.overlays.some((o) => o.pattern.id === "wide-flag")).toBe(false);
  });

  it("does not promote a confirmed setup that already hit its target", () => {
    const now = 200_000;
    const done = stub({
      id: "done",
      type: "bull_flag",
      formation: "VALIDATED",
      confirmation: "CONFIRMED",
      quality: 92,
      startTime: now - 80_000,
      endTime: now - 10_000,
      patternTarget: 100,
      invalidationPrice: 90,
    });
    const forming = stub({ id: "live", type: "bull_pennant", formation: "FORMING", quality: 70, startTime: now - 8_000, endTime: now });
    const plan = planDisplay([done, forming], "focus", null, 40, now, 121, now - 90_000);
    expect(plan.primary?.id).toBe("live");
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

  it("does not promote a wedge whose trendlines run backwards across the viewport", () => {
    const now = 100_000;
    const inverted = stub({
      id: "wide",
      type: "rising_wedge",
      formation: "FORMING",
      quality: 73,
      startTime: now - 90_000,
      endTime: now,
      pivots: [
        { time: now, price: 11.6, kind: "high", index: 80, label: "U1" },
        { time: now - 80_000, price: 11.55, kind: "high", index: 8, label: "U2" },
        { time: now, price: 11.45, kind: "low", index: 80, label: "L1" },
        { time: now - 80_000, price: 11.4, kind: "low", index: 8, label: "L2" },
      ],
    });
    const live = stub({ id: "live", type: "bull_flag", formation: "FORMING", quality: 68, startTime: now - 12_000, endTime: now });
    const plan = planDisplay([inverted, live], "focus", null, 40, now, 110, now - 90_000);
    expect(plan.primary?.id).toBe("live");
  });
});
