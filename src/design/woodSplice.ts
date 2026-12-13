/**
 * Splices of wood chord pieces longer than the stock board: a square butt joint of two segments, joined by
 *
 *  - 'plate': a metal truss connector plate (MT20, the plate model of ./plates.ts) on each face, centred on the joint, the plate
 *    axis along the chord. ANSI/TPI 1 tooth holding (lateral resistance VLR' = 2 VLR CD CM Cq per pair, over the contact area of each
 *    segment with the end and edge distances of the net-area method taken out) and the steel tension allowance of the plate; or
 *  - 'scab': a lumber scab of the chord's size and grade on each face, through-bolted (NDS 2024 Chapter 12: bolts in double shear,
 *    wood side members, Z' = Z CD Cg, spacing, end and edge distances of Table 12.5.1; scab net-section tension 3.8 and compression 3.6).
 *
 * The force and moment at the splice come from the analysis (every combination); the checks here are pure functions of those.
 * Simplifications, on the conservative side or stated in the report: CM = Ct = 1 (dry, normal temperature), CΔ = 1, the moment is
 * resisted by the plate as an elastic section (teeth stress N / A + M / S) or by the bolt group as a polar moment (extreme bolts
 * only), shear is not added, plate steel is checked in compression with its tension allowance (no compression value is tabulated).
 */
import type { MemberInfo } from '@/analysis/types';
import { getBoltData, getLumber, getPlate, getPlateFactors } from '@/data';
import { FALLBACK_G, groupActionFactor, woodBoltZ } from './bolted';
import { adjustedValues, columnStabilityFactor, criticalBucklingStress } from './member';
import { plateLateral, plateSpecies, plateTension } from './plates';
import type { SpliceDemand } from './steel/splice';

/** Stock lengths the user may limit the splice to, ft. */
export const WOOD_SPLICE_STOCK_FT = [16, 18, 20] as const;
export type WoodSpliceType = 'plate' | 'scab';

export interface WoodSpliceSpec {
  enabled: boolean;
  /** Longest board available, ft. A chord piece longer than this is spliced. */
  maxStockFt: number;
  type: WoodSpliceType;
}

export const DEFAULT_WOOD_SPLICE_SPEC: WoodSpliceSpec = { enabled: true, maxStockFt: 20, type: 'plate' };

/** Bolt of the scab splice: 1/2 in A307 (data/bolts.json). */
export const SCAB_BOLT_DIAMETER = 0.5;
/** Spacing of the rows of bolts across the scab, in bolt diameters (NDS minimum 1.5 D; 3 D is used, a comfortable layout). */
const ROW_SPACING_D = 3;
const MAX_ROWS = 4;
/** The most columns of bolts on each side of the joint tried. */
const MAX_COLS = 12;
/** Bolt hole larger than the bolt, in. */
const HOLE_CLEARANCE = 1 / 16;
/** Plate model of the plate splice. */
export const SPLICE_PLATE_ID = 'mitek-mt20';
/** Panel point plates are at most this long (half of the largest standard plate), in: the splice stays this far plus its own half-length from a panel point. */
export const PANEL_PLATE_HALF = 8;

export interface PlateSpliceGeom {
  type: 'plate';
  plate: string;
  product: string;
  /** Plate width across the chord and length along it, in. */
  width: number;
  length: number;
  /** Contact area of one segment, one face, with end and edge distances taken out, in2; and the net width and length. */
  contactArea: number;
  netWidth: number;
  netLength: number;
}

export interface ScabSpliceGeom {
  type: 'scab';
  /** Scab size and grade (those of the chord). */
  section: string;
  lumber: string;
  /** Thickness, depth (in the plane of the truss) and length of one scab, in. */
  b: number;
  d: number;
  length: number;
  D: number;
  rows: number;
  /** Bolt columns on each side of the joint. */
  cols: number;
  /** Bolts through the whole splice (both sides of the joint; each bolt passes through both scabs and the chord). */
  bolts: number;
  rowSpacing: number;
  boltSpacing: number;
  /** Joint to the nearest bolt, last bolt to the end of the scab, edge of the board to the nearest row, in. */
  endDistance: number;
  scabEndDistance: number;
  edgeDistance: number;
  /** Bolt length: scabs plus chord plus washers and nut, rounded up to 1/2 in. */
  boltLength: number;
}

export type WoodSpliceGeom = PlateSpliceGeom | ScabSpliceGeom;

/* ------------------------------------------------------------------ */
/* Sizes                                                               */
/* ------------------------------------------------------------------ */

/** The plate sizes tried for a chord of depth `depth`, smallest first: the widest standard plate that fits, every standard length. */
export function plateSpliceSizes(depth: number): PlateSpliceGeom[] {
  const plate = getPlate(SPLICE_PLATE_ID);
  const net = plate.netArea ?? { endDistanceIn: 0, edgeDistanceIn: 0 };
  const sizes = plate.standardSizes ?? { widthsIn: [3], lengthsIn: [6, 8, 10, 12, 16] };
  const widths = sizes.widthsIn.filter((w) => w <= depth + 1e-9);
  const width = widths.length ? Math.max(...widths) : Math.min(...sizes.widthsIn);
  return [...sizes.lengthsIn]
    .filter((l) => l >= 4)
    .sort((a, b) => a - b)
    .map((length) => {
      const netWidth = Math.max(0.01, width - 2 * net.edgeDistanceIn);
      const netLength = Math.max(0.01, length / 2 - net.endDistanceIn);
      return { type: 'plate' as const, plate: plate.id, product: plate.product, width, length, contactArea: netWidth * netLength, netWidth, netLength };
    });
}

/** Rows of bolts that fit across a chord of depth d (edge distance 1.5 D at least, rows 3 D apart). */
function rowsFor(d: number, D: number): number {
  const sp = getBoltData().spacing.parallel;
  const avail = d - 2 * sp.edgeD * D;
  return Math.max(1, Math.min(MAX_ROWS, Math.floor(avail / (ROW_SPACING_D * D) + 1e-9) + 1));
}

/** The scab splices tried for a chord (more bolt columns each), smallest first. */
export function scabSpliceSizes(info: Pick<MemberInfo, 'section' | 'lumber' | 'b' | 'd'>): ScabSpliceGeom[] {
  const D = SCAB_BOLT_DIAMETER;
  const sp = getBoltData().spacing.parallel;
  const rows = rowsFor(info.d, D);
  const rowSpacing = ROW_SPACING_D * D;
  const boltSpacing = sp.inRowD * D;
  const endDistance = sp.endTensionD * D;
  const scabEnd = sp.endTensionD * D;
  const edge = (info.d - (rows - 1) * rowSpacing) / 2;
  const boltLength = Math.ceil((info.b * 3 + 1) * 2) / 2;
  const out: ScabSpliceGeom[] = [];
  for (let cols = 2; cols <= MAX_COLS; cols++) {
    const half = endDistance + (cols - 1) * boltSpacing + scabEnd;
    out.push({
      type: 'scab',
      section: info.section,
      lumber: info.lumber,
      b: info.b,
      d: info.d,
      length: 2 * half,
      D,
      rows,
      cols,
      bolts: 2 * cols * rows,
      rowSpacing,
      boltSpacing,
      endDistance,
      scabEndDistance: scabEnd,
      edgeDistance: edge,
      boltLength,
    });
  }
  return out;
}

export function woodSpliceSizes(type: WoodSpliceType, info: Pick<MemberInfo, 'section' | 'lumber' | 'b' | 'd'>): WoodSpliceGeom[] {
  return type === 'plate' ? plateSpliceSizes(info.d) : scabSpliceSizes(info);
}

/* ------------------------------------------------------------------ */
/* Bolts (NDS 12)                                                      */
/* ------------------------------------------------------------------ */

export interface ScabBolt {
  /** Lateral design value of one bolt in double shear, lb, at the angle to grain given. */
  Z: number;
  mode: string;
  Cg: number;
  /** Adjusted value Z' = Z CD Cg CΔ, lb. */
  Zprime: number;
}

/** Bolt of the scab splice at `theta` degrees to the grain with load duration factor CD (wood side members of the chord's size and grade). */
export function scabBolt(g: ScabSpliceGeom, info: Pick<MemberInfo, 'lumber' | 'E'>, CD: number, theta = 0): ScabBolt {
  const G = getLumber(info.lumber).G ?? FALLBACK_G;
  const z = woodBoltZ({ D: g.D, lm: g.b, ls: g.b, Gm: G, Gs: G, thetaM: theta, thetaS: theta });
  const Cg = groupActionFactor({
    n: g.cols,
    D: g.D,
    s: g.boltSpacing,
    Em: info.E,
    Am: g.b * g.d,
    As: 2 * g.b * g.d,
    Es: info.E,
    gammaCoefficient: getBoltData().woodGroupAction.gammaCoefficient,
  });
  return { Z: z.Z, mode: z.mode, Cg, Zprime: z.Z * CD * Cg };
}

/** Bolt positions of one side of the joint relative to the centroid of the group, in (x along the chord, y across). */
function boltOffsets(g: ScabSpliceGeom): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let c = 0; c < g.cols; c++) for (let r = 0; r < g.rows; r++) out.push({ x: (c - (g.cols - 1) / 2) * g.boltSpacing, y: (r - (g.rows - 1) / 2) * g.rowSpacing });
  return out;
}

/** Extreme bolts of the group (the corners): the ones that carry the most when there is a moment. */
function cornerBolts(g: ScabSpliceGeom): { x: number; y: number }[] {
  const all = boltOffsets(g);
  const xs = [Math.min(...all.map((b) => b.x)), Math.max(...all.map((b) => b.x))];
  const ys = [Math.min(...all.map((b) => b.y)), Math.max(...all.map((b) => b.y))];
  const seen = new Map<string, { x: number; y: number }>();
  for (const x of xs) for (const y of ys) seen.set(`${x}|${y}`, { x, y });
  return [...seen.values()];
}

/** Section modulus of the two scabs with the bolt holes of one row line taken out, in3. */
function scabNetSection(g: ScabSpliceGeom): { An: number; Sn: number; Ag: number; Sg: number } {
  const dh = g.D + HOLE_CLEARANCE;
  const Ag = g.b * g.d;
  const Ig = (g.b * g.d ** 3) / 12;
  let holeI = 0;
  for (let r = 0; r < g.rows; r++) {
    const y = (r - (g.rows - 1) / 2) * g.rowSpacing;
    holeI += dh * g.b * y * y + (g.b * dh ** 3) / 12;
  }
  return { An: Ag - g.rows * dh * g.b, Sn: (Ig - holeI) / (g.d / 2), Ag, Sg: Ig / (g.d / 2) };
}

/** Spacing, end and edge distance checks of NDS Table 12.5.1 (parallel to grain): required and provided distances, in. */
export interface SpacingCheck {
  label: string;
  required: number;
  provided: number;
  ok: boolean;
}

export function scabSpacingChecks(g: ScabSpliceGeom, tension: boolean): SpacingCheck[] {
  const sp = getBoltData().spacing.parallel;
  const D = g.D;
  const row = (label: string, required: number, provided: number): SpacingCheck => ({ label, required, provided, ok: provided >= required - 1e-9 });
  const end = (tension ? sp.endTensionD : sp.endCompressionD) * D;
  return [
    row('Spacing in a row', sp.inRowD * D, g.boltSpacing),
    row('Spacing between rows', sp.betweenRowsD * D, g.rows > 1 ? g.rowSpacing : Infinity),
    row('Edge distance', Math.max(sp.edgeD * D, g.rows > 1 ? g.rowSpacing / 2 : 0), g.edgeDistance),
    row(`End distance, joint to the nearest bolt (${tension ? 'tension' : 'compression'})`, end, g.endDistance),
    row('End distance, last bolt to the end of the scab', end, g.scabEndDistance),
  ];
}

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

export interface WoodSpliceItem {
  label: string;
  ratio: number;
  /** A check of the layout, not of the load (spacing and distances): it governs only when it fails. */
  layout?: true;
}

export interface WoodSpliceRatios {
  combo: string;
  N: number;
  M: number;
  CD: number;
  items: WoodSpliceItem[];
  /** The largest of the ratios, and the label of that one. */
  ratio: number;
  governing: string;
}

function finish(d: SpliceDemand, CD: number, items: WoodSpliceItem[]): WoodSpliceRatios {
  const worst = items.filter((i) => !i.layout || i.ratio > 1 + 1e-9).reduce((a, b) => (b.ratio > a.ratio ? b : a));
  return { combo: d.combo, N: d.N, M: Math.abs(d.M), CD, items, ratio: worst.ratio, governing: worst.label };
}

function plateItems(g: PlateSpliceGeom, info: Pick<MemberInfo, 'lumber'>, N: number, M: number, CD: number): WoodSpliceItem[] {
  const plate = getPlate(g.plate);
  const species = plateSpecies(info.lumber).species;
  const vlr = 2 * plateLateral(plate, species, 0, 0) * CD * getPlateFactors().Cq.default;
  const Steeth = (g.netLength * g.netWidth ** 2) / 6;
  const teeth = (Math.abs(N) / g.contactArea + M / Steeth) / vlr;
  const t = plateTension(plate, 0);
  const steel = (Math.abs(N) / g.width + (6 * M) / g.width ** 2) / t;
  return [
    { label: 'plate teeth, lateral resistance (TPI 1 8.3)', ratio: teeth },
    { label: N < 0 ? 'plate steel, compression (tension allowance)' : 'plate steel, tension (ESR-1988 Table 2)', ratio: steel },
  ];
}

function scabItems(g: ScabSpliceGeom, info: MemberInfo, spacing: number, N: number, M: number, CD: number): WoodSpliceItem[] {
  const av = adjustedValues(info, spacing, CD);
  const sec = scabNetSection(g);
  const items: WoodSpliceItem[] = [];
  // Bolt group: the force N shared by every bolt, plus the couple of the moment on the extreme bolts (polar moment of the group).
  const all = boltOffsets(g);
  const nb = all.length;
  const J = all.reduce((s, b) => s + b.x * b.x + b.y * b.y, 0);
  let bolts = 0;
  for (const b of cornerBolts(g)) {
    const fx = Math.abs(N) / nb + (J > 0 ? Math.abs(M * b.y) / J : 0);
    const fy = J > 0 ? Math.abs(M * b.x) / J : 0;
    const R = Math.hypot(fx, fy);
    if (R < 1e-9) continue;
    const theta = (Math.atan2(Math.abs(fy), Math.abs(fx)) * 180) / Math.PI;
    bolts = Math.max(bolts, R / scabBolt(g, info, CD, theta).Zprime);
  }
  items.push({ label: 'bolts, NDS 12.3 lateral design value Z′', ratio: bolts });
  // Scabs: axial share of each scab (half) with the bending of the pair.
  const fb = M / sec.Sn;
  if (N >= 0) {
    items.push({ label: 'scab net-section tension + bending (NDS 3.8, 3.9.1)', ratio: N / (2 * sec.An * av.Ft) + fb / av.Fb });
  } else {
    // Column stability of a scab between the end bolts, buckling on its thickness, braced by the chord at the bolts.
    const le = Math.max(g.boltSpacing * (g.cols - 1), g.boltSpacing);
    const FcE = criticalBucklingStress(av.Emin, le / g.b);
    const Cp = columnStabilityFactor(FcE, av.FcStar);
    const fc = -N / (2 * sec.Ag);
    items.push({ label: 'scab compression + bending (NDS 3.6, 3.9.2)', ratio: (fc / (av.FcStar * Cp)) ** 2 + fb / av.Fb });
  }
  // Spacing, end and edge distances (independent of the load, but the end distance depends on its sign).
  const spacingRatio = Math.max(...scabSpacingChecks(g, N >= 0).map((c) => (c.provided > 0 && Number.isFinite(c.provided) ? c.required / c.provided : 0)));
  items.push({ label: 'bolt spacing, end and edge distances (NDS Table 12.5.1)', ratio: spacingRatio, layout: true });
  return items;
}

/** Ratios of the splice under one demand (N, M and the CD of its load combination). */
export function woodSpliceRatios(g: WoodSpliceGeom, info: MemberInfo, spacing: number, d: SpliceDemand): WoodSpliceRatios {
  const CD = d.CD ?? 1;
  const M = Math.abs(d.M);
  return finish(d, CD, g.type === 'plate' ? plateItems(g, info, d.N, M, CD) : scabItems(g, info, spacing, d.N, M, CD));
}

export function worstWoodSplice(g: WoodSpliceGeom, info: MemberInfo, spacing: number, demands: readonly SpliceDemand[]): WoodSpliceRatios {
  let w: WoodSpliceRatios | null = null;
  for (const d of demands) {
    const r = woodSpliceRatios(g, info, spacing, d);
    if (!w || r.ratio > w.ratio + 1e-12) w = r;
  }
  return w ?? woodSpliceRatios(g, info, spacing, { combo: '', N: 0, M: 0, CD: 1 });
}

export interface WoodSpliceCapacity {
  label: string;
  /** lb, axial, at the load duration factor CD of the worst combination. */
  value: number;
}

/** Axial capacities of the splice at load duration factor CD, lb (no moment). */
export function woodSpliceCapacities(g: WoodSpliceGeom, info: MemberInfo, spacing: number, CD: number): WoodSpliceCapacity[] {
  if (g.type === 'plate') {
    const plate = getPlate(g.plate);
    const vlr = 2 * plateLateral(plate, plateSpecies(info.lumber).species, 0, 0) * CD * getPlateFactors().Cq.default;
    return [
      { label: 'Plate teeth (both plates, each segment)', value: vlr * g.contactArea },
      { label: 'Plate steel', value: plateTension(plate, 0) * g.width },
    ];
  }
  const av = adjustedValues(info, spacing, CD);
  const sec = scabNetSection(g);
  const b = scabBolt(g, info, CD, 0);
  const le = Math.max(g.boltSpacing * (g.cols - 1), g.boltSpacing);
  const Cp = columnStabilityFactor(criticalBucklingStress(av.Emin, le / g.b), av.FcStar);
  return [
    { label: `Bolts (${g.rows * g.cols} per side, Z′ ${Math.round(b.Zprime)} lb each)`, value: g.rows * g.cols * b.Zprime },
    { label: 'Scabs, net-section tension', value: 2 * sec.An * av.Ft },
    { label: 'Scabs, compression', value: 2 * sec.Ag * av.FcStar * Cp },
  ];
}
