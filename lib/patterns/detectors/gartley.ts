import { adherenceScore, inBand, ratio } from "../fibonacci";
import { activeTolerance, patternConfig } from "../config";
import type { HarmonicCheck, HarmonicMath, Pivot } from "../types";

const G = patternConfig.gartley;

export function gartleyOrientation(x: Pivot, a: Pivot, b: Pivot, c: Pivot): "bullish" | "bearish" | null {
  const bull = x.kind === "low" && a.kind === "high" && b.kind === "low" && c.kind === "high";
  const bear = x.kind === "high" && a.kind === "low" && b.kind === "high" && c.kind === "low";
  if (bull) return "bullish";
  if (bear) return "bearish";
  return null;
}

export function chronological(pivots: Pivot[]): boolean {
  for (let i = 1; i < pivots.length; i++) {
    if (pivots[i]!.time <= pivots[i - 1]!.time) return false;
    if (pivots[i]!.index <= pivots[i - 1]!.index) return false;
  }
  return true;
}

export function gartleyGeometryOk(x: Pivot, a: Pivot, b: Pivot, c: Pivot, atr: number, d?: Pivot): boolean {
  const dir = gartleyOrientation(x, a, b, c);
  if (!dir) return false;
  if (!chronological(d ? [x, a, b, c, d] : [x, a, b, c])) return false;
  const xa = Math.abs(a.price - x.price);
  if (xa < atr * 1.1) return false;
  if (Math.abs(b.price - a.price) < atr * 0.35) return false;
  if (Math.abs(c.price - b.price) < atr * 0.25) return false;
  if (dir === "bullish") {
    if (!(x.price < b.price && b.price < a.price)) return false;
    if (!(b.price < c.price && c.price <= a.price + atr * 0.15)) return false;
    if (c.price > a.price + atr * 0.05) return false;
  } else {
    if (!(x.price > b.price && b.price > a.price)) return false;
    if (!(b.price > c.price && c.price >= a.price - atr * 0.15)) return false;
    if (c.price < a.price - atr * 0.05) return false;
  }
  if (d) {
    if (d.kind === c.kind) return false;
    if (dir === "bullish" && !(d.price < c.price && d.price < b.price + xa * 0.15)) return false;
    if (dir === "bearish" && !(d.price > c.price && d.price > b.price - xa * 0.15)) return false;
  }
  return true;
}

export function gartleyPrz(x: Pivot, a: Pivot, b: Pivot, c: Pivot) {
  const xa = a.price - x.price;
  const ab = b.price - a.price;
  const bc = c.price - b.price;
  const xa786 = a.price - xa * 0.786;
  const bcLo = c.price - (c.price > b.price ? 1 : -1) * Math.abs(bc) * 1.272;
  const bcHi = c.price - (c.price > b.price ? 1 : -1) * Math.abs(bc) * 1.618;
  const abCd = c.price - ab;
  const bcPair = [bcLo, bcHi].sort((p, q) => p - q) as [number, number];
  const cluster = [xa786, bcPair[0], bcPair[1], abCd].sort((p, q) => p - q);
  const low = Math.min(xa786, bcPair[0]);
  const high = Math.max(xa786, bcPair[1]);
  const width = Math.abs(high - low) / Math.max(Math.abs(xa), 1e-9);
  return { xa786, bcProjection: bcPair, abEqualsCd: abCd, low, high, width, mid: (low + high) / 2, cluster };
}

export function evaluateGartley(x: Pivot, a: Pivot, b: Pivot, c: Pivot, atr: number, d?: Pivot): {
  ok: boolean;
  quality: number;
  math: HarmonicMath;
  stage: number;
} {
  const tol = activeTolerance();
  const dir = gartleyOrientation(x, a, b, c);
  const geom = gartleyGeometryOk(x, a, b, c, atr, d) && dir != null;
  const abXa = ratio(b.price - a.price, a.price - x.price);
  const bcAb = ratio(c.price - b.price, b.price - a.price);
  const prz = gartleyPrz(x, a, b, c);
  const checks: HarmonicCheck[] = [
    { name: "AB/XA", value: abXa, expected: "~0.618 (0.55–0.68)", pass: inBand(abXa, G.abXa, tol), note: abXa.toFixed(3) },
    { name: "BC/AB", value: bcAb, expected: "0.382–0.886", pass: inBand(bcAb, G.bcAb!, tol), note: bcAb.toFixed(3) },
  ];
  let cdBc: number | null = null;
  let adXa: number | null = null;
  let abCd: number | null = null;
  if (d) {
    cdBc = ratio(d.price - c.price, c.price - b.price);
    adXa = ratio(d.price - a.price, a.price - x.price);
    abCd = ratio(d.price - c.price, b.price - a.price);
    const inPrz = d.price >= prz.low * (1 - tol) && d.price <= prz.high * (1 + tol);
    checks.push(
      { name: "CD/BC", value: cdBc, expected: "1.272–1.618", pass: inBand(cdBc, G.cdBc!, tol), note: cdBc.toFixed(3) },
      { name: "AD/XA", value: adXa, expected: "~0.786 (0.74–0.83)", pass: inBand(adXa, G.adXa!, tol), note: adXa.toFixed(3) },
      { name: "AB=CD", value: abCd, expected: "~1.0 (0.72–1.28)", pass: inBand(abCd, G.abCd!, tol), note: abCd.toFixed(3) },
      { name: "D in PRZ", value: d.price, expected: `${prz.low.toFixed(4)}–${prz.high.toFixed(4)}`, pass: inPrz, note: inPrz ? "inside" : "outside" },
    );
  } else {
    checks.push(
      { name: "CD/BC", value: null, expected: "1.272–1.618 (projected)", pass: true, note: "pending D" },
      { name: "AD/XA", value: null, expected: "~0.786 (projected)", pass: true, note: "pending D" },
      { name: "AB=CD", value: null, expected: "~1.0 (projected)", pass: true, note: "pending D" },
    );
  }
  const fibOk = checks.filter((c) => c.name !== "D in PRZ" && c.value != null).every((c) => c.pass) && checks.find((c) => c.name === "AB/XA")!.pass && checks.find((c) => c.name === "BC/AB")!.pass;
  const dOk = !d || checks.every((c) => c.pass);
  const przQuality = Math.max(0, Math.round(100 * (1 - Math.min(1, prz.width / 0.18))));
  const pivotQuality = Math.min(100, Math.round((Math.abs(a.price - x.price) / (atr || 1)) * 18));
  const scores = [
    adherenceScore(abXa, 0.618, G.abXa, tol),
    adherenceScore(bcAb, 0.618, G.bcAb!, tol),
    d ? adherenceScore(adXa!, 0.786, G.adXa!, tol) : 78,
    d ? adherenceScore(cdBc!, 1.445, G.cdBc!, tol) : 75,
    d ? adherenceScore(abCd!, 1, G.abCd!, tol) : 72,
    przQuality,
    geom ? 88 : 0,
  ];
  const quality = Math.round(scores.reduce((s, n) => s + n, 0) / scores.length);
  const ok = geom && fibOk && dOk && quality >= 55;
  const math: HarmonicMath = {
    family: "gartley",
    profile: patternConfig.fibProfile,
    tolerance: tol,
    geometryValid: geom,
    pivotQuality,
    przQuality,
    checks,
    prz: { xa786: prz.xa786, bcProjection: prz.bcProjection, abEqualsCd: prz.abEqualsCd, low: prz.low, high: prz.high },
  };
  const stage = d && ok ? 6 : checks.find((c) => c.name === "BC/AB")?.pass ? 4 : 3;
  return { ok, quality, math, stage };
}
