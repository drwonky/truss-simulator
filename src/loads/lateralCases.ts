/**
 * Wind (W) and seismic (E) load cases of the truss analysis.
 *
 * W: the MWFRS roof pressures of ASCE 7-22 Chapter 28 (Load Case A, wind normal to the ridge) as pressures normal
 * to the top chord: the windward slope gets the zone 2 pressure and the leeward slope zone 3 (zones 2E and 3E for an end
 * truss), on the tributary width of the truss spacing, per unit length along the slope. Cases: uplift ('W', +GCpi,
 * wind from the left, and 'W-R' from the right when the truss is not symmetric) and, where some roof pressure is
 * positive with -GCpi, the downward cases 'W-dn' and 'W-dnR'. The horizontal wall pressures are not applied to the
 * truss: they reach the roof diaphragm through the walls.
 *
 * E: only the vertical part reaches the truss in its plane: Ev = 0.2 SDS D (ASCE 7-22 12.4.2.2), a downward load
 * pattern equal to the dead load scaled by 0.2 SDS. The horizontal seismic force acts in the plane of the walls and
 * the diaphragm; its part in the plane of the truss (the truss is a few percent of the roof weight, braced by the
 * ceiling and roof diaphragms) is neglected.
 */
import type { AnalysisContext } from '@/analysis/types';
import type { BuildingGeometry } from '@/building/contract';
import type { AnalysisLoad, LoadCase } from '@/model/types';
import { chordElements } from './chords';
import { scaleLoad } from './combos';
import { trussWindCases, type WindInput } from './wind';

export interface LateralTrussInput {
  geometry: BuildingGeometry;
  /** Wind on, with its input. */
  wind: WindInput | null;
  /** Seismic on, with SDS (g). */
  seismic: { SDS: number } | null;
}

/** True when the top chord outline is a mirror image about the vertical line through the middle of its extent. */
export function topChordSymmetric(ctx: AnalysisContext): boolean {
  const nodes = new Map(ctx.analysis.nodes.map((n) => [n.id, n]));
  const pts: { x: number; y: number }[] = [];
  for (const info of Object.values(ctx.elements)) {
    if (info.role !== 'topChord') continue;
    for (const id of [info.i, info.j]) {
      const n = nodes.get(id);
      if (n) pts.push({ x: n.x, y: n.y });
    }
  }
  if (pts.length === 0) return true;
  const mid = (ctx.xMin + ctx.xMax) / 2;
  return pts.every((p) => pts.some((q) => Math.abs(q.x - (2 * mid - p.x)) < 0.01 && Math.abs(q.y - p.y) < 0.01));
}

/** Pressure on the top chord, psf normal to the roof (+ toward the surface), as local distributed loads (lb/in, + toward local +y). */
function roofPressureLoads(ctx: AnalysisContext, windwardPsf: number, leewardPsf: number, fromRight: boolean): AnalysisLoad[] {
  const nodes = new Map(ctx.analysis.nodes.map((n) => [n.id, n]));
  const hasRidge = ctx.xPeak > ctx.xMin + 1e-6 && ctx.xPeak < ctx.xMax - 1e-6;
  const out: AnalysisLoad[] = [];
  for (const el of chordElements(ctx, 'top')) {
    const mid = (el.xi + el.xj) / 2;
    const left = mid < ctx.xPeak;
    // A roof with no ridge (monoslope, flat) is treated as the windward slope.
    const windward = !hasRidge || (fromRight ? !left : left);
    const p = windward ? windwardPsf : leewardPsf;
    const ni = nodes.get(el.i);
    const nj = nodes.get(el.j);
    if (!ni || !nj || p === 0) continue;
    // Local +y is the left normal of i -> j; the outward (upward) normal is +y of the global axes, so a pressure toward
    // the surface points along local -y when the element runs left to right.
    const w = -Math.sign(nj.x - ni.x) * p * (ctx.spacing / 144);
    out.push({ kind: 'distributed', element: el.element, direction: 'local', wStart: w, wEnd: w });
  }
  return out;
}

/**
 * The cases with the wind and seismic cases added. Existing W / E cases (custom loads) stay and are merged into the
 * case of the same id. Returns the input array when nothing is switched on.
 */
export function addLateralCases(ctx: AnalysisContext, cases: LoadCase[], lateral: LateralTrussInput): LoadCase[] {
  if (!lateral.wind && !lateral.seismic) return cases;
  const out = cases.map((c) => ({ ...c, loads: [...c.loads] }));
  const put = (c: LoadCase): void => {
    const hit = out.find((x) => x.id === c.id);
    if (hit) hit.loads.push(...c.loads);
    else out.push(c);
  };
  if (lateral.wind) {
    for (const wc of trussWindCases(lateral.geometry, lateral.wind, topChordSymmetric(ctx))) {
      put({ id: wc.id, type: 'W', label: wc.label, loads: roofPressureLoads(ctx, wc.windwardPsf, wc.leewardPsf, wc.fromRight) });
    }
  }
  const dead = out.find((c) => c.id === 'D');
  if (lateral.seismic && dead && lateral.seismic.SDS > 0) {
    const f = 0.2 * lateral.seismic.SDS;
    put({ id: 'E', type: 'E', label: `Seismic, vertical Ev = 0.2 SDS D (SDS ${lateral.seismic.SDS})`, loads: dead.loads.map((l) => scaleLoad(l, f)) });
  }
  const ORDER = ['D', 'L', 'Lr', 'S', 'W', 'T', 'E'];
  return out.filter((c) => c.loads.length > 0).sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
}
