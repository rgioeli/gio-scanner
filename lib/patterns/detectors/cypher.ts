import { adherenceScore, inBand, ratio } from "../fibonacci";
import { activeTolerance, patternConfig } from "../config";
import type { HarmonicCheck, HarmonicMath, Pivot } from "../types";
import { chronological } from "./gartley";

const C = patternConfig.cypher;

export function cypherOrientation(x: Pivot, a: Pivot, b: Pivot, c: Pivot): "bullish" | "bearish" | null {
  const bull = x.kind === "low" && a.kind === "high" && b.kind === "low" && c.kind === "high";
  const bear = x.kind === "high" && a.kind === "low" && b.kind === "high" && c.kind === "low";
  if (bull) return "bullish";
  if (bear) return "bearish";
  return null;
}

export function cypherGeometryOk(x: Pivot, a: Pivot, b: Pivot, c: Pivot, atr: number, d?: Pivot): boolean {
  const dir = cypherOrientation(x, a, b, c);
  if (!dir) return false;
  if (!chronological(d ? [x, a, b, c, d] : [x, a, b, c])) return false;
  const xa = Math.abs(a.price - x.price);
  if (xa < atr * 1.1) return false;
  if (dir === "bullish") {
    if (!(b.price < a.price && b.price > x.price - atr * 0.2)) return false;
    if (!(c.price > a.price + atr * 0.05)) return false;
  } else {
    if (!(b.price > a.price && b.price < x.price + atr * 0.2)) return false;
    if (!(c.price < a.price - atr * 0.05)) return false;
  }
  if (d) {
    if (d.kind === c.kind) return false;
    if (dir === "bullish" && d.price >= c.price) return false;
    if (dir === "bearish" && d.price <= c.price) return false;
  }
  return true;
}

export function cypherPrz(x: Pivot, c: Pivot) {
  const xc = c.price - x.price;
  const d = c.price - xc * 0.786;
  const pad = Math.abs(d) * 0.003 + Math.abs(xc) * 0.004;
  return { xc786: d, low: d - pad, high: d + pad };
}

export function evaluateCypher(x: Pivot, a: Pivot, b: Pivot, c: Pivot, atr: number, d?: Pivot): {
  ok: boolean;
  quality: number;
  math: HarmonicMath;
  stage: number;
} {
  const tol = activeTolerance();
  const geom = cypherGeometryOk(x, a, b, c, atr, d);
  const abXa = ratio(b.price - a.price, a.price - x.price);
  const cXa = ratio(c.price - x.price, a.price - x.price);
  const prz = cypherPrz(x, c);
  const checks: HarmonicCheck[] = [
    { name: "AB/XA", value: abXa, expected: "0.382–0.618", pass: inBand(abXa, C.abXa, tol), note: abXa.toFixed(3) },
    { name: "C/XA", value: cXa, expected: "1.130–1.414 (C beyond A)", pass: inBand(cXa, C.bcXa!, tol) && geom, note: cXa.toFixed(3) },
  ];
  if (d) {
    const dXc = ratio(d.price - c.price, c.price - x.price);
    const inPrz = d.price >= prz.low && d.price <= prz.high;
    checks.push(
      { name: "D/XC", value: dXc, expected: "~0.786 (0.75–0.82)", pass: inBand(dXc, C.cdXc!, tol), note: dXc.toFixed(3) },
      { name: "D in PRZ", value: d.price, expected: `${prz.low.toFixed(4)}–${prz.high.toFixed(4)}`, pass: inPrz, note: inPrz ? "inside" : "outside" },
    );
  } else {
    checks.push({ name: "D/XC", value: null, expected: "~0.786 (projected)", pass: true, note: "pending D" });
  }
  const fibOk = checks.filter((row) => row.value != null).every((row) => row.pass) && checks[0]!.pass && checks[1]!.pass;
  const dOk = !d || checks.every((row) => row.pass);
  const przQuality = 82;
  const pivotQuality = Math.min(100, Math.round((Math.abs(a.price - x.price) / (atr || 1)) * 18));
  const scores = [
    adherenceScore(abXa, 0.5, C.abXa, tol),
    adherenceScore(cXa, 1.272, C.bcXa!, tol),
    d ? adherenceScore(ratio(d.price - c.price, c.price - x.price), 0.786, C.cdXc!, tol) : 78,
    geom ? 90 : 0,
  ];
  const quality = Math.round(scores.reduce((s, n) => s + n, 0) / scores.length);
  const ok = geom && fibOk && dOk && quality >= 55;
  const math: HarmonicMath = {
    family: "cypher",
    profile: patternConfig.fibProfile,
    tolerance: tol,
    geometryValid: geom,
    pivotQuality,
    przQuality,
    checks,
    prz: { xa786: null, bcProjection: null, abEqualsCd: null, low: prz.low, high: prz.high },
  };
  return { ok, quality, math, stage: d && ok ? 6 : checks[1]?.pass ? 4 : 3 };
}
