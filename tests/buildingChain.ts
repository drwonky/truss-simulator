/** The real chain for tests: fink truss, wall design, lateral, connectors, foundation (the same as the app and the report). */
import { designBuilding, runPipeline, windPressureOf, type BuildingDesign, type BuildingDesignInput } from '@/app';
import { DEFAULT_FOUNDATION_INPUT, type FoundationInput } from '@/building/foundation';
import { defaultWallInput, designWall, type WallDesign, type WallInput } from '@/design/walls';
import { defaultLateralInput, defaultLoadInputs, type LateralInput } from '@/loads';
import type { TrussModel } from '@/model/types';

export type Which = 'wind' | 'seismic' | 'both' | 'none';

/** Wind 115 mph exposure C; seismic SDS / SD1 as given (default 1.0 / 0.6). */
export function loadsOf(which: Which, sds = 1.0, sd1 = 0.6): LateralInput {
  const l = defaultLateralInput();
  l.wind.enabled = which === 'wind' || which === 'both';
  l.wind.V = 115;
  l.wind.exposure = 'C';
  l.seismic.enabled = which === 'seismic' || which === 'both';
  l.seismic.SDS = sds;
  l.seismic.SD1 = sd1;
  return l;
}

export interface ChainOptions {
  material?: 'wood' | 'steel';
  which?: Which;
  sds?: number;
  sd1?: number;
  /** Plan size in inches (default: the template's). */
  span?: number;
  wallLength?: number;
  snowPsf?: number;
  walls?: (w: WallInput) => void;
  foundation?: Partial<FoundationInput>;
}

export interface Chain {
  b: BuildingDesign;
  wd: WallDesign;
  walls: WallInput;
  input: BuildingDesignInput;
  truss: TrussModel;
}

export function chain(o: ChainOptions = {}): Chain {
  const walls = defaultWallInput();
  walls.option = 'postBeam';
  if (o.material === 'steel') walls.postBeam.system = 'steel';
  if (o.wallLength) walls.wallLength = o.wallLength;
  o.walls?.(walls);
  const loads = defaultLoadInputs().map((x) => (x.type === 'snow' && o.snowPsf !== undefined ? { ...x, psf: o.snowPsf } : x));
  const input: BuildingDesignInput = {
    templateId: 'fink',
    params: o.span ? { span: o.span } : {},
    loads,
    walls,
    lateral: loadsOf(o.which ?? 'none', o.sds, o.sd1),
    foundation: { ...DEFAULT_FOUNDATION_INPUT, ...o.foundation },
  };
  const out = runPipeline(input);
  if (!out.ok) throw new Error(out.error);
  const wp = windPressureOf(out.truss, input);
  const wd = designWall(out.run, out.truss, walls, wp ? { windPressurePsf: wp } : {});
  const b = designBuilding(out.truss, out.run, wd, input);
  if (!b) throw new Error('no building design');
  return { b, wd, walls, input, truss: out.truss };
}
