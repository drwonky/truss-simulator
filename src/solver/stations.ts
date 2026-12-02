/**
 * Sampling of internal forces and the deflected shape along an element.
 */
import type { ElementResult } from '@/model/types';
import {
  gauss3,
  hermite,
  lengthTol,
  sectionForces,
  type EndForces,
  type LocalLoads,
} from './memberLoads';

export type Station = ElementResult['stations'][number];

interface StationPos {
  x: number;
  /** Right-hand limit (true) or left-hand limit (false) at a point-load discontinuity. */
  after: boolean;
}

/**
 * Station positions: `n` evenly spaced (n ≥ 2), plus the ends of distributed-load segments and
 * point-load positions. A point load inside the element gets two stations at the same x (left
 * and right limits) so shear jumps are drawn exactly. Regular stations closer than a tiny
 * tolerance to a load discontinuity snap onto it.
 */
export function stationPositions(L: number, loads: LocalLoads, n: number): StationPos[] {
  const tol = lengthTol(L);
  const breaks: StationPos[] = [];
  const interior = (x: number): boolean => x > tol && x < L - tol;
  for (const seg of loads.dist) {
    if (interior(seg.a)) breaks.push({ x: seg.a, after: true });
    if (interior(seg.b)) breaks.push({ x: seg.b, after: true });
  }
  for (const pt of loads.points) {
    if (interior(pt.c)) {
      breaks.push({ x: pt.c, after: false }, { x: pt.c, after: true });
    }
  }
  const all: StationPos[] = [];
  for (let k = 0; k < n; k++) {
    let x = k === n - 1 ? L : (L * k) / (n - 1);
    for (const b of breaks) {
      if (Math.abs(b.x - x) <= tol) x = b.x;
    }
    all.push({ x, after: k !== n - 1 });
  }
  all.push(...breaks);
  all.sort((p, q) => p.x - q.x || Number(p.after) - Number(q.after));
  const out: StationPos[] = [];
  for (const p of all) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.after === p.after) continue;
    out.push(p);
  }
  return out;
}

export interface StationInput {
  L: number;
  EA: number;
  EI: number;
  loads: LocalLoads;
  /** Actual end-i forces on the element (local). */
  end: EndForces;
  /** Fixed–fixed end-i forces (local) for the member loads alone, = −(consistent loads). */
  fixedEnd: EndForces;
  /** Full local end displacements [u_i, v_i, θ_i, u_j, v_j, θ_j] incl. released end rotations. */
  d: ArrayLike<number>;
  n: number;
}

/**
 * Stations with N, V, M and the local displacement (dx along the axis, dy along local +y) of the
 * chord point, including rigid-body motion. Displacement = linear/Hermite interpolation of the
 * end values + the fixed–fixed particular solution for member loads; the particular solution is
 * found by exact (piecewise Gauss) integration of its curvature M_ff/EI and strain N_ff/EA + ε₀.
 */
export function computeStations(inp: StationInput): Station[] {
  const { L, EA, EI, loads, end, fixedEnd, d, n } = inp;
  const pos = stationPositions(L, loads, n);
  const eps0 = loads.eps0;
  const out: Station[] = [];
  let x0 = 0;
  let up = 0;
  let vp = 0;
  let tp = 0;
  const hasMemberLoads = loads.dist.length > 0 || loads.points.length > 0 || eps0 !== 0;
  for (const p of pos) {
    const x1 = p.x;
    if (hasMemberLoads && x1 > x0) {
      // Breakpoints are stations, so the integrands are polynomial on [x0, x1].
      const mOverEI = (t: number): number => sectionForces(fixedEnd, loads, t).M / EI;
      const tNew = tp + gauss3(x0, x1, mOverEI);
      vp = vp + tp * (x1 - x0) + gauss3(x0, x1, (t) => (x1 - t) * mOverEI(t));
      up += gauss3(x0, x1, (t) => sectionForces(fixedEnd, loads, t).N / EA + eps0);
      tp = tNew;
    }
    if (x1 > x0) x0 = x1;
    const sf = sectionForces(end, loads, x1, p.after);
    const xi = x1 / L;
    const h = hermite(x1, L);
    const dx = (1 - xi) * d[0]! + xi * d[3]! + up;
    const dy = h[0] * d[1]! + h[1] * d[2]! + h[2] * d[4]! + h[3] * d[5]! + vp;
    out.push({ x: x1, N: sf.N, V: sf.V, M: sf.M, dx, dy });
  }
  return out;
}
