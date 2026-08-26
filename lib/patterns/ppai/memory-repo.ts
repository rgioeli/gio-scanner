import type { Timeframe } from "@/lib/types";
import type { PredictionRecord, PredictionRepository, PpaiLifecycle } from "./types";

export class MemoryPredictionRepository implements PredictionRepository {
  records: PredictionRecord[] = [];

  async createPrediction(record: PredictionRecord) {
    this.records.push({ ...record, confidenceHistory: [...record.confidenceHistory] });
  }

  async appendConfidenceSnapshot(id: string, at: number, value: number) {
    const row = this.records.find((r) => r.id === id);
    if (row) row.confidenceHistory.push({ at, value });
  }

  async appendLifecycleTransition(id: string, lifecycle: PpaiLifecycle) {
    const row = this.records.find((r) => r.id === id);
    if (row) row.lifecycle = lifecycle;
  }

  async resolvePrediction(id: string, reason: PpaiLifecycle, at: number, metrics?: PredictionRecord["outcome"]) {
    const row = this.records.find((r) => r.id === id);
    if (!row) return;
    row.resolved = true;
    row.resolveReason = reason;
    row.lifecycle = reason;
    row.outcome = metrics ?? { mfe: null, mae: null, resolvedAt: at };
  }

  async isResolvedFingerprint(symbol: string, timeframe: Timeframe, fingerprint: string) {
    return this.records.some((r) => r.symbol === symbol && r.timeframe === timeframe && r.fingerprint === fingerprint && r.resolved);
  }

  async list(symbol?: string, timeframe?: Timeframe) {
    return this.records.filter((r) => (!symbol || r.symbol === symbol) && (!timeframe || r.timeframe === timeframe));
  }
}
