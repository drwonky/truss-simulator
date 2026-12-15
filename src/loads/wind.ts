/**
 * ASCE 7-22 wind loads on a low-rise building (mean roof height h <= 60 ft, gable roof), pure functions.
 * Units: mph, ft, psf, degrees at the API of the formula helpers; `windDemand` takes the inches of
 * BuildingGeometry (src/building/contract.ts) and returns psf and lb.
 *
 * Parts of the standard used
 *  - 26.10 velocity pressure: qh = 0.00256 Kh Kzt Ke V^2 (Eq. 26.10-1). Kd is NOT in qh in 7-22; it is in
 *    the pressure equations: p = qh Kd [(GCpf) - (GCpi)] (Eq. 28.3-1) and p = qh Kd [(GCp) - (GCpi)]
 *    (Eq. 30.3-1). Kd = 0.85 for buildings (Table 26.6-1).
 *  - Kz (Table 26.10-1, Table 26.11-1): Kz = 2.41 (z/zg)^(2/alpha) for 15 ft <= z <= zg, evaluated at z = 15 ft
 *    below 15 ft. 7-22 constants: B alpha 7.5 zg 3280 ft, C 9.8 / 2460 ft, D 11.5 / 1935 ft (7-16 had
 *    7.0/1200, 9.5/900, 11.5/700 and 2.01 as the factor).
 *  - Chapter 28 Part 1, the envelope procedure for low-rise buildings: GCpf of Figure 28.3-1 (Load Case A
 *    transverse, B longitudinal), zone width a, the horizontal force and the minimum design wind load.
 *  - Chapter 30 Part 1, components and cladding, h <= 60 ft: GCp of Figures 30.3-1 (walls) and 30.3-2A to
 *    30.3-2D (gable roofs) as log-linear curves in the effective wind area, the 16 psf minimum (30.2.2).
 *
 * VERIFICATION STATUS (the standard itself is not available to the app's authors; every value below was
 * checked against the sources listed, or is marked UNVERIFIED):
 *  - Kz formula, alpha and zg, Kd moved from qh to the pressure equations: S. K. Ghosh Associates, "Ever-changing
 *    structural provisions of our building codes - wind" (ICC Spring Interchange 2023) and the ICC "Demystifying
 *    Loads" 2024 slides. The tabulated Kz at 15 ft (B 0.57, C 0.85, D 1.04) reproduce from the formula.
 *  - GCpf rows 0-5 and 20 degrees (Load Case A) and the Load Case B row, the Exposure B Kz >= 0.70 rule of the
 *    envelope procedure, the minimum 16 / 8 psf: StructSuite worked example for 7-22 Chapter 28 (secondary).
 *    The 30-45 and 90 degree rows are UNVERIFIED (from the ASCE 7-10 / 7-16 figure as remembered).
 *  - C&C GCp curves of Figures 30.3-1 and 30.3-2A to 2D and the zone layouts: the open-source calculator
 *    oasiseng/roof-wind-calculator (MIT; the author states it was checked against the printed figures and the
 *    2024 IRC table). Cross-checked: the 7-22 zone 3 minimum-area values -3.0 (20 to 27 degrees) and -2.5 (27 to 45
 *    degrees) quoted in the FEMA ASCE 7-22 wind fact sheet. The other curve values are UNVERIFIED against the standard.
 *  - GCpi (Table 26.13-1: 0.18 enclosed, 0.55 partially enclosed, 0 open), Ke = exp(-0.0000362 ze) (Table 26.9-1).
 *  - UNVERIFIED: the Case B roof zone boundary h/2 (used only for the average roof uplift of the longitudinal
 *    direction), the 28.3 section numbers of the minimum load and of the "not less than neglecting the roof"
 *    rule, the torsional load cases (Figure 28.3-2, not computed).
 */
import type { BuildingGeometry, LateralDirection, WindDemand } from '@/building/contract';
import type { RiskCategory } from './snow';

export type WindExposure = 'B' | 'C' | 'D';
export type WindEnclosure = 'enclosed' | 'partially-enclosed' | 'open';

export interface WindInput {
  /** Basic wind speed V for the risk category, mph (7-22 maps are per risk category; read it from the ASCE 7 Hazard Tool). */
  V: number;
  /** Risk category I to IV. Informational: 7-22 gives V per risk category, so it is not applied again. */
  riskCategory: RiskCategory;
  exposure: WindExposure;
  /** Topographic factor Kzt (26.8), default 1. */
  Kzt: number;
  /** Ground elevation factor Ke (Table 26.9-1), default 1 (always permitted). */
  Ke: number;
  enclosure: WindEnclosure;
  /** The truss load cases use the end zone coefficients (2E, 3E) instead of the interior zones (2, 3): for the trusses within 2a of a gable end. */
  endZoneTruss: boolean;
}

export const DEFAULT_WIND_INPUT: WindInput = {
  V: 115,
  riskCategory: 'II',
  exposure: 'C',
  Kzt: 1,
  Ke: 1,
  enclosure: 'enclosed',
  endZoneTruss: false,
};

export const WIND_ENCLOSURES: { id: WindEnclosure; label: string }[] = [
  { id: 'enclosed', label: 'Enclosed (GCpi +/-0.18)' },
  { id: 'partially-enclosed', label: 'Partially enclosed (GCpi +/-0.55)' },
  { id: 'open', label: 'Open (GCpi 0)' },
];

/** Wind directionality factor Kd for buildings, MWFRS and C&C (Table 26.6-1). */
export const KD = 0.85;
/** Internal pressure coefficient magnitude (Table 26.13-1). */
export const GCPI: Record<WindEnclosure, number> = { enclosed: 0.18, 'partially-enclosed': 0.55, open: 0 };

/** Table 26.11-1 terrain exposure constants of ASCE 7-22. */
export const WIND_EXPOSURE_CONSTANTS: Record<WindExposure, { alpha: number; zg: number }> = {
  B: { alpha: 7.5, zg: 3280 },
  C: { alpha: 9.8, zg: 2460 },
  D: { alpha: 11.5, zg: 1935 },
};

/** Velocity pressure exposure coefficient Kz at height z (ft): Table 26.10-1 as a formula. z below 15 ft uses 15 ft. */
export function kz(z: number, exposure: WindExposure): number {
  const { alpha, zg } = WIND_EXPOSURE_CONSTANTS[exposure];
  const zz = Math.min(Math.max(z, 15), zg);
  return 2.41 * (zz / zg) ** (2 / alpha);
}

/**
 * Kh of the envelope procedure (Chapter 28 Part 1): Exposure B takes Kz = 0.70 instead of the smaller tabulated
 * value (Table 26.10-1 footnote, low-rise MWFRS only; not used for components and cladding).
 */
export function kzEnvelope(z: number, exposure: WindExposure): number {
  const k = kz(z, exposure);
  return exposure === 'B' ? Math.max(k, 0.7) : k;
}

/** Velocity pressure qz = 0.00256 Kz Kzt Ke V^2, psf (Eq. 26.10-1, 7-22: no Kd). */
export function velocityPressure(V: number, Kz: number, Kzt = 1, Ke = 1): number {
  return 0.00256 * Kz * Kzt * Ke * V * V;
}

/** Ke = e^(-0.0000362 ze) with ze the ground elevation above sea level in ft (Table 26.9-1); 1 is always permitted. */
export function groundElevationFactor(elevationFt: number): number {
  return Math.exp(-0.0000362 * Math.max(0, elevationFt));
}

/* ------------------------------------------------------------------ */
/* Chapter 28: the envelope procedure                                  */
/* ------------------------------------------------------------------ */

export type MwfrsZone = '1' | '2' | '3' | '4' | '5' | '6' | '1E' | '2E' | '3E' | '4E' | '5E' | '6E';
export type TransverseZone = '1' | '2' | '3' | '4' | '1E' | '2E' | '3E' | '4E';

/** Edge strip width a (Figure 28.3-1 note): the smaller of 10% of the least horizontal dimension and 0.4 h, not less than 4% of the least dimension or 3 ft. */
export function edgeZoneWidth(leastDimensionFt: number, hFt: number): number {
  return Math.max(Math.min(0.1 * leastDimensionFt, 0.4 * hFt), 0.04 * leastDimensionFt, 3);
}

/**
 * GCpf, Load Case A (wind normal to the ridge, "transverse"), by roof angle. Rows are the table columns
 * 0-5 degrees (angle 5), 20, 30-45 (angle 30) and 90; between the rows the values are interpolated linearly
 * as the figure permits. Zone 1 windward wall, 2 windward roof, 3 leeward roof, 4 leeward wall; E = end zone.
 * Rows 5 and 20: checked (see the file header). Rows 30 and 90: UNVERIFIED.
 */
const GCPF_A_ROWS: { theta: number; v: Record<TransverseZone, number> }[] = [
  { theta: 5, v: { '1': 0.4, '2': -0.69, '3': -0.37, '4': -0.29, '1E': 0.61, '2E': -1.07, '3E': -0.53, '4E': -0.43 } },
  { theta: 20, v: { '1': 0.53, '2': -0.69, '3': -0.48, '4': -0.43, '1E': 0.8, '2E': -1.07, '3E': -0.69, '4E': -0.64 } },
  { theta: 30, v: { '1': 0.56, '2': 0.21, '3': -0.43, '4': -0.37, '1E': 0.69, '2E': 0.27, '3E': -0.53, '4E': -0.48 } },
  { theta: 90, v: { '1': 0.56, '2': 0.56, '3': -0.37, '4': -0.37, '1E': 0.69, '2E': 0.69, '3E': -0.48, '4E': -0.48 } },
];

/** GCpf of Load Case A at roof angle theta (degrees). Angles under 5 use the 0-5 column. */
export function gcpfTransverse(thetaDeg: number): Record<TransverseZone, number> {
  const rows = GCPF_A_ROWS;
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  if (thetaDeg <= first.theta) return { ...first.v };
  if (thetaDeg >= last.theta) return { ...last.v };
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i]!;
    const b = rows[i + 1]!;
    if (thetaDeg <= b.theta) {
      const t = (thetaDeg - a.theta) / (b.theta - a.theta);
      const out = {} as Record<TransverseZone, number>;
      for (const z of Object.keys(a.v) as TransverseZone[]) out[z] = a.v[z] + (b.v[z] - a.v[z]) * t;
      return out;
    }
  }
  return { ...last.v };
}

/** GCpf, Load Case B (wind parallel to the ridge, "longitudinal"): one row for every roof angle. Zones 1 and 4 are the side walls, 5 and 6 the end walls. */
export const GCPF_LONGITUDINAL: Record<MwfrsZone, number> = {
  '1': -0.45, '2': -0.69, '3': -0.37, '4': -0.45, '5': 0.4, '6': -0.29,
  '1E': -0.48, '2E': -1.07, '3E': -0.53, '4E': -0.48, '5E': 0.61, '6E': -0.43,
};

/** Chapter 28 minimum design wind load (separate load case): 16 psf on the wall area and 8 psf on the roof area, projected normal to the wind. */
export const MIN_WALL_PSF = 16;
export const MIN_ROOF_PSF = 8;

/** Mean roof height h, ft: the eave height for roof angles of 10 degrees or less, else the average of the eave and the ridge. */
export function meanRoofHeightFt(g: Pick<BuildingGeometry, 'eaveHeight' | 'ridgeHeight' | 'roofAngleDeg'>): number {
  return (g.roofAngleDeg <= 10 ? g.eaveHeight : (g.eaveHeight + g.ridgeHeight) / 2) / 12;
}

/* ------------------------------------------------------------------ */
/* Chapter 30 Part 1: components and cladding                          */
/* ------------------------------------------------------------------ */

/** A GCp curve: constant at v1 up to A1 (ft2), log-linear to v2 at A2, constant beyond. */
export interface GcpCurve {
  A1: number;
  v1: number;
  A2: number;
  v2: number;
}
const curve = (A1: number, v1: number, A2: number, v2: number): GcpCurve => ({ A1, v1, A2, v2 });

/** GCp at effective wind area A (ft2) on a curve. */
export function gcpAt(c: GcpCurve, A: number): number {
  if (A <= c.A1) return c.v1;
  if (A >= c.A2) return c.v2;
  return c.v1 + ((c.v2 - c.v1) * (Math.log10(A) - Math.log10(c.A1))) / (Math.log10(c.A2) - Math.log10(c.A1));
}

export type RoofFigure = '30.3-2A' | '30.3-2B' | '30.3-2C' | '30.3-2D';

export interface RoofGcp {
  figure: RoofFigure;
  range: string;
  /** Positive (toward the surface) and negative curves per zone. */
  positive: GcpCurve;
  z1: GcpCurve;
  z2: GcpCurve;
  z3: GcpCurve;
  /** Zone 1' (interior of a low-slope roof, Figure 30.3-2A only). */
  z1p?: GcpCurve;
}

/** Gable roof GCp curves of ASCE 7-22 (see the header for the verification status). */
export const ROOF_GCP: Record<RoofFigure, RoofGcp> = {
  '30.3-2A': { figure: '30.3-2A', range: 'slope up to 7 degrees', positive: curve(10, 0.3, 100, 0.2), z1p: curve(100, -0.9, 1000, -0.4), z1: curve(10, -1.7, 500, -1.0), z2: curve(10, -2.3, 500, -1.4), z3: curve(10, -3.2, 500, -1.4) },
  '30.3-2B': { figure: '30.3-2B', range: 'slope over 7 up to 20 degrees', positive: curve(10, 0.6, 200, 0.3), z1: curve(10, -2.0, 300, -0.5), z2: curve(10, -2.7, 200, -1.0), z3: curve(10, -3.6, 100, -1.8) },
  '30.3-2C': { figure: '30.3-2C', range: 'slope over 20 up to 27 degrees', positive: curve(10, 0.6, 200, 0.3), z1: curve(10, -1.5, 200, -0.8), z2: curve(10, -2.5, 100, -1.2), z3: curve(10, -3.0, 100, -1.4) },
  '30.3-2D': { figure: '30.3-2D', range: 'slope over 27 up to 45 degrees', positive: curve(10, 0.9, 200, 0.5), z1: curve(10, -1.8, 100, -0.8), z2: curve(10, -2.0, 200, -1.0), z3: curve(10, -2.5, 200, -1.0) },
};

export function roofFigure(thetaDeg: number): RoofFigure {
  if (thetaDeg <= 7) return '30.3-2A';
  if (thetaDeg <= 20) return '30.3-2B';
  if (thetaDeg <= 27) return '30.3-2C';
  return '30.3-2D';
}

/** Wall GCp of Figure 30.3-1 (h <= 60 ft): positive, zone 4 (interior) and zone 5 (end strips) negative. Valid for 10 to 500 ft2. */
export const WALL_GCP = {
  figure: '30.3-1',
  positive: curve(10, 1.0, 500, 0.7),
  z4: curve(10, -1.1, 500, -0.8),
  z5: curve(10, -1.4, 500, -0.8),
};

export type CcZone = '1' | '2' | '3';

/** Roof zones the tie of an interior truss and of an end truss sees, by figure (layouts as described in the file header). */
export function trussTieZones(figure: RoofFigure): { interior: CcZone[]; end: CcZone[] } {
  switch (figure) {
    // 30.3-2A: the eaves are in the edge zone 2 (0.6 h wide); an end truss reaches the corner zone 3.
    case '30.3-2A': return { interior: ['1', '2'], end: ['2', '3'] };
    // 7 to 27 degrees: zone 1 field and eaves, zone 2 ridge and rake edges, zone 3 the ridge ends.
    case '30.3-2B':
    case '30.3-2C': return { interior: ['1', '2'], end: ['2', '3'] };
    // 27 to 45 degrees: zone 1 field, eaves and ridge, zone 2 rake edges, zone 3 corners.
    case '30.3-2D': return { interior: ['1'], end: ['2', '3'] };
  }
}

/** Largest suction GCp (most negative) among the zones of a list, and the zone. */
function worstNegative(fig: RoofGcp, zones: CcZone[], A: number): { gcp: number; zone: CcZone } {
  let best: { gcp: number; zone: CcZone } = { gcp: 0, zone: zones[0]! };
  for (const z of zones) {
    const v = gcpAt(fig[`z${z}` as 'z1' | 'z2' | 'z3'], A);
    if (v < best.gcp) best = { gcp: v, zone: z };
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Demand                                                              */
/* ------------------------------------------------------------------ */

export interface WindDemandDetail extends WindDemand {
  /** Mean roof height h, ft, Kh and qh inputs. */
  h: number;
  Kh: number;
  /** Kz used for components and cladding (no Exposure B 0.70 floor). */
  KhCC: number;
  /** Edge strip width a, ft. */
  a: number;
  GCpi: number;
  /** Net MWFRS roof uplift averaged over the plan area (psf, positive up), per direction. */
  roofUpliftAvgPsf: Record<LateralDirection, number>;
  /** Wall and roof parts of the horizontal force, lb, per direction, before the minimum design wind load. */
  computed: Record<LateralDirection, { diaphragm: number; baseShear: number }>;
  /** The Chapter 28 minimum design wind load (16 psf walls, 8 psf roof), lb, per direction (base shear and diaphragm). */
  minimum: Record<LateralDirection, { diaphragm: number; baseShear: number }>;
  /** C&C for the trusses: effective wind area (ft2), the figure used, and the governing zone and net uplift of interior and end trusses (psf, positive up). */
  cc: {
    figure: RoofFigure;
    areaFt2: number;
    interior: { zone: CcZone; gcp: number; upliftPsf: number };
    end: { zone: CcZone; gcp: number; upliftPsf: number };
    /** Net downward (toward the roof) C&C pressure, psf, the largest of the zones. */
    downPsf: number;
  };
  /** C&C wall pressure details (zone 4 at the stud or post effective area). */
  wall: { areaFt2: number; gcpPositive: number; gcpNegative: number; inwardPsf: number; outwardPsf: number };
}

export interface WindOptions {
  /** Width of the wall member (stud or post spacing), in, for its effective wind area; default the post spacing, else 16 in. */
  wallMemberSpacingIn?: number;
}

const FT = (inches: number): number => inches / 12;

/** Plan-area weighted average of an edge-strip quantity: `end` over the two end strips of width 2a each (total min(4a, L)), `body` over the rest. */
function stripAverage(body: number, end: number, lengthFt: number, aFt: number): number {
  const e = Math.min(4 * aFt, lengthFt);
  return (body * (lengthFt - e) + end * e) / lengthFt;
}

/** Pressures p = qh Kd (GCpf - GCpi) are psf, positive toward the surface. */
export function windDemand(g: BuildingGeometry, input: WindInput, options: WindOptions = {}): WindDemandDetail {
  const notes: string[] = [];
  const h = meanRoofHeightFt(g);
  const hEave = FT(g.eaveHeight);
  const rise = FT(g.ridgeHeight - g.eaveHeight);
  const span = FT(g.span);
  const length = FT(g.length);
  const theta = g.roofAngleDeg;
  const Kz = kz(h, input.exposure);
  const Kh = kzEnvelope(h, input.exposure);
  const qh = velocityPressure(input.V, Kh, input.Kzt, input.Ke);
  const qhCC = velocityPressure(input.V, Kz, input.Kzt, input.Ke);
  const gcpi = GCPI[input.enclosure];
  const qK = qh * KD;
  const least = Math.min(span, length);
  const a = edgeZoneWidth(least, h);

  // --- MWFRS, Chapter 28 Part 1: Load Case A (transverse, wind along x) and B (longitudinal, along y).
  const A = gcpfTransverse(theta);
  const B = GCPF_LONGITUDINAL;
  // Walls: windward and leeward pressures averaged over the wall length with the end strips. Internal pressure cancels in the horizontal force.
  const pw = qK * stripAverage(A['1'], A['1E'], length, a);
  const pl = qK * stripAverage(A['4'], A['4E'], length, a);
  const p2 = qK * stripAverage(A['2'], A['2E'], length, a);
  const p3 = qK * stripAverage(A['3'], A['3E'], length, a);
  const wallArea = hEave * length;
  const roofArea = rise * length; // each roof slope projected on the vertical plane normal to the wind
  const wallTotal = (pw - pl) * wallArea;
  const wallUpper = (pw - pl) * (hEave / 2) * length;
  const roofHoriz = (p2 - p3) * roofArea;
  // The horizontal load shall not be less than that found by neglecting the wind forces on the roof surfaces.
  const roofCounts = roofHoriz > 0;
  const transverse = { diaphragm: wallUpper + (roofCounts ? roofHoriz : 0), baseShear: wallTotal + (roofCounts ? roofHoriz : 0) };

  // Longitudinal: the end walls (including the gable triangle) take the pressure; the side walls and roof carry no net force along y.
  const endArea = span * hEave + 0.5 * span * rise;
  const endUpperArea = span * (hEave / 2) + 0.5 * span * rise;
  const p5 = qK * stripAverage(B['5'], B['5E'], span, a);
  const p6 = qK * stripAverage(B['6'], B['6E'], span, a);
  const longitudinal = { diaphragm: (p5 - p6) * endUpperArea, baseShear: (p5 - p6) * endArea };

  const minimum: WindDemandDetail['minimum'] = {
    transverse: { baseShear: MIN_WALL_PSF * wallArea + MIN_ROOF_PSF * roofArea, diaphragm: MIN_WALL_PSF * (hEave / 2) * length + MIN_ROOF_PSF * roofArea },
    longitudinal: { baseShear: MIN_WALL_PSF * endArea, diaphragm: MIN_WALL_PSF * endUpperArea },
  };
  const computed = { transverse, longitudinal };
  const baseShear = { transverse: Math.max(transverse.baseShear, minimum.transverse.baseShear), longitudinal: Math.max(longitudinal.baseShear, minimum.longitudinal.baseShear) };
  const diaphragm = { transverse: Math.max(transverse.diaphragm, minimum.transverse.diaphragm), longitudinal: Math.max(longitudinal.diaphragm, minimum.longitudinal.diaphragm) };

  // Net roof uplift: suction (GCpf negative) with the internal pressure that adds to it (+GCpi pushes the roof out).
  const suction = (gcpf: number): number => Math.max(0, -qK * (gcpf - gcpi));
  const roofZonesA = [A['2'], A['3'], A['2E'], A['3E']];
  const roofZonesB = [B['2'], B['3'], B['2E'], B['3E']];
  const roofUpliftPsf = Math.max(...[...roofZonesA, ...roofZonesB].map(suction));
  // Average over the plan: Case A both slopes with the end strips; Case B zone 2 within h/2 of the windward end (UNVERIFIED depth), zone 3 beyond, edge strips 2a at both sides.
  const avgA = (suction(A['2']) * (1 - Math.min(4 * a, length) / length) + suction(A['2E']) * (Math.min(4 * a, length) / length) + suction(A['3']) * (1 - Math.min(4 * a, length) / length) + suction(A['3E']) * (Math.min(4 * a, length) / length)) / 2;
  const nearFrac = Math.min(h / 2, length) / length;
  const eFracB = Math.min(4 * a, span) / span;
  const body = suction(B['2']) * nearFrac + suction(B['3']) * (1 - nearFrac);
  const edge = suction(B['2E']) * nearFrac + suction(B['3E']) * (1 - nearFrac);
  const avgB = body * (1 - eFracB) + edge * eFracB;
  const roofUpliftAvgPsf = { transverse: avgA, longitudinal: avgB };

  // --- C&C, Chapter 30 Part 1: gable roof for the trusses, zone 4 of the walls.
  const fig = roofFigure(theta);
  const roof = ROOF_GCP[fig];
  const area = span * FT(g.trussSpacing); // effective wind area: truss span times spacing (plan span: slightly conservative)
  const zones = trussTieZones(fig);
  const ccUp = (zs: CcZone[]): { zone: CcZone; gcp: number; upliftPsf: number } => {
    const w = worstNegative(roof, zs, area);
    return { zone: w.zone, gcp: w.gcp, upliftPsf: Math.max(16, qhCC * KD * (-w.gcp + gcpi)) };
  };
  const interior = ccUp(zones.interior);
  const end = ccUp(zones.end);
  const downPsf = Math.max(16, qhCC * KD * (gcpAt(roof.positive, area) + gcpi));

  const wallSpacing = FT(options.wallMemberSpacingIn ?? g.postSpacing ?? 16);
  const wallArea4 = Math.min(500, Math.max(10, hEave * wallSpacing));
  const reduce = theta <= 10 ? 0.9 : 1; // Figure 30.3-1: values may be reduced 10% when the roof slope is 10 degrees or less
  const gPos = gcpAt(WALL_GCP.positive, wallArea4) * reduce;
  const gNeg = gcpAt(WALL_GCP.z4, wallArea4) * reduce;
  const inward = Math.max(16, qhCC * KD * (gPos + gcpi));
  const outward = Math.max(16, qhCC * KD * (-gNeg + gcpi));
  const wallPressurePsf = Math.max(inward, outward);

  notes.push(
    `ASCE 7-22 Chapter 28 Part 1 (envelope procedure, low-rise, h <= 60 ft) for the building loads and Chapter 30 Part 1 (components and cladding) for the truss ties and the wall members. V = ${input.V} mph, Exposure ${input.exposure}, ${input.enclosure.replace('-', ' ')}, h = ${h.toFixed(1)} ft.`,
    `qh = 0.00256 Kh Kzt Ke V^2 = 0.00256 x ${Kh.toFixed(3)} x ${input.Kzt} x ${input.Ke} x ${input.V}^2 = ${qh.toFixed(1)} psf; pressures use Kd = ${KD}: p = qh Kd (GCp - GCpi).`,
    input.exposure === 'B' && Kh > Kz + 1e-9 ? 'Exposure B: Kz = 0.70 in the envelope procedure (Table 26.10-1 footnote), not the smaller tabulated value; components and cladding use the tabulated value.' : '',
    `Wind loads are nominal (W); the ASD combinations use 0.6 W. Edge strip a = ${a.toFixed(1)} ft. Torsional load cases (Figure 28.3-2) are not computed; the base shear is not less than the case that neglects the roof, nor than the minimum design wind load (16 psf walls, 8 psf roof).`,
    'Roof overhang pressures and parapets are not computed. A basic wind speed above what a low-rise building in a hurricane-prone region sees may need windborne debris protection and a partially enclosed classification.',
    `Trusses: effective wind area = span x spacing = ${area.toFixed(0)} ft2 (Figure ${fig}, ${roof.range}). Interior trusses: governing zone ${interior.zone} (GCp ${interior.gcp.toFixed(2)}), net uplift ${interior.upliftPsf.toFixed(1)} psf. End trusses (within a of a gable end): governing zone ${end.zone} (GCp ${end.gcp.toFixed(2)}), net uplift ${end.upliftPsf.toFixed(1)} psf. ccUpliftPsf is the end truss value (the worst).`,
    `Walls: zone 4 (interior) at the member effective area ${wallArea4.toFixed(0)} ft2: GCp +${gPos.toFixed(2)} / ${gNeg.toFixed(2)}, ${wallPressurePsf.toFixed(1)} psf (minimum 16 psf, Section 30.2.2).`,
  );
  if (h > 60) notes.push('The mean roof height is over 60 ft: the low-rise procedures (h <= 60 ft) do not apply; the values are not valid.');
  if (theta > 45) notes.push('The roof slope is over 45 degrees: the gable roof figures do not apply.');
  if (input.enclosure === 'open') notes.push('Open building: GCpi = 0 is used with the envelope coefficients; a building with a free roof is designed with the net pressure coefficients of Chapter 27/30 Part 3 instead.');

  return {
    qh,
    diaphragm,
    baseShear,
    roofUpliftPsf,
    ccUpliftPsf: end.upliftPsf,
    wallPressurePsf,
    notes: notes.filter((n) => n !== ''),
    h,
    Kh,
    KhCC: Kz,
    a,
    GCpi: gcpi,
    roofUpliftAvgPsf,
    computed,
    minimum,
    cc: { figure: fig, areaFt2: area, interior, end, downPsf },
    wall: { areaFt2: wallArea4, gcpPositive: gPos, gcpNegative: gNeg, inwardPsf: inward, outwardPsf: outward },
  };
}

/* ------------------------------------------------------------------ */
/* Wind on one truss (the load cases of the truss analysis)            */
/* ------------------------------------------------------------------ */

export interface TrussWindCase {
  /** Load case id: 'W' (wind from the left, +GCpi: the largest uplift), 'W-R' (from the right), 'W-dn' / 'W-dnR' (-GCpi: the largest downward pressure). */
  id: string;
  label: string;
  fromRight: boolean;
  /** Net MWFRS pressures normal to the roof, psf, positive toward the surface (down onto the roof), negative suction. */
  windwardPsf: number;
  leewardPsf: number;
}

/**
 * MWFRS roof pressures on the truss (Load Case A, transverse): windward roof zone 2 and leeward zone 3, or the end
 * zones 2E and 3E for the trusses at the gable ends. p = qh Kd (GCpf - GCpi) with +GCpi (largest suction, case 'W')
 * and -GCpi (largest downward pressure, 'W-dn', only when some roof pressure is then positive), each from the
 * left and from the right. Horizontal wall pressures are carried by the diaphragm, not by the truss.
 */
export function trussWindCases(g: BuildingGeometry, input: WindInput, symmetric = false): TrussWindCase[] {
  const d = windDemand(g, input);
  const A = gcpfTransverse(g.roofAngleDeg);
  const e = input.endZoneTruss;
  const gW = e ? A['2E'] : A['2'];
  const gL = e ? A['3E'] : A['3'];
  const qK = d.qh * KD;
  const out: TrussWindCase[] = [];
  const add = (id: string, label: string, sign: 1 | -1, fromRight: boolean): void => {
    out.push({ id, label, fromRight, windwardPsf: qK * (gW - sign * d.GCpi), leewardPsf: qK * (gL - sign * d.GCpi) });
  };
  const zoneText = e ? 'end zones 2E / 3E' : 'zones 2 / 3';
  add('W', `Wind, MWFRS roof ${zoneText}, +GCpi (uplift)`, 1, false);
  if (!symmetric) add('W-R', `Wind from the right, MWFRS roof ${zoneText}, +GCpi (uplift)`, 1, true);
  if (d.GCpi > 0 && (gW + d.GCpi > 0 || gL + d.GCpi > 0)) {
    add('W-dn', `Wind, MWFRS roof ${zoneText}, -GCpi (downward)`, -1, false);
    if (!symmetric) add('W-dnR', `Wind from the right, MWFRS roof ${zoneText}, -GCpi (downward)`, -1, true);
  }
  return out;
}
