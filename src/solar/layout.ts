/**
 * The roof planes of a truss and the solar array layout on one of them. Pure; inches, pounds, psf.
 *
 * A roof plane is a run of top chord pieces of one slope (the centre line of the top chord, from the eave end to the ridge end or to
 * a break in the pitch). A dual-pitch or gambrel truss has two planes on each side, a Fink or king post truss one.
 *
 * The array is a grid of rows (up the slope) and columns (along the building) of panels with the gap between them, centred on the
 * plane between the setbacks along the slope and centred along the building length. Orientation: portrait puts the long side of the
 * panel up the slope, landscape the short side.
 */
import type { TrussModel } from '@/model/types';
import { memberDepth } from '@/templates/common';
import { SOLAR_FRAME_THICKNESS, SOLAR_STANDOFF, solarPreset, type SolarArray, type SolarShared, type SolarSide } from './panels';

/** What one array's layout needs: the shared settings and the array. */
export type SolarArrayInput = SolarShared & SolarArray;

export interface RoofPlane {
  /** Stable id: side and index from the eave, e.g. 'left:1'. */
  id: string;
  side: SolarSide | 'flat';
  /** Position on its side counted from the eave (0 = the lowest plane), and how many planes the side has. */
  index: number;
  count: number;
  /** Lower and upper end of the top chord centre line, truss model coordinates, in. */
  a: { x: number; y: number };
  b: { x: number; y: number };
  /** Length along the slope, in; angle above horizontal, radians; rise per 12 of run. */
  length: number;
  angle: number;
  pitch: number;
  /** The lower end is the roof edge (eave) and the upper end is the ridge. */
  eaveEnd: boolean;
  ridgeEnd: boolean;
  /** Depth of the top chord board, in. */
  chordDepth: number;
  /** One line for lists: 'Upper 8.5/12, 7.9 ft'. */
  label: string;
}

const SLOPE_TOL = 1e-3;
const FLAT = 1e-3;

const pitchText = (p: number): string => `${Math.round(p * 100) / 100}/12`;
const ftText = (inches: number): string => `${Math.round((inches / 12) * 10) / 10} ft`;

/** The roof planes of a truss, left to right as drawn: runs of top chord pieces with the same slope. */
export function roofPlanes(truss: TrussModel): RoofPlane[] {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  interface Seg { a: { x: number; y: number }; b: { x: number; y: number }; depth: number }
  const segs: Seg[] = [];
  for (const m of truss.members) {
    if (m.role !== 'topChord') continue;
    const p = node.get(m.start);
    const q = node.get(m.end);
    if (!p || !q || Math.abs(q.x - p.x) < 1e-6) continue;
    const [lo, hi] = p.x <= q.x ? [p, q] : [q, p];
    segs.push({ a: { x: lo.x, y: lo.y }, b: { x: hi.x, y: hi.y }, depth: memberDepth(m.section) });
  }
  segs.sort((s, t) => s.a.x - t.a.x);
  const slope = (s: { a: { x: number; y: number }; b: { x: number; y: number } }): number => (s.b.y - s.a.y) / (s.b.x - s.a.x);
  const runs: Seg[][] = [];
  for (const s of segs) {
    const last = runs[runs.length - 1];
    const prev = last?.[last.length - 1];
    if (last && prev && Math.abs(slope(prev) - slope(s)) < SLOPE_TOL && Math.abs(prev.b.x - s.a.x) < 1e-3) last.push(s);
    else runs.push([s]);
  }
  // Each run: left-to-right ends, the side it is on and its place from the eave.
  const flats: RoofPlane[] = [];
  const left: Omit<RoofPlane, 'id' | 'index' | 'count' | 'label' | 'eaveEnd' | 'ridgeEnd'>[] = [];
  const right: typeof left = [];
  for (const run of runs) {
    const first = run[0]!;
    const last = run[run.length - 1]!;
    const s = slope(first);
    const depth = Math.max(...run.map((r) => r.depth));
    if (Math.abs(s) < FLAT) {
      const length = last.b.x - first.a.x;
      flats.push({ id: 'flat:0', side: 'flat', index: 0, count: 1, a: first.a, b: last.b, length, angle: 0, pitch: 0, eaveEnd: true, ridgeEnd: true, chordDepth: depth, label: `Flat, ${ftText(length)}` });
      continue;
    }
    const rising = s > 0;
    const lowEnd = rising ? first.a : last.b;
    const highEnd = rising ? last.b : first.a;
    const dx = Math.abs(last.b.x - first.a.x);
    const dy = Math.abs(last.b.y - first.a.y);
    const base = { side: rising ? ('left' as const) : ('right' as const), a: lowEnd, b: highEnd, length: Math.hypot(dx, dy), angle: Math.atan(Math.abs(s)), pitch: Math.abs(s) * 12, chordDepth: depth };
    (rising ? left : right).push(base);
  }
  const out: RoofPlane[] = [];
  const finish = (list: typeof left, side: SolarSide): void => {
    // From the eave: the left side from the left, the right side from the right.
    const ordered = side === 'left' ? list : [...list].reverse();
    ordered.forEach((p, index) => {
      const n = ordered.length;
      const name = n === 1 ? '' : n === 2 ? (index === 0 ? 'Lower ' : 'Upper ') : `Segment ${index + 1} of ${n}, `;
      const eaveEnd = index === 0;
      const ridgeEnd = index === n - 1;
      out.push({ ...p, id: `${side}:${index}`, index, count: n, eaveEnd, ridgeEnd, label: `${name}${pitchText(p.pitch)}, ${ftText(p.length)}` });
    });
  };
  finish(left, 'left');
  finish(right, 'right');
  out.push(...flats);
  return out.sort((p, q) => Math.min(p.a.x, p.b.x) - Math.min(q.a.x, q.b.x));
}

/** The plane an input chooses: its side and segment where they exist, else the larger plane on the side, else the largest plane of the roof. */
export function choosePlane(planes: RoofPlane[], input: Pick<SolarArray, 'side' | 'segment'>): RoofPlane | null {
  if (planes.length === 0) return null;
  const onSide = planes.filter((p) => p.side === input.side || p.side === 'flat');
  const pool = onSide.length > 0 ? onSide : planes;
  if (input.segment !== null) {
    const hit = pool.find((p) => p.index === input.segment);
    if (hit) return hit;
  }
  return defaultPlane(pool);
}

/** The larger plane of a list (the default choice). */
export function defaultPlane(planes: RoofPlane[]): RoofPlane | null {
  return planes.reduce<RoofPlane | null>((best, p) => (!best || p.length > best.length ? p : best), null);
}

/** The sides of the roof that have planes, and the planes of each. */
export function planesBySide(planes: RoofPlane[]): { side: SolarSide; planes: RoofPlane[] }[] {
  const sides: SolarSide[] = ['left', 'right'];
  return sides.map((side) => ({ side, planes: planes.filter((p) => p.side === side) })).filter((s) => s.planes.length > 0);
}

export interface PlacedPanel {
  row: number;
  col: number;
  /** Centre of the panel: distance up the slope from the lower end of the plane, and along the building from the front gable end, in. */
  s: number;
  y: number;
}

export interface SolarLayout {
  plane: RoofPlane;
  panel: { label: string; length: number; width: number; weight: number; cells: { across: number; along: number } };
  orientation: SolarArray['orientation'];
  /** Panel size up the slope and along the building, in. */
  alongIn: number;
  acrossIn: number;
  count: number;
  rows: number;
  columns: number;
  /** Room between the setbacks up the slope and along the building (negative: none), in. */
  availAlong: number;
  availAcross: number;
  /** Size of the array including the gaps, in. */
  extentAlong: number;
  extentAcross: number;
  /** The array from the lower end of the plane up the slope, in (outside [0, plane.length] when it does not fit). */
  s0: number;
  s1: number;
  /** The array along the building from the front gable end, in. */
  y0: number;
  y1: number;
  panels: PlacedPanel[];
  /** The most panels that fit with this orientation, gap and the setbacks, and as how many rows and columns. */
  maxFit: number;
  maxRows: number;
  maxColumns: number;
  fits: boolean;
  /** The distance kept from the eave or break at the lower end of the plane and from the ridge or break at the upper end, in (a break setback is raised to the clearance the panel standoff needs at a change of slope). */
  setbackLow: number;
  setbackHigh: number;
  /** The least clearance the standoff of the panels needs at a break in the pitch, in (0 where the slope falls away or there is no break). */
  breakClearance: number;
  /** Footprint area of the array, ft2, the area of the panels alone, ft2. */
  areaFt2: number;
  panelAreaFt2: number;
  panelsLb: number;
  rackingLb: number;
  totalLb: number;
  /** psf of the array footprint on the roof surface, and over the plan area of the whole roof. */
  psfArray: number;
  psfRoofPlan: number;
  /** The slope range that is loaded (the array clipped to the plane), in, and its horizontal range in truss coordinates. */
  loaded: { s0: number; s1: number; x0: number; x1: number };
  /** The load per unit of slope area on the loaded range; equal to psfArray unless the array runs off the plane (then raised so the weight stays the same). */
  psfLoad: number;
  /** Trusses under the array (one every `spacing` along the building) and the weight each carries from the array, lb. */
  trussesLoaded: number;
  lbPerTruss: number;
  warnings: string[];
}

/** Candidate (rows, columns) for N panels: every row count with the columns it needs. */
function autoGrid(n: number, avail: { along: number; across: number }, size: { along: number; across: number }, gap: number): { rows: number; columns: number } {
  let best = { rows: 1, columns: n };
  let bestKey: [number, number, number] | null = null;
  for (let rows = 1; rows <= n; rows++) {
    const columns = Math.ceil(n / rows);
    const ea = rows * size.along + (rows - 1) * gap;
    const ec = columns * size.across + (columns - 1) * gap;
    const overflow = Math.max(0, ea - avail.along) + Math.max(0, ec - avail.across);
    const empties = rows * columns - n;
    const square = Math.abs(Math.log(Math.max(ea, 1e-6) / Math.max(ec, 1e-6)));
    const key: [number, number, number] = [overflow, empties, square];
    if (!bestKey || key[0] < bestKey[0] - 1e-9 || (Math.abs(key[0] - bestKey[0]) <= 1e-9 && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2] - 1e-12)))) {
      best = { rows, columns };
      bestKey = key;
    }
  }
  return best;
}

/** How many of a size fit in `room` with a gap between them. */
const fitCount = (room: number, size: number, gap: number): number => (room < size - 1e-9 ? 0 : Math.floor((room + gap + 1e-9) / (size + gap)));

/**
 * The least distance a panel must keep from a break in the pitch so that panels on the two planes do not meet. The panels stand
 * SOLAR_STANDOFF + the frame thickness above the roof covering; where the upper plane is steeper than the lower (the roof bends up) the
 * two raised surfaces cross at that height times tan(half the change of angle) from the break on each plane. Where the slope falls away
 * (the roof bends down) the raised surfaces move apart and no clearance is needed.
 */
export function breakClearanceIn(lowerAngle: number, upperAngle: number): number {
  const delta = upperAngle - lowerAngle;
  return delta > 1e-9 ? (SOLAR_STANDOFF + SOLAR_FRAME_THICKNESS) * Math.tan(delta / 2) : 0;
}

/**
 * The array of `input` on the plane it chooses, for a building `buildingLength` long (in) with trusses every `spacing` (in) and a
 * roof plan area `roofPlanFt2` (for the average psf over the roof). Null when the truss has no top chord plane.
 */
export function solarLayout(planes: RoofPlane[], input: SolarArrayInput, buildingLength: number, spacing: number, roofPlanFt2: number): SolarLayout | null {
  const plane = choosePlane(planes, input);
  if (!plane) return null;
  const preset = solarPreset(input.panel);
  const panel = { label: preset.id === 'custom' ? `Custom ${input.length} x ${input.width} in, ${input.weight} lb` : preset.label, length: input.length, width: input.width, weight: input.weight, cells: preset.cells };
  const portrait = input.orientation === 'portrait';
  const alongIn = portrait ? input.length : input.width;
  const acrossIn = portrait ? input.width : input.length;
  const gap = input.gap;
  // At a break the setback is at least the clearance the standoff of the panels needs against the panels of the neighbouring plane.
  const sameSide = planes.filter((p) => p.side === plane.side);
  const below = sameSide.find((p) => p.index === plane.index - 1);
  const above = sameSide.find((p) => p.index === plane.index + 1);
  const clearLow = below && !plane.eaveEnd ? breakClearanceIn(below.angle, plane.angle) : 0;
  const clearHigh = above && !plane.ridgeEnd ? breakClearanceIn(plane.angle, above.angle) : 0;
  const low = plane.eaveEnd ? input.setbackEave : Math.max(input.setbackBreak, clearLow);
  const high = plane.ridgeEnd ? input.setbackRidge : Math.max(input.setbackBreak, clearHigh);
  const availAlong = plane.length - low - high;
  const availAcross = buildingLength - 2 * input.setbackRake;
  const maxRows = fitCount(availAlong, alongIn, gap);
  const maxColumns = fitCount(availAcross, acrossIn, gap);
  const n = Math.max(1, Math.round(input.layout === 'manual' ? input.rows * input.columns : input.count));
  const grid = input.layout === 'manual' ? { rows: Math.max(1, input.rows), columns: Math.max(1, input.columns) } : autoGrid(n, { along: availAlong, across: availAcross }, { along: alongIn, across: acrossIn }, gap);
  const { rows, columns } = grid;
  const extentAlong = rows * alongIn + (rows - 1) * gap;
  const extentAcross = columns * acrossIn + (columns - 1) * gap;
  const s0 = low + (availAlong - extentAlong) / 2;
  const s1 = s0 + extentAlong;
  const y0 = (buildingLength - extentAcross) / 2;
  const y1 = y0 + extentAcross;
  const panels: PlacedPanel[] = [];
  for (let r = 0; r < rows; r++) {
    const inRow = Math.min(columns, n - r * columns);
    if (inRow <= 0) break;
    const rowWidth = inRow * acrossIn + (inRow - 1) * gap;
    const yStart = y0 + (extentAcross - rowWidth) / 2;
    for (let c = 0; c < inRow; c++) {
      panels.push({ row: r, col: c, s: s0 + alongIn / 2 + r * (alongIn + gap), y: yStart + acrossIn / 2 + c * (acrossIn + gap) });
    }
  }
  const count = panels.length;
  const areaFt2 = (extentAlong * extentAcross) / 144;
  const panelAreaFt2 = (count * input.length * input.width) / 144;
  const panelsLb = count * input.weight;
  const rackingLb = input.rackingPsf * panelAreaFt2;
  const totalLb = panelsLb + rackingLb;
  const psfArray = areaFt2 > 0 ? totalLb / areaFt2 : 0;
  const lo = Math.max(0, s0);
  const hi = Math.min(plane.length, s1);
  const loadedLen = Math.max(0, hi - lo);
  const psfLoad = loadedLen > 0 ? (psfArray * extentAlong) / loadedLen : 0;
  const cos = Math.cos(plane.angle);
  const xAt = (s: number): number => plane.a.x + (plane.b.x >= plane.a.x ? 1 : -1) * s * cos;
  const xs = [xAt(lo), xAt(hi)];
  const loaded = { s0: lo, s1: hi, x0: Math.min(...xs), x1: Math.max(...xs) };
  // Trusses at spacing along the building from the front end, spread to the back end: those inside the array carry it.
  const nT = Math.max(1, Math.floor(buildingLength / Math.max(spacing, 1e-6) + 1e-9) + 1);
  const trussYs = nT === 1 ? [buildingLength / 2] : Array.from({ length: nT }, (_, i) => (buildingLength * i) / (nT - 1));
  const trussesLoaded = trussYs.filter((y) => y >= y0 - 1e-6 && y <= y1 + 1e-6).length;
  const lbPerTruss = extentAcross > 0 ? (totalLb * spacing) / extentAcross : 0;

  const warnings: string[] = [];
  const fits = count <= maxRows * maxColumns && rows <= maxRows && columns <= maxColumns;
  const fmtIn = (v: number): string => `${Math.round(v * 10) / 10} in`;
  if (!fits) {
    warnings.push(
      `The ${count} panel${count === 1 ? '' : 's'} (${rows} x ${columns}) do not fit on this plane with the gaps and setbacks: the room is ${fmtIn(Math.max(0, availAlong))} up the slope and ${fmtIn(Math.max(0, availAcross))} along the building and the array needs ${fmtIn(extentAlong)} by ${fmtIn(extentAcross)}. ` +
        `At most ${maxRows * maxColumns} fit (${maxRows} row${maxRows === 1 ? '' : 's'} x ${maxColumns} column${maxColumns === 1 ? '' : 's'}); reduce the count, turn the panels, choose the other plane or reduce the setbacks.`,
    );
  }
  if (s0 < -1e-6 || s1 > plane.length + 1e-6) {
    warnings.push(`The array runs ${fmtIn(Math.max(-s0, s1 - plane.length, 0))} past the end of the plane up or down the slope. The load is applied over the part of the array on the plane, with the weight of all the panels.`);
  }
  if (plane.ridgeEnd && input.setbackRidge < 18 - 1e-9) warnings.push('A ridge setback under 18 in is under the 18 in of IFC 1205.2.1.1 and IRC R324.6.2.1 (arrays covering a third or less of the roof; 36 in for more; check the code of your jurisdiction).');
  if (plane.length <= 0) warnings.push('The roof plane has no length.');

  return {
    plane, panel, orientation: input.orientation, alongIn, acrossIn, count, rows, columns, availAlong, availAcross, extentAlong, extentAcross, s0, s1, y0, y1, panels,
    maxFit: maxRows * maxColumns, maxRows, maxColumns, fits, setbackLow: low, setbackHigh: high, breakClearance: Math.max(clearLow, clearHigh), areaFt2, panelAreaFt2, panelsLb, rackingLb, totalLb, psfArray,
    psfRoofPlan: roofPlanFt2 > 0 ? totalLb / roofPlanFt2 : 0, loaded, psfLoad, trussesLoaded, lbPerTruss, warnings,
  };
}

/** Plan area of the whole roof, ft2: the horizontal extent of the top chord (overhangs included) times the building length. */
export function roofPlanAreaFt2(truss: TrussModel, buildingLength: number): number {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const xs = truss.members.filter((m) => m.role === 'topChord').flatMap((m) => [node.get(m.start)?.x, node.get(m.end)?.x]).filter((x): x is number => x !== undefined);
  if (xs.length === 0) return 0;
  return ((Math.max(...xs) - Math.min(...xs)) * buildingLength) / 144;
}
