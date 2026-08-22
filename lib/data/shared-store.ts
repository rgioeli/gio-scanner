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

const LOCK_STALE_MS = 20_000;
let resolvedDir: string | undefined;

async function probeDir(dir: string) {
  await mkdir(dir, { recursive: true });
  const probe = path.join(dir, ".writable");
  await writeFile(probe, "ok", "utf8");
  return dir;
}

async function getDataDir() {
  if (resolvedDir) return resolvedDir;
  const candidates = [
    process.env.SCANNER_DATA_DIR,
    path.join(process.cwd(), ".data"),
    path.join(os.tmpdir(), "gio-scanner"),
  ].filter((value): value is string => Boolean(value));
  let lastError: unknown;
  for (const dir of candidates) {
    try {
      resolvedDir = await probeDir(dir);
      console.info(`[Store] Using durable data directory ${resolvedDir}`);
      return resolvedDir;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("No writable scanner data directory");
}

async function statePath() {
  return path.join(await getDataDir(), "collector-state.json");
}
async function snapshotPath() {
  return path.join(await getDataDir(), "snapshot.json");
}
async function lockPath() {
  return path.join(await getDataDir(), "collector.lock");
}

async function atomicWrite(filePath: string, contents: string) {
  await getDataDir();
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
  await atomicWrite(await statePath(), payload);
  await atomicWrite(await snapshotPath(), JSON.stringify(state.snapshot));
}

export async function loadCollectorState(): Promise<PersistedCollectorState | null> {
  try {
    const raw = await readFile(await statePath(), "utf8");
    const parsed = JSON.parse(raw) as PersistedCollectorState;
    if (parsed?.version !== 1 || !parsed.snapshot?.instruments?.length) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function loadSharedSnapshot(): Promise<MarketSnapshot | null> {
  try {
    const raw = await readFile(await snapshotPath(), "utf8");
    const snapshot = JSON.parse(raw) as MarketSnapshot;
    if (!snapshot?.instruments?.length) return null;
    return snapshot;
  } catch {
    const state = await loadCollectorState();
    return state?.snapshot ?? null;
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
    return JSON.parse(await readFile(await lockPath(), "utf8")) as LeaderLock;
  } catch {
    return null;
  }
}

export async function acquireLeaderLock(): Promise<boolean> {
  await getDataDir();
  const now = Date.now();
  const file = await lockPath();
  const existing = await readLock();
  if (existing?.pid === process.pid) {
    await atomicWrite(file, JSON.stringify({ pid: process.pid, heartbeat: now } satisfies LeaderLock));
    return true;
  }
  if (existing && pidAlive(existing.pid) && now - existing.heartbeat < LOCK_STALE_MS) {
    return false;
  }
  if (existing) {
    try {
      await rm(file, { force: true });
    } catch {
      /* ignore */
    }
  }
  try {
    await writeFile(file, JSON.stringify({ pid: process.pid, heartbeat: now } satisfies LeaderLock), {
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
  await atomicWrite(await lockPath(), JSON.stringify({ pid: process.pid, heartbeat: Date.now() } satisfies LeaderLock));
}

export async function releaseLeaderLock() {
  const existing = await readLock();
  if (existing?.pid === process.pid) await rm(await lockPath(), { force: true });
}
