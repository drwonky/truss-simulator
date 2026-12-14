/**
 * Lateral forces on the building and their distribution to the four wall lines.
 *
 * Roof diaphragm: flexible (ASCE 7-22 12.3.1.1: light-frame construction with wood structural panel
 * diaphragms, no concrete topping over 1-1/2 in, and walls that meet the drift limits), so each wall line
 * takes the tributary half of the diaphragm force in its direction (the building is rectangular and the
 * load uniform). With a flexible diaphragm accidental torsion is not applied (12.8.4.2).
 *
 * Seismic (ASCE 7-22 12.8, equivalent lateral force): V = Cs W with Cs for the system R and the approximate
 * period Ta (from the SeismicDemand). SDC A: the minimum lateral force of 1.4.2, 0.01 W (11.7). The
 * horizontal seismic load effect Eh = rho QE (12.4.2.1) with the redundancy factor rho of 12.3.4; ASD uses
 * 0.7 E. The diaphragm is checked for Fpx (12.10.1.1): for one story Fpx = V, not less than 0.2 SDS Ie W
 * and not more than 0.4 SDS Ie W, with rho = 1 (12.3.4.1).
 *
 * Wind: the WindDemand diaphragm force per direction goes to the wall lines (ASD 0.6 W); the rest of the
 * base shear (the lower half of the windward and leeward walls) goes straight into the foundation along
 * the walls facing the wind.
 */
import type { BuildingGeometry, LateralDemand, LateralDirection } from '@/building/contract';
import type { DirectionForces, LineDemand, SeismicSystem, WallLineGeometry, WallLineId } from './types';

export const DIRECTIONS: readonly LateralDirection[] = ['transverse', 'longitudinal'];

/** The four wall lines of the rectangular plan. */
export function wallLines(g: BuildingGeometry): WallLineGeometry[] {
  return [
    { id: 'front', name: 'Front gable wall (y = 0)', direction: 'transverse', x0: 0, y0: 0, x1: g.span, y1: 0, length: g.span },
    { id: 'back', name: 'Back gable wall (y = length)', direction: 'transverse', x0: 0, y0: g.length, x1: g.span, y1: g.length, length: g.span },
    { id: 'left', name: 'Left wall (x = 0)', direction: 'longitudinal', x0: 0, y0: 0, x1: 0, y1: g.length, length: g.length },
    { id: 'right', name: 'Right wall (x = span)', direction: 'longitudinal', x0: g.span, y0: 0, x1: g.span, y1: g.length, length: g.length },
  ];
}

export const linesOf = (lines: WallLineGeometry[], dir: LateralDirection): WallLineGeometry[] => lines.filter((l) => l.direction === dir);

/** Redundancy factor rho (12.3.4): 1.0 in SDC A to C; in D to F 1.0 when each side has at least two bays of perimeter framing (12.3.4.2 b), else 1.3. */
export function redundancy(sdc: string, baysPerLine: number[], kind: 'shear walls' | 'frames'): { rho: number; reason: string } {
  if (sdc === 'A' || sdc === 'B' || sdc === 'C') return { rho: 1, reason: `SDC ${sdc}: rho = 1.0 (12.3.4.1).` };
  const least = baysPerLine.length ? Math.min(...baysPerLine) : 0;
  const how = kind === 'shear walls' ? 'bays of light-frame shear wall = 2 x full-height length / story height' : 'braced bays per line';
  if (least >= 2 - 1e-9) {
    return { rho: 1, reason: `SDC ${sdc}: rho = 1.0 by 12.3.4.2(b): rectangular plan (regular) with at least two bays of perimeter framing on each side (${how}; least ${least.toFixed(1)}).` };
  }
  return { rho: 1.3, reason: `SDC ${sdc}: rho = 1.3 (12.3.4.2): fewer than two bays of perimeter framing on a side (${how}; least ${least.toFixed(1)}).` };
}

/** Building forces for one direction (rho comes from the line layout and is set by the caller). */
export function directionForces(dir: LateralDirection, demand: LateralDemand, system: SeismicSystem | null, rho: { rho: number; reason: string }): DirectionForces {
  const s = demand.seismic;
  let V = 0;
  let Cs = 0;
  let T = 0;
  let Fpx = 0;
  if (s && system) {
    T = s.Ta(system.periodSystem);
    if (s.sdc === 'A') {
      Cs = 0.01;
    } else {
      Cs = s.Cs(system.R, T);
    }
    V = Cs * s.weight;
    const lo = 0.2 * s.SDS * s.Ie * s.weight;
    const hi = 0.4 * s.SDS * s.Ie * s.weight;
    Fpx = s.sdc === 'A' ? V : Math.min(hi, Math.max(lo, V));
  }
  const w = demand.wind;
  return {
    direction: dir,
    V,
    Cs,
    T,
    rho: s ? rho.rho : 1,
    rhoReason: s ? rho.reason : 'No seismic demand.',
    windDiaphragm: w ? w.diaphragm[dir] : 0,
    windBase: w ? Math.max(w.baseShear[dir], w.diaphragm[dir]) : 0,
    Fpx,
  };
}

/** The tributary half of the diaphragm force on each line of the direction. */
export function lineDemands(lines: WallLineGeometry[], forces: Record<LateralDirection, DirectionForces>): LineDemand[] {
  return lines.map((l) => {
    const f = forces[l.direction];
    const E = (f.rho * f.V) / 2;
    const W = f.windDiaphragm / 2;
    return { line: l.id as WallLineId, direction: l.direction, E, seismicAsd: 0.7 * E, W, windAsd: 0.6 * W, governs: E > 0 || W > 0 ? 'seismic' : 'none' };
  });
}
