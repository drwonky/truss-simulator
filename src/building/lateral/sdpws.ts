/**
 * AWC SDPWS 2021 (Special Design Provisions for Wind and Seismic) values for wood structural panel shear
 * walls and roof diaphragms. Pure data and formulas.
 *
 * Format of the 2021 edition: one nominal unit shear capacity v for wind and seismic (it equals the
 * 2015 edition's wind value vw = 1.4 vs). ASD allowable (4.1.4): seismic v / 2.8, wind v / 2.0 (equal to
 * the 2015 edition's vs / 2.0 and vw / 2.0). Footnotes applied:
 *  - Specific gravity adjustment factor 1 - (0.5 - G) <= 1 for framing other than DF-L or SP (Table 4.3A
 *    footnote, Table 4.2A/C footnote 2).
 *  - 10d common nails with a hold-down on the framing: 0.92 (Table 4.3A footnote 10, new in 2021).
 *
 * Sources and verification (December 2026):
 *  - Nominal shear wall values v and apparent stiffness Ga (OSB and 3-ply plywood columns): the AWC SDPWS
 *    2015 Table 4.3A (awc.org free chapter 4 PDF): v here is its Column B (wind) vw; Ga its Column A. The
 *    2021 single nominal values were cross-checked against a third-party transcription of the 2021 table
 *    (WoodWorks Shearwalls help, "Wood Structural Panel Provisions") which lists the same numbers, and a
 *    2021 worked example (StructSuite) with Ga 15 / 22 / 28 / 42 for 7/16 in OSB 8d. The 2021 standard text
 *    itself was not available; that the 2021 Ga values equal 2015 is from the second source only.
 *  - Diaphragms: SDPWS 2015 Table 4.2A (blocked) and 4.2C (unblocked), 7/16 in sheathing, 8d, 2 in
 *    nominal framing; v = Column B (wind) values, same 2021 single-value convention.
 *  - Aspect ratio: Table 4.3.4 (blocked WSP 3.5:1, unblocked 2:1); above 2:1 the capacity is multiplied
 *    by 2 bs / h when shear is distributed in proportion to capacity (2015 4.3.3.4.1 Exception 1, 2021
 *    4.3.5.5.1 Exception 1). The alternative factor 1.25 - 0.125 h / bs (2021 4.3.3.2, 2015 4.3.4.2) goes
 *    with deflection-compatible distribution and is not used here.
 *  - Deflection: Eq. 4.3-1, delta = 8 v h^3 / (E A b) + v h / (1000 Ga) + h Delta_a / b (v plf, h and b ft,
 *    E psi, A in^2, Ga kips/in, Delta_a in, result in).
 *  - Diaphragm aspect ratios: Table 4.2.4 (blocked 4:1, unblocked 3:1).
 */

export interface ShearWallSheathing {
  id: 'osb-7/16' | 'ply-15/32' | 'ply-19/32';
  label: string;
  /** Panel thickness, in. */
  thickness: number;
  nail: '8d' | '10d';
  /** Table 4.3A grade row. */
  grade: string;
  panel: 'OSB' | 'plywood';
  /** Nominal unit shear v (2021, = 2015 vw), plf, at panel edge nail spacing 6, 4, 3, 2 in. */
  v: Record<NailSpacing, number>;
  /** Apparent shear stiffness Ga, kips/in, at 6, 4, 3, 2 in (OSB or 3-ply plywood column). */
  Ga: Record<NailSpacing, number>;
}

export type NailSpacing = 6 | 4 | 3 | 2;
export const NAIL_SPACINGS: readonly NailSpacing[] = [6, 4, 3, 2];

/** ASD reduction factors of SDPWS 2021 4.1.4. */
export const ASD_SEISMIC = 2.8;
export const ASD_WIND = 2.0;
/** Table 4.3A footnote 10 (2021): 10d common nails with a hold-down attached to the framing. */
export const TEN_D_HOLDDOWN_FACTOR = 0.92;
/** Table 4.3.4: blocked wood structural panel shear walls. */
export const MAX_ASPECT_BLOCKED = 3.5;
export const ASPECT_NO_REDUCTION = 2;

export const SHEAR_WALL_SHEATHING: readonly ShearWallSheathing[] = [
  {
    id: 'osb-7/16',
    label: '7/16 in OSB, 8d common nails',
    thickness: 7 / 16,
    nail: '8d',
    grade: 'Wood structural panels - Sheathing',
    panel: 'OSB',
    v: { 6: 670, 4: 980, 3: 1260, 2: 1640 },
    Ga: { 6: 15, 4: 22, 3: 28, 2: 42 },
  },
  {
    id: 'ply-15/32',
    label: '15/32 in plywood, 8d common nails',
    thickness: 15 / 32,
    nail: '8d',
    grade: 'Wood structural panels - Sheathing',
    panel: 'plywood',
    v: { 6: 730, 4: 1065, 3: 1370, 2: 1790 },
    Ga: { 6: 10, 4: 13, 3: 15, 2: 20 },
  },
  {
    id: 'ply-19/32',
    label: '19/32 in plywood, 10d common nails',
    thickness: 19 / 32,
    nail: '10d',
    grade: 'Wood structural panels - Sheathing',
    panel: 'plywood',
    v: { 6: 950, 4: 1430, 3: 1860, 2: 2435 },
    Ga: { 6: 13, 4: 16, 3: 18, 2: 22 },
  },
];

export function getSheathing(id: string): ShearWallSheathing {
  return SHEAR_WALL_SHEATHING.find((s) => s.id === id) ?? SHEAR_WALL_SHEATHING[0]!;
}

/** Specific gravity adjustment factor 1 - (0.5 - G), at most 1 (Table 4.3A / 4.2A footnote). */
export const specificGravityFactor = (G: number): number => Math.min(1, 1 - (0.5 - G));

/** Nominal unit shear of the sheathing at a nail spacing with the footnote factors (G, 10d with hold-downs), plf. */
export function nominalShear(sh: ShearWallSheathing, spacing: NailSpacing, framingG: number): number {
  return sh.v[spacing] * specificGravityFactor(framingG) * (sh.nail === '10d' ? TEN_D_HOLDDOWN_FACTOR : 1);
}

/** Aspect ratio factor for a full-height segment (h / bs): 1 up to 2:1, 2 bs / h to 3.5:1, 0 beyond (not a shear wall). */
export function aspectFactor(h: number, bs: number): number {
  const r = h / bs;
  if (r <= ASPECT_NO_REDUCTION + 1e-9) return 1;
  if (r > MAX_ASPECT_BLOCKED + 1e-9) return 0;
  return (2 * bs) / h;
}

/**
 * Shear wall deflection, SDPWS Eq. 4.3-1 (three-term form), in.
 * v unit shear (plf), h and b in ft, E psi and A in^2 of the end post (chord), Ga kips/in, da anchorage elongation in.
 */
export function shearWallDeflection(v: number, hFt: number, bFt: number, E: number, A: number, Ga: number, da: number): { total: number; bending: number; shear: number; anchorage: number } {
  const bending = (8 * v * hFt ** 3) / (E * A * bFt);
  const shear = (v * hFt) / (1000 * Ga);
  const anchorage = (hFt * da) / bFt;
  return { total: bending + shear + anchorage, bending, shear, anchorage };
}

/* ------------------------------------------------------------------ */
/* Roof diaphragm: 7/16 in sheathing, 8d common, 2 in nominal framing   */
/* ------------------------------------------------------------------ */

export interface DiaphragmNailing {
  id: string;
  /** 'Blocked, 6 in at boundaries and continuous edges, 6 in at other edges'. */
  label: string;
  blocked: boolean;
  /** Nominal v (plf) for load case 1, and for cases 2 to 6. */
  vCase1: number;
  vOther: number;
}

/** SDPWS Table 4.2C (unblocked, 6 in at supported edges) and 4.2A (blocked), 7/16 in, 8d, 2 in framing, Column B values. */
export const DIAPHRAGM_NAILING: readonly DiaphragmNailing[] = [
  { id: 'unblocked', label: 'Unblocked, 8d at 6 in at supported edges and boundaries', blocked: false, vCase1: 645, vOther: 475 },
  { id: 'blocked-6-6', label: 'Blocked, 8d at 6 in at boundaries and continuous edges, 6 in at other edges', blocked: true, vCase1: 715, vOther: 715 },
  { id: 'blocked-4-6', label: 'Blocked, 8d at 4 in at boundaries and continuous edges, 6 in at other edges', blocked: true, vCase1: 950, vOther: 950 },
  { id: 'blocked-2.5-4', label: 'Blocked, 8d at 2-1/2 in at boundaries and continuous edges, 4 in at other edges', blocked: true, vCase1: 1415, vOther: 1415 },
  { id: 'blocked-2-3', label: 'Blocked, 8d at 2 in at boundaries and continuous edges, 3 in at other edges', blocked: true, vCase1: 1610, vOther: 1610 },
];

/** Table 4.2.4 maximum diaphragm L / W. */
export const DIAPHRAGM_ASPECT = { blocked: 4, unblocked: 3 } as const;
