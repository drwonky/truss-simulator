import type {
  AnalysisElement,
  AnalysisModel,
  AnalysisSupport,
  ElementResult,
  SolveOutcome,
  SolveResult,
} from '@/model/types';

/** Douglas-fir-ish 2x4: E = 1.6e6 psi, A = 1.5·3.5 = 5.25 in², I = 1.5·3.5³/12 = 5.359375 in⁴. */
export const E = 1.6e6;
export const A = 5.25;
export const I = 5.359375;
export const EI = E * I;
export const EA = E * A;

export type NodeSpec = [id: string, x: number, y: number];
export type ElemSpec = [id: string, i: string, j: string, opts?: Partial<AnalysisElement>];

export function model(nodes: NodeSpec[], elements: ElemSpec[], supports: AnalysisSupport[]): AnalysisModel {
  return {
    nodes: nodes.map(([id, x, y]) => ({ id, x, y })),
    elements: elements.map(([id, i, j, o]) => ({
      id,
      member: o?.member ?? id,
      i,
      j,
      E,
      A,
      I,
      releaseI: false,
      releaseJ: false,
      ...o,
    })),
    supports,
  };
}

export const pin = (node: string): AnalysisSupport => ({ node, ux: true, uy: true, rz: false });
export const roller = (node: string): AnalysisSupport => ({ node, ux: false, uy: true, rz: false });
export const fixed = (node: string): AnalysisSupport => ({ node, ux: true, uy: true, rz: true });
export const bar = { releaseI: true, releaseJ: true } as const;

/** Horizontal beam from x=0 to x=L along y=0 with `n` elements, nodes n0..nN. */
export function beam(L: number, n: number, supports: AnalysisSupport[], opts?: Partial<AnalysisElement>): AnalysisModel {
  const nodes: NodeSpec[] = [];
  const els: ElemSpec[] = [];
  for (let k = 0; k <= n; k++) nodes.push([`n${k}`, (L * k) / n, 0]);
  for (let k = 0; k < n; k++) els.push([`e${k}`, `n${k}`, `n${k + 1}`, { member: 'beam', ...opts }]);
  return model(nodes, els, supports);
}

export function expectOk(r: SolveOutcome): SolveResult {
  if (!r.ok) throw new Error(`solve failed: ${r.reason}: ${r.message}`);
  return r;
}

export const disp = (r: SolveResult, node: string) => {
  const d = r.displacements.find((x) => x.node === node);
  if (!d) throw new Error(`no displacement for ${node}`);
  return d;
};
export const reaction = (r: SolveResult, node: string) => {
  const d = r.reactions.find((x) => x.node === node);
  if (!d) throw new Error(`no reaction for ${node}`);
  return d;
};
export const elem = (r: SolveResult, id: string): ElementResult => {
  const d = r.elements.find((x) => x.element === id);
  if (!d) throw new Error(`no element ${id}`);
  return d;
};
/** Station at x (first match, or the one with the requested side when duplicated). */
export const stationAt = (e: ElementResult, x: number, which: 'first' | 'last' = 'first') => {
  const list = e.stations.filter((s) => Math.abs(s.x - x) < 1e-9);
  const s = which === 'first' ? list[0] : list[list.length - 1];
  if (!s) throw new Error(`no station at ${x} on ${e.element}`);
  return s;
};

/** Relative closeness: |a − b| ≤ rel·max(|b|, floor). */
export function close(a: number, b: number, rel = 1e-9, floor = 1e-9): boolean {
  return Math.abs(a - b) <= rel * Math.max(Math.abs(b), floor);
}
