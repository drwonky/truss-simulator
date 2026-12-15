/**
 * Editing the list of arrays: add an array on a free plane, and fill both slopes of one side. Pure.
 */
import { choosePlane, planesBySide, solarLayout, type RoofPlane } from './layout';
import { DEFAULT_SOLAR_ARRAY, MAX_SOLAR_ARRAYS, type SolarArray, type SolarInput, type SolarSide } from './panels';

/** What the layout needs besides the planes: the building length and truss spacing, in, and the plan area of the roof, ft2. */
export interface SolarSite {
  buildingLength: number;
  spacing: number;
  roofPlanFt2: number;
}

/** The most panels of this array's panel and orientation that fit on a plane with the shared gap and setbacks (0 when not even one). */
export function maxFitOn(planes: RoofPlane[], shared: SolarInput, array: SolarArray, plane: RoofPlane, site: SolarSite): number {
  const l = solarLayout(planes, { ...shared, ...array, side: plane.side === 'right' ? 'right' : 'left', segment: plane.index }, site.buildingLength, site.spacing, site.roofPlanFt2);
  return l && l.plane.id === plane.id ? l.maxFit : 0;
}

/** Ids of the planes the arrays are on. */
export function usedPlaneIds(planes: RoofPlane[], arrays: SolarArray[]): Set<string> {
  return new Set(arrays.map((a) => choosePlane(planes, a)?.id).filter((id): id is string => !!id));
}

/**
 * A new array after the last one: the same panel and orientation, on a plane no array uses (the other planes of the last array's side
 * first, then the other side), with the most panels that fit. When every plane is used it goes on the plane of the last array (the tab then warns about the overlap).
 */
export function addSolarArray(input: SolarInput, planes: RoofPlane[], site: SolarSite): SolarInput {
  if (input.arrays.length >= MAX_SOLAR_ARRAYS) return input;
  const last = input.arrays[input.arrays.length - 1] ?? DEFAULT_SOLAR_ARRAY;
  const lastPlane = choosePlane(planes, last);
  const used = usedPlaneIds(planes, input.arrays);
  const free = planes.filter((p) => p.side !== 'flat' && !used.has(p.id));
  const target = free.find((p) => p.side === lastPlane?.side) ?? free[0] ?? lastPlane;
  const next: SolarArray = { ...last, layout: 'auto', segment: last.segment };
  if (target && target.side !== 'flat') {
    next.side = target.side;
    next.segment = target.index;
    next.count = Math.max(1, maxFitOn(planes, input, next, target, site));
  }
  return { ...input, arrays: [...input.arrays, next] };
}

export interface FillResult {
  input: SolarInput;
  /** Labels of the planes of the side that got an array, and those where not even one panel fits. */
  filled: string[];
  skipped: string[];
}

/**
 * "Fill both slopes of this side": one array on each plane of the side (the lower and the upper plane of a dual-pitch or gambrel roof), with the
 * same panel and orientation as the first array on that side (else the first array), each with the most panels that fit. The arrays that were
 * on this side are replaced; the arrays on the other side stay. A plane that cannot take a single panel gets no array.
 */
export function fillSide(input: SolarInput, planes: RoofPlane[], side: SolarSide, site: SolarSite): FillResult {
  const sidePlanes = [...(planesBySide(planes).find((s) => s.side === side)?.planes ?? [])].sort((a, b) => a.index - b.index);
  const onSide = input.arrays.filter((a) => choosePlane(planes, a)?.side === side);
  const template = onSide[0] ?? input.arrays[0] ?? DEFAULT_SOLAR_ARRAY;
  const kept = input.arrays.filter((a) => !onSide.includes(a));
  const made: SolarArray[] = [];
  const filled: string[] = [];
  const skipped: string[] = [];
  for (const p of sidePlanes) {
    const probe: SolarArray = { ...template, layout: 'auto', side, segment: p.index };
    const max = maxFitOn(planes, input, probe, p, site);
    if (max < 1) {
      skipped.push(p.label);
      continue;
    }
    made.push({ ...probe, count: max });
    filled.push(p.label);
  }
  if (made.length === 0) return { input, filled, skipped };
  return { input: { ...input, arrays: [...kept, ...made].slice(0, MAX_SOLAR_ARRAYS) }, filled, skipped };
}
