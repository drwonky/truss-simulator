/**
 * The solar array of a design resolved against its truss: the layout on the chosen plane, the load input that goes into the truss
 * analysis, and the weight for the seismic weight. Pure; shared by the pipeline, the lateral design, the report, the Solar tab and the 3D view.
 */
import type { LoadInput } from '@/analysis/types';
import type { TrussModel } from '@/model/types';
import { defaultWallInput, type WallInput } from '@/design/walls';
import { roofPlanAreaFt2, roofPlanes, solarLayout, type RoofPlane, type SolarLayout } from './layout';
import type { SolarInput } from './panels';

export interface SolarResult {
  input: SolarInput;
  planes: RoofPlane[];
  layout: SolarLayout;
  /** The dead load on the top chord (null when the array has no weight on the plane). */
  load: Extract<LoadInput, { type: 'solar' }> | null;
  /** Building length used for the layout, in. */
  buildingLength: number;
}

/** Id of the derived solar load among the load inputs. */
export const SOLAR_LOAD_ID = 'solar';

/** The array of a design on its truss; null when solar is off or the truss has no top chord plane. */
export function resolveSolar(truss: TrussModel, solar: SolarInput | undefined | null, walls?: WallInput): SolarResult | null {
  if (!solar || !solar.enabled) return null;
  const planes = roofPlanes(truss);
  const buildingLength = (walls ?? defaultWallInput()).wallLength;
  const layout = solarLayout(planes, solar, buildingLength, truss.spacing, roofPlanAreaFt2(truss, buildingLength));
  if (!layout) return null;
  const load = layout.psfLoad > 0 && layout.loaded.x1 > layout.loaded.x0 ? { id: SOLAR_LOAD_ID, type: 'solar' as const, psf: layout.psfLoad, range: { x0: layout.loaded.x0, x1: layout.loaded.x1 } } : null;
  return { input: solar, planes, layout, load, buildingLength };
}

/** The loads of the Loads tab with the array's dead load added (the same array when solar is off). */
export function withSolarLoad(loads: LoadInput[], truss: TrussModel, solar: SolarInput | undefined | null, walls?: WallInput): LoadInput[] {
  const r = resolveSolar(truss, solar, walls);
  if (!r?.load) return loads;
  return [...loads.filter((l) => l.id !== SOLAR_LOAD_ID), r.load];
}

/** Weight of the array in lb (panels and racking) for the seismic weight; 0 when solar is off. */
export function solarWeightLb(truss: TrussModel, solar: SolarInput | undefined | null, walls?: WallInput): number {
  return resolveSolar(truss, solar, walls)?.layout.totalLb ?? 0;
}
