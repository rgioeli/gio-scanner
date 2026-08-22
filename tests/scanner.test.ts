import { describe, expect, it } from "vitest";
import { classifyCondition, explainMarket, rankMarkets, volumeBaseline } from "../lib/scanner";

const derivative = (overrides = {}) => ({ openInterestUsd: 1_000_000, openInterestChange: 2, fundingRate: 0.01, liquidationsUsd: null, liquidationStatus: "ready" as const, ...overrides });
describe("scanner rules", () => {
  it("uses a safe, comparable volume baseline", () => { const result = volumeBaseline("5m", 500, [100, 100, 120, 100, 100]); expect(result.normalVolume).toBe(100); expect(result.multiplier).toBe(5); expect(volumeBaseline("5m", 5, []).multiplier).toBeNull(); });
  it("drops impossible volume spikes instead of publishing them", () => {
    expect(volumeBaseline("5m", 1_000_000, [1, 1, 1, 1]).multiplier).toBeNull();
  });
  it("flags liquidation activity before other conditions", () => expect(classifyCondition(4, 5, derivative({ liquidationsUsd: 500_000 }))).toBe("LIQUIDATION EVENT"));
  it("labels rising price, volume, and OI cautiously", () => expect(explainMarket(2.8, 4.7, derivative()).toLowerCase()).toContain("may suggest"));
  it("records rank jumps", () => { const markets = [{ symbol: "A", score: { total: 9 }, updatedAt: 0 }, { symbol: "B", score: { total: 10 }, updatedAt: 0 }] as never[]; const ranked = rankMarkets(markets, new Map([["A", 1], ["B", 9]])); expect(ranked[0].rankEvent?.enteredTopFive).toBe(true); });
});
