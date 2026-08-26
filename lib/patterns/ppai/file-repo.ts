import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Timeframe } from "@/lib/types";
import type { PredictionRecord, PredictionRepository, PpaiLifecycle } from "./types";

type Event =
  | { kind: "create"; record: PredictionRecord }
  | { kind: "confidence"; id: string; at: number; value: number }
  | { kind: "lifecycle"; id: string; lifecycle: PpaiLifecycle; at: number }
  | { kind: "resolve"; id: string; reason: PpaiLifecycle; at: number; metrics?: PredictionRecord["outcome"] };

async function filePath() {
  const dir = process.env.SCANNER_DATA_DIR || path.join(process.cwd(), ".data");
  await mkdir(dir, { recursive: true });
  return path.join(dir, "ppai-predictions.jsonl");
}

export class FilePredictionRepository implements PredictionRepository {
  async createPrediction(record: PredictionRecord) {
    await this.append({ kind: "create", record });
  }

  async appendConfidenceSnapshot(id: string, at: number, value: number) {
    await this.append({ kind: "confidence", id, at, value });
  }

  async appendLifecycleTransition(id: string, lifecycle: PpaiLifecycle, at: number) {
    await this.append({ kind: "lifecycle", id, lifecycle, at });
  }

  async resolvePrediction(id: string, reason: PpaiLifecycle, at: number, metrics?: PredictionRecord["outcome"]) {
    await this.append({ kind: "resolve", id, reason, at, metrics });
  }

  async isResolvedFingerprint(symbol: string, timeframe: Timeframe, fingerprint: string) {
    const rows = await this.list(symbol, timeframe);
    return rows.some((r) => r.fingerprint === fingerprint && r.resolved);
  }

  async list(symbol?: string, timeframe?: Timeframe) {
    const map = new Map<string, PredictionRecord>();
    try {
      const raw = await readFile(await filePath(), "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as Event;
        if (event.kind === "create") map.set(event.record.id, event.record);
        else if (event.kind === "confidence") {
          const row = map.get(event.id);
          if (row) row.confidenceHistory.push({ at: event.at, value: event.value });
        } else if (event.kind === "lifecycle") {
          const row = map.get(event.id);
          if (row) row.lifecycle = event.lifecycle;
        } else if (event.kind === "resolve") {
          const row = map.get(event.id);
          if (!row) continue;
          row.resolved = true;
          row.resolveReason = event.reason;
          row.lifecycle = event.reason;
          row.outcome = event.metrics ?? { mfe: null, mae: null, resolvedAt: event.at };
        }
      }
    } catch {
      return [];
    }
    return [...map.values()].filter((r) => (!symbol || r.symbol === symbol) && (!timeframe || r.timeframe === timeframe));
  }

  private async append(event: Event) {
    await appendFile(await filePath(), `${JSON.stringify(event)}\n`, "utf8");
  }
}
