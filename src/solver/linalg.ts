/**
 * Dense symmetric LDLᵀ factorization with Jacobi (diagonal) scaling, symmetric diagonal pivoting
 * and a pivot tolerance.
 *
 * The stiffness matrices handled here are small (< a few hundred DOF), symmetric and positive
 * (semi-)definite. Each step eliminates the DOF with the largest remaining (Schur) diagonal, so
 * weak DOFs are deferred to the end and roundoff is never amplified by an early weak pivot (with a
 * fixed elimination order a genuine mechanism behind a weak pivot of size p leaves a computed
 * pivot of about eps/p, which can sit above the tolerance and be missed). A pivot that falls below
 * `tol` (relative to the unit diagonal of the scaled matrix) means the matrix is singular or
 * numerically so: the structure is a mechanism. Factorization continues past a failed pivot by
 * treating that DOF as fixed, so every independent mechanism is found in one pass.
 */
export interface LdlFactor {
  n: number;
  /**
   * Unit lower-triangular factor of the scaled, permuted matrix: row = ORIGINAL DOF index,
   * column = elimination step. Row-major n×n.
   */
  L: Float64Array;
  /** Diagonal factor by elimination step (of the scaled matrix). */
  D: Float64Array;
  /** Scaling: A_scaled = S·A·S with S = diag(scale). */
  scale: Float64Array;
  /** order[t] = original DOF eliminated at step t. */
  order: Int32Array;
  /** Original indices whose pivot failed (zero, negative, non-finite or below tolerance), ascending. */
  failed: number[];
}

/** Factor the symmetric n×n row-major matrix A (only read, never modified). */
export function ldlFactor(A: Float64Array, n: number, tol = 1e-10): LdlFactor {
  const scale = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = A[i * n + i]!;
    scale[i] = a > 0 && Number.isFinite(a) ? 1 / Math.sqrt(a) : 0;
  }
  const S = new Float64Array(n * n); // scaled Schur complement
  for (let i = 0; i < n; i++) {
    for (let r = 0; r < n; r++) S[i * n + r] = A[i * n + r]! * scale[i]! * scale[r]!;
  }
  const L = new Float64Array(n * n);
  const D = new Float64Array(n);
  const order = new Int32Array(n);
  const failed: number[] = [];
  const remaining: number[] = Array.from({ length: n }, (_, i) => i);
  for (let t = 0; t < n; t++) {
    let best = 0;
    let d = -Infinity;
    for (let q = 0; q < remaining.length; q++) {
      const v = S[remaining[q]! * (n + 1)]!;
      if (v > d || (Number.isNaN(d) && !Number.isNaN(v))) {
        d = v;
        best = q;
      }
    }
    const p = remaining[best]!;
    order[t] = p;
    remaining.splice(best, 1);
    if (!(d > tol) || scale[p] === 0) {
      // Singular pivot: record it and decouple this DOF (as if restrained).
      failed.push(p);
      D[t] = 1;
      continue;
    }
    D[t] = d;
    for (const i of remaining) {
      const l = S[i * n + p]! / d;
      L[i * n + t] = l;
      if (l === 0) continue;
      const row = i * n;
      for (const r of remaining) S[row + r] = S[row + r]! - l * S[p * n + r]!;
    }
  }
  failed.sort((a, b) => a - b);
  return { n, L, D, scale, order, failed };
}

/** Solve A·x = b using a factorization from {@link ldlFactor}. */
export function ldlSolve(f: LdlFactor, b: ArrayLike<number>): Float64Array {
  const { n, L, D, scale, order } = f;
  const y = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    const p = order[t]!;
    let s = b[p]! * scale[p]!;
    const rp = p * n;
    for (let k = 0; k < t; k++) s -= L[rp + k]! * y[k]!;
    y[t] = s;
  }
  for (let t = 0; t < n; t++) y[t] = y[t]! / D[t]!;
  for (let t = n - 1; t >= 0; t--) {
    let s = y[t]!;
    for (let m = t + 1; m < n; m++) s -= L[order[m]! * n + t]! * y[m]!;
    y[t] = s;
  }
  const x = new Float64Array(n);
  for (let t = 0; t < n; t++) x[order[t]!] = y[t]! * scale[order[t]!]!;
  return x;
}

/**
 * Mechanism mode for a failed DOF j (original index): z with z_j = 1 and A·z ≈ 0 on the DOFs
 * eliminated before it (DOFs eliminated after j held fixed, so z = 0 there). Returned in unscaled
 * (physical) coordinates.
 */
export function nullVector(f: LdlFactor, j: number): Float64Array {
  const { n, L, scale, order } = f;
  let tj = 0;
  while (order[tj] !== j) tj++;
  const zt = new Float64Array(n);
  zt[tj] = 1;
  for (let t = tj - 1; t >= 0; t--) {
    let s = 0;
    for (let m = t + 1; m <= tj; m++) s -= L[order[m]! * n + t]! * zt[m]!;
    zt[t] = s;
  }
  const z = new Float64Array(n);
  for (let t = 0; t <= tj; t++) {
    const p = order[t]!;
    // Undo the scaling (x = S·z); a failed DOF with zero scale keeps its unit entry.
    z[p] = scale[p] !== 0 ? zt[t]! * scale[p]! : zt[t]!;
  }
  return z;
}
