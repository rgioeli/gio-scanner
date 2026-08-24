import { patternConfig } from "./config";
import { isPpaiFormation } from "./lifecycle";
import { isTradeable, tradeScore } from "./trade";
import type { DetectedPattern } from "./types";

export type DisplayMode = "focus" | "history";
export type OverlayRender = "full" | "simple" | "marker";

export interface OverlayItem {
  pattern: DetectedPattern;
  render: OverlayRender;
  showLevels: boolean;
  cluster: DetectedPattern[];
}

export interface DisplayPlan {
  overlays: OverlayItem[];
  primary: DetectedPattern | null;
  clusters: DetectedPattern[][];
}

export function timeOverlap(a: DetectedPattern, b: DetectedPattern): number {
  const lo = Math.max(a.startTime, b.startTime);
  const hi = Math.min(a.endTime, b.endTime);
  if (hi <= lo) return 0;
  const span = Math.min(a.endTime - a.startTime, b.endTime - b.startTime) || 1;
  return (hi - lo) / span;
}

export function priceOverlap(a: DetectedPattern, b: DetectedPattern): number {
  const aLo = Math.min(...a.pivots.map((p) => p.price));
  const aHi = Math.max(...a.pivots.map((p) => p.price));
  const bLo = Math.min(...b.pivots.map((p) => p.price));
  const bHi = Math.max(...b.pivots.map((p) => p.price));
  const lo = Math.max(aLo, bLo);
  const hi = Math.min(aHi, bHi);
  if (hi <= lo) return 0;
  return (hi - lo) / (Math.min(aHi - aLo, bHi - bLo) || 1);
}

export function sharedPivots(a: DetectedPattern, b: DetectedPattern): number {
  const times = new Set(a.pivots.map((p) => p.time));
  return b.pivots.filter((p) => times.has(p.time)).length;
}

export function clusterPatterns(items: DetectedPattern[]): DetectedPattern[][] {
  const clusters: DetectedPattern[][] = [];
  const used = new Set<string>();
  for (const item of items) {
    if (used.has(item.id)) continue;
    const group = [item];
    used.add(item.id);
    for (const other of items) {
      if (used.has(other.id)) continue;
      const same =
        (timeOverlap(item, other) >= patternConfig.clusterTimeOverlap && priceOverlap(item, other) >= patternConfig.clusterPriceOverlap) ||
        sharedPivots(item, other) >= 2;
      if (!same) continue;
      group.push(other);
      used.add(other.id);
    }
    group.sort((a, b) => (b.displayRelevance ?? b.quality) - (a.displayRelevance ?? a.quality));
    clusters.push(group);
  }
  return clusters;
}

export function displayRelevance(pattern: DetectedPattern, viewportEnd: number, lastPrice: number, viewFrom = 0): number {
  const traded = tradeScore(pattern, lastPrice, viewFrom, viewportEnd);
  if (traded > -500) return Math.round(traded);
  const latest = pattern.pivots.filter((p) => p.label !== "D" || pattern.formation === "VALIDATED").at(-1);
  const recencyBars = latest ? Math.max(0, (viewportEnd - latest.time) / 60_000) : 200;
  const recency = Math.max(0, 48 - recencyBars * 0.28);
  const state =
    pattern.formation === "NEAR_COMPLETION" ? 52 :
    pattern.formation === "FORMING" ? 46 :
    pattern.formation === "CANDIDATE" ? 40 :
    pattern.confirmation === "AWAITING_CONFIRMATION" ? 34 :
    pattern.confirmation === "APPROACHING" ? 30 :
    pattern.confirmation === "CONFIRMED" ? 10 :
    pattern.formation === "VALIDATED" ? 8 : 0;
  const quality = pattern.quality * 0.22;
  const px = lastPrice ? Math.max(0, 14 - (Math.abs((pattern.przLow ?? pattern.confirmationPrice ?? lastPrice) - lastPrice) / lastPrice) * 400) : 0;
  const stale = !isPpaiFormation(pattern.formation) && recencyBars > 80 ? -22 : 0;
  const coming = isPpaiFormation(pattern.formation) ? 16 : 0;
  return Math.round(recency + state + quality + px + stale + coming);
}

export function planDisplay(
  patterns: DetectedPattern[],
  mode: DisplayMode,
  selectedId: string | null,
  visibleBars: number,
  viewportEnd: number,
  lastPrice: number,
  viewFrom = 0,
): DisplayPlan {
  void visibleBars;
  const tradeable = patterns.filter((p) => isTradeable(p, lastPrice, viewFrom, viewportEnd) || p.id === selectedId);
  const scored = (mode === "focus" ? tradeable : patterns).map((p) => ({
    ...p,
    displayRelevance: displayRelevance(p, viewportEnd, lastPrice, viewFrom),
  }));
  const clusters = clusterPatterns(scored);
  clusters.sort((a, b) => (b[0]!.displayRelevance ?? 0) - (a[0]!.displayRelevance ?? 0));
  const overlays: OverlayItem[] = [];
  const selected = scored.find((p) => p.id === selectedId) ?? null;
  const selectedCluster = clusters.find((c) => c.some((p) => p.id === selectedId)) ?? null;

  if (mode === "focus") {
    const top = clusters[0];
    const focus = selected ?? top?.[0] ?? null;
    const focusCluster = selectedCluster ?? top ?? [];
    if (focus) {
      overlays.push({
        pattern: focus,
        render: "full",
        showLevels: true,
        cluster: focusCluster.length ? focusCluster : [focus],
      });
    }
    for (const group of clusters) {
      const head = group[0]!;
      if (overlays.some((o) => o.pattern.id === head.id)) continue;
      if (head.formation === "VALIDATED" || !isPpaiFormation(head.formation)) {
        overlays.push({ pattern: head, render: "marker", showLevels: false, cluster: group });
      }
    }
  } else {
    for (const group of clusters) {
      overlays.push({ pattern: group[0]!, render: "marker", showLevels: false, cluster: group });
    }
  }

  if (selected) {
    const cluster = selectedCluster ?? [selected];
    const idx = overlays.findIndex((o) => o.pattern.id === selected.id || o.cluster.some((p) => p.id === selected.id));
    const expanded: OverlayItem = { pattern: selected, render: "full", showLevels: true, cluster };
    if (idx >= 0) overlays[idx] = expanded;
    else overlays.push(expanded);
  }

  return { overlays, primary: overlays.find((o) => o.render === "full")?.pattern ?? clusters[0]?.[0] ?? null, clusters };
}
