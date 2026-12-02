/**
 * 2D Euler–Bernoulli frame element: local stiffness, moment-release condensation and
 * local/global transformation.
 *
 * Local DOF order: [u_i, v_i, θ_i, u_j, v_j, θ_j]; local x runs from node i to node j, local y is
 * x rotated +90°. Matrices are 6×6 row-major Float64Arrays.
 */

/** Local DOF indices of the end rotations. */
export const ROT_I = 2;
export const ROT_J = 5;

export function frameLocalStiffness(E: number, A: number, I: number, L: number): Float64Array {
  const k = new Float64Array(36);
  const ea = (E * A) / L;
  const ei = (E * I) / L;
  const b1 = (12 * ei) / (L * L);
  const b2 = (6 * ei) / L;
  const b3 = 4 * ei;
  const b4 = 2 * ei;
  const put = (r: number, c: number, v: number): void => {
    k[r * 6 + c] = v;
    k[c * 6 + r] = v;
  };
  put(0, 0, ea);
  put(0, 3, -ea);
  put(3, 3, ea);
  put(1, 1, b1);
  put(1, 2, b2);
  put(1, 4, -b1);
  put(1, 5, b2);
  put(2, 2, b3);
  put(2, 4, -b2);
  put(2, 5, b4);
  put(4, 4, b1);
  put(4, 5, -b2);
  put(5, 5, b3);
  return k;
}

/** Result of statically condensing released end rotations out of a local element. */
export interface Condensed {
  /** Condensed stiffness (6×6, rows/cols of released DOFs are exactly zero). */
  k: Float64Array;
  /** Condensed equivalent nodal load vector (released entries exactly zero). */
  f: Float64Array;
  /** Released local DOF indices (subset of [ROT_I, ROT_J]). */
  released: number[];
  /** Inverse of k_rr, row-major r×r. */
  krrInv: number[];
}

/**
 * Condense released DOFs: k_c = k_cc − k_cr·k_rr⁻¹·k_rc, f_c = f_c − k_cr·k_rr⁻¹·f_r.
 * With no releases this returns copies of k and f.
 */
export function condense(k: Float64Array, f: Float64Array, released: number[]): Condensed {
  const kc = new Float64Array(k);
  const fc = new Float64Array(f);
  const r = released.length;
  if (r === 0) return { k: kc, f: fc, released, krrInv: [] };
  let inv: number[];
  if (r === 1) {
    const p = released[0]!;
    inv = [1 / k[p * 6 + p]!];
  } else {
    const p = released[0]!;
    const q = released[1]!;
    const a = k[p * 6 + p]!;
    const b = k[p * 6 + q]!;
    const d = k[q * 6 + q]!;
    const det = a * d - b * b;
    inv = [d / det, -b / det, -b / det, a / det];
  }
  const isRel = (i: number): boolean => released.includes(i);
  for (let i = 0; i < 6; i++) {
    if (isRel(i)) continue;
    // g_p = Σ_q inv[p][q] · k[r_q][·] is applied through the row of k_cr.
    for (let pi = 0; pi < r; pi++) {
      let gi = 0; // (k_cr · inv)[i][pi]
      for (let qi = 0; qi < r; qi++) gi += k[i * 6 + released[qi]!]! * inv[qi * r + pi]!;
      if (gi === 0) continue;
      const rp = released[pi]!;
      for (let j = 0; j < 6; j++) {
        if (isRel(j)) continue;
        kc[i * 6 + j] = kc[i * 6 + j]! - gi * k[rp * 6 + j]!;
      }
      fc[i] = fc[i]! - gi * f[rp]!;
    }
  }
  for (const p of released) {
    fc[p] = 0;
    for (let j = 0; j < 6; j++) {
      kc[p * 6 + j] = 0;
      kc[j * 6 + p] = 0;
    }
  }
  return { k: kc, f: fc, released, krrInv: inv };
}

/**
 * Recover the released end rotations from the retained local displacements:
 * d_r = k_rr⁻¹ · (f_r − k_rc · d_c). Writes them into `d` in place.
 */
export function recoverReleased(k: Float64Array, f: Float64Array, c: Condensed, d: Float64Array): void {
  const { released, krrInv } = c;
  const r = released.length;
  if (r === 0) return;
  const rhs: number[] = [];
  for (const p of released) {
    let s = f[p]!;
    for (let j = 0; j < 6; j++) if (!released.includes(j)) s -= k[p * 6 + j]! * d[j]!;
    rhs.push(s);
  }
  for (let pi = 0; pi < r; pi++) {
    let s = 0;
    for (let qi = 0; qi < r; qi++) s += krrInv[pi * r + qi]! * rhs[qi]!;
    d[released[pi]!] = s;
  }
}

/** k_g = Tᵀ·k·T for direction cosines (c, s) of the element axis. */
export function rotateStiffness(k: Float64Array, c: number, s: number): Float64Array {
  // kT = k·T, using the block structure of T: per node [c s 0; −s c 0; 0 0 1].
  const kT = new Float64Array(36);
  for (let r = 0; r < 6; r++) {
    for (let o = 0; o < 6; o += 3) {
      const a = k[r * 6 + o]!;
      const b = k[r * 6 + o + 1]!;
      kT[r * 6 + o] = a * c - b * s;
      kT[r * 6 + o + 1] = a * s + b * c;
      kT[r * 6 + o + 2] = k[r * 6 + o + 2]!;
    }
  }
  const kg = new Float64Array(36);
  for (let col = 0; col < 6; col++) {
    for (let o = 0; o < 6; o += 3) {
      const a = kT[o * 6 + col]!;
      const b = kT[(o + 1) * 6 + col]!;
      kg[o * 6 + col] = c * a - s * b;
      kg[(o + 1) * 6 + col] = s * a + c * b;
      kg[(o + 2) * 6 + col] = kT[(o + 2) * 6 + col]!;
    }
  }
  return kg;
}

/** Global → local (d_l = T·d_g). */
export function toLocal(g: ArrayLike<number>, c: number, s: number): Float64Array {
  const l = new Float64Array(6);
  for (let o = 0; o < 6; o += 3) {
    l[o] = c * g[o]! + s * g[o + 1]!;
    l[o + 1] = -s * g[o]! + c * g[o + 1]!;
    l[o + 2] = g[o + 2]!;
  }
  return l;
}

/** Local → global (f_g = Tᵀ·f_l). */
export function toGlobal(l: ArrayLike<number>, c: number, s: number): Float64Array {
  const g = new Float64Array(6);
  for (let o = 0; o < 6; o += 3) {
    g[o] = c * l[o]! - s * l[o + 1]!;
    g[o + 1] = s * l[o]! + c * l[o + 1]!;
    g[o + 2] = l[o + 2]!;
  }
  return g;
}

/** y = k·x for a 6×6 matrix. */
export function mul6(k: Float64Array, x: ArrayLike<number>): Float64Array {
  const y = new Float64Array(6);
  for (let r = 0; r < 6; r++) {
    let s = 0;
    for (let c = 0; c < 6; c++) s += k[r * 6 + c]! * x[c]!;
    y[r] = s;
  }
  return y;
}
