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
 * the smallest that passes; ca,min = 6 da (17.9.2, torqued cast-in anchors), edge distance and spacing checked.
 */
import { ANCHOR_STEELS, checkAnchorGroup, minimumEdgeAndSpacing, solveEmbedment, type AnchorGroupResult, type AnchorSteel, type Edges } from './aci';
import { hssSection } from '@/steel/section';
import { getSteelGrade } from '@/steel/grades';

export const STANDARD_PLATE_THICKNESS = [0.375, 0.5, 0.625, 0.75, 0.875, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export const PLATE_GRADES: Record<string, { label: string; Fy: number; Fu: number }> = {
  a36: { label: 'A36', Fy: 36000, Fu: 58000 },
  a572_50: { label: 'A572 Gr 50', Fy: 50000, Fu: 65000 },
};

/** AISC 360-22 Table J3.4 minimum edge distance from the centre of a standard hole to a sheared edge, in, by rod diameter. */
const EDGE_J34: Record<string, number> = { '0.5': 0.875, '0.625': 1.125, '0.75': 1.25, '0.875': 1.5, '1': 1.75, '1.25': 2.25, '1.5': 2.75 };

const ROD_SIZES = [0.625, 0.75, 0.875, 1, 1.25, 1.5];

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
export function designHssWeld(H: number, B: number, tDes: number, tPlate: number, T: number, V: number, M: number, FEXX = 70000): WeldDesign {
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
  return {
    size,
    min,
    max,
    required,
    length,
    phiRnPerIn,
    demandPerIn,
    ratio: demandPerIn / phiRnPerIn,
    ok: size <= maxSixteenth + 1e-9 && demandPerIn <= phiRnPerIn + 1e-9,
    equation: `phi Rn = 0.75 x 0.60 x 70 ksi x 0.7071 w = ${(0.75 * 0.6 * FEXX * 0.7071).toFixed(0)} w lb/in; L = ${length.toFixed(1)} in; demand sqrt((T/L + M/Sw)^2 + (V/L)^2) = ${demandPerIn.toFixed(0)} lb/in; w required ${required.toFixed(3)} in, minimum (J2.4, not above the tube wall) ${min} in, maximum (J2.2b) ${max.toFixed(3)} in`,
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

export interface BasePlateInput {
  /** HSS outside dimensions H x B and nominal wall tNom, in; grade id of src/steel/grades. */
  post: { H: number; B: number; tNom: number; gradeId?: string };
  fc: number;
  cases: BaseCase[];
  plateGrade?: 'a36' | 'a572_50';
  /** Rod grade to start with: 'f1554-36' (default); the design steps up to Gr 55 when Gr 36 cannot carry the demand. */
  rod?: 'f1554-36' | 'f1554-55' | 'f1554-105';
  /** Distance from the plate centre to the concrete edge of the pier / footing, in (default 12). */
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
}

export interface BasePlateDesign {
  ok: boolean;
  /** Plate: N along H, B along the tube width, thickness (rounded to a standard size), and the unrounded requirement. */
  plate: { N: number; B: number; t: number; tRequired: number; grade: string; Fy: number; governing: string };
  rods: { count: number; diameter: number; grade: string; hef: number; embedment: number; length: number; positions: { x: number; y: number }[]; gauge: { x: number; y: number }; caMin: number; edgeToPlate: number; spacingMin: number };
  weld: WeldDesign & { fexx: number };
  /** Footing requirement: depth hef + 3 in cover, and the minimum edge distance and A2. */
  footing: { minDepth: number; caMin: number; edge: number; A2: number };
  bearing: { fp: number; phiFp: number; ratio: number };
  aci: AnchorGroupResult | null;
  /** The calculation sheet lines. */
  calcs: string[];
  label: string;
  /** Overall ratio: the largest of the plate, bearing, weld and anchor ratios. */
  ratio: number;
  failures: string[];
}

function plateGeometry(post: BasePlateInput['post'], da: number): { c: number; e: number; N: number; B: number; xr: number; yr: number } {
  const e = Math.max(1.5, EDGE_J34[String(da)] ?? 1.5 * da + 0.5);
  const nutHalf = (da * 2 * 0.866) / 2 + 0.25;
  const c = Math.max(1.5, nutHalf + 0.5); // rod centre to the tube face: clear for the weld, the nut and a wrench
  return { c, e, N: post.H + 2 * (c + e), B: post.B + 2 * (c + e), xr: post.B / 2 + c, yr: post.H / 2 + c };
}

/** One design at a given footing edge distance (centre of the plate to the concrete edge). */
function designSteelBaseAt(inp: BasePlateInput): BasePlateDesign {
  const pg = PLATE_GRADES[inp.plateGrade ?? 'a36'] ?? PLATE_GRADES['a36']!;
  const grade = getSteelGrade(inp.post.gradeId ?? 'a500c');
  const sec = hssSection(inp.post.H, inp.post.B, inp.post.tNom, grade.tdesFactor);
  const failures: string[] = [];
  const edge = inp.footingEdge ?? 12;
  const fWidth = inp.footingWidth ?? 2 * edge;
  const rodOrder: string[] = inp.rod === 'f1554-105' ? ['f1554-105'] : inp.rod === 'f1554-55' ? ['f1554-55', 'f1554-105'] : ['f1554-36', 'f1554-55'];
  const edges: Edges = { left: edge, right: edge, bottom: edge, top: edge };
  let best: BasePlateDesign | null = null;
  const trials: BasePlateDesign[] = [];

  for (const steelId of rodOrder) {
    const steel: AnchorSteel = ANCHOR_STEELS[steelId]!;
    for (const da of ROD_SIZES) {
      const g = plateGeometry(inp.post, da);
      let N = g.N;
      let B = g.B;
      // grow the plate until the bearing check passes for the worst compression case
      const maxP = Math.max(0, ...inp.cases.map((c) => c.P));
      for (let it = 0; it < 40; it++) {
        const A1 = N * B;
        const c2 = Math.max(0, (fWidth - Math.max(N, B)) / 2);
        const A2 = (N + 2 * c2) * (B + 2 * c2);
        if (bearingStrength(inp.fc, A1, A2).phiPp >= maxP) break;
        N += 1;
        B += 1;
      }
      const A1 = N * B;
      const c2 = Math.max(0, (fWidth - Math.max(N, B)) / 2);
      const A2 = (N + 2 * c2) * (B + 2 * c2);
      const brg = bearingStrength(inp.fc, A1, A2);
      const xr = g.xr; // the rods stay beside the tube; a larger plate (bearing) grows around them
      const rods = [
        { x: -xr, y: -g.yr },
        { x: xr, y: -g.yr },
        { x: -xr, y: g.yr },
        { x: xr, y: g.yr },
      ];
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
      const bEff = Math.min(2 * g.c, g.e + (2 * xr) / 2);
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
          const f = Math.max(g.yr, xr);
          const mo = plateMoment(cs.P, cs.M, Nm, Math.max(N, B), f, mm, pg.Fy, 0.65 * 0.85 * inp.fc * Math.min(2, Math.sqrt(A2 / A1)));
          if (!mo.ok) failures.push(`Moment case ${cs.name}: ${mo.equation}`);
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
      const tPlate = roundUpThickness(Math.max(tReq, 0.375));
      // Weld: worst case over the cases (tension, shear, moment)
      for (const cs of inp.cases) {
        const T = cs.P < 0 ? -cs.P : 0;
        const w = designHssWeld(inp.post.H, inp.post.B, sec.t, tPlate, T, cs.V, cs.M);
        if (!worstWeld || w.size > worstWeld.size || (w.size === worstWeld.size && w.ratio > worstWeld.ratio)) worstWeld = w;
      }
      worstWeld ??= designHssWeld(inp.post.H, inp.post.B, sec.t, tPlate, 0, 0, 0);
      // Anchors: the hef that passes every case
      let hefReq = 12 * da; // practical minimum embedment 12 da for a headed F1554 rod
      let aciFail = false;
      for (const cr of caseResults) {
        if (cr.aciT <= 0 && cr.aciV <= 0) continue;
        const sol = solveEmbedment({ da, steel, fc: inp.fc, rods, edges, Tu: cr.aciT, Vu: cr.aciV, tensionRods: cr.tensRods, cracked: true, condition: inp.condition, grout: inp.grout ?? true, sdcCtoF: (inp.sdcCtoF ?? false) && cr.seismic, ha: (h) => h + 3 }, inp.maxHef ?? 30, 12 * da);
        if (!sol) {
          aciFail = true;
          break;
        }
        hefReq = Math.max(hefReq, sol.hef);
      }
      if (aciFail) continue;
      // Final worst-case ACI result at hefReq
      let worstAci: AnchorGroupResult | null = null;
      for (const cr of caseResults) {
        const r = checkAnchorGroup({ da, steel, hef: hefReq, ha: hefReq + 3, fc: inp.fc, rods, edges, Tu: cr.aciT, Vu: cr.aciV, tensionRods: cr.tensRods, cracked: true, condition: inp.condition, grout: inp.grout ?? true, sdcCtoF: (inp.sdcCtoF ?? false) && cr.seismic });
        if (!worstAci || r.ratio > worstAci.ratio) worstAci = r;
      }
      const lim = minimumEdgeAndSpacing(da);
      const caMin = lim.caMin;
      const edgeOk = edge - Math.max(xr, g.yr) >= lim.caMin - 1e-9;
      const maxFp = Math.max(0, ...inp.cases.map((c) => (c.P > 0 ? c.P / A1 : 0)));
      const bearingRatio = brg.Fp > 0 ? maxFp / (0.65 * brg.Fp) : 0;
      const rodLength = hefReq + (inp.grout ?? true ? 1.5 : 0.5) + tPlate + 1.5 * da + 0.75;
      const ratio = Math.max(worstAci?.ratio ?? 0, worstWeld.ratio, bearingRatio, tReq / tPlate);
      const designFailures = [...failures];
      if (!worstWeld.ok) designFailures.push('The fillet weld required exceeds the maximum permitted on the tube wall: thicken the tube wall or use a CJP weld.');
      if (!edgeOk) designFailures.push(`Rod edge distance ${(edge - Math.max(xr, g.yr)).toFixed(1)} in is less than ca,min = 6 da = ${lim.caMin.toFixed(1)} in (ACI 17.9.2): widen the footing.`);
      const ok = designFailures.length === 0 && ratio <= 1 + 1e-9;
      const tStr = (t: number): string => (t === 0.375 ? '3/8' : t === 0.625 ? '5/8' : t === 0.875 ? '7/8' : t === 1.125 ? '1-1/8' : t === 1.25 ? '1-1/4' : t === 1.5 ? '1-1/2' : t === 1.75 ? '1-3/4' : t === 0.5 ? '1/2' : t === 0.75 ? '3/4' : String(t));
      const dStr = da === 0.625 ? '5/8' : da === 0.75 ? '3/4' : da === 0.875 ? '7/8' : da === 1.25 ? '1-1/4' : da === 1.5 ? '1-1/2' : String(da);
      const nrm = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));
      const design: BasePlateDesign = {
        ok,
        plate: { N: Math.ceil(N * 2) / 2, B: Math.ceil(B * 2) / 2, t: tPlate, tRequired: tReq, grade: pg.label, Fy: pg.Fy / 1000, governing: tGov },
        rods: { count: 4, diameter: da, grade: steel.label, hef: hefReq, embedment: hefReq, length: Math.ceil(rodLength), positions: rods, gauge: { x: 2 * xr, y: 2 * g.yr }, caMin, edgeToPlate: g.e, spacingMin: lim.spacing },
        weld: { ...worstWeld, fexx: 70 },
        footing: { minDepth: hefReq + 3, caMin, edge, A2 },
        bearing: { fp: maxFp, phiFp: 0.65 * brg.Fp, ratio: bearingRatio },
        aci: worstAci,
        calcs: [
          `Post HSS ${inp.post.H} x ${inp.post.B} x ${inp.post.tNom} (${grade.label}), t_des = ${sec.t.toFixed(3)} in. Plate ${nrm(Math.ceil(N * 2) / 2)} x ${nrm(Math.ceil(B * 2) / 2)} (rods ${nrm(g.c)} in from the tube faces, edge distance ${g.e} in).`,
          brg.equation + `; phi_c Pp = ${brg.phiPp.toFixed(0)} lb.`,
          ...calcs,
          worstWeld.equation,
          ...(worstAci?.checks.map((c) => `${c.name} (ACI ${c.section}): demand ${c.demand.toFixed(0)} <= ${c.strength.toFixed(0)} lb, ratio ${c.ratio.toFixed(2)}. ${c.equation}`) ?? []),
        ],
        label: `PL ${tStr(tPlate)} x ${nrm(Math.ceil(N * 2) / 2)} x ${nrm(Math.ceil(B * 2) / 2)} ${pg.label}, 4 ${steel.label.replace('ASTM ', '')} ${dStr} in rods`,
        ratio,
        failures: designFailures,
      };
      trials.push(design);
      if (ok) {
        best = design;
        break;
      }
    }
    if (best) break;
  }
  if (best) return best;
  // No rod size passes: report the last trial, failing
  const last = trials[trials.length - 1];
  if (last) return { ...last, ok: false, failures: [...last.failures, 'No anchor rod size up to 1-1/2 in (F1554 Gr 36 / 55) carries the demand within the footing edge distance and embedment limits.'] };
  const g = plateGeometry(inp.post, 0.625);
  return {
    ok: false,
    plate: { N: g.N, B: g.B, t: 0.375, tRequired: 0, grade: pg.label, Fy: pg.Fy / 1000, governing: 'none' },
    rods: { count: 4, diameter: 0.625, grade: 'F1554', hef: 0, embedment: 0, length: 0, positions: [], gauge: { x: 0, y: 0 }, caMin: 0, edgeToPlate: g.e, spacingMin: 0 },
    weld: { ...designHssWeld(inp.post.H, inp.post.B, sec.t, 0.375, 0, 0, 0), fexx: 70 },
    footing: { minDepth: 0, caMin: 0, edge, A2: 0 },
    bearing: { fp: 0, phiFp: 0, ratio: 0 },
    aci: null,
    calcs: [],
    label: 'No steel base plate solution',
    ratio: Infinity,
    failures: ['No anchor rod solution: the anchor rod design fails for every size and grade in the list.'],
  };
}

/**
 * Design the welded HSS base plate, rods, weld and footing requirements for every case. The edge distance (plate centre to the
 * concrete edge of the pier or footing) starts at `footingEdge` (default 12 in) and is widened in 6 in steps while the
 * concrete breakout (narrow pier) does not pass; the edge that works is returned in `footing.edge` for the foundation design.
 */
export function designSteelBase(inp: BasePlateInput): BasePlateDesign {
  const start = inp.footingEdge ?? 12;
  let last: BasePlateDesign | null = null;
  for (let edge = start; edge <= Math.max(start, 60) + 1e-9; edge += 6) {
    const d = designSteelBaseAt({ ...inp, footingEdge: edge, footingWidth: inp.footingWidth && edge === start ? inp.footingWidth : 2 * edge });
    if (d.ok) {
      if (edge > start) d.calcs.unshift(`The footing edge distance (plate centre to concrete edge) was widened from ${start} in to ${edge} in for the concrete breakout (ACI 17.6.2).`);
      return d;
    }
    last = d;
  }
  return last!;
}
