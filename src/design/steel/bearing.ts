/**
 * Concentrated force on the side walls of a rectangular HSS: a steel truss chord that rests on its bottom face on a wall,
 * a plate or a beam. ANSI/AISC 360-22, ASD. Units: kips, in, ksi in the strengths; the allowable loads are returned in lb.
 *
 * The reaction enters through the bottom wall of the tube and is carried up by its two side walls (the webs, each of height
 * H and design thickness t), the situation of a matched-width (beta = 1) T-connection. The limit states are those of
 * Section J10 (Flanges and Webs with Concentrated Forces), which the Specification applies to the walls of HSS (J10, and
 * Section K1 and its Commentary for the HSS parameters), in the HSS form given by Wei and Packer, "Web Stability of
 * HSS Cross-Connections Under Transverse Compression", AISC Engineering Journal 58 (1), 2021, Table 1, equations 1 to 7
 * (the I-shape equations with tw = tf = t, d = H, k = 1.5 t and two walls). Pn is the nominal strength of both walls
 * together, lb the length of the bearing along the chord, lend the distance from the end of the chord to the near edge of
 * the bearing.
 *
 *   J10.2 web local yielding (Omega 1.50)
 *     lend > H (interior):  Pn = 2 Fy t (7.5 t + lb)          [Fy tw (5 k + lb) per wall, k = 1.5 t]  (J10-2)
 *     lend <= H (end):      Pn = 2 Fy t (3.75 t + lb)         [Fy tw (2.5 k + lb) per wall]           (J10-3)
 *   J10.3 web local crippling (Omega 2.00)
 *     lend >= H/2 (interior):             Pn = 1.6 t^2 [1 + 3 lb/H] sqrt(E Fy)                         (J10-4)
 *     lend < H/2 (end), lb/H <= 0.2:      Pn = 0.8 t^2 [1 + 3 lb/H] sqrt(E Fy)                         (J10-5a)
 *     lend < H/2 (end), lb/H > 0.2:       Pn = 0.8 t^2 [1 + (4 lb/H - 0.2)] sqrt(E Fy)                 (J10-5b)
 *     (Qf = 1, the value for a tube with no compressive stress in the chord; a compressed chord at the support would
 *     lower it, see K1.3 and the Commentary: the chord compression at a bearing is small and is not applied here)
 *   J10.5 web compression buckling (Omega 1.67), a pair of forces on both flanges, lb <= H:
 *     interior:  Pn = 48 t^3 sqrt(E Fy) / (H - 3 t)           end (lend < H/2):  Pn = 24 t^3 sqrt(E Fy) / (H - 3 t)  (J10-8)
 *
 * t is the design wall thickness (0.93 t_nom for ERW A500 and A513, t_nom for A1085: AISC 360-22 B4.2, the grade's
 * `tdesFactor`). The overall depth H is used for d (the Commentary allows the flat depth H - 3t, which gives a higher
 * crippling strength; H is the more conservative of the two). A bearing longer than H, or one that is not centred on the
 * tube walls, is outside what these equations were fitted to: each wall is then a column of Chapter E, not covered here.
 */
import { STEEL_E } from '@/steel/grades';
import type { HssSection } from '@/steel/section';

export const OMEGA_WALL_YIELDING = 1.5;
export const OMEGA_WALL_CRIPPLING = 2.0;
export const OMEGA_WALL_BUCKLING = 1.67;

export type HssWallLimitId = 'wall-yielding' | 'wall-crippling' | 'wall-buckling';

export interface HssWallLimit {
  id: HssWallLimitId;
  /** Plain name of the limit state. */
  name: string;
  /** Specification reference, e.g. 'AISC 360-22 J10.2, eq. J10-3'. */
  ref: string;
  /** Nominal strength Pn (both walls), lb. */
  Rn: number;
  Omega: number;
  /** Allowable load Pn / Omega, lb. */
  Ra: number;
}

export interface HssWallStrength {
  /** The bearing is at the end of the chord (the end equations apply). */
  end: boolean;
  /** Design wall thickness, depth, bearing length, in. */
  t: number;
  H: number;
  lb: number;
  limits: HssWallLimit[];
}

/**
 * Allowable concentrated load of the side walls of a rectangular HSS for a bearing of length `lb` (in), at the end of the
 * chord (`end`: the bearing is within H of the end for yielding and within H/2 for crippling and buckling; a chord that
 * ends on the support is always treated as an end) or along it.
 */
export function hssWallBearing(sec: HssSection, Fy: number, lb: number, end: boolean): HssWallStrength {
  const { t, H } = sec;
  const root = Math.sqrt(STEEL_E * Fy);
  const yielding = end ? 2 * Fy * t * (3.75 * t + lb) : 2 * Fy * t * (7.5 * t + lb);
  const ratio = lb / H;
  const crippling = end
    ? ratio <= 0.2
      ? 0.8 * t * t * (1 + 3 * ratio) * root
      : 0.8 * t * t * (1 + (4 * ratio - 0.2)) * root
    : 1.6 * t * t * (1 + 3 * ratio) * root;
  const limit = (id: HssWallLimitId, name: string, ref: string, Pn: number, Omega: number): HssWallLimit => ({ id, name, ref, Rn: Pn * 1000, Omega, Ra: (Pn * 1000) / Omega });
  const limits: HssWallLimit[] = [
    limit('wall-yielding', 'side wall local yielding', `AISC 360-22 J10.2, eq. ${end ? 'J10-3' : 'J10-2'} for HSS walls`, yielding, OMEGA_WALL_YIELDING),
    limit('wall-crippling', 'side wall local crippling', `AISC 360-22 J10.3, eq. ${end ? (ratio <= 0.2 ? 'J10-5a' : 'J10-5b') : 'J10-4'} for HSS walls`, crippling, OMEGA_WALL_CRIPPLING),
  ];
  if (lb <= H) {
    const buckling = ((end ? 24 : 48) * t ** 3 * root) / (H - 3 * t);
    limits.push(limit('wall-buckling', 'side wall compression buckling', 'AISC 360-22 J10.5, eq. J10-8 for HSS walls', buckling, OMEGA_WALL_BUCKLING));
  }
  return { end, t, H, lb, limits };
}
