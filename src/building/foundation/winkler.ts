/**
 * Beam on an elastic (Winkler) foundation: Euler-Bernoulli beam elements on a bed of springs that carry compression
 * only (a spring that would be pulled up is removed and the beam re-solved). Used for the continuous footing under a
 * line of posts: the post loads go down, the soil springs push back, the footing's own weight is a uniform load.
 * Units: inches, pounds. Deflection y is positive down (the same sense as the loads).
 */

export interface WinklerInput {
  /** Node positions along the beam, in, increasing; posts sit on nodes. */
  xs: number[];
  /** Flexural rigidity E I, lb in2. */
  ei: number;
  /** Spring stiffness per unit length, lb/in per in of deflection: subgrade modulus (pci) x footing width (in). */
  kb: number;
  /** Concentrated loads at nodes (index into xs), lb, positive down. */
  point: { node: number; p: number }[];
  /** Uniform load, lb/in, positive down. */
  w: number;
}

export interface WinklerResult {
  /** Deflection at the nodes, in, positive down. */
  y: number[];
  /** Soil reaction per unit length at the nodes, lb/in (upward, never negative). */
  q: number[];
  /** Bending moment at the nodes, in-lb, positive when the bottom is in tension (sagging). */
  m: number[];
  /** Shear in each element, lb (absolute value of the constant element shear), and the element mid positions, in. */
  v: number[];
  xmid: number[];
  /** Number of springs in contact. */
  contact: number;
  /** Sum of the soil reactions, lb (equals the applied load when the beam is in equilibrium). */
  reaction: number;
}

/** Solve a symmetric positive definite banded system stored as a[i][k] = A(i, i + k), by Gaussian elimination without pivoting. Returns null when singular. */
function solveBanded(a: number[][], b: number[], kd: number): number[] | null {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    const piv = a[i]![0]!;
    if (!(piv > 1e-9)) return null;
    for (let k = 1; k <= kd && i + k < n; k++) {
      const f = a[i]![k]! / piv;
      if (f === 0) continue;
      for (let j = k; j <= kd && i + j < n; j++) a[i + k]![j - k]! -= f * a[i]![j]!;
      b[i + k]! -= f * b[i]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i]!;
    for (let k = 1; k <= kd && i + k < n; k++) sum -= a[i]![k]! * x[i + k]!;
    x[i] = sum / a[i]![0]!;
  }
  return x;
}

/** Nodes at the given required positions (which must include 0 and the length), refined so no element is longer than maxLen. */
export function meshNodes(required: number[], maxLen: number): { xs: number[]; index: Map<number, number> } {
  const req = [...new Set(required)].sort((a, b) => a - b);
  const xs: number[] = [];
  const index = new Map<number, number>();
  for (let i = 0; i < req.length; i++) {
    const x = req[i]!;
    if (i > 0) {
      const gap = x - req[i - 1]!;
      const n = Math.max(1, Math.ceil(gap / maxLen - 1e-9));
      for (let k = 1; k < n; k++) xs.push(req[i - 1]! + (gap * k) / n);
    }
    index.set(x, xs.length);
    xs.push(x);
  }
  return { xs, index };
}

export function solveWinkler(inp: WinklerInput): WinklerResult | null {
  const { xs, ei, kb } = inp;
  const nn = xs.length;
  const n = 2 * nn;
  const kd = 3;
  const active = new Array<boolean>(nn).fill(true);
  const trib = xs.map((_, i) => ((i > 0 ? xs[i]! - xs[i - 1]! : 0) + (i < nn - 1 ? xs[i + 1]! - xs[i]! : 0)) / 2);

  // Element stiffness and the load vector do not change between iterations.
  const base: number[][] = Array.from({ length: n }, () => new Array<number>(kd + 1).fill(0));
  const f = new Array<number>(n).fill(0);
  const add = (r: number, c: number, v: number): void => {
    if (c >= r) base[r]![c - r]! += v;
  };
  for (let e = 0; e < nn - 1; e++) {
    const L = xs[e + 1]! - xs[e]!;
    const c = ei / (L * L * L);
    const k = [
      [12 * c, 6 * L * c, -12 * c, 6 * L * c],
      [6 * L * c, 4 * L * L * c, -6 * L * c, 2 * L * L * c],
      [-12 * c, -6 * L * c, 12 * c, -6 * L * c],
      [6 * L * c, 2 * L * L * c, -6 * L * c, 4 * L * L * c],
    ];
    const dof = [2 * e, 2 * e + 1, 2 * e + 2, 2 * e + 3];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) add(dof[i]!, dof[j]!, k[i]![j]!);
    f[2 * e]! += (inp.w * L) / 2;
    f[2 * e + 1]! += (inp.w * L * L) / 12;
    f[2 * e + 2]! += (inp.w * L) / 2;
    f[2 * e + 3]! -= (inp.w * L * L) / 12;
  }
  for (const p of inp.point) f[2 * p.node]! += p.p;

  let y: number[] = [];
  for (let iter = 0; iter < 40; iter++) {
    const a = base.map((row) => row.slice());
    for (let i = 0; i < nn; i++) if (active[i]) a[2 * i]![0]! += kb * trib[i]!;
    const sol = solveBanded(a, f.slice(), kd);
    if (!sol) return null;
    y = sol;
    let changed = false;
    for (let i = 0; i < nn; i++) {
      const down = y[2 * i]! > 1e-12;
      if (down !== active[i]) {
        active[i] = down;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const defl = xs.map((_, i) => y[2 * i]!);
  const q = defl.map((d, i) => (active[i] && d > 0 ? kb * d : 0));
  // Moments and shears from the element end displacements: M = -EI y'' (sagging positive), V = EI y'''.
  const mSum = new Array<number>(nn).fill(0);
  const mCnt = new Array<number>(nn).fill(0);
  const v: number[] = [];
  const xmid: number[] = [];
  for (let e = 0; e < nn - 1; e++) {
    const L = xs[e + 1]! - xs[e]!;
    const y1 = y[2 * e]!;
    const t1 = y[2 * e + 1]!;
    const y2 = y[2 * e + 2]!;
    const t2 = y[2 * e + 3]!;
    const ypp0 = (-6 * y1 - 4 * L * t1 + 6 * y2 - 2 * L * t2) / (L * L);
    const yppL = (6 * y1 + 2 * L * t1 - 6 * y2 + 4 * L * t2) / (L * L);
    mSum[e]! += -ei * ypp0;
    mCnt[e]! += 1;
    mSum[e + 1]! += -ei * yppL;
    mCnt[e + 1]! += 1;
    v.push(Math.abs((ei * (12 * y1 + 6 * L * t1 - 12 * y2 + 6 * L * t2)) / (L * L * L)));
    xmid.push((xs[e]! + xs[e + 1]!) / 2);
  }
  const m = mSum.map((s, i) => s / Math.max(1, mCnt[i]!));
  let reaction = 0;
  for (let i = 0; i < nn; i++) reaction += q[i]! * trib[i]!;
  return { y: defl, q, m, v, xmid, contact: active.filter((x) => x).length, reaction };
}
