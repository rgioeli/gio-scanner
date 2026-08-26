import { adherenceScore, inBand, ratio } from "../fibonacci";
import { CYPHER_PROFILES, DEFAULT_CYPHER_PROFILE, patternConfig, type CypherProfileId } from "../config";
import type { HarmonicCheck, HarmonicMath, Pivot } from "../types";
import { chronological } from "./gartley";

export function resolveCypherProfile(id?: CypherProfileId): (typeof CYPHER_PROFILES)[CypherProfileId] {
  return CYPHER_PROFILES[id ?? patternConfig.cypherProfile ?? DEFAULT_CYPHER_PROFILE] ?? CYPHER_PROFILES.CYPHER_STANDARD;
}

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
    if (!(b.price > x.price && b.price < a.price)) return false;
    if (!(c.price > a.price)) return false;
    if (d && !(d.kind === "low" && d.price < c.price && d.price > x.price)) return false;
  } else {
    if (!(b.price < x.price && b.price > a.price)) return false;
    if (!(c.price < a.price)) return false;
    if (d && !(d.kind === "high" && d.price > c.price && d.price < x.price)) return false;
  }
  return true;
}

export function cypherProjectedD(x: Pivot, c: Pivot, dTargetRatio = 0.786): number {
  const xc = Math.abs(c.price - x.price);
  const bullish = c.kind === "high";
  return bullish ? c.price - dTargetRatio * xc : c.price + dTargetRatio * xc;
}

export function cypherPrz(x: Pivot, c: Pivot, dTargetRatio: number, dTolerancePct: number) {
  const xc = Math.abs(c.price - x.price);
  const loR = dTargetRatio * (1 - dTolerancePct);
  const hiR = dTargetRatio * (1 + dTolerancePct);
  const pLo = cypherProjectedD(x, c, loR);
  const pHi = cypherProjectedD(x, c, hiR);
  const ideal = cypherProjectedD(x, c, dTargetRatio);
  return { xc786: ideal, low: Math.min(pLo, pHi), high: Math.max(pLo, pHi), ideal };
}

export function evaluateCypher(
  x: Pivot,
  a: Pivot,
  b: Pivot,
  c: Pivot,
  atr: number,
  d?: Pivot,
  profileId?: CypherProfileId,
): {
  ok: boolean;
  quality: number;
  math: HarmonicMath;
  stage: number;
  bRatio: number;
  cRatio: number;
  dRatio: number | null;
  projectedD: number;
} {
  const profile = resolveCypherProfile(profileId);
  const geom = cypherGeometryOk(x, a, b, c, atr, d);
  const xa = Math.abs(a.price - x.price);
  const xc = Math.abs(c.price - x.price);
  const bRatio = ratio(a.price - b.price, a.price - x.price);
  const cRatio = ratio(c.price - x.price, a.price - x.price);
  const bPass = geom && inBand(bRatio, profile.bXa, 1e-6);
  const cBeyond = cypherOrientation(x, a, b, c) === "bullish" ? c.price > a.price : c.price < a.price;
  const cPass = geom && cBeyond && inBand(cRatio, profile.cXa, 1e-6);
  const prz = cypherPrz(x, c, profile.dTargetRatio, profile.dTolerancePct);
  const projectedD = prz.ideal;
  const dBand: [number, number] = [profile.dTargetRatio * (1 - profile.dTolerancePct), profile.dTargetRatio * (1 + profile.dTolerancePct)];

  const checks: HarmonicCheck[] = [
    { name: "XA", value: 1, expected: "1.000 base", pass: xa > 0, note: xa.toFixed(4), deviation: 0 },
    {
      name: "B/XA",
      value: bRatio,
      expected: `${profile.bXa[0]}–${profile.bXa[1]}`,
      pass: bPass,
      note: bRatio.toFixed(3),
      deviation: bRatio - 0.5,
    },
    {
      name: "C/XA",
      value: cRatio,
      expected: `${profile.cXa[0]}–${profile.cXa[1]}`,
      pass: cPass,
      note: cRatio.toFixed(3),
      deviation: cRatio - (profile.cXa[0] + profile.cXa[1]) / 2,
    },
  ];

  let dRatio: number | null = null;
  let dPass = true;
  if (d) {
    dRatio = xc > 0 ? Math.abs(c.price - d.price) / xc : 0;
    const inPrz = d.price >= prz.low && d.price <= prz.high;
    dPass = inBand(dRatio, dBand, 0) && inPrz && geom;
    checks.push(
      {
        name: "D/XC",
        value: dRatio,
        expected: `${profile.dTargetRatio} ± ${profile.dTolerancePct * 100}%`,
        pass: inBand(dRatio, dBand, 0),
        note: dRatio.toFixed(3),
        deviation: dRatio - profile.dTargetRatio,
      },
      {
        name: "D in PRZ",
        value: d.price,
        expected: `${prz.low.toFixed(4)}–${prz.high.toFixed(4)}`,
        pass: inPrz,
        note: inPrz ? "inside" : "outside",
        deviation: d.price - projectedD,
      },
    );
  } else {
    checks.push({
      name: "D/XC",
      value: profile.dTargetRatio,
      expected: `${profile.dTargetRatio} XC projected`,
      pass: true,
      note: "pending D",
      deviation: null,
    });
  }

  const xabcOk = bPass && cPass && geom;
  const ok = xabcOk && (!d || dPass);
  const scores = [
    bPass ? adherenceScore(bRatio, 0.5, profile.bXa, 0) : 0,
    cPass ? adherenceScore(cRatio, (profile.cXa[0] + profile.cXa[1]) / 2, profile.cXa, 0) : 0,
    d && dRatio != null ? (dPass ? adherenceScore(dRatio, profile.dTargetRatio, dBand, 0) : 0) : 78,
    geom ? 90 : 0,
  ];
  const quality = xabcOk ? Math.round(scores.reduce((s, n) => s + n, 0) / scores.length) : 0;
  const math: HarmonicMath = {
    family: "cypher",
    profile: profile.id,
    cypherProfileUsed: profile.id,
    tolerance: profile.dTolerancePct,
    geometryValid: geom,
    pivotQuality: Math.min(100, Math.round((xa / (atr || 1)) * 18)),
    przQuality: dPass ? 88 : 70,
    checks,
    xaMagnitude: xa,
    projectedD,
    actualDRatio: dRatio,
    prz: { xa786: null, bcProjection: null, abEqualsCd: null, low: prz.low, high: prz.high },
  };
  const stage = d && dPass ? 6 : cPass ? 4 : bPass ? 3 : 2;
  return { ok, quality, math, stage, bRatio, cRatio, dRatio, projectedD };
}
