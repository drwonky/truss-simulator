/** Test fixtures for the lateral design: a hand-made LateralDemand (ASCE 7-22 12.8 formulas) and a designed building. */
import type { LateralDemand, PeriodSystem, SeismicDemand, SeismicDesignCategory, WindDemand } from '@/building/contract';
import { buildingGeometry } from '@/building/geometry';
import { designLateralSystem } from '@/building/lateral';
import { defaultWallInput, designWall, type WallInput } from '@/design/walls';
import { defaultLoadInputs } from '@/loads';
import { getTemplate } from '@/templates';
import { defaultParams } from '@/templates/schema';
import { runPipelineCentreLine as runPipeline } from '../../centreLine';

export function seismicDemand(o: Partial<{ SDS: number; SD1: number; Ie: number; sdc: SeismicDesignCategory; weight: number; hn: number }> = {}): SeismicDemand {
  const SDS = o.SDS ?? 1.0;
  const SD1 = o.SD1 ?? 0.6;
  const Ie = o.Ie ?? 1;
  const hn = o.hn ?? 12;
  return {
    SDS,
    SD1,
    Ie,
    TL: 8,
    sdc: o.sdc ?? 'D',
    weight: o.weight ?? 20000,
    Cs(R: number, T: number) {
      const a = SDS / (R / Ie);
      const b = SD1 / (T * (R / Ie));
      return Math.max(Math.min(a, b), 0.044 * SDS * Ie, 0.01);
    },
    Ta(system: PeriodSystem) {
      return system === 'steel-moment' ? 0.028 * hn ** 0.8 : 0.02 * hn ** 0.75;
    },
    notes: [],
  };
}

export function windDemand(o: Partial<{ diaphragm: number; base: number; uplift: number; wall: number }> = {}): WindDemand {
  const d = o.diaphragm ?? 3000;
  const b = o.base ?? 5000;
  return {
    qh: 20,
    diaphragm: { transverse: d, longitudinal: d * 0.6 },
    baseShear: { transverse: b, longitudinal: b * 0.6 },
    roofUpliftPsf: o.uplift ?? 10,
    ccUpliftPsf: 25,
    wallPressurePsf: o.wall ?? 20,
    notes: [],
  };
}

export function building(walls: WallInput = defaultWallInput(), template = 'fink') {
  const t = getTemplate(template)!;
  const params = defaultParams(t.paramSchema);
  const out = runPipeline({ templateId: template, params: {}, loads: defaultLoadInputs() });
  if (!out.ok) throw new Error(out.error);
  const wallDesign = designWall(out.run, out.truss, walls);
  const geometry = buildingGeometry(out.truss, params, walls);
  return { run: out.run, truss: out.truss, wallDesign, geometry, walls };
}

export function lateral(demand: LateralDemand, walls: WallInput = defaultWallInput()) {
  const b = building(walls);
  return { ...b, design: designLateralSystem({ geometry: b.geometry, demand, walls, wallDesign: b.wallDesign }) };
}

/** Wall inputs of each construction. */
export function wallsOf(kind: 'stud' | 'post-sheathed' | 'post-open' | 'steel'): WallInput {
  const w = defaultWallInput();
  if (kind !== 'stud') w.option = 'postBeam';
  if (kind === 'post-sheathed') w.postBeam.sheathing = 'sheathed';
  if (kind === 'steel') w.postBeam.system = 'steel';
  return w;
}
