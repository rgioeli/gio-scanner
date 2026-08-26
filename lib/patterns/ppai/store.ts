import type { Timeframe } from "@/lib/types";
import type { PpaiSetup } from "./types";

const setups = new Map<string, PpaiSetup>();
const resolved = new Map<string, Set<string>>();

export function ppaiKey(symbol: string, timeframe: Timeframe) {
  return `${symbol}:${timeframe}`;
}

export function getRuntimeSetup(symbol: string, timeframe: Timeframe) {
  return setups.get(ppaiKey(symbol, timeframe)) ?? null;
}

export function runtimeSetup(symbol: string, timeframe: Timeframe) {
  return getRuntimeSetup(symbol, timeframe);
}

export function setRuntimeSetup(setup: PpaiSetup | null) {
  if (!setup) return;
  setups.set(setup.key, setup);
}

export function clearRuntimeSetup(symbol: string, timeframe: Timeframe) {
  setups.delete(ppaiKey(symbol, timeframe));
}

export function markResolved(symbol: string, timeframe: Timeframe, fingerprint: string) {
  const key = ppaiKey(symbol, timeframe);
  const set = resolved.get(key) ?? new Set();
  set.add(fingerprint);
  resolved.set(key, set);
}

export function resolvedSet(symbol: string, timeframe: Timeframe) {
  return resolved.get(ppaiKey(symbol, timeframe)) ?? new Set<string>();
}

export function resetPpaiRuntime() {
  setups.clear();
  resolved.clear();
}
