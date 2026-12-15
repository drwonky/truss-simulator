/**
 * The solar arrays of a design resolved against its truss: the layout of each array on its plane, the load inputs that go into the truss
 * analysis, the totals, and the weight for the seismic weight. Pure; shared by the pipeline, the lateral design, the report, the Solar tab and the 3D view.
 *
 * The analysed truss. The arrays are centred along the building, so they differ in length along it and a truss at one position is under some
 * of them and not under others. The truss analysed (and the one the walls and foundation are designed for) is the one under the most solar
 * load: for every truss position the lb per truss of the arrays over it are added, and the largest sum governs. The load inputs are those
 * arrays' partial dead loads over their own extent up the slope, so arrays on the lower and the upper plane of one side load both segments.
 */
import type { LoadInput } from '@/analysis/types';
import type { TrussModel } from '@/model/types';
import { defaultWallInput, type WallInput } from '@/design/walls';
import { roofPlanAreaFt2, roofPlanes, solarLayout, type RoofPlane, type SolarLayout } from './layout';
import type { SolarInput } from './panels';

export type SolarLoad = Extract<LoadInput, { type: 'solar' }>;

/** The truss under the most solar load. */
export interface GoverningTruss {
  /** Position along the building from the front end, in. */
  y: number;
  /** Zero-based indexes of the arrays over it, and the lb they put on the truss. */
  arrays: number[];
  lbPerTruss: number;
  /** One sentence for the report and the tab. */
  text: string;
}

export interface SolarTotals {
  count: number;
  panelsLb: number;
  rackingLb: number;
  totalLb: number;
  /** psf over the plan area of the whole roof. */
  psfRoofPlan: number;
}

export interface SolarResult {
  input: SolarInput;
  planes: RoofPlane[];
  /** One layout per array, in the order of `input.arrays`. */
  layouts: SolarLayout[];
  /** The dead loads on the analysed truss (one per array over it; empty when none has weight on its plane). */
  loads: SolarLoad[];
  totals: SolarTotals;
  governing: GoverningTruss;
  /** Warnings that concern several arrays (two on one plane that overlap). */
  warnings: string[];
  /** Building length used for the layout, in. */
  buildingLength: number;
}

/** Id of the derived solar load among the load inputs: 'solar:1' for the first array, 'solar:2' for the second and so on. */
export const SOLAR_LOAD_ID = 'solar';
export const solarLoadId = (arrayIndex: number): string => `${SOLAR_LOAD_ID}:${arrayIndex + 1}`;
export const isSolarLoadId = (id: string): boolean => id === SOLAR_LOAD_ID || id.startsWith(`${SOLAR_LOAD_ID}:`);

const r1 = (v: number): string => String(Math.round(v * 10) / 10);

/** Truss positions along the building: one every `spacing` from the front end, spread to the back end (as in the layout). */
function trussPositions(buildingLength: number, spacing: number): number[] {
  const nT = Math.max(1, Math.floor(buildingLength / Math.max(spacing, 1e-6) + 1e-9) + 1);
  return nT === 1 ? [buildingLength / 2] : Array.from({ length: nT }, (_, i) => (buildingLength * i) / (nT - 1));
}

const arrayName = (i: number, n: number): string => (n > 1 ? `array ${i + 1}` : 'the array');

/** Pairs of arrays on one roof plane whose footprints overlap. */
function overlapWarnings(layouts: SolarLayout[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < layouts.length; i++) {
    for (let j = i + 1; j < layouts.length; j++) {
      const a = layouts[i]!;
      const b = layouts[j]!;
      if (a.plane.id !== b.plane.id) continue;
      const ds = Math.min(a.s1, b.s1) - Math.max(a.s0, b.s0);
      const dy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (ds > 1e-6 && dy > 1e-6) {
        out.push(`Arrays ${i + 1} and ${j + 1} are both on the ${a.plane.side === 'flat' ? 'flat roof' : `${a.plane.side} side`} plane ${a.plane.label} and their footprints overlap (${r1(ds)} in up the slope, ${r1(dy)} in along the building): the panels would stand on each other and their weight is counted twice over the overlap. Put one of them on another plane, or remove it.`);
      }
    }
  }
  return out;
}

/** The arrays of a design on its truss; null when solar is off or the truss has no top chord plane. */
export function resolveSolar(truss: TrussModel, solar: SolarInput | undefined | null, walls?: WallInput): SolarResult | null {
  if (!solar || !solar.enabled || solar.arrays.length === 0) return null;
  const planes = roofPlanes(truss);
  const buildingLength = (walls ?? defaultWallInput()).wallLength;
  const roofFt2 = roofPlanAreaFt2(truss, buildingLength);
  const layouts: SolarLayout[] = [];
  for (const a of solar.arrays) {
    const l = solarLayout(planes, { ...solar, ...a }, buildingLength, truss.spacing, roofFt2);
    if (!l) return null;
    layouts.push(l);
  }
  const n = layouts.length;
  const totals: SolarTotals = {
    count: layouts.reduce((s, l) => s + l.count, 0),
    panelsLb: layouts.reduce((s, l) => s + l.panelsLb, 0),
    rackingLb: layouts.reduce((s, l) => s + l.rackingLb, 0),
    totalLb: layouts.reduce((s, l) => s + l.totalLb, 0),
    psfRoofPlan: layouts.reduce((s, l) => s + l.psfRoofPlan, 0),
  };

  // The governing truss: the position along the building under the most solar load.
  const covers = (l: SolarLayout, y: number): boolean => y >= l.y0 - 1e-6 && y <= l.y1 + 1e-6;
  const sumAt = (y: number): { arrays: number[]; lb: number } => {
    const idx = layouts.map((l, i) => (covers(l, y) ? i : -1)).filter((i) => i >= 0);
    return { arrays: idx, lb: idx.reduce((s, i) => s + layouts[i]!.lbPerTruss, 0) };
  };
  const pick = (ys: number[]): { y: number; arrays: number[]; lb: number } | null => {
    let best: { y: number; arrays: number[]; lb: number } | null = null;
    for (const y of ys) {
      const c = sumAt(y);
      if (!best || c.lb > best.lb + 1e-9) best = { y, ...c };
    }
    return best;
  };
  let gov = pick(trussPositions(buildingLength, truss.spacing));
  // No truss under any array (a very short array between two trusses): the middle of the array that weighs most is analysed.
  if (!gov || gov.arrays.length === 0) {
    const heaviest = layouts.reduce((best, l) => (l.lbPerTruss > best.lbPerTruss ? l : best), layouts[0]!);
    gov = pick([(heaviest.y0 + heaviest.y1) / 2]);
  }
  const g = gov!;
  const names = g.arrays.map((i) => `${i + 1}`);
  const where = g.arrays.length === 0 ? 'no array' : g.arrays.length === 1 ? `${arrayName(g.arrays[0]!, n)} (${layouts[g.arrays[0]!]!.plane.label})` : `arrays ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} together`;
  const text = `The analysed truss is the one at ${r1(g.y)} in from the front end, under ${where}: ${Math.round(g.lb)} lb of solar load${n > 1 ? `, the most of any truss position (${g.arrays.length} of ${n} arrays are over it)` : ''}.`;

  const loads: SolarLoad[] = [];
  for (const i of g.arrays) {
    const l = layouts[i]!;
    if (l.psfLoad > 0 && l.loaded.x1 > l.loaded.x0) loads.push({ id: solarLoadId(i), type: 'solar', psf: l.psfLoad, range: { x0: l.loaded.x0, x1: l.loaded.x1 } });
  }
  return { input: solar, planes, layouts, loads, totals, governing: { y: g.y, arrays: g.arrays, lbPerTruss: g.lb, text }, warnings: overlapWarnings(layouts), buildingLength };
}

/** The loads of the Loads tab with the arrays' dead loads added (the same array of loads when solar is off). */
export function withSolarLoad(loads: LoadInput[], truss: TrussModel, solar: SolarInput | undefined | null, walls?: WallInput): LoadInput[] {
  const r = resolveSolar(truss, solar, walls);
  if (!r || r.loads.length === 0) return loads;
  return [...loads.filter((l) => !isSolarLoadId(l.id)), ...r.loads];
}

/** Weight of all the arrays in lb (panels and racking) for the seismic weight; 0 when solar is off. */
export function solarWeightLb(truss: TrussModel, solar: SolarInput | undefined | null, walls?: WallInput): number {
  return resolveSolar(truss, solar, walls)?.totals.totalLb ?? 0;
}
