/**
 * Welded steel base plate ("welded flange") for an HSS post anchored with rods (AISC Design Guide 1, 3rd edition,
 * AISC 360-22, ACI 318-19 Chapter 17). The HSS is fillet welded all around to a plate that is anchored by four cast-in
 * F1554 rods outside the tube walls. Strength design (LRFD) with the ASCE 7-22 section 2.3 combinations.
 *
 * Plate thickness (DG1 chapter 3, tp from the governing of):
 *   compression  cantilever m, n:  m = (N - 0.95 d)/2, n = (B - 0.95 b)/2, l = max(m, n); tp = l sqrt(2 Pu / (0.9 Fy B N)).
 *                The lambda n' term of the W-shape method is omitted for HSS (DG1 3.1.3); function `plateCompressionW`
 *                gives the W-shape form for completeness (n' = sqrt(d bf)/4, X, lambda).
 *   bearing      J8: Pp = 0.85 f'c A1 sqrt(A2/A1) <= 1.7 f'c A1, phi_c = 0.65.
 *   tension      plate bending about the line of the tube face: tp = sqrt(4 Tu x / (0.9 Fy b_eff)), x = rod to the tube face,
 *                b_eff = min(2x, e + g/2) (45 degree yield lines, e = rod to plate edge, g = rod gauge across the tube).
 *   moment       DG1 3.4: e = Mu/Pu, e_crit = N/2 - Pu/(2 qmax), qmax = phi_c Fp B; small eccentricity (e <= e_crit): bearing length
 *                Y = N - 2e; large eccentricity: Y = (f + N/2) - sqrt((f + N/2)^2 - 2 Pu (e + f)/qmax), rod tension Tu = qmax Y - Pu;
 *                bearing side tp = 1.5 m sqrt(fp/Fy) (Y >= m) or 2.11 sqrt(fp Y (m - Y/2)/Fy) (Y < m); tension side as above.
 * Weld: fillet all around, E70XX, AISC J2.4: phi Rn = 0.75 x 0.60 FEXX x 0.7071 w per inch (loading taken at the lowest
 * directional strength, theta = 0), minimum size Table J2.4 on the thicker part (the plate), maximum J2.2b on the tube wall.
 * Anchor rods: ACI 318-19 Chapter 17 (aci.ts), rod diameter and grade stepped up until every check passes; the embedment hef is
 * the smallest that passes; ca,min by the installation (snug-tight: the cover of 20.5.1.3; torqued: 6 da, ACI 17.9.2), edge distance and
 * spacing checked, and the strength checks (breakout, side-face blowout) use the actual edge distances of the concrete.
 *
 * Plate geometry (automatic): four rods (OSHA 29 CFR 1926.755(a)(1): a column has at least four anchor rods; it applies to structural steel
 * erection). The rod centre to the tube face is c = socket clearance on the heavy hex nut (ASME B18.2.2 across corners + a socket wall)
 * + the fillet weld leg + 1/8 in, rounded up to 1/16 in; the rod to the plate edge is e = AISC 360-22 Table J3.4 minimum edge distance
 * for the hole + the Table J3.5 increment C2 for an oversized hole (AISC DG1 Table 2.3 recommends oversized holes with a plate washer).
 * The plate is the post plus 2 (c + e), rounded up to 1/2 in. A plate size, a thickness or a rod diameter fixed by the user is used
 * exactly and checked: it passes or fails with a note and is never enlarged.
 */
import { ANCHOR_STEELS, HEAVY_HEX_AF, checkAnchorGroup, minimumEdgeAndSpacing, solveEmbedment, type AnchorGroupResult, type AnchorInstall, type AnchorSteel, type Edges } from './aci';
import { hssSection } from '@/steel/section';
import { getSteelGrade } from '@/steel/grades';

export const STANDARD_PLATE_THICKNESS = [0.375, 0.5, 0.625, 0.75, 0.875, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export const PLATE_GRADES: Record<string, { label: string; Fy: number; Fu: number }> = {
  a36: { label: 'A36', Fy: 36000, Fu: 58000 },
  a572_50: { label: 'A572 Gr 50', Fy: 50000, Fu: 65000 },
};

/** Rod diameters tried by the automatic design, in (a column anchor rod of 5/8 in is common for light posts; AISC DG1 suggests 3/4 in as the minimum for columns). */
const ROD_SIZES = [0.625, 0.75, 0.875, 1, 1.25, 1.5];

/** Choices offered to the user. */
export const PLATE_SIZE_CHOICES = [6, 8, 10, 12, 14];
export const PLATE_THICKNESS_CHOICES = [0.375, 0.5, 0.625, 0.75, 1];
export const ROD_DIAMETER_CHOICES = [0.5, 0.625, 0.75, 0.875, 1];

/**
 * AISC 360-22 Table J3.4: minimum distance from the centre of a standard hole to the edge of the connected part, in, by bolt diameter
 * (the single column of the 2010 and later editions: 1/2 -> 3/4, 5/8 -> 7/8, 3/4 -> 1, 7/8 -> 1-1/8, 1 -> 1-1/4, 1-1/8 -> 1-1/2, 1-1/4 -> 1-5/8, over 1-1/4: 1.25 d).
 * Recalled, not checked against the standard text: see docs/reference/base-plates.md.
 */
const EDGE_J34: Record<string, number> = { '0.5': 0.75, '0.625': 0.875, '0.75': 1, '0.875': 1.125, '1': 1.25, '1.125': 1.5, '1.25': 1.625 };
export const edgeJ34 = (da: number): number => EDGE_J34[String(da)] ?? 1.25 * da;

/** AISC 360-22 Table J3.5 edge distance increment C2 for an oversized hole, in (recalled): 1/16 up to 7/8 in, 1/8 for 1 in and larger. */
export const edgeIncrementJ35 = (da: number): number => (da <= 0.875 + 1e-9 ? 0.0625 : 0.125);

/**
 * Oversized anchor rod hole diameter, in. AISC Design Guide 1 Table 2.3 (recalled, not checked): 3/4 -> 1-5/16, 7/8 -> 1-9/16, 1 -> 1-13/16,
 * 1-1/4 -> 2-1/16, 1-1/2 -> 2-5/8. DG1 starts at 3/4 in; for 1/2 and 5/8 in rods the hole is taken as da + 5/16 in (an assumption).
 */
const HOLE_DG1: Record<string, number> = { '0.75': 1.3125, '0.875': 1.5625, '1': 1.8125, '1.25': 2.0625, '1.5': 2.625 };
export const anchorHole = (da: number): number => HOLE_DG1[String(da)] ?? da + 0.3125;

/** Width across corners of the heavy hex nut, in: the across-flats width of ASME B18.2.2 (HEAVY_HEX_AF) times 2/sqrt(3). */
export function nutAcrossCorners(da: number): number {
  const af = HEAVY_HEX_AF[String(da)];
  if (af === undefined) throw new Error(`no heavy hex nut size for a ${da} in rod`);
  return (af * 2) / Math.sqrt(3);
}

/** Outside diameter of a six-point socket for the heavy hex nut, in: the nut across corners + 0.3 in of socket wall (an assumption: check your socket). */
export const socketDiameter = (da: number): number => nutAcrossCorners(da) + 0.3;

/** Single-pass limit of a fillet weld, in: the usual AWS D1.1 single-pass maximum of 5/16 in for SMAW (not verified against the code text). */
export const SINGLE_PASS_FILLET = 5 / 16;

const ceilSixteenth = (v: number): number => Math.ceil(v * 16 - 1e-9) / 16;

/** The fillet leg assumed when the rods are placed, in: the largest weld the tube wall allows (J2.2b) in 1/16 steps, at most one pass. */
export function weldLegAllowance(tDes: number): number {
  return Math.max(0.0625, Math.min(SINGLE_PASS_FILLET, Math.floor(maxFilletWeld(tDes) * 16 + 1e-9) / 16));
}

/** Rod centre to the tube face c, in: socket radius + weld leg + 1/8 in, rounded up to 1/16 in. */
export function rodToTube(da: number, tDes: number): number {
  return ceilSixteenth(socketDiameter(da) / 2 + weldLegAllowance(tDes) + 0.125);
}

/** Rod centre to the plate edge e, in: Table J3.4 for the hole plus the Table J3.5 increment of the oversized hole. */
export const rodToEdge = (da: number): number => edgeJ34(da) + edgeIncrementJ35(da);

export const roundUpHalf = (v: number): number => Math.ceil(v * 2 - 1e-9) / 2;

/** Smallest plate that holds the four rods on a post: N along H, B along the tube width (rounded up to 1/2 in). */
export function minimumPlate(post: { H: number; B: number }, da: number, tDes: number): { N: number; B: number; c: number; e: number } {
  const c = rodToTube(da, tDes);
  const e = rodToEdge(da);
  return { N: roundUpHalf(post.H + 2 * (c + e)), B: roundUpHalf(post.B + 2 * (c + e)), c, e };
}

/** Whether a square plate of side `size` holds the four rods of diameter `da` on the post. */
export function plateSizeFits(post: { H: number; B: number; tNom: number; gradeId?: string }, da: number, size: number): boolean {
  const sec = hssSection(post.H, post.B, post.tNom, getSteelGrade(post.gradeId ?? 'a500c').tdesFactor);
  const m = minimumPlate(post, da, sec.t);
  return size >= Math.max(m.N, m.B) - 1e-9;
}

export const roundUpThickness = (t: number): number => STANDARD_PLATE_THICKNESS.find((s) => s >= t - 1e-9) ?? Math.ceil(t * 8) / 8;

/** Concrete bearing strength, J8: phi_c Pp for the plate area A1 on a pedestal of area A2 (psi, in^2): Pp = 0.85 f'c A1 sqrt(A2/A1) <= 1.7 f'c A1. */
export function bearingStrength(fc: number, A1: number, A2: number): { Pp: number; phiPp: number; Fp: number; ratioA: number; equation: string } {
  const ratioA = Math.min(Math.sqrt(A2 / A1), 2);
  const Pp = 0.85 * fc * A1 * ratioA;
  const phiPp = 0.65 * Pp;
  return { Pp, phiPp, Fp: 0.85 * fc * ratioA, ratioA, equation: `Pp = 0.85 f'c A1 sqrt(A2/A1) = 0.85 x ${fc} x ${A1.toFixed(1)} x ${ratioA.toFixed(3)} = ${Pp.toFixed(0)} lb (limit 1.7 f'c A1)` };
}

export interface CompressionPlate {
  m: number;
  n: number;
  l: number;
  /** Required thickness, in (unrounded). */
  tReq: number;
  equation: string;
}

/** DG1 3.1.3 for a rectangular HSS: cantilever dimensions m, n from 0.95 of the tube outside dimensions; tp = l sqrt(2 Pu / (0.9 Fy B N)). Pu in lb, Fy psi. */
export function plateCompressionHss(Pu: number, N: number, B: number, d: number, b: number, Fy: number): CompressionPlate {
  const m = (N - 0.95 * d) / 2;
  const n = (B - 0.95 * b) / 2;
  const l = Math.max(m, n, 0);
  const tReq = l * Math.sqrt((2 * Math.max(Pu, 0)) / (0.9 * Fy * B * N));
  return { m, n, l, tReq, equation: `m = (N - 0.95 d)/2 = ${m.toFixed(3)}, n = (B - 0.95 b)/2 = ${n.toFixed(3)}, l = ${l.toFixed(3)} in; tp = l sqrt(2 Pu / (0.9 Fy B N)) = ${l.toFixed(3)} sqrt(2 x ${Pu.toFixed(0)} / (0.9 x ${Fy} x ${B.toFixed(2)} x ${N.toFixed(2)})) = ${tReq.toFixed(3)} in` };
}

/** DG1 3.1.2 for a W-shape: l = max(m, n, lambda n'), with X = 4 d bf/(d + bf)^2 Pu/(phi Pp), lambda = 2 sqrt(X)/(1 + sqrt(1 - X)) <= 1, n' = sqrt(d bf)/4. */
export function plateCompressionW(Pu: number, N: number, B: number, d: number, bf: number, Fy: number, phiPp: number): CompressionPlate & { lambda: number; nPrime: number } {
  const m = (N - 0.95 * d) / 2;
  const n = (B - 0.8 * bf) / 2;
  const X = ((4 * d * bf) / (d + bf) ** 2) * (Pu / phiPp);
  const lambda = X >= 1 ? 1 : Math.min(1, (2 * Math.sqrt(X)) / (1 + Math.sqrt(1 - X)));
  const nPrime = Math.sqrt(d * bf) / 4;
  const l = Math.max(m, n, lambda * nPrime);
  const tReq = l * Math.sqrt((2 * Pu) / (0.9 * Fy * B * N));
  return { m, n, l, tReq, lambda, nPrime, equation: `m = ${m.toFixed(3)}, n = ${n.toFixed(3)}, n' = ${nPrime.toFixed(3)}, X = ${X.toFixed(3)}, lambda = ${lambda.toFixed(3)}; l = ${l.toFixed(3)}; tp = ${tReq.toFixed(3)} in` };
}

/** Plate thickness for the bending of the plate outside the tube face under one rod in tension: tp = sqrt(4 Tu x / (0.9 Fy b_eff)). Tu lb per rod. */
export function plateTension(Tu: number, x: number, bEff: number, Fy: number): { tReq: number; equation: string } {
  const tReq = Math.sqrt((4 * Tu * x) / (0.9 * Fy * bEff));
  return { tReq, equation: `tp = sqrt(4 Tu x / (0.9 Fy b_eff)) = sqrt(4 x ${Tu.toFixed(0)} x ${x.toFixed(2)} / (0.9 x ${Fy} x ${bEff.toFixed(2)})) = ${tReq.toFixed(3)} in` };
}

export interface MomentPlate {
  /** 'small' no rod tension (e <= e_crit) or 'large'. */
  eccentricity: 'small' | 'large' | 'tension';
  e: number;
  eCrit: number;
  Y: number;
  /** Total rod tension on the tension side, lb. */
  Tu: number;
  /** Bearing-side plate thickness, in. */
  tBearing: number;
  equation: string;
  /** False when no equilibrium (the plate is too small for the moment). */
  ok: boolean;
}

/** DG1 3.4: base plate under axial load Pu (lb, compression positive) and moment Mu (in-lb). N = plate dimension in the bending direction, B the other, f = distance from the plate centre to the rod line, m = cantilever of the bearing side, fcPhi = phi_c Fp (psi). */
export function plateMoment(Pu: number, Mu: number, N: number, B: number, f: number, m: number, Fy: number, fcPhi: number): MomentPlate {
  const qmax = fcPhi * B;
  if (Pu <= 0) {
    // Net uplift with a moment: the rods on one side carry |P|/2 + M/(2 f) each side (couple between the rod rows).
    const T = Math.abs(Pu) / 2 + Mu / (2 * f);
    return { eccentricity: 'tension', e: Infinity, eCrit: 0, Y: 0, Tu: T, tBearing: 0, equation: `Net uplift ${Math.abs(Pu).toFixed(0)} lb with M = ${Mu.toFixed(0)} in-lb: rod tension on the tension side = |P|/2 + M/(2 f) = ${T.toFixed(0)} lb (both rods)`, ok: true };
  }
  const e = Mu / Pu;
  const eCrit = N / 2 - Pu / (2 * qmax);
  if (e <= eCrit) {
    const Y = N - 2 * e;
    const fp = Pu / (B * Y);
    const tB = Y >= m ? 1.5 * m * Math.sqrt(fp / Fy) : 2.11 * Math.sqrt((fp * Y * (m - Y / 2)) / Fy);
    return { eccentricity: 'small', e, eCrit, Y, Tu: 0, tBearing: tB, equation: `e = Mu/Pu = ${e.toFixed(2)} in <= e_crit = N/2 - Pu/(2 qmax) = ${eCrit.toFixed(2)} in: small eccentricity, Y = N - 2e = ${Y.toFixed(2)} in, fp = ${fp.toFixed(0)} psi`, ok: true };
  }
  const a = f + N / 2;
  const disc = a * a - (2 * Pu * (e + f)) / qmax;
  if (disc < 0) return { eccentricity: 'large', e, eCrit, Y: 0, Tu: Infinity, tBearing: 0, equation: `e = ${e.toFixed(2)} in > e_crit = ${eCrit.toFixed(2)} in and no real solution for Y: plate too small for the moment`, ok: false };
  const Y = a - Math.sqrt(disc);
  const Tu = qmax * Y - Pu;
  const fp = fcPhi;
  const tB = Y >= m ? 1.5 * m * Math.sqrt(fp / Fy) : 2.11 * Math.sqrt((fp * Y * (m - Y / 2)) / Fy);
  return { eccentricity: 'large', e, eCrit, Y, Tu, tBearing: tB, equation: `e = ${e.toFixed(2)} in > e_crit = ${eCrit.toFixed(2)} in: large eccentricity, Y = (f + N/2) - sqrt((f + N/2)^2 - 2 Pu (e + f)/qmax) = ${Y.toFixed(2)} in, Tu = qmax Y - Pu = ${Tu.toFixed(0)} lb`, ok: true };
}

/** AISC 360-22 Table J2.4 minimum fillet weld size on the thicker part joined, in. */
export function minFilletWeld(tThick: number): number {
  if (tThick <= 0.25) return 0.125;
  if (tThick <= 0.5) return 0.1875;
  if (tThick <= 0.75) return 0.25;
  return 0.3125;
}

/** AISC 360-22 J2.2b maximum fillet size along the edge of a part of thickness t. */
export function maxFilletWeld(t: number): number {
  return t < 0.25 ? t : t - 0.0625;
}

export interface WeldDesign {
  /** Fillet size, in (sixteenths). */
  size: number;
  min: number;
  max: number;
  /** Required for the demand, in (before rounding). */
  required: number;
  length: number;
  /** Capacity per inch of the chosen weld, lb/in (phi Rn), and the demand, lb/in. */
  phiRnPerIn: number;
  demandPerIn: number;
  ratio: number;
  ok: boolean;
  equation: string;
  /** Number of passes of the fillet: 'single' up to the single-pass limit (5/16 in SMAW), otherwise 'multi-pass'. More passes do not raise the capacity above the tube wall (baseMetalPerIn). */
  passes: 'single' | 'multi';
  /** Strength of the tube wall base metal at the weld, lb per inch of weld (phi Rn): min(0.9 Fy t, 0.75 x 0.6 Fu t). */
  baseMetalPerIn: number;
  /** The leg size required for the demand (unrounded), the size used and the wording for the report. */
  legText: string;
}

/** A fillet leg that is a whole number of sixteenths as a fraction ('3/16', '1/4', '5/16'). */
function legString(v: number): string {
  const sixteenths = Math.round(v * 16);
  if (sixteenths <= 0 || Math.abs(v * 16 - sixteenths) > 1e-6) return v.toFixed(3);
  const g = sixteenths % 8 === 0 ? 8 : sixteenths % 4 === 0 ? 4 : sixteenths % 2 === 0 ? 2 : 1;
  return sixteenths / g === 16 / g ? '1' : `${sixteenths / g}/${16 / g}`;
}

/** Perimeter of the rectangular HSS weld all around, in (flat sides plus the corner arcs at the outside radius Ro = 2 t). */
export function hssWeldLength(H: number, B: number, tDes: number): number {
  const Ro = 2 * tDes;
  return 2 * (H + B) - (8 - 2 * Math.PI) * Ro;
}

/** Elastic section modulus of the weld group (a thin closed rectangle d x b) bending about the axis parallel to b: Sw = d^2/3 + b d, in^2. */
export function weldSectionModulus(d: number, b: number): number {
  return (d * d) / 3 + b * d;
}

/** HSS-to-plate fillet weld all around. Tension T (lb, uplift or 0), shear V (lb), moment M (in-lb) about the axis across the tube width b, depth d. */
export function designHssWeld(H: number, B: number, tDes: number, tPlate: number, T: number, V: number, M: number, FEXX = 70000, tubeFy = 50000, tubeFu = 62000): WeldDesign {
  const length = hssWeldLength(H, B, tDes);
  const Sw = weldSectionModulus(Math.max(H, B), Math.min(H, B));
  const fn = T / length + M / Sw; // normal to the weld, lb/in
  const fv = V / length;
  const demandPerIn = Math.hypot(fn, fv);
  const phiPerSixteenth = 0.75 * 0.6 * FEXX * 0.7071 * 0.0625; // lb/in per 1/16 in of leg
  const required = demandPerIn / (phiPerSixteenth * 16);
  // J2.2b maximum along the tube wall, in 1/16 steps; J2.4: the minimum size need not exceed the thickness of the thinner part (the tube wall)
  const max = maxFilletWeld(tDes);
  const maxSixteenth = Math.floor(max * 16 + 1e-9) / 16;
  const min = Math.min(minFilletWeld(tPlate), maxSixteenth);
  const size = Math.max(min, Math.ceil(required * 16 - 1e-9) / 16);
  const phiRnPerIn = phiPerSixteenth * size * 16;
  const baseMetalPerIn = Math.min(0.9 * tubeFy, 0.75 * 0.6 * tubeFu) * tDes;
  const passes: 'single' | 'multi' = Math.max(size, required) > SINGLE_PASS_FILLET + 1e-9 ? 'multi' : 'single';
  const capacityPerIn = Math.min(phiRnPerIn, baseMetalPerIn);
  const legText = `${required.toFixed(3)} in leg required, ${legString(size)} in used (${passes === 'multi' ? 'multi-pass' : 'single pass'})`;
  return {
    size,
    min,
    max,
    required,
    length,
    phiRnPerIn,
    demandPerIn,
    ratio: demandPerIn / capacityPerIn,
    ok: size <= maxSixteenth + 1e-9 && demandPerIn <= capacityPerIn + 1e-9,
    passes,
    baseMetalPerIn,
    legText,
    equation: `phi Rn = 0.75 x 0.60 x 70 ksi x 0.7071 w = ${(0.75 * 0.6 * FEXX * 0.7071).toFixed(0)} w lb/in; L = ${length.toFixed(1)} in; demand sqrt((T/L + M/Sw)^2 + (V/L)^2) = ${demandPerIn.toFixed(0)} lb/in; w required ${required.toFixed(3)} in, minimum (J2.4, not above the tube wall) ${min} in, maximum (J2.2b) ${max.toFixed(3)} in; ${legText}. Tube wall base metal at the weld: min(0.9 Fy, 0.75 x 0.6 Fu) t = ${baseMetalPerIn.toFixed(0)} lb/in: more passes or a larger leg do not raise the capacity above the tube wall strength (${Math.min(phiRnPerIn, baseMetalPerIn).toFixed(0)} lb/in governs)`,
  };
}

export interface BaseCase {
  name: string;
  /** Axial force, lb: compression positive. */
  P: number;
  /** Horizontal shear, lb. */
  V: number;
  /** Moment about the post base (resultant of both axes), in-lb. */
  M: number;
  /** Seismic-governed case (E in the combination). */
  seismic: boolean;
}

/** Clearance from the plate edge to the concrete edge, in, so a plate sits wholly on the top of the pier or stem (an assumption: construction tolerance and grout). */
export const PLATE_CLEARANCE = 1;

export interface BasePlateInput {
  /** HSS outside dimensions H x B and nominal wall tNom, in; grade id of src/steel/grades. */
  post: { H: number; B: number; tNom: number; gradeId?: string };
  fc: number;
  cases: BaseCase[];
  plateGrade?: 'a36' | 'a572_50';
  /** Rod grade to start with: 'f1554-36' (default); the design steps up to Gr 55 when Gr 36 cannot carry the demand. */
  rod?: 'f1554-36' | 'f1554-55' | 'f1554-105';
  /**
   * Distance from the plate centre to the concrete edge of the pier / footing, in. When given it is used exactly (a pier of a fixed diameter);
   * otherwise the smallest edge distance at which the plate fits on the concrete and every anchor check passes is found and returned
   * in `footing.edge` for the foundation design.
   */
  footingEdge?: number;
  /** Plan width of the footing under the plate (for A2), in (default 2 x footingEdge). */
  footingWidth?: number;
  /** Grout pad under the plate (default true: Vsa x 0.8, 17.7.1.3). */
  grout?: boolean;
  /** SDC C-F: concrete strengths x 0.75. */
  sdcCtoF?: boolean;
  /** Condition A (supplementary reinforcement) or B (default). */
  condition?: 'A' | 'B';
  maxHef?: number;
  /** Fixed by the user (undefined = automatic): the square plate side, in; the plate thickness, in; the anchor rod diameter, in. Used exactly and checked. */
  fixedPlate?: number;
  fixedThickness?: number;
  fixedRod?: number;
  /** Anchor installation: 'snug' (default: nuts snug tight, not torqued: ca,min is the cover) or 'torqued' (ca,min = 6 da). */
  install?: AnchorInstall;
}

/** What the user fixed and how it came out. */
export interface FixedBaseReport {
  what: 'plate size' | 'plate thickness' | 'rod diameter';
  ok: boolean;
  note: string;
}

export interface BasePlateDesign {
  ok: boolean;
  /** Plate: N along H, B along the tube width, thickness (rounded to a standard size), and the unrounded requirement. */
  plate: { N: number; B: number; t: number; tRequired: number; grade: string; Fy: number; governing: string; fixed: boolean; thicknessFixed: boolean; minN: number; minB: number };
  rods: { count: number; diameter: number; grade: string; hef: number; embedment: number; length: number; positions: { x: number; y: number }[]; gauge: { x: number; y: number }; caMin: number; edgeToPlate: number; spacingMin: number; toTube: number; install: AnchorInstall; fixed: boolean; rule: string; hole: number };
  weld: WeldDesign & { fexx: number };
  /** Footing requirement: depth hef + 3 in cover, the minimum edge distance, the centre to concrete edge used and A2. `minEdge` is the least edge for the plate and the rods; `edgeSetBy` says what set `edge`. */
  footing: { minDepth: number; caMin: number; edge: number; A2: number; minEdge: number; edgeSetBy: string };
  bearing: { fp: number; phiFp: number; ratio: number };
  aci: AnchorGroupResult | null;
  /** The calculation sheet lines. */
  calcs: string[];
  label: string;
  /** Overall ratio: the largest of the plate, bearing, weld and anchor ratios. */
  ratio: number;
  failures: string[];
  /** What the user fixed (plate size, thickness, rod diameter) with a pass or fail note each. */
  fixed: FixedBaseReport[];
}

/** Plate and rod geometry of one rod diameter: c rod to tube face, e rod to the plate edge (J3.4 + J3.5), N x B the smallest plate, xr and yr the rod coordinates. */
function plateGeometry(post: BasePlateInput['post'], da: number, tDes: number): { c: number; e: number; N: number; B: number; xr: number; yr: number } {
  const m = minimumPlate(post, da, tDes);
  return { c: m.c, e: m.e, N: m.N, B: m.B, xr: post.B / 2 + m.c, yr: post.H / 2 + m.c };
}

const tStr = (t: number): string => (t === 0.375 ? '3/8' : t === 0.625 ? '5/8' : t === 0.875 ? '7/8' : t === 1.125 ? '1-1/8' : t === 1.25 ? '1-1/4' : t === 1.5 ? '1-1/2' : t === 1.75 ? '1-3/4' : t === 0.5 ? '1/2' : t === 0.75 ? '3/4' : String(t));
const dStr = (da: number): string => (da === 0.5 ? '1/2' : da === 0.625 ? '5/8' : da === 0.75 ? '3/4' : da === 0.875 ? '7/8' : da === 1.25 ? '1-1/4' : da === 1.5 ? '1-1/2' : String(da));
const nrm = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** One design at a given footing edge distance (centre of the plate to the concrete edge). `edgeFixed`: the edge is the pier's own, so a plate or rod that does not fit is reported, not skipped. */
function designSteelBaseAt(inp: BasePlateInput, edgeFixed: boolean, steelId: string, da: number): BasePlateDesign | null {
  const pg = PLATE_GRADES[inp.plateGrade ?? 'a36'] ?? PLATE_GRADES['a36']!;
  const grade = getSteelGrade(inp.post.gradeId ?? 'a500c');
  const sec = hssSection(inp.post.H, inp.post.B, inp.post.tNom, grade.tdesFactor);
  const install = inp.install ?? 'snug';
  const failures: string[] = [];
  const edge = inp.footingEdge ?? 12;
  const fWidth = inp.footingWidth ?? 2 * edge;
  const edges: Edges = { left: edge, right: edge, bottom: edge, top: edge };
  {
    const steel: AnchorSteel = ANCHOR_STEELS[steelId]!;
    {
      const g = plateGeometry(inp.post, da, sec.t);
      const lim = minimumEdgeAndSpacing(da, install);
      let N = inp.fixedPlate ?? g.N;
      let B = inp.fixedPlate ?? g.B;
      const maxP = Math.max(0, ...inp.cases.map((c) => c.P));
      const trialFailures = [...failures];
      if (inp.fixedPlate) {
        if (inp.fixedPlate < Math.max(g.N, g.B) - 1e-9) {
          trialFailures.push(`The fixed plate ${nrm(inp.fixedPlate)} x ${nrm(inp.fixedPlate)} in is too small for four ${dStr(da)} in rods on a ${inp.post.H} x ${inp.post.B} post: the rods need ${nrm(g.c)} in to the tube face and ${nrm(g.e)} in to the plate edge (AISC Table J3.4 + J3.5), a plate of at least ${nrm(Math.max(g.N, g.B))} x ${nrm(Math.max(g.N, g.B))} in.`);
        }
      } else {
        // grow the plate until the bearing check passes for the worst compression case
        for (let it = 0; it < 40; it++) {
          const A1 = N * B;
          const c2 = Math.max(0, (fWidth - Math.max(N, B)) / 2);
          const A2 = (N + 2 * c2) * (B + 2 * c2);
          if (bearingStrength(inp.fc, A1, A2).phiPp >= maxP) break;
          N += 1;
          B += 1;
        }
      }
      const A1 = N * B;
      const c2 = Math.max(0, (fWidth - Math.max(N, B)) / 2);
      const A2 = (N + 2 * c2) * (B + 2 * c2);
      const brg = bearingStrength(inp.fc, A1, A2);
      const xr = g.xr; // the rods stay beside the tube; a larger plate (bearing, or the fixed size) grows around them
      const yr = g.yr;
      const rods = [
        { x: -xr, y: -yr },
        { x: xr, y: -yr },
        { x: -xr, y: yr },
        { x: xr, y: yr },
      ];
      // The smallest concrete half width: the plate sits wholly on it (plate edge + clearance), and the rods have their edge distance.
      const needPlate = Math.max(N, B) / 2 + PLATE_CLEARANCE;
      const needRods = Math.max(xr, yr) + lim.caMin;
      const minEdge = Math.max(needPlate, needRods);
      const edgeSetBy = needRods >= needPlate ? `the rods: ${nrm(Math.round(Math.max(xr, yr) * 100) / 100)} in from the centre + the edge distance ${lim.caMin.toFixed(2)} in (${install === 'snug' ? 'cover' : '6 da'})` : `the plate: ${nrm(Math.max(N, B))} in + ${PLATE_CLEARANCE} in each side`;
      if (edge < minEdge - 1e-9) {
        if (!edgeFixed) return null;
        trialFailures.push(`The concrete is too small: ${(2 * edge).toFixed(1)} in across, ${(2 * minEdge).toFixed(1)} in needed for the ${nrm(Math.max(N, B))} in plate and the rods (${edgeSetBy}).`);
      }
      const calcs: string[] = [];
      let tReq = 0;
      let tGov = 'minimum thickness (3/8 in)';
      let tensionPerRod = 0;
      let worstWeld: WeldDesign | null = null;
      const consider = (t: number, why: string): void => {
        if (t > tReq) {
          tReq = t;
          tGov = why;
        }
      };
      const eAct = Math.max(0, Math.min((N - inp.post.H) / 2, (B - inp.post.B) / 2) - g.c);
      const bEff = Math.min(2 * g.c, eAct + xr);
      const caseResults: { aciT: number; aciV: number; name: string; seismic: boolean; tensRods: { x: number; y: number }[] }[] = [];
      for (const cs of inp.cases) {
        // Compression
        if (cs.P > 0 && cs.M <= 0) {
          const pc = plateCompressionHss(cs.P, N, B, inp.post.H, inp.post.B, pg.Fy);
          consider(pc.tReq, `compression (${cs.name})`);
        }
        let Ttot = 0;
        if (cs.M > 0) {
          const Nm = Math.min(N, B);
          const mm = (Nm - 0.95 * Math.min(inp.post.H, inp.post.B)) / 2;
          const f = Math.max(yr, xr);
          const mo = plateMoment(cs.P, cs.M, Nm, Math.max(N, B), f, mm, pg.Fy, 0.65 * 0.85 * inp.fc * Math.min(2, Math.sqrt(A2 / A1)));
          if (!mo.ok) trialFailures.push(`Moment case ${cs.name}: ${mo.equation}`);
          if (mo.tBearing > 0) consider(mo.tBearing, `moment, bearing side (${cs.name})`);
          Ttot = Number.isFinite(mo.Tu) ? mo.Tu : 0;
          if (cs.name && calcs.length < 24) calcs.push(`${cs.name}: ${mo.equation}`);
        } else if (cs.P < 0) {
          Ttot = -cs.P;
        }
        if (Ttot > 0) {
          const nTens = cs.M > 0 ? 2 : 4;
          const perRod = Ttot / nTens;
          tensionPerRod = Math.max(tensionPerRod, perRod);
          const pt = plateTension(perRod, g.c, bEff, pg.Fy);
          consider(pt.tReq, `rod tension (${cs.name})`);
          if (calcs.length < 24) calcs.push(`${cs.name}: ${pt.equation}`);
        }
        caseResults.push({ aciT: Ttot, aciV: cs.V, name: cs.name, seismic: cs.seismic, tensRods: cs.M > 0 ? rods.slice(2) : rods });
      }
      const tPlate = inp.fixedThickness ?? roundUpThickness(Math.max(tReq, 0.375));
      if (inp.fixedThickness && tReq > inp.fixedThickness + 1e-9) trialFailures.push(`The fixed plate thickness ${tStr(inp.fixedThickness)} in is less than the ${tReq.toFixed(3)} in required (${tGov}): use a thicker plate or Auto.`);
      // Weld: worst case over the cases (tension, shear, moment)
      for (const cs of inp.cases) {
        const T = cs.P < 0 ? -cs.P : 0;
        const w = designHssWeld(inp.post.H, inp.post.B, sec.t, tPlate, T, cs.V, cs.M, 70000, grade.Fy * 1000, grade.Fu * 1000);
        if (!worstWeld || w.size > worstWeld.size || (w.size === worstWeld.size && w.ratio > worstWeld.ratio)) worstWeld = w;
      }
      worstWeld ??= designHssWeld(inp.post.H, inp.post.B, sec.t, tPlate, 0, 0, 0, 70000, grade.Fy * 1000, grade.Fu * 1000);
      // Anchors: the hef that passes every case
      const maxHef = inp.maxHef ?? 30;
      let hefReq = 12 * da; // practical minimum embedment 12 da for a headed F1554 rod
      let aciFail = false;
      for (const cr of caseResults) {
        if (cr.aciT <= 0 && cr.aciV <= 0) continue;
        const sol = solveEmbedment({ da, steel, fc: inp.fc, rods, edges, Tu: cr.aciT, Vu: cr.aciV, tensionRods: cr.tensRods, cracked: true, condition: inp.condition, grout: inp.grout ?? true, sdcCtoF: (inp.sdcCtoF ?? false) && cr.seismic, ha: (h) => h + 3 }, maxHef, 12 * da);
        if (!sol) {
          aciFail = true;
          break;
        }
        hefReq = Math.max(hefReq, sol.hef);
      }
      if (aciFail) {
        if (!inp.fixedRod && !edgeFixed) return null;
        hefReq = maxHef;
        trialFailures.push(`The ${dStr(da)} in anchor rods do not pass the ACI 318-19 Chapter 17 checks at the concrete edge distance of ${edge.toFixed(1)} in, even at the maximum embedment of ${maxHef} in.`);
      }
      // Final worst-case ACI result at hefReq
      let worstAci: AnchorGroupResult | null = null;
      for (const cr of caseResults) {
        const r = checkAnchorGroup({ da, steel, hef: hefReq, ha: hefReq + 3, fc: inp.fc, rods, edges, Tu: cr.aciT, Vu: cr.aciV, tensionRods: cr.tensRods, cracked: true, condition: inp.condition, grout: inp.grout ?? true, sdcCtoF: (inp.sdcCtoF ?? false) && cr.seismic });
        if (!worstAci || r.ratio > worstAci.ratio) worstAci = r;
      }
      const caMin = lim.caMin;
      const edgeOk = edge - Math.max(xr, yr) >= lim.caMin - 1e-9;
      const maxFp = Math.max(0, ...inp.cases.map((c) => (c.P > 0 ? c.P / A1 : 0)));
      const bearingRatio = brg.Fp > 0 ? maxFp / (0.65 * brg.Fp) : 0;
      const rodLength = hefReq + (inp.grout ?? true ? 1.5 : 0.5) + tPlate + 1.5 * da + 0.75;
      const ratio = Math.max(worstAci?.ratio ?? 0, worstWeld.ratio, bearingRatio, tReq / tPlate);
      const designFailures = [...trialFailures];
      if (!worstWeld.ok) designFailures.push('The fillet weld required exceeds the maximum permitted on the tube wall, or the tube wall base metal at the weld: thicken the tube wall or use a CJP weld.');
      if (!edgeOk) designFailures.push(`Rod edge distance ${(edge - Math.max(xr, yr)).toFixed(1)} in is less than ca,min = ${lim.caMin.toFixed(2)} in (ACI 17.9.2, ${install === 'snug' ? 'cover' : '6 da'}): widen the concrete.`);
      if (inp.fixedPlate && bearingRatio > 1 + 1e-9) designFailures.push(`The fixed plate ${nrm(inp.fixedPlate)} x ${nrm(inp.fixedPlate)} in does not carry the bearing on the concrete (J8): ${(bearingRatio * 100).toFixed(0)}% of the strength.`);
      const ok = designFailures.length === 0 && ratio <= 1 + 1e-9;
      const fixed: FixedBaseReport[] = [];
      const plateOutN = inp.fixedPlate ?? Math.ceil(N * 2) / 2;
      const plateOutB = inp.fixedPlate ?? Math.ceil(B * 2) / 2;
      if (inp.fixedPlate) {
        const bad = designFailures.filter((f) => f.startsWith('The fixed plate ') && f.includes(`${nrm(inp.fixedPlate!)} x ${nrm(inp.fixedPlate!)} in`));
        fixed.push({ what: 'plate size', ok: bad.length === 0, note: bad.length ? `Plate size fixed at ${nrm(inp.fixedPlate)} x ${nrm(inp.fixedPlate)} in by the user: fails. ${bad.join(' ')}` : `Plate size fixed at ${nrm(inp.fixedPlate)} x ${nrm(inp.fixedPlate)} in by the user: passes (the ${dStr(da)} in rods need ${nrm(Math.max(g.N, g.B))} x ${nrm(Math.max(g.N, g.B))} in at least; bearing ${(bearingRatio * 100).toFixed(0)}%).` });
      }
      if (inp.fixedThickness) {
        const bad = tReq > inp.fixedThickness + 1e-9;
        fixed.push({ what: 'plate thickness', ok: !bad, note: bad ? `Plate thickness fixed at ${tStr(inp.fixedThickness)} in by the user: fails, ${tReq.toFixed(3)} in required (${tGov}); choose a thicker plate or Auto.` : `Plate thickness fixed at ${tStr(inp.fixedThickness)} in by the user: passes, ${tReq.toFixed(3)} in required (${tGov}).` });
      }
      if (inp.fixedRod) {
        const bad = designFailures.filter((f) => f.includes('anchor rods') || f.includes('Rod edge distance') || f.includes('too small for four'));
        const aciText = worstAci ? `${(worstAci.ratio * 100).toFixed(0)}% (${worstAci.governing})` : 'no demand';
        fixed.push({ what: 'rod diameter', ok: bad.length === 0 && (worstAci?.ratio ?? 0) <= 1 + 1e-9, note: bad.length || (worstAci?.ratio ?? 0) > 1 + 1e-9 ? `Rod diameter fixed at ${dStr(da)} in by the user: fails. ${bad.join(' ')} Anchor checks ${aciText}.` : `Rod diameter fixed at ${dStr(da)} in by the user: passes, anchor checks ${aciText}${da < 0.75 ? ' (AISC DG1 suggests 3/4 in as the minimum for columns; 5/8 in is common for light posts)' : ''}.` });
      }
      const geomLine = `Rod layout (four rods, OSHA 29 CFR 1926.755(a)(1) minimum for columns in steel erection): c = socket OD ${socketDiameter(da).toFixed(3)} in (nut across corners ${nutAcrossCorners(da).toFixed(3)} + 0.3) / 2 + weld leg ${weldLegAllowance(sec.t)} in + 1/8 in = ${(socketDiameter(da) / 2 + weldLegAllowance(sec.t) + 0.125).toFixed(3)} -> ${g.c} in from the tube face; e = Table J3.4 ${edgeJ34(da)} in + J3.5 C2 ${edgeIncrementJ35(da)} in (oversized hole ${anchorHole(da)} in, DG1 Table 2.3) = ${g.e.toFixed(4)} in; the smallest plate is ${inp.post.H} + 2 (${g.c} + ${g.e.toFixed(4)}) = ${(inp.post.H + 2 * (g.c + g.e)).toFixed(2)} -> ${nrm(Math.max(g.N, g.B))} x ${nrm(Math.max(g.N, g.B))} in. ${lim.rule}.`;
      const design: BasePlateDesign = {
        ok,
        plate: { N: plateOutN, B: plateOutB, t: tPlate, tRequired: tReq, grade: pg.label, Fy: pg.Fy / 1000, governing: tGov, fixed: !!inp.fixedPlate, thicknessFixed: !!inp.fixedThickness, minN: g.N, minB: g.B },
        rods: { count: 4, diameter: da, grade: steel.label, hef: hefReq, embedment: hefReq, length: Math.ceil(rodLength), positions: rods, gauge: { x: 2 * xr, y: 2 * yr }, caMin, edgeToPlate: g.e, spacingMin: lim.spacing, toTube: g.c, install, fixed: !!inp.fixedRod, rule: lim.rule, hole: anchorHole(da) },
        weld: { ...worstWeld, fexx: 70 },
        footing: { minDepth: hefReq + 3, caMin, edge, A2, minEdge, edgeSetBy: edge > minEdge + 1e-9 && !edgeFixed ? `the anchor strength (concrete breakout, side-face blowout or pryout): ${nrm(edge)} in from the centre, more than the ${nrm(minEdge)} in the plate and the rods need (${edgeSetBy})` : edgeSetBy },
        bearing: { fp: maxFp, phiFp: 0.65 * brg.Fp, ratio: bearingRatio },
        aci: worstAci,
        calcs: [
          `Post HSS ${inp.post.H} x ${inp.post.B} x ${inp.post.tNom} (${grade.label}), t_des = ${sec.t.toFixed(3)} in. Plate ${nrm(plateOutN)} x ${nrm(plateOutB)}${inp.fixedPlate ? ' (fixed by the user)' : ''} (rods ${nrm(g.c)} in from the tube faces, ${nrm(Math.round(eAct * 1000) / 1000)} in to the plate edge).`,
          geomLine,
          brg.equation + `; phi_c Pp = ${brg.phiPp.toFixed(0)} lb.`,
          ...calcs,
          worstWeld.equation,
          `Weld: ${worstWeld.legText}. The tube wall (A500 base metal) limits the weld group, not the number of passes.`,
          ...(worstAci?.checks.map((c) => `${c.name} (ACI ${c.section}): demand ${c.demand.toFixed(0)} <= ${c.strength.toFixed(0)} lb, ratio ${c.ratio.toFixed(2)}. ${c.equation}`) ?? []),
          `Concrete edge distance ${edge.toFixed(1)} in from the plate centre (least ${minEdge.toFixed(1)} in for the plate and rods, set by ${edgeSetBy}); breakout and side-face blowout use these edge distances.`,
          ...fixed.map((f) => f.note),
        ],
        label: `PL ${tStr(tPlate)} x ${nrm(plateOutN)} x ${nrm(plateOutB)} ${pg.label}, 4 ${steel.label.replace('ASTM ', '')} ${dStr(da)} in rods`,
        ratio,
        failures: designFailures,
        fixed,
      };
      return design;
    }
  }
}

/** The concrete half widths tried when the edge distance is not given, in: 0.5 in steps to 12, 1 in to 24, 2 in to 60. */
const EDGE_STEPS: number[] = (() => {
  const out: number[] = [];
  for (let e = 3; e <= 12; e += 0.5) out.push(e);
  for (let e = 13; e <= 24; e += 1) out.push(e);
  for (let e = 26; e <= 60; e += 2) out.push(e);
  return out;
})();

/**
 * Design the welded HSS base plate, rods, weld and footing requirements for every case. When `footingEdge` is given (a pier of a fixed
 * diameter) it is the concrete edge distance used; otherwise the smallest edge distance (plate centre to concrete edge, 0.5 in steps)
 * at which the plate sits on the concrete, the rods have their edge distance and every anchor check passes is returned in `footing.edge`:
 * the foundation makes its stem, pilaster or pier at least 2 x that wide.
 */
export function designSteelBase(inp: BasePlateInput): BasePlateDesign {
  const rodOrder: string[] = inp.rod === 'f1554-105' ? ['f1554-105'] : inp.rod === 'f1554-55' ? ['f1554-55', 'f1554-105'] : ['f1554-36', 'f1554-55'];
  const rodSizes = inp.fixedRod ? [inp.fixedRod] : ROD_SIZES;
  const stub = (): BasePlateDesign => {
    const pg = PLATE_GRADES[inp.plateGrade ?? 'a36'] ?? PLATE_GRADES['a36']!;
    const grade = getSteelGrade(inp.post.gradeId ?? 'a500c');
    const sec0 = hssSection(inp.post.H, inp.post.B, inp.post.tNom, grade.tdesFactor);
    const g = plateGeometry(inp.post, inp.fixedRod ?? 0.625, sec0.t);
    return {
      ok: false,
      plate: { N: g.N, B: g.B, t: 0.375, tRequired: 0, grade: pg.label, Fy: pg.Fy / 1000, governing: 'none', fixed: false, thicknessFixed: false, minN: g.N, minB: g.B },
      rods: { count: 4, diameter: inp.fixedRod ?? 0.625, grade: 'F1554', hef: 0, embedment: 0, length: 0, positions: [], gauge: { x: 0, y: 0 }, caMin: 0, edgeToPlate: g.e, spacingMin: 0, toTube: g.c, install: inp.install ?? 'snug', fixed: !!inp.fixedRod, rule: '', hole: anchorHole(inp.fixedRod ?? 0.625) },
      weld: { ...designHssWeld(inp.post.H, inp.post.B, sec0.t, 0.375, 0, 0, 0), fexx: 70 },
      footing: { minDepth: 0, caMin: 0, edge: inp.footingEdge ?? 12, A2: 0, minEdge: 0, edgeSetBy: '' },
      bearing: { fp: 0, phiFp: 0, ratio: 0 },
      aci: null,
      calcs: [],
      label: 'No steel base plate solution',
      ratio: Infinity,
      failures: ['No anchor rod solution: the anchor rod design fails for every size and grade in the list.'],
      fixed: [],
    };
  };
  let last: BasePlateDesign | null = null;
  const fixedEdge = inp.footingEdge !== undefined;
  // The smallest rod (and grade) that works, at the smallest concrete width it works at: a larger rod is not chosen just to save concrete.
  for (const steelId of rodOrder) {
    for (const da of rodSizes) {
      if (fixedEdge) {
        const d = designSteelBaseAt(inp, true, steelId, da);
        if (d?.ok) return d;
        if (d && (!last || d.ratio < last.ratio - 1e-6)) last = d;
        continue;
      }
      for (const edge of EDGE_STEPS) {
        const d = designSteelBaseAt({ ...inp, footingEdge: edge }, false, steelId, da);
        if (!d) continue;
        if (d.ok) return d;
        // The failing design that comes closest (the smallest concrete width among equals): when the plate the user fixed is the problem, a wider footing does not help and the foundation keeps a sensible size.
        if (!last || d.ratio < last.ratio - 1e-6) last = d;
      }
    }
  }
  if (last) return { ...last, ok: false, failures: [...last.failures, ...(last.failures.length === 0 ? ['No anchor rod size up to 1-1/2 in (F1554 Gr 36 / 55) carries the demand within the footing edge distance and embedment limits.'] : [])] };
  return stub();
}
