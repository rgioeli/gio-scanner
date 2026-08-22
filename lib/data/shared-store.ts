import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Candle, MarketSnapshot } from "@/lib/types";

export interface PersistedCollectorState {
  version: 1;
  savedAt: number;
  bases: string[];
  previousRanks: [string, number][];
  candles: [string, Candle[]][];
  prices: [string, number][];
  funding: [string, number][];
  openInterestUsd: [string, number][];
  openInterestChange: [string, number | null][];
  change24h: [string, number][];
  liquidation: [string, number][];
  liquidationObserved: string[];
  noKlines: string[];
  snapshot: MarketSnapshot;
}

export interface LeaderLock {
  pid: number;
  heartbeat: number;
}

const DATA_DIR = process.env.SCANNER_DATA_DIR ?? path.join(os.tmpdir(), "gio-scanner");
const STATE_PATH = path.join(DATA_DIR, "collector-state.json");
const SNAPSHOT_PATH = path.join(DATA_DIR, "snapshot.json");
const LOCK_PATH = path.join(DATA_DIR, "collector.lock");
const LOCK_STALE_MS = 20_000;

async function ensureDir() {
  await mkdir(DATA_DIR, { recursive: true });
}

async function atomicWrite(filePath: string, contents: string) {
  await ensureDir();
  const tmp = `${filePath}.${process.pid}.tmp`;
  await writeFile(tmp, contents, "utf8");
  try {
    await rename(tmp, filePath);
  } catch {
    await rm(filePath, { force: true });
    await rename(tmp, filePath);
  }
}

export async function saveCollectorState(state: PersistedCollectorState) {
  const payload = JSON.stringify(state);
  await atomicWrite(STATE_PATH, payload);
  await atomicWrite(SNAPSHOT_PATH, JSON.stringify(state.snapshot));
}

export async function loadCollectorState(): Promise<PersistedCollectorState | null> {
  try {
    const raw = await readFile(STATE_PATH, "utf8");
    const parsed = JSON.parse(raw) as PersistedCollectorState;
    if (parsed?.version !== 1 || !parsed.snapshot?.instruments?.length) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function loadSharedSnapshot(): Promise<MarketSnapshot | null> {
  try {
    const raw = await readFile(SNAPSHOT_PATH, "utf8");
    const snapshot = JSON.parse(raw) as MarketSnapshot;
    if (!snapshot?.instruments?.length) return null;
    return snapshot;
  } catch {
    try {
      const state = await loadCollectorState();
      return state?.snapshot ?? null;
    } catch {
      return null;
    }
  }
}

function pidAlive(pid: number) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readLock(): Promise<LeaderLock | null> {
  try {
    return JSON.parse(await readFile(LOCK_PATH, "utf8")) as LeaderLock;
  } catch {
    return null;
  }
}

export async function acquireLeaderLock(): Promise<boolean> {
  await ensureDir();
  const now = Date.now();
  const existing = await readLock();
  if (existing?.pid === process.pid) {
    await atomicWrite(LOCK_PATH, JSON.stringify({ pid: process.pid, heartbeat: now } satisfies LeaderLock));
    return true;
  }
  if (existing && pidAlive(existing.pid) && now - existing.heartbeat < LOCK_STALE_MS) {
    return false;
  }
  if (existing) {
    try {
      await rm(LOCK_PATH, { force: true });
    } catch {
      /* ignore */
    }
  }
  try {
    await writeFile(LOCK_PATH, JSON.stringify({ pid: process.pid, heartbeat: now } satisfies LeaderLock), {
      encoding: "utf8",
      flag: "wx",
    });
    return true;
  } catch {
    const raced = await readLock();
    return Boolean(raced && raced.pid === process.pid);
  }
}

export async function heartbeatLeaderLock() {
  const existing = await readLock();
  if (existing && existing.pid !== process.pid && pidAlive(existing.pid) && Date.now() - existing.heartbeat < LOCK_STALE_MS) {
    return;
  }
  await atomicWrite(LOCK_PATH, JSON.stringify({ pid: process.pid, heartbeat: Date.now() } satisfies LeaderLock));
}

export async function releaseLeaderLock() {
  const existing = await readLock();
  if (existing?.pid === process.pid) await rm(LOCK_PATH, { force: true });
}

export const sharedStorePaths = { DATA_DIR, STATE_PATH, SNAPSHOT_PATH, LOCK_PATH };
