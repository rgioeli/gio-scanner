import { BOUNCE_EXTENDED_ATR, BOUNCE_RECENCY } from "./config";
import type { BounceLifecycle, BounceRecency, BounceQuality, BounceDirection, BounceSetupType } from "./types";

export function classifyRecency(barsSince: number | null): BounceRecency | null {
  if (barsSince == null || barsSince < 0) return null;
  if (barsSince <= BOUNCE_RECENCY.now) return "NOW";
  if (barsSince <= BOUNCE_RECENCY.fresh) return "FRESH";
  if (barsSince <= BOUNCE_RECENCY.recent) return "RECENT";
  return "STALE";
}

export function lifecycleFromParts(input: {
  hasContext: boolean;
  armed: boolean;
  testing: boolean;
  confirmed: boolean;
  barsSinceTrigger: number | null;
  extended: boolean;
  invalidated: boolean;
}): BounceLifecycle {
  if (input.invalidated) return "INVALIDATED";
  if (input.confirmed) {
    const recency = classifyRecency(input.barsSinceTrigger);
    if (recency === "STALE") return "EXPIRED";
    if (input.extended) return "EXTENDED";
    if (recency === "NOW") return "CONFIRMED";
    if (recency === "FRESH" || recency === "RECENT") return "FRESH";
    return "EXPIRED";
  }
  if (input.testing) return "TESTING";
  if (input.armed) return "ARMED";
  if (input.hasContext) return "WATCHING";
  return "NONE";
}

export function isExtendedFromZone(distanceAtr: number | null): boolean {
  return distanceAtr != null && distanceAtr >= BOUNCE_EXTENDED_ATR;
}

export function promoteOnHome(input: {
  lifecycle: BounceLifecycle;
  quality: BounceQuality | null;
}): boolean {
  if (input.lifecycle !== "CONFIRMED" && input.lifecycle !== "FRESH") return false;
  return input.quality === "STRONG" || input.quality === "GOOD";
}

export function bouncePriority(input: {
  lifecycle: BounceLifecycle;
  quality: BounceQuality | null;
  barsSinceTrigger: number | null;
  counterTrend: boolean;
}): number {
  let base = 0;
  if (input.lifecycle === "CONFIRMED") base = 100;
  else if (input.lifecycle === "FRESH") base = 88;
  else if (input.lifecycle === "TESTING") base = 45;
  else if (input.lifecycle === "ARMED") base = 32;
  else if (input.lifecycle === "EXTENDED") base = 12;
  else return 0;

  if (input.quality === "STRONG") base += 12;
  else if (input.quality === "GOOD") base += 6;
  else if (input.quality === "MARGINAL") base -= 4;
  else if (input.quality === "WEAK") base -= 10;

  if (input.counterTrend) base -= 25;
  if (input.barsSinceTrigger != null) base -= input.barsSinceTrigger * 3;
  return Math.max(0, base);
}

export function compactBounceBadge(input: {
  lifecycle: BounceLifecycle;
  direction: BounceDirection | null;
  setupType: BounceSetupType | null;
  recency: BounceRecency | null;
  htfLabel: string;
  zoneLabel: string | null;
  distanceToZoneAtr: number | null;
}): string {
  const { lifecycle, direction, setupType, recency, htfLabel, zoneLabel, distanceToZoneAtr } = input;
  if (lifecycle === "NONE" || lifecycle === "WATCHING" || lifecycle === "EXPIRED" || lifecycle === "INVALIDATED") {
    return "No 1m entry";
  }
  const dir = direction === "long" ? "LONG" : direction === "short" ? "SHORT" : "";
  if (lifecycle === "ARMED") {
    const dist = distanceToZoneAtr != null ? `${distanceToZoneAtr.toFixed(2)} ATR from ${zoneLabel ?? "MA"}` : zoneLabel ?? "MA zone";
    return `${dir} ARMED · ${dist}`;
  }
  if (lifecycle === "TESTING") {
    return `TESTING ${dir} · ${zoneLabel ?? "MA zone"}`;
  }
  if (lifecycle === "EXTENDED") {
    const kind = setupType === "RECLAIM" ? "RECLAIM" : direction === "short" ? "REJECTION" : "BOUNCE";
    return `${dir} ${kind} · EXTENDED`;
  }
  const kind =
    setupType === "RECLAIM"
      ? "RECLAIM"
      : direction === "short"
        ? setupType === "REJECTION"
          ? "REJECTION"
          : "REJECTION"
        : "BOUNCE";
  const when = recency === "NOW" ? "NOW" : recency === "FRESH" ? `${Math.max(1, 0)} bar` : recency ?? "";
  // Prefer concrete bars text for FRESH
  const whenLabel = recency === "NOW" ? "NOW" : recency === "FRESH" ? "FRESH" : recency === "RECENT" ? "RECENT" : when;
  return `1m ${dir} ${kind} · ${whenLabel} · ${htfLabel}`;
}
