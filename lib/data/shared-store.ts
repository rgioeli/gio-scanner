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
  instanceId: string;
  heartbeat: number;
}

const LOCK_STALE_MS = 20_000;
const INSTANCE_ID = `${os.hostname()}:${process.pid}`;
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

const STORE_EPOCH = "2026-08-22-v2";

async function epochPath() {
  return path.join(await getDataDir(), "store-epoch");
}

export async function clearCollectorState() {
  await getDataDir();
  await Promise.allSettled([
    rm(await statePath(), { force: true }),
    rm(await snapshotPath(), { force: true }),
    rm(await lockPath(), { force: true }),
  ]);
}

/** One-shot wipe of persisted snapshots so production cannot keep serving leftover numbers after deploy. */
export async function ensureStoreEpoch() {
  if (process.env.SCANNER_RESET_STATE === "1") {
    console.warn("[Store] SCANNER_RESET_STATE=1 — clearing collector cache");
    await clearCollectorState();
  }
  const marker = await epochPath();
  let current = "";
  try {
    current = (await readFile(marker, "utf8")).trim();
  } catch {
    current = "";
  }
  if (current === STORE_EPOCH) return;
  console.warn(`[Store] Resetting collector cache for epoch ${STORE_EPOCH}`);
  await clearCollectorState();
  await writeFile(marker, STORE_EPOCH, "utf8");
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
    if (parsed?.version !== 1 || !parsed.snapshot?.instruments.length) return null;
    if (Date.now() - parsed.savedAt > 6 * 60 * 60_000) return null;
    const wild = parsed.snapshot.instruments.some((item) => {
      const mult = item.baselines["5m"].multiplier;
      return (mult != null && (mult > 20 || !Number.isFinite(mult))) || item.score.total > 100;
    });
    if (wild) return null;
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

function ownsLock(lock: LeaderLock | null) {
  return Boolean(lock && (lock.instanceId === INSTANCE_ID || lock.pid === process.pid));
}

function lockFresh(lock: LeaderLock | null, now = Date.now()) {
  return Boolean(lock && now - lock.heartbeat < LOCK_STALE_MS);
}

async function readLock(): Promise<LeaderLock | null> {
  try {
    return JSON.parse(await readFile(await lockPath(), "utf8")) as LeaderLock;
  } catch {
    return null;
  }
}

function lockPayload(now = Date.now()): LeaderLock {
  return { pid: process.pid, instanceId: INSTANCE_ID, heartbeat: now };
}

export async function acquireLeaderLock(): Promise<boolean> {
  await getDataDir();
  const now = Date.now();
  const file = await lockPath();
  const existing = await readLock();
  if (ownsLock(existing)) {
    await atomicWrite(file, JSON.stringify(lockPayload(now)));
    return true;
  }
  // Heartbeat only. Do not use pidAlive — it is wrong across containers/PID namespaces
  // and is how production workers steal the collector and reset scores.
  if (lockFresh(existing, now)) return false;
  if (existing) {
    try {
      await rm(file, { force: true });
    } catch {
      /* ignore */
    }
  }
  try {
    await writeFile(file, JSON.stringify(lockPayload(now)), { encoding: "utf8", flag: "wx" });
    return true;
  } catch {
    const raced = await readLock();
    return ownsLock(raced);
  }
}

export async function heartbeatLeaderLock() {
  const existing = await readLock();
  if (existing && !ownsLock(existing) && lockFresh(existing)) return;
  if (existing && !ownsLock(existing) && !lockFresh(existing)) {
    // Do not steal from heartbeat. Only acquireLeaderLock may take over a stale lock.
    return;
  }
  if (!ownsLock(existing) && existing) return;
  await atomicWrite(await lockPath(), JSON.stringify(lockPayload()));
}

export async function releaseLeaderLock() {
  const existing = await readLock();
  if (ownsLock(existing)) await rm(await lockPath(), { force: true });
}
