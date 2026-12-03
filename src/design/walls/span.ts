/**
 * Simple-span beam under a train of equal point loads (the trusses) plus a uniform load (the
 * beam's own weight), with the train free to sit anywhere along the span: the phase of the train
 * is swept and the worst moment, shear and deflection are kept. Used for the beam between posts
 * and for the double top plate between studs.
 *
 * Positions x are measured from the left support (center of the post, or the face of the stud).
 * A truss exactly over a support goes straight into it and loads the span with nothing.
 *
 * Shear (NDS 3.4.3.1): for a beam that bears on its bottom edge the design shear is the shear at
 * a distance d from the face of the support; a load nearer than d is carried straight into the
 * support, so it does not count in that section. `face` is the distance from the span end to the
 * face of the support and `reduceShear` false takes the shear at the support itself (a beam held
 * by bolts through its sides does not bear on its bottom edge).
 */

export interface SpanInput {
  /** Span, in. */
  L: number;
  /** Spacing of the point loads, in. */
  spacing: number;
  /** Point load, lb. */
  P: number;
  /** Uniform load, lb per in. */
  w: number;
  /**
   * Bearing width of each point load, in. When given, the load is a uniform pressure over this width
   * (centered on the position) instead of a point; the part that falls over a support goes straight into it.
   */
  patch?: number;
  /**
   * Allowed positions of the first load, measured from the left end of the span, in. Only meaningful when
   * the loads are at least a span apart (one load per span): used for the IRC rule that trusses bear
   * within 5 in of a stud. Default: anywhere.
   */
  window?: { min: number; max: number };
}

export interface ShearOptions {
  /** Depth of the beam, in. */
  d: number;
  /** Distance from the end of the span to the face of the support, in. */
  face: number;
  reduceShear: boolean;
}

export interface SpanEnvelope {
  /** Largest bending moment, in-lb. */
  M: number;
  /** Largest design shear, lb. */
  V: number;
  /** Largest end reaction, lb. */
  R: number;
}

const PHASES = 120;
const EPS = 1e-9;

/** Positions of the point loads inside the span (0 < x < L) for a train whose first load is at `phase` (0 <= phase < spacing). */
export function loadPositions(L: number, spacing: number, phase: number): number[] {
  const xs: number[] = [];
  for (let x = phase; x < L - EPS; x += spacing) if (x > EPS) xs.push(x);
  return xs;
}

/** Phases to try: an even sweep plus the arrangements that are worst for midspan moment and near-support shear. */
function phases(inp: SpanInput, sh?: ShearOptions): number[] {
  const s = inp.spacing;
  const mod = (v: number): number => ((v % s) + s) % s;
  const list = new Set<number>();
  if (inp.window) {
    const { min, max } = inp.window;
    for (let k = 0; k <= 50; k++) list.add(min + ((max - min) * k) / 50);
    if (sh) {
      const x = sh.face + (sh.reduceShear ? sh.d : 0) + (inp.patch ?? 0) / 2 + 1e-6;
      if (x >= min && x <= max) list.add(x);
    }
    return [...list];
  }
  for (let k = 0; k < PHASES; k++) list.add((k * s) / PHASES);
  list.add(mod(inp.L / 2));
  if (sh) {
    const x = sh.face + (sh.reduceShear ? sh.d : 0) + (inp.patch ?? 0) / 2 + 1e-6;
    list.add(mod(x));
    list.add(mod(inp.L - x));
  }
  return [...list];
}

/** The loads of one train as (position, force) pairs; a bearing patch becomes SLICES equal point loads across its width. */
const SLICES = 48;
function slicedLoads(inp: SpanInput, centers: number[]): { xs: number[]; ps: number[] } {
  const xs: number[] = [];
  const ps: number[] = [];
  const b = inp.patch ?? 0;
  for (const c of centers) {
    if (b <= 0) {
      xs.push(c);
      ps.push(inp.P);
      continue;
    }
    for (let i = 0; i < SLICES; i++) {
      const x = c - b / 2 + ((i + 0.5) * b) / SLICES;
      if (x > EPS && x < inp.L - EPS) {
        xs.push(x);
        ps.push(inp.P / SLICES);
      }
    }
  }
  return { xs, ps };
}

function oneTrain(inp: SpanInput, centers: number[], sh?: ShearOptions): SpanEnvelope {
  const { L, w } = inp;
  const { xs, ps } = slicedLoads(inp, centers);
  const total = ps.reduce((a, p) => a + p, 0);
  const RA = xs.reduce((a, x, i) => a + ps[i]! * (L - x), 0) / L + (w * L) / 2;
  const RB = total + w * L - RA;
  const moment = (x: number): number => {
    let m = RA * x - (w * x * x) / 2;
    xs.forEach((xi, i) => {
      if (xi < x) m -= ps[i]! * (x - xi);
    });
    return m;
  };
  const shear = (x: number): number => {
    let v = RA - w * x;
    xs.forEach((xi, i) => {
      if (xi < x - EPS) v -= ps[i]!;
    });
    return v;
  };
  let M = 0;
  for (const x of xs) M = Math.max(M, moment(x));
  if (w > 0 || (inp.patch ?? 0) > 0) {
    // zero shear inside each segment between loads (loads are slices, so just scan)
    const pts = [0, ...xs, L];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const v0 = shear((a + b) / 2);
      if (w > 0) {
        const x0 = (a + b) / 2 - v0 / w;
        if (x0 > a && x0 < b) M = Math.max(M, moment(x0));
      }
    }
  }
  let V = Math.max(RA, RB);
  if (sh?.reduceShear) {
    const at = sh.face + sh.d;
    const left = shear(at);
    // mirrored: shear at distance (face + d) from the right end
    let right = RB - w * at;
    xs.forEach((xi, i) => {
      if (L - xi < at - EPS) right -= ps[i]!;
    });
    V = Math.max(Math.abs(left), Math.abs(right));
  }
  return { M, V, R: Math.max(RA, RB) };
}

/** Worst bending moment, design shear and end reaction over all positions of the load train. */
export function spanEnvelope(inp: SpanInput, sh?: ShearOptions): SpanEnvelope {
  let best: SpanEnvelope = { M: 0, V: 0, R: 0 };
  for (const ph of phases(inp, sh)) {
    const e = oneTrain(inp, loadPositions(inp.L, inp.spacing, ph), sh);
    best = { M: Math.max(best.M, e.M), V: Math.max(best.V, e.V), R: Math.max(best.R, e.R) };
  }
  return best;
}

/** Deflection of a simple span at x for one point load at a (Roark; elastic, EI constant). */
function pointDeflection(P: number, a: number, x: number, L: number, EI: number): number {
  const b = L - a;
  return x <= a
    ? (P * b * x * (L * L - b * b - x * x)) / (6 * EI * L)
    : (P * a * (L - x) * (L * L - a * a - (L - x) * (L - x))) / (6 * EI * L);
}

/** Largest deflection (in) over all positions of the train and all points of the span. */
export function spanDeflection(inp: SpanInput, EI: number): number {
  const { L, P, w } = inp;
  let best = 0;
  const grid: number[] = [];
  for (let i = 1; i < 40; i++) grid.push((i * L) / 40);
  for (const ph of phases(inp)) {
    const xs = loadPositions(L, inp.spacing, ph);
    for (const x of [...grid, ...xs]) {
      let d = (w * x * (L ** 3 - 2 * L * x * x + x ** 3)) / (24 * EI);
      for (const a of xs) d += pointDeflection(P, a, x, L, EI);
      best = Math.max(best, d);
    }
  }
  return best;
}

/**
 * Largest load on an interior support carried by a train of point loads over two simple spans of
 * length L (each load shares to the nearer supports by lever arm) plus the beam's weight w (lb/in).
 */
export function supportLoad(L: number, spacing: number, P: number, w: number): number {
  let best = 0;
  const n = Math.ceil(L / spacing) + 2;
  const sweep = [0];
  for (let k = 0; k < PHASES; k++) sweep.push((k * spacing) / PHASES);
  for (const ph of sweep) {
    let sum = 0;
    for (let i = -n; i <= n; i++) {
      const x = ph + i * spacing;
      sum += P * Math.max(0, 1 - Math.abs(x) / L);
    }
    best = Math.max(best, sum);
  }
  return best + w * L;
}
