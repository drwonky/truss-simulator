/**
 * LoadInput -> LoadCase (PLAN.md section 7). User quantities (psf, plf, lb) are converted to the
 * solver's lb/in using the truss spacing: w [lb/in] = psf * spacing[in] / 144.
 *
 * Sign conventions follow src/model/types.ts: distributed 'global'/'projected' w is positive DOWN;
 * nodal and element point forces are positive UP (+y), so gravity point loads have fy < 0.
 */
import { getSnowRegions } from '@/data';
import type { AnalysisLoad, LoadCase, LoadCaseId } from '@/model/types';
import type { AnalysisContext, BuildLoadCases, LoadInput, XRange } from '@/analysis/types';
import { computeSnow } from './snow';
import { chordElements, clipToElement, locateOnElements, type ChordElement, type ChordSide } from './chords';

/** Leeward / windward multipliers of the balanced snow load for the unbalanced cases. */
export const UNBALANCED_LEEWARD_FACTOR = 1.5;
export const UNBALANCED_WINDWARD_FACTOR = 0.3;

/** Ids of the unbalanced snow cases: heavy (leeward) side left / right of the peak. */
export const SNOW_UNBAL_LEFT = 'S-unbalL';
export const SNOW_UNBAL_RIGHT = 'S-unbalR';

const CASE_ORDER: LoadCaseId[] = ['D', 'L', 'Lr', 'S', 'W', 'T', 'E'];

const CASE_LABELS: Record<LoadCaseId, string> = {
  D: 'Dead',
  L: 'Live',
  Lr: 'Roof live',
  S: 'Snow',
  W: 'Wind',
  T: 'Temperature / moisture',
  E: 'Seismic',
};

/** psf (on the tributary width given by the truss spacing) -> lb per inch of member. */
export function psfToLbPerIn(psf: number, spacingIn: number): number {
  return (psf * spacingIn) / 144;
}

/** plf -> lb per inch. */
export function plfToLbPerIn(plf: number): number {
  return plf / 12;
}

type Variant = 'balanced' | 'unbalL' | 'unbalR';

interface Geometry {
  ctx: AnalysisContext;
  top: ChordElement[];
  bottom: ChordElement[];
}

function chordOf(g: Geometry, side: ChordSide): ChordElement[] {
  return side === 'top' ? g.top : g.bottom;
}

/** Uniform distributed load over the horizontal range [x0, x1] of a chord (w in lb/in, + down). */
function lineLoads(
  els: ChordElement[],
  direction: 'global' | 'projected',
  w: number,
  x0: number,
  x1: number,
): AnalysisLoad[] {
  const out: AnalysisLoad[] = [];
  if (w === 0) return out;
  for (const el of els) {
    const clip = clipToElement(el, x0, x1);
    if (!clip) continue;
    out.push({
      kind: 'distributed',
      element: el.element,
      direction,
      wStart: w,
      wEnd: w,
      ...(clip.full ? {} : { a: clip.a, b: clip.b }),
    });
  }
  return out;
}

function pointLoad(els: ChordElement[], x: number, fx: number, fy: number): AnalysisLoad[] {
  const loc = locateOnElements(els, x);
  if (!loc || (fx === 0 && fy === 0)) return [];
  return [{ kind: 'elementPoint', element: loc.el.element, at: loc.at, fx, fy }];
}

function checkFinite(input: LoadInput, ...values: number[]): void {
  if (values.some((v) => !Number.isFinite(v))) {
    throw new Error(`Load "${input.id}" (${input.type}) has a non-finite value`);
  }
}

function checkRange(input: LoadInput, r: XRange): void {
  checkFinite(input, r.x0, r.x1);
}

/** Snow psf: explicit value wins; otherwise the region preset (data/snow-regions.json). */
export function resolveSnowPsf(input: Extract<LoadInput, { type: 'snow' }>): number {
  if (typeof input.psf === 'number' && Number.isFinite(input.psf)) return input.psf;
  if (input.regionId === undefined) {
    throw new Error(`Snow load "${input.id}" needs psf or a regionId`);
  }
  const region = getSnowRegions().find((r) => r.id === input.regionId);
  if (!region) throw new Error(`Snow load "${input.id}": unknown snow region "${input.regionId}"`);
  if (region.psf === null) {
    throw new Error(`Snow load "${input.id}": region "${region.id}" has no preset value; enter psf`);
  }
  return region.psf;
}

/** True when the top chord has a ridge strictly inside its extent (so left/right is meaningful). */
function hasRidge(ctx: AnalysisContext): boolean {
  return ctx.xPeak > ctx.xMin + 1e-6 && ctx.xPeak < ctx.xMax - 1e-6;
}

/**
 * Snow on the top chord, projected. For the unbalanced variants the load is split at the peak:
 * the leeward (heavy) side gets 1.5x and the windward side 0.3x of the balanced load. 'unbalL' puts
 * the leeward side on the left of the peak, 'unbalR' on the right.
 *
 * With a calculator input (`calc`) each top chord element gets the ps of its own slope (Cs of that slope).
 *
 * SIMPLIFIED APPROXIMATION, not the ASCE 7 section 7.6.1 procedure: no roof-slope applicability
 * limits, no drift/surcharge or sliding-snow terms, no eave-to-ridge distance dependence. It is a
 * fixed-factor stand-in to exercise asymmetric loading; the engineer of record must check the
 * governing code case.
 */
function snowLoads(g: Geometry, psfOf: (el: ChordElement) => number, variant: Variant, spacing: number): AnalysisLoad[] {
  const unbal = variant !== 'balanced' && hasRidge(g.ctx);
  const { xPeak } = g.ctx;
  const leftFactor = variant === 'unbalL' ? UNBALANCED_LEEWARD_FACTOR : UNBALANCED_WINDWARD_FACTOR;
  const rightFactor = variant === 'unbalL' ? UNBALANCED_WINDWARD_FACTOR : UNBALANCED_LEEWARD_FACTOR;
  return g.top.flatMap((el) => {
    const w = psfToLbPerIn(psfOf(el), spacing);
    if (!unbal) return lineLoads([el], 'projected', w, -Infinity, Infinity);
    return [
      ...lineLoads([el], 'projected', w * leftFactor, -Infinity, xPeak),
      ...lineLoads([el], 'projected', w * rightFactor, xPeak, Infinity),
    ];
  });
}

/** Slope of each top chord element in degrees (from the analysis node coordinates). */
export function topChordSlopesDeg(ctx: AnalysisContext): number[] {
  const nodes = new Map(ctx.analysis.nodes.map((n) => [n.id, n]));
  return chordElements(ctx, 'top').map((el) => {
    const a = nodes.get(el.i);
    const b = nodes.get(el.j);
    return a && b ? (Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x)) * 180) / Math.PI : 0;
  });
}

/** Horizontal eave-to-ridge distance W (ft) used for the rain-on-snow test: half the top chord extent. */
export function roofWidthFt(ctx: AnalysisContext): number {
  return (ctx.xMax - ctx.xMin) / 2 / 12;
}

interface Contribution {
  type: LoadCaseId;
  loads: AnalysisLoad[];
}

function loadsFromInput(g: Geometry, input: LoadInput, variant: Variant): Contribution {
  const spacing = g.ctx.spacing;
  switch (input.type) {
    case 'tcdl':
      checkFinite(input, input.psf);
      // Dead load of roofing/sheathing acts per unit length along the slope.
      return { type: 'D', loads: lineLoads(g.top, 'global', psfToLbPerIn(input.psf, spacing), -Infinity, Infinity) };
    case 'bcdl':
      checkFinite(input, input.psf);
      return {
        type: 'D',
        loads: lineLoads(g.bottom, 'global', psfToLbPerIn(input.psf, spacing), -Infinity, Infinity),
      };
    case 'snow': {
      const v: Variant = input.unbalanced ? variant : 'balanced';
      if (input.calc) {
        checkFinite(input, input.calc.value, input.calc.ct ?? 1);
        const deg = topChordSlopesDeg(g.ctx);
        const slopes = new Map(g.top.map((el, i) => [el.element, deg[i] ?? 0]));
        const W = roofWidthFt(g.ctx);
        return {
          type: 'S',
          loads: snowLoads(g, (el) => computeSnow(input.calc!, slopes.get(el.element) ?? 0, W).ps, v, spacing),
        };
      }
      const psf = resolveSnowPsf(input);
      checkFinite(input, psf);
      return { type: 'S', loads: snowLoads(g, () => psf, v, spacing) };
    }
    case 'roofLive':
      checkFinite(input, input.psf);
      return { type: 'Lr', loads: lineLoads(g.top, 'projected', psfToLbPerIn(input.psf, spacing), -Infinity, Infinity) };
    case 'person': {
      checkFinite(input, input.lb, input.x);
      const side: ChordSide = input.chord ?? 'top';
      const type = input.caseType ?? (side === 'top' ? 'Lr' : 'L');
      return { type, loads: pointLoad(chordOf(g, side), input.x, 0, -input.lb) };
    }
    case 'atticLive':
      checkFinite(input, input.psf);
      checkRange(input, input.range);
      return {
        type: 'L',
        loads: lineLoads(g.bottom, 'global', psfToLbPerIn(input.psf, spacing), input.range.x0, input.range.x1),
      };
    case 'solarArea':
      checkFinite(input, input.psf);
      checkRange(input, input.range);
      return {
        type: 'D',
        loads: lineLoads(g.top, 'projected', psfToLbPerIn(input.psf, spacing), input.range.x0, input.range.x1),
      };
    case 'solarPoints':
      checkFinite(input, input.lbEach, ...input.xs);
      return { type: 'D', loads: input.xs.flatMap((x) => pointLoad(g.top, x, 0, -input.lbEach)) };
    case 'custom': {
      const loads: AnalysisLoad[] = [];
      if (input.point) {
        const p = input.point;
        checkFinite(input, p.x, p.fx, p.fy);
        loads.push(...pointLoad(chordOf(g, p.chord), p.x, p.fx, p.fy));
      }
      if (input.line) {
        const l = input.line;
        checkFinite(input, l.plf);
        checkRange(input, l.range);
        loads.push(
          ...lineLoads(chordOf(g, l.chord), l.projected ? 'projected' : 'global', plfToLbPerIn(l.plf), l.range.x0, l.range.x1),
        );
      }
      return { type: input.caseType, loads };
    }
  }
}

/**
 * Build the load cases for a set of inputs. All inputs of the same case type merge into one
 * LoadCase with id = type ('D', 'L', 'Lr', 'S', ...). If any snow input is `unbalanced`, the cases
 * 'S-unbalL' and 'S-unbalR' are added (the balanced 'S' case is always kept); they carry every
 * snow-type contribution, with only the unbalanced snow inputs re-distributed. Cases with no loads
 * (e.g. 0 psf snow) are omitted. A chord that is missing from the context simply receives no loads.
 * Invalid inputs (non-finite numbers, unknown snow region) throw an Error naming the input id.
 */
export const buildLoadCases: BuildLoadCases = (inputs, ctx) => {
  const g: Geometry = { ctx, top: chordElements(ctx, 'top'), bottom: chordElements(ctx, 'bottom') };

  const byType = new Map<LoadCaseId, AnalysisLoad[]>();
  for (const input of inputs) {
    const c = loadsFromInput(g, input, 'balanced');
    byType.set(c.type, [...(byType.get(c.type) ?? []), ...c.loads]);
  }

  const cases: LoadCase[] = [];
  for (const type of CASE_ORDER) {
    const loads = byType.get(type);
    if (loads && loads.length > 0) cases.push({ id: type, type, label: CASE_LABELS[type], loads });
  }

  if (inputs.some((i) => i.type === 'snow' && i.unbalanced === true) && hasRidge(ctx)) {
    const variants: [Variant, string, string][] = [
      ['unbalL', SNOW_UNBAL_LEFT, 'Snow, unbalanced (heavy left)'],
      ['unbalR', SNOW_UNBAL_RIGHT, 'Snow, unbalanced (heavy right)'],
    ];
    for (const [variant, id, label] of variants) {
      const loads = inputs
        .map((input) => loadsFromInput(g, input, variant))
        .filter((c) => c.type === 'S')
        .flatMap((c) => c.loads);
      if (loads.length > 0) cases.push({ id, type: 'S', label, loads });
    }
  }
  return cases;
};
