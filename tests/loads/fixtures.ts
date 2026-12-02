import type { AnalysisContext, ElementInfo } from '@/analysis/types';
import type { AnalysisLoad, ElementId, MemberRole } from '@/model/types';

/**
 * Hand-built symmetric gable with 12 in overhangs, spacing 24 in. Slope 0.5 (rise 30 per 60 run).
 *
 *  top chord:    OL(-12,-6) A(0,0) B(60,30) P(120,60) C(180,30) D(240,0) OR(252,-6)
 *  bottom chord: A(0,0) M(120,0) D(240,0)
 *
 * Element e6 is deliberately oriented right-to-left (i = OR, j = D) to test end-i distances.
 */
const NODES: Record<string, [number, number]> = {
  OL: [-12, -6],
  A: [0, 0],
  B: [60, 30],
  P: [120, 60],
  C: [180, 30],
  D: [240, 0],
  OR: [252, -6],
  M: [120, 0],
};

const ELS: [ElementId, string, string, MemberRole][] = [
  ['e1', 'OL', 'A', 'topChord'],
  ['e2', 'A', 'B', 'topChord'],
  ['e3', 'B', 'P', 'topChord'],
  ['e4', 'P', 'C', 'topChord'],
  ['e5', 'C', 'D', 'topChord'],
  ['e6', 'OR', 'D', 'topChord'],
  ['b1', 'A', 'M', 'bottomChord'],
  ['b2', 'M', 'D', 'bottomChord'],
  ['w1', 'B', 'M', 'web'],
];

export function makeCtx(opts: { spacing?: number; xPeak?: number } = {}): AnalysisContext {
  const spacing = opts.spacing ?? 24;
  const elements: Record<ElementId, ElementInfo> = {};
  for (const [id, i, j, role] of ELS) {
    elements[id] = { element: id, member: `m-${id}`, role, i, j, sStart: 0, sEnd: 0 };
  }
  return {
    // The loads module only reads ctx.elements, ctx.analysis.nodes, spacing and x extents.
    truss: {} as AnalysisContext['truss'],
    analysis: {
      nodes: Object.entries(NODES).map(([id, [x, y]]) => ({ id, x, y })),
      elements: [],
      supports: [],
    },
    elements,
    members: {},
    spacing,
    xMin: -12,
    xMax: 252,
    xPeak: opts.xPeak ?? 120,
  };
}

export function elementGeom(ctx: AnalysisContext, id: ElementId) {
  const info = ctx.elements[id]!;
  const ni = ctx.analysis.nodes.find((n) => n.id === info.i)!;
  const nj = ctx.analysis.nodes.find((n) => n.id === info.j)!;
  return { ni, nj, L: Math.hypot(nj.x - ni.x, nj.y - ni.y), dx: Math.abs(nj.x - ni.x) };
}

/** Total downward force (lb) of a list of loads, summed over distributed and point loads. */
export function totalDown(ctx: AnalysisContext, loads: AnalysisLoad[]): number {
  let sum = 0;
  for (const l of loads) {
    if (l.kind === 'distributed') {
      const g = elementGeom(ctx, l.element);
      const len = (l.b ?? g.L) - (l.a ?? 0);
      const factor = l.direction === 'projected' ? g.dx / g.L : 1;
      sum += ((l.wStart + l.wEnd) / 2) * len * factor;
    } else if (l.kind === 'elementPoint') {
      sum -= l.fy;
    } else if (l.kind === 'nodal') {
      sum -= l.fy;
    }
  }
  return sum;
}
