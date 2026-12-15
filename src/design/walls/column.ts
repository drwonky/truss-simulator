/**
 * Column check of a stud or post (NDS 3.7): Fc' = Fc* CP with
 *   Fc* = Fc CD CF,  FcE = 0.822 Emin / (le/d)^2,  c = 0.8 (sawn lumber)
 * (CM = Ct = Ci = 1). The stability factor is the one the truss member checks use.
 * The axis with the larger le/d governs; le is the effective length of that axis (K = 1:
 * pinned ends, as a stud between plates or a post between a footing and a beam).
 */
import { columnStabilityFactor, criticalBucklingStress, MAX_SLENDERNESS } from '@/design/member';

export interface ColumnInput {
  /** Reference compression parallel to grain Fc, psi. */
  Fc: number;
  Emin: number;
  CD: number;
  /** Size factor on Fc (1 when none). */
  CF: number;
  /** Effective length, in, and least dimension of the section in the buckling direction, in. */
  le: number;
  d: number;
  /** Area carrying the load, in^2. */
  A: number;
}

export interface ColumnResult {
  FcStar: number;
  FcE: number;
  CP: number;
  /** Allowable stress Fc', psi. */
  Fcp: number;
  slenderness: number;
  /** Allowable load, lb. */
  capacity: number;
  /** Slenderness limit of NDS 3.7.1.4 (le/d <= 50) exceeded. */
  tooSlender: boolean;
}

export function columnCapacity(c: ColumnInput): ColumnResult {
  const FcStar = c.Fc * c.CD * c.CF;
  const slenderness = c.le / c.d;
  const FcE = criticalBucklingStress(c.Emin, slenderness);
  const CP = columnStabilityFactor(FcE, FcStar);
  const Fcp = FcStar * CP;
  return { FcStar, FcE, CP, Fcp, slenderness, capacity: Fcp * c.A, tooSlender: slenderness > MAX_SLENDERNESS };
}

/** Utilization of an axial load P (lb) on a column: P / capacity, or the slenderness excess when le/d > 50. */
export function columnRatio(P: number, c: ColumnInput): { ratio: number; result: ColumnResult } {
  const result = columnCapacity(c);
  const stress = result.tooSlender ? (result.slenderness / MAX_SLENDERNESS) * (P / result.capacity) : P / result.capacity;
  return { ratio: Math.max(stress, result.tooSlender ? result.slenderness / MAX_SLENDERNESS : 0), result };
}
