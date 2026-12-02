/**
 * Member (element) loads in local axes: conversion from the shared load types, consistent
 * (= fixed-end, for prismatic Euler–Bernoulli elements) nodal loads, and section forces by statics.
 */
import type { AnalysisLoad } from '@/model/types';

/** Linearly varying load on [a, b]: p = axial (local +x), q = transverse (local +y), per unit length. */
export interface DistSegment {
  a: number;
  b: number;
  p1: number;
  p2: number;
  q1: number;
  q2: number;
}

/** Concentrated load at distance c from end i, local components. */
export interface PointLoad {
  c: number;
  px: number;
  py: number;
}

export interface LocalLoads {
  dist: DistSegment[];
  points: PointLoad[];
  /** Total initial axial strain. */
  eps0: number;
}

/** Element end forces at end i (local, acting ON the element). */
export interface EndForces {
  fx: number;
  fy: number;
  mz: number;
}

export interface SectionForces {
  N: number;
  V: number;
  M: number;
}

const G = Math.sqrt(0.6);
const W0 = 5 / 9;
const W1 = 8 / 9;

/** 3-point Gauss–Legendre rule on [a, b]: exact for polynomials up to degree 5. */
export function gauss3(a: number, b: number, fn: (x: number) => number): number {
  const h = (b - a) / 2;
  const m = (a + b) / 2;
  return h * (W0 * fn(m - h * G) + W1 * fn(m) + W0 * fn(m + h * G));
}

/** Tolerance (absolute, inches) used when comparing positions along an element. */
export function lengthTol(L: number): number {
  return 1e-9 * Math.max(1, L);
}

/**
 * Convert the loads acting on one element to local components.
 * (c, s) are the direction cosines of the element axis i→j.
 */
export function buildLocalLoads(loads: AnalysisLoad[], L: number, c: number, s: number): LocalLoads {
  const out: LocalLoads = { dist: [], points: [], eps0: 0 };
  const tol = lengthTol(L);
  for (const ld of loads) {
    if (ld.kind === 'distributed') {
      const a = clamp(ld.a ?? 0, 0, L);
      const b = clamp(ld.b ?? L, 0, L);
      if (b - a <= tol) continue;
      let fp: number; // local p per unit w
      let fq: number; // local q per unit w
      if (ld.direction === 'local') {
        fp = 0;
        fq = 1;
      } else {
        // Global −y per unit length along the member; 'projected' is per horizontal projection.
        const scale = ld.direction === 'projected' ? Math.abs(c) : 1;
        fp = -s * scale;
        fq = -c * scale;
      }
      out.dist.push({ a, b, p1: fp * ld.wStart, p2: fp * ld.wEnd, q1: fq * ld.wStart, q2: fq * ld.wEnd });
    } else if (ld.kind === 'elementPoint') {
      out.points.push({ c: clamp(ld.at, 0, L), px: ld.fx * c + ld.fy * s, py: -ld.fx * s + ld.fy * c });
    } else if (ld.kind === 'initialStrain') {
      out.eps0 += ld.strain;
    }
  }
  return out;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function segValue(seg: DistSegment, t: number): { p: number; q: number } {
  const r = (t - seg.a) / (seg.b - seg.a);
  return { p: seg.p1 + (seg.p2 - seg.p1) * r, q: seg.q1 + (seg.q2 - seg.q1) * r };
}

/**
 * Consistent nodal loads (local, unreleased) = −(fixed-end forces). For a prismatic
 * Euler–Bernoulli element the Hermite shape functions are exact, so these equal the
 * fixed–fixed end reactions exactly. Includes the initial-strain term EA·ε₀·[−1,0,0,1,0,0].
 */
export function consistentLoads(loads: LocalLoads, L: number, EA: number): Float64Array {
  const f = new Float64Array(6);
  for (const seg of loads.dist) {
    // Integrand (shape function cubic × linear load) is quartic: 3-point Gauss is exact.
    const add = (idx: number, fn: (t: number) => number): void => {
      f[idx] = f[idx]! + gauss3(seg.a, seg.b, fn);
    };
    add(0, (t) => (1 - t / L) * segValue(seg, t).p);
    add(3, (t) => (t / L) * segValue(seg, t).p);
    add(1, (t) => hermite(t, L)[0] * segValue(seg, t).q);
    add(2, (t) => hermite(t, L)[1] * segValue(seg, t).q);
    add(4, (t) => hermite(t, L)[2] * segValue(seg, t).q);
    add(5, (t) => hermite(t, L)[3] * segValue(seg, t).q);
  }
  for (const pt of loads.points) {
    const h = hermite(pt.c, L);
    f[0] = f[0]! + (1 - pt.c / L) * pt.px;
    f[3] = f[3]! + (pt.c / L) * pt.px;
    f[1] = f[1]! + h[0] * pt.py;
    f[2] = f[2]! + h[1] * pt.py;
    f[4] = f[4]! + h[2] * pt.py;
    f[5] = f[5]! + h[3] * pt.py;
  }
  if (loads.eps0 !== 0) {
    const n0 = EA * loads.eps0;
    f[0] = f[0]! - n0;
    f[3] = f[3]! + n0;
  }
  return f;
}

/** Hermite cubic shape functions [N1, N2, N3, N4] for v(x) = N1·v_i + N2·θ_i + N3·v_j + N4·θ_j. */
export function hermite(x: number, L: number): [number, number, number, number] {
  const xi = x / L;
  const xi2 = xi * xi;
  const xi3 = xi2 * xi;
  return [1 - 3 * xi2 + 2 * xi3, L * (xi - 2 * xi2 + xi3), 3 * xi2 - 2 * xi3, L * (xi3 - xi2)];
}

/**
 * Section forces at x by statics of the segment [0, x], given the end-i forces acting on the
 * element. N positive = tension; M positive = sagging (compression on the local +y face);
 * V = dM/dx (positive V acts in −y on the left segment's cut face).
 * A point load exactly at x is included only when `after` is true (right-hand limit).
 */
export function sectionForces(end: EndForces, loads: LocalLoads, x: number, after = true): SectionForces {
  let N = -end.fx;
  let V = end.fy;
  let M = -end.mz + x * end.fy;
  for (const seg of loads.dist) {
    const e = Math.min(x, seg.b);
    if (e <= seg.a) continue;
    const len = seg.b - seg.a;
    const h = e - seg.a;
    const X = x - seg.a;
    const kp = (seg.p2 - seg.p1) / len;
    const kq = (seg.q2 - seg.q1) / len;
    N -= seg.p1 * h + (kp * h * h) / 2;
    V += seg.q1 * h + (kq * h * h) / 2;
    M += seg.q1 * (X * h - (h * h) / 2) + kq * ((X * h * h) / 2 - (h * h * h) / 3);
  }
  for (const pt of loads.points) {
    if (pt.c < x || (after && pt.c === x)) {
      N -= pt.px;
      V += pt.py;
      M += (x - pt.c) * pt.py;
    }
  }
  return { N, V, M };
}

/** Resultant of the element's loads in GLOBAL axes and its moment about the global origin. */
export function loadResultant(
  loads: LocalLoads,
  xi: number,
  yi: number,
  c: number,
  s: number,
): { fx: number; fy: number; mz: number } {
  let fx = 0;
  let fy = 0;
  let mz = 0;
  const gx = (p: number, q: number): number => p * c - q * s;
  const gy = (p: number, q: number): number => p * s + q * c;
  for (const seg of loads.dist) {
    fx += gauss3(seg.a, seg.b, (t) => {
      const v = segValue(seg, t);
      return gx(v.p, v.q);
    });
    fy += gauss3(seg.a, seg.b, (t) => {
      const v = segValue(seg, t);
      return gy(v.p, v.q);
    });
    mz += gauss3(seg.a, seg.b, (t) => {
      const v = segValue(seg, t);
      return (xi + t * c) * gy(v.p, v.q) - (yi + t * s) * gx(v.p, v.q);
    });
  }
  for (const pt of loads.points) {
    const Fx = gx(pt.px, pt.py);
    const Fy = gy(pt.px, pt.py);
    fx += Fx;
    fy += Fy;
    mz += (xi + pt.c * c) * Fy - (yi + pt.c * s) * Fx;
  }
  return { fx, fy, mz };
}
