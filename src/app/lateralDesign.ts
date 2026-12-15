/**
 * Wind and seismic of a whole design: the building geometry, the seismic weights and the demand, resolved from the
 * template, the loads, the walls and the `lateral` input; and the truss load cases (W and E) for the analysis.
 * Pure. Shared by the pipeline, the Loads tab and the report so they all see the same numbers.
 */
import type { AnalysisContext, LoadInput } from '@/analysis/types';
import { buildingGeometry } from '@/building/geometry';
import type { BuildingGeometry } from '@/building/contract';
import { defaultWallInput, type WallInput } from '@/design/walls';
import {
  addLateralCases,
  computeSnow,
  lateralActive,
  lateralDemand,
  type LateralDemandDetail,
  type LateralInput,
  type SeismicWeights,
} from '@/loads';
import type { LoadCase, TrussModel } from '@/model/types';
import { defaultParams, getTemplate, type TemplateParams } from '@/templates';
import { SOLAR_LOAD_ID, solarWeightLb, type SolarInput } from '@/solar';

export interface LateralResolved {
  geometry: BuildingGeometry;
  weights: SeismicWeights;
  demand: LateralDemandDetail;
}

/** Seismic weights from the loads input (TCDL and BCDL on the plan, flat roof snow) and the walls input (wall weight; post and beam uses the stud wall weight default). */
export function seismicWeightsOf(loads: LoadInput[], walls: WallInput, solarLb = 0): SeismicWeights {
  let roofDeadPsf = 0;
  let flatSnowPsf = 0;
  for (const l of loads) {
    if (l.type === 'tcdl' || l.type === 'bcdl') roofDeadPsf += l.psf;
    else if (l.type === 'snow') flatSnowPsf = Math.max(flatSnowPsf, l.calc ? computeSnow(l.calc, 0).pf : l.psf);
  }
  const wallWeightPsf = walls.option === 'stud' ? walls.stud.wallWeightPsf : defaultWallInput().stud.wallWeightPsf;
  return { roofDeadPsf, wallWeightPsf, flatSnowPsf, ...(solarLb > 0 ? { solarLb } : {}) };
}

/** Parameters of a template filled with the defaults (the explicit set the form shows). */
function fullParams(templateId: string, params: Partial<TemplateParams>): TemplateParams | null {
  const t = getTemplate(templateId);
  if (!t) return null;
  const set = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined)) as TemplateParams;
  return t.normalize({ ...defaultParams(t.paramSchema), ...set });
}

export interface LateralDesignInput {
  templateId: string;
  params: Partial<TemplateParams>;
  loads: LoadInput[];
  walls?: WallInput;
  lateral?: LateralInput;
  /** The solar array: its weight (panels and racking) is added to the seismic weight. */
  solar?: SolarInput;
}

/** Geometry, weights and the demand of the switched-on loads; null when `lateral` is absent. */
export function resolveLateral(truss: TrussModel, input: LateralDesignInput): LateralResolved | null {
  if (!input.lateral) return null;
  const params = fullParams(input.templateId, input.params);
  if (!params) return null;
  const walls = input.walls ?? defaultWallInput();
  const geometry = buildingGeometry(truss, params, walls);
  const weights = seismicWeightsOf(input.loads.filter((l) => l.id !== SOLAR_LOAD_ID), walls, solarWeightLb(truss, input.solar, walls));
  const wallMemberSpacingIn = walls.option === 'stud' ? walls.stud.spacing : walls.postBeam.postSpacing;
  return { geometry, weights, demand: lateralDemand(geometry, input.lateral, weights, { wallMemberSpacingIn }) };
}

/** The load cases of the truss with W and E added when wind or seismic is on (the input array when neither is). */
export function withLateralCases(truss: TrussModel, ctx: AnalysisContext, cases: LoadCase[], input: LateralDesignInput): LoadCase[] {
  const lat = input.lateral;
  if (!lat || !lateralActive(lat)) return cases;
  const params = fullParams(input.templateId, input.params);
  if (!params) return cases;
  const geometry = buildingGeometry(truss, params, input.walls ?? defaultWallInput());
  const { enabled: _w, ...wind } = lat.wind;
  return addLateralCases(ctx, cases, {
    geometry,
    wind: lat.wind.enabled ? wind : null,
    seismic: lat.seismic.enabled ? { SDS: lat.seismic.SDS } : null,
  });
}
