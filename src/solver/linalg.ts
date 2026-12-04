/**
 * Dense symmetric LDLᵀ factorization with Jacobi (diagonal) scaling and a pivot tolerance.
 *
 * The stiffness matrices handled here are small (< a few hundred DOF), symmetric and positive
 * (semi-)definite. A pivot that falls below `tol` (relative to the unit diagonal of the scaled
 * matrix) means the matrix is singular or numerically so: the structure is a mechanism.
 * Factorization continues past a failed pivot by treating that DOF as fixed, so every
 * independent mechanism is found in one pass.
 */
export interface LdlFactor {
  n: number;
  /** Unit lower-triangular factor, row-major n×n (of the scaled matrix). */
  L: Float64Array;
  /** Diagonal factor (of the scaled matrix). */
  D: Float64Array;
  /** Scaling: A_scaled = S·A·S with S = diag(scale). */
  scale: Float64Array;
  /** Indices whose pivot failed (zero, negative, non-finite or below tolerance). */
  failed: number[];
}

/** Factor the symmetric n×n row-major matrix A (only read, never modified). */
export function ldlFactor(A: Float64Array, n: number, tol = 1e-10): LdlFactor {
  const scale = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = A[i * n + i]!;
    scale[i] = a > 0 && Number.isFinite(a) ? 1 / Math.sqrt(a) : 0;
  }
  const L = new Float64Array(n * n);
  const D = new Float64Array(n);
  const w = new Float64Array(n); // L[j][k]·D[k] for the current row j
  const failed: number[] = [];
  // Roundoff in a pivot is amplified by every small (but accepted) earlier pivot: a genuine
  // mechanism downstream of a weak pivot of size p leaves a computed pivot of about eps/p, which can
  // sit above a fixed tolerance. So the singularity threshold grows with the weakest accepted pivot.
  let maxInv = 1;
  for (let j = 0; j < n; j++) {
    const rj = j * n;
    const sj = scale[j]!;
    let d = A[rj + j]! * sj * sj;
    for (let k = 0; k < j; k++) {
      const l = L[rj + k]!;
      w[k] = l * D[k]!;
      d -= l * w[k]!;
    }
    L[rj + j] = 1;
    if (!(d > Math.max(tol, 1e4 * Number.EPSILON * maxInv)) || sj === 0) {
      // Singular pivot: record it and decouple this DOF (as if restrained).
      failed.push(j);
      D[j] = 1;
      continue;
    }
    D[j] = d;
    if (1 / d > maxInv) maxInv = 1 / d;
    for (let i = j + 1; i < n; i++) {
      const ri = i * n;
      let s = A[ri + j]! * scale[i]! * sj;
      for (let k = 0; k < j; k++) s -= L[ri + k]! * w[k]!;
      L[ri + j] = s / d;
    }
  }
  return { n, L, D, scale, failed };
}

/** Solve A·x = b using a factorization from {@link ldlFactor}. */
export function ldlSolve(f: LdlFactor, b: ArrayLike<number>): Float64Array {
  const { n, L, D, scale } = f;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i]! * scale[i]!;
    const ri = i * n;
    for (let k = 0; k < i; k++) s -= L[ri + k]! * y[k]!;
    y[i] = s;
  }
  for (let i = 0; i < n; i++) y[i] = y[i]! / D[i]!;
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i]!;
    for (let k = i + 1; k < n; k++) s -= L[k * n + i]! * y[k]!;
    y[i] = s;
  }
  for (let i = 0; i < n; i++) y[i] = y[i]! * scale[i]!;
  return y;
}

/**
 * Mechanism mode for a failed pivot j: z with z_j = 1 and A·z ≈ 0 on DOFs 0..j (DOFs after j held
 * fixed). Returned in unscaled (physical) coordinates.
 */
export function nullVector(f: LdlFactor, j: number): Float64Array {
  const { n, L, scale } = f;
  const z = new Float64Array(n);
  z[j] = 1;
  for (let i = j - 1; i >= 0; i--) {
    let s = 0;
    for (let k = i + 1; k <= j; k++) s -= L[k * n + i]! * z[k]!;
    z[i] = s;
  }
  // Undo the scaling (x = S·z); a failed DOF with zero scale keeps its unit entry.
  for (let i = 0; i <= j; i++) {
    const si = scale[i]!;
    if (si !== 0) z[i] = z[i]! * si;
  }
  return z;
}
