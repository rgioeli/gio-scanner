import type { Candle } from "@/lib/types";
import { fitBoundary, slopePerBar } from "./boundaries";
import { patternConfig } from "./config";
import type {
  GeometryAnchor,
  GeometryLevel,
  GeometryLine,
  GeometryPoint,
  PatternGeometry,
  Pivot,
} from "./types";

export function logicalTimestamp(closed: Candle[], index: number): number {
  if (!closed.length) return 0;
  const last = closed.length - 1;
  if (index >= 0 && index <= last) return closed[index]!.time;
  const barMs = Math.max(1, (closed[last]!.time - closed[0]!.time) / Math.max(last, 1));
  if (index < 0) return closed[0]!.time + index * barMs;
  return closed[last]!.time + (index - last) * barMs;
}

export function marketPivot(time: number, price: number, kind: Pivot["kind"], index: number, label: string, source: Pivot["source"] = kind === "high" ? "HIGH" : "LOW"): Pivot {
  return { time, price, kind, index, label, source };
}

export function anchorFromPivot(pivot: Pivot, role: string): GeometryAnchor {
  return {
    id: role,
    candleIndex: pivot.index,
    timestamp: pivot.time,
    exactPrice: pivot.price,
    source: pivot.source ?? (pivot.kind === "high" ? "HIGH" : "LOW"),
    role,
  };
}

export function channelPolygon(
  fromIndex: number,
  toIndex: number,
  upperAt: (i: number) => number,
  lowerAt: (i: number) => number,
  timeAt: (i: number) => number,
): GeometryPoint[] {
  if (!Number.isFinite(fromIndex) || !Number.isFinite(toIndex) || toIndex < fromIndex) return [];
  const up: GeometryPoint[] = [];
  const down: GeometryPoint[] = [];
  for (let i = fromIndex; i <= toIndex; i++) {
    up.push({ candleIndex: i, timestamp: timeAt(i), price: upperAt(i) });
  }
  for (let i = toIndex; i >= fromIndex; i--) {
    down.push({ candleIndex: i, timestamp: timeAt(i), price: lowerAt(i) });
  }
  return [...up, ...down];
}

export function distinctPivots(pivots: Pivot[], minSeparationBars: number): Pivot[] {
  const sorted = [...pivots].sort((a, b) => a.index - b.index || a.price - b.price);
  const out: Pivot[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (!last) {
      out.push(p);
      continue;
    }
    if (p.kind === last.kind && p.index - last.index < minSeparationBars) {
      const better = p.kind === "high" ? p.price > last.price : p.price < last.price;
      if (better) out[out.length - 1] = p;
      continue;
    }
    if (p.index === last.index) continue;
    out.push(p);
  }
  return out;
}

export function dedupeAnchors(anchors: GeometryAnchor[], minSeparationBars: number): GeometryAnchor[] {
  const family = (role: string) => {
    if (role.startsWith("UPPER") || role === "U" || /^U\d/.test(role)) return "UPPER";
    if (role.startsWith("LOWER") || role === "L" || /^L\d/.test(role)) return "LOWER";
    if (role.includes("IMPULSE")) return role;
    return role;
  };
  const sorted = [...anchors].sort((a, b) => a.candleIndex - b.candleIndex);
  const out: GeometryAnchor[] = [];
  for (const a of sorted) {
    const lastSame = [...out].reverse().find((p) => family(p.role) === family(a.role));
    if (lastSame && a.candleIndex - lastSame.candleIndex < minSeparationBars) continue;
    if (out.some((p) => p.candleIndex === a.candleIndex && family(p.role) === family(a.role))) continue;
    out.push(a);
  }
  return out;
}

export function channelContainment(
  closed: Candle[],
  fromIndex: number,
  toIndex: number,
  upperAt: (i: number) => number,
  lowerAt: (i: number) => number,
  vol: number,
): { ratio: number; violations: number } {
  let inside = 0;
  let n = 0;
  let violations = 0;
  const closeTol = vol * 0.22;
  for (let i = fromIndex; i <= toIndex; i++) {
    const bar = closed[i];
    if (!bar) continue;
    n += 1;
    const u = upperAt(i);
    const l = lowerAt(i);
    if (bar.close <= u + closeTol && bar.close >= l - closeTol) inside += 1;
    else violations += 1;
  }
  return { ratio: n ? inside / n : 1, violations };
}

export function earliestHonestStart(
  closed: Candle[],
  correctionStart: number,
  latest: number,
  firstAnchor: number,
  upperAt: (i: number) => number,
  lowerAt: (i: number) => number,
  vol: number,
  minRatio = 0.88,
  maxViolations = 2,
): number {
  let start = correctionStart;
  while (start < firstAnchor) {
    const { ratio, violations } = channelContainment(closed, start, latest, upperAt, lowerAt, vol);
    if (ratio >= minRatio && violations <= maxViolations) return start;
    start += 1;
  }
  return Math.min(firstAnchor, latest);
}

export function railThrough(
  a: Pivot,
  b: Pivot,
): { a: Pivot; b: Pivot; slope: number; at: (i: number) => number } {
  const slope = slopePerBar(a, b);
  return { a, b, slope, at: (i: number) => a.price + slope * (i - a.index) };
}

/** Origin (impulse extreme) to the next most-extreme valid later pivot, then a straight rail. */
export function continuationRail(
  origin: Pivot,
  later: Pivot[],
  minSeparationBars: number,
  direction: "down" | "up",
  priceTolerance = 0,
): { a: Pivot; b: Pivot; slope: number; at: (i: number) => number } | null {
  const cands = later.filter((p) => p.index - origin.index >= minSeparationBars && p.index !== origin.index);
  const validStrict =
    direction === "down"
      ? cands.filter((p) => p.price <= origin.price + 1e-9)
      : cands.filter((p) => p.price >= origin.price - 1e-9);
  const valid = validStrict.length
    ? validStrict
    : direction === "down"
      ? cands.filter((p) => p.price <= origin.price + priceTolerance)
      : cands.filter((p) => p.price >= origin.price - priceTolerance);
  if (!valid.length) return null;
  const b =
    direction === "down"
      ? valid.reduce((best, p) => (p.price > best.price || (p.price === best.price && p.index < best.index) ? p : best))
      : valid.reduce((best, p) => (p.price < best.price || (p.price === best.price && p.index < best.index) ? p : best));
  return railThrough(origin, b);
}

/** Highest-low or lowest-high origin, then the latest later pivot that keeps the rail descending/ascending. */
export function trailingRail(
  pivots: Pivot[],
  minSeparationBars: number,
  originPick: "highest" | "lowest",
  direction: "down" | "up",
): { a: Pivot; b: Pivot; slope: number; at: (i: number) => number } | null {
  if (pivots.length < 2) return null;
  const ranked = [...pivots].sort((a, b) => {
    if (originPick === "highest") return b.price - a.price || a.index - b.index;
    return a.price - b.price || a.index - b.index;
  });
  for (const origin of ranked) {
    const later = pivots.filter((p) => p.index - origin.index >= minSeparationBars);
    const valid =
      direction === "down" ? later.filter((p) => p.price <= origin.price + 1e-9) : later.filter((p) => p.price >= origin.price - 1e-9);
    if (!valid.length) continue;
    const b = valid.reduce((best, p) => (p.index > best.index || (p.index === best.index && (direction === "down" ? p.price < best.price : p.price > best.price)) ? p : best));
    return railThrough(origin, b);
  }
  const sorted = [...pivots].sort((a, b) => a.index - b.index);
  const a = sorted[0]!;
  const b = sorted[sorted.length - 1]!;
  if (b.index - a.index < minSeparationBars) return null;
  if (direction === "down" && b.price <= a.price + 1e-9) return railThrough(a, b);
  if (direction === "up" && b.price >= a.price - 1e-9) return railThrough(a, b);
  return null;
}

export function ownedBoundary(pivots: Pivot[], vol: number): { a: Pivot; b: Pivot; slope: number; at: (i: number) => number } | null {
  const sorted = [...pivots].sort((a, b) => a.index - b.index);
  if (sorted.length < 2) return null;
  const fitted = sorted.length >= 3 ? fitBoundary(sorted, vol, 0.35) : null;
  const a = fitted?.a ?? sorted[0]!;
  const b = fitted?.b ?? sorted[sorted.length - 1]!;
  const slope = slopePerBar(a, b);
  return { a, b, slope, at: (i: number) => a.price + slope * (i - a.index) };
}

/** Flag channel: higher-high → lowest-high, highest-low → lowest-low, then chronological left→right. */
export function extremeBoundaryPair(
  pivots: Pivot[],
  minSeparationBars: number,
  exclude: number[] = [],
): { a: Pivot; b: Pivot; slope: number; at: (i: number) => number } | null {
  const skip = new Set(exclude);
  const usable = pivots.filter((p) => !skip.has(p.index));
  if (usable.length < 2) return null;
  let high = usable[0]!;
  let low = usable[0]!;
  for (const p of usable) {
    if (p.price > high.price || (p.price === high.price && p.index < high.index)) high = p;
    if (p.price < low.price || (p.price === low.price && p.index > low.index)) low = p;
  }
  if (high.index === low.index || Math.abs(high.index - low.index) < minSeparationBars) {
    const rest = usable.filter((p) => p.index !== high.index);
    if (!rest.length) return null;
    low = rest.reduce((best, p) => (p.price < best.price || (p.price === best.price && p.index > best.index) ? p : best), rest[0]!);
    if (high.index === low.index || Math.abs(high.index - low.index) < minSeparationBars) return null;
  }
  const a = high.index <= low.index ? high : low;
  const b = high.index <= low.index ? low : high;
  const slope = slopePerBar(a, b);
  return { a, b, slope, at: (i: number) => a.price + slope * (i - a.index) };
}

export function finiteLevel(
  role: GeometryLevel["role"],
  price: number,
  method: string,
  startIndex: number,
  endIndex: number,
  timeAt: (i: number) => number,
): GeometryLevel {
  return {
    role,
    price,
    method,
    startIndex,
    endIndex,
    startTime: timeAt(startIndex),
    endTime: timeAt(endIndex),
  };
}

export function levelLine(level: GeometryLevel, kind: Pivot["kind"], tone: GeometryLine["tone"], tag: string): GeometryLine {
  return {
    from: marketPivot(level.startTime, level.price, kind, level.startIndex, level.role.toUpperCase()),
    to: marketPivot(level.endTime, level.price, kind, level.endIndex, level.role.toUpperCase()),
    style: "dashed",
    role: level.role,
    tone,
    tag,
  };
}

export function slopedSpan(
  fromIndex: number,
  toIndex: number,
  at: (i: number) => number,
  timeAt: (i: number) => number,
  kind: Pivot["kind"],
  opts: {
    style: GeometryLine["style"];
    role: GeometryLine["role"];
    tone: GeometryLine["tone"];
    tag?: string;
    fromLabel?: string;
    toLabel?: string;
    slopePricePerBar?: number;
    slopeAtrPerBar?: number;
  },
): GeometryLine {
  const from = fromIndex <= toIndex ? fromIndex : toIndex;
  const to = fromIndex <= toIndex ? toIndex : fromIndex;
  return {
    from: { ...marketPivot(timeAt(from), at(from), kind, from, opts.fromLabel ?? (kind === "high" ? "U" : "L")), label: opts.fromLabel },
    to: { ...marketPivot(timeAt(to), at(to), kind, to, opts.toLabel ?? (kind === "high" ? "U" : "L")), label: opts.toLabel },
    style: opts.style,
    role: opts.role,
    tone: opts.tone,
    tag: opts.tag,
    slopePricePerBar: opts.slopePricePerBar,
    slopeAtrPerBar: opts.slopeAtrPerBar,
  };
}

export function slopingLevelLine(
  fromIndex: number,
  toIndex: number,
  at: (i: number) => number,
  timeAt: (i: number) => number,
  kind: Pivot["kind"],
  role: GeometryLine["role"],
  tone: GeometryLine["tone"],
  tag: string,
): GeometryLine {
  return {
    from: marketPivot(timeAt(fromIndex), at(fromIndex), kind, fromIndex, role),
    to: marketPivot(timeAt(toIndex), at(toIndex), kind, toIndex, role),
    style: "dashed",
    role,
    tone,
    tag,
  };
}

export function emptyGeometry(): PatternGeometry {
  return {
    drawingComplete: false,
    anchors: [],
    lines: [],
    actualLines: [],
    projectedLines: [],
    actualFillPolygon: [],
    projectedFillPolygon: [],
    zones: [],
  };
}

function withSpan(line: GeometryLine): GeometryLine {
  return {
    ...line,
    startIndex: line.startIndex ?? Math.min(line.from.index, line.to.index),
    endIndex: line.endIndex ?? Math.max(line.from.index, line.to.index),
  };
}

export function sealGeometry(partial: Partial<PatternGeometry> & Pick<PatternGeometry, "lines">): PatternGeometry {
  const lines = partial.lines.map(withSpan);
  const actualLines = (partial.actualLines ?? lines.filter((l) => l.role !== "projection")).map(withSpan);
  const projectedLines = (partial.projectedLines ?? lines.filter((l) => l.role === "projection")).map(withSpan);
  return {
    drawingComplete: partial.drawingComplete ?? Boolean(lines.length),
    patternId: partial.patternId,
    patternType: partial.patternType,
    symbol: partial.symbol,
    timeframe: partial.timeframe,
    patternStartIndex: partial.patternStartIndex,
    latestObservedIndex: partial.latestObservedIndex,
    projectionEndIndex: partial.projectionEndIndex,
    apexIndex: partial.apexIndex,
    apexTime: partial.apexTime,
    apexPrice: partial.apexPrice,
    correctionStartIndex: partial.correctionStartIndex,
    actualGeometryStartIndex: partial.actualGeometryStartIndex,
    actualGeometryEndIndex: partial.actualGeometryEndIndex,
    projectionStartIndex: partial.projectionStartIndex,
    impulseStartIndex: partial.impulseStartIndex,
    impulseEndIndex: partial.impulseEndIndex,
    geometryReadiness: partial.geometryReadiness,
    containmentRatio: partial.containmentRatio,
    boundaryViolationCount: partial.boundaryViolationCount,
    anchors: dedupeAnchors(partial.anchors ?? [], patternConfig.minAnchorSeparationBars),
    lines,
    actualLines,
    projectedLines,
    actualFillPolygon: partial.actualFillPolygon ?? [],
    projectedFillPolygon: partial.projectedFillPolygon ?? [],
    zones: partial.zones ?? [],
    captions: partial.captions,
    confirmationGeometry: partial.confirmationGeometry,
    invalidationGeometry: partial.invalidationGeometry,
    targetGeometry: partial.targetGeometry,
  };
}

export function interpolateLineAt(line: GeometryLine, index: number): Pivot {
  const span = line.to.index - line.from.index;
  const t = span === 0 ? 0 : (index - line.from.index) / span;
  return {
    time: line.from.time + t * (line.to.time - line.from.time),
    price: line.from.price + t * (line.to.price - line.from.price),
    kind: t < 0.5 ? line.from.kind : line.to.kind,
    index,
    label: t < 0.5 ? line.from.label : line.to.label,
    source: line.from.source,
  };
}

export function clipGeometryLine(line: GeometryLine, startIndex: number, endIndex: number): GeometryLine | null {
  if (!Number.isFinite(startIndex) || !Number.isFinite(endIndex) || endIndex < startIndex) return null;
  const a = line.from.index;
  const b = line.to.index;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (hi < startIndex || lo > endIndex) return null;
  const fromIndex = Math.max(lo, startIndex);
  const toIndex = Math.min(hi, endIndex);
  if (toIndex < fromIndex) return null;
  const from = interpolateLineAt(line, a <= b ? fromIndex : toIndex);
  const to = interpolateLineAt(line, a <= b ? toIndex : fromIndex);
  return { ...line, from, to };
}

export function clipPolygon(points: GeometryPoint[], startIndex: number, endIndex: number): GeometryPoint[] {
  return points.filter((p) => p.candleIndex >= startIndex && p.candleIndex <= endIndex);
}
