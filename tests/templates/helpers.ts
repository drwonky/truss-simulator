import type { TrussModel } from '@/model/types';

/** Rank of a dense matrix by Gaussian elimination with partial pivoting. */
export function matrixRank(rows: number[][], tol = 1e-9): number {
  const a = rows.map((r) => [...r]);
  const nRows = a.length;
  const nCols = a[0]?.length ?? 0;
  let rank = 0;
  for (let col = 0; col < nCols && rank < nRows; col++) {
    let pivot = rank;
    for (let r = rank + 1; r < nRows; r++) {
      if (Math.abs((a[r] as number[])[col] as number) > Math.abs((a[pivot] as number[])[col] as number)) pivot = r;
    }
    if (Math.abs((a[pivot] as number[])[col] as number) < tol) continue;
    [a[rank], a[pivot]] = [a[pivot] as number[], a[rank] as number[]];
    const pr = a[rank] as number[];
    for (let r = rank + 1; r < nRows; r++) {
      const row = a[r] as number[];
      const f = (row[col] as number) / (pr[col] as number);
      if (f !== 0) for (let c = col; c < nCols; c++) row[c] = (row[c] as number) - f * (pr[c] as number);
    }
    rank++;
  }
  return rank;
}

export interface Rigidity {
  /** Unknown forces: bars + reactions. */
  unknowns: number;
  /** Equilibrium equations: 2 per node. */
  equations: number;
  /** Rank of the equilibrium matrix. Equal to `equations` when the pin-jointed truss has no mechanism. */
  rank: number;
}

/** Remove nodes that only one member touches (overhang tips) and the members that reach them, repeatedly. */
export function pruneCantilevers(model: TrussModel): TrussModel {
  let members = model.members;
  let nodes = model.nodes;
  for (;;) {
    const degree = new Map<string, number>();
    for (const m of members) {
      degree.set(m.start, (degree.get(m.start) ?? 0) + 1);
      degree.set(m.end, (degree.get(m.end) ?? 0) + 1);
    }
    const supported = new Set(model.supports.map((s) => s.node));
    const dangling = new Set(nodes.filter((n) => (degree.get(n.id) ?? 0) <= 1 && !supported.has(n.id)).map((n) => n.id));
    if (dangling.size === 0) return { ...model, nodes, members };
    members = members.filter((m) => !dangling.has(m.start) && !dangling.has(m.end));
    nodes = nodes.filter((n) => !dangling.has(n.id));
  }
}

/**
 * Fold each heel stub away: the short piece of bottom chord between a heel joint and the bearing
 * node inside it (see geometry/envelope.ts). In the pin-jointed idealization the support sits at
 * the heel joint; the stub is a beam that carries the heel shear in the real (frame) analysis, and
 * as a pin-ended bar it would only make a mechanism of the heel.
 */
export function foldHeelStubs(model: TrussModel): TrussModel {
  const heels = new Set(model.joints.filter((j) => j.isHeel).map((j) => j.node));
  const supportNodes = new Set(model.supports.map((s) => s.node));
  const stubs = model.members.filter(
    (m) => m.role === 'bottomChord' && ((heels.has(m.start) && supportNodes.has(m.end)) || (heels.has(m.end) && supportNodes.has(m.start))),
  );
  if (stubs.length === 0) return model;
  const move = new Map<string, string>();
  for (const m of stubs) move.set(heels.has(m.start) ? m.end : m.start, heels.has(m.start) ? m.start : m.end);
  const gone = new Set(stubs.map((m) => m.id));
  return {
    ...model,
    nodes: model.nodes.filter((n) => !move.has(n.id)),
    members: model.members
      .filter((m) => !gone.has(m.id))
      .map((m) => ({ ...m, start: move.get(m.start) ?? m.start, end: move.get(m.end) ?? m.end })),
    supports: model.supports.map((s) => ({ ...s, node: move.get(s.node) ?? s.node })),
  };
}

/** Treat every member as a pin-ended bar and supports as reactions; check the equilibrium matrix. */
export function pinJointedRigidity(full: TrussModel): Rigidity {
  const model = pruneCantilevers(foldHeelStubs(full));
  const index = new Map(model.nodes.map((n, i) => [n.id, i]));
  const nEq = model.nodes.length * 2;
  const cols: number[][] = [];
  for (const m of model.members) {
    const a = model.nodes[index.get(m.start) as number] as { x: number; y: number };
    const b = model.nodes[index.get(m.end) as number] as { x: number; y: number };
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const col = new Array<number>(nEq).fill(0);
    const ia = (index.get(m.start) as number) * 2;
    const ib = (index.get(m.end) as number) * 2;
    col[ia] = (b.x - a.x) / len;
    col[ia + 1] = (b.y - a.y) / len;
    col[ib] = -(b.x - a.x) / len;
    col[ib + 1] = -(b.y - a.y) / len;
    cols.push(col);
  }
  for (const s of model.supports) {
    const i = (index.get(s.node) as number) * 2;
    const y = new Array<number>(nEq).fill(0);
    y[i + 1] = 1;
    cols.push(y);
    if (s.type === 'pin') {
      const x = new Array<number>(nEq).fill(0);
      x[i] = 1;
      cols.push(x);
    }
  }
  // transpose: rows = equations
  const rows = Array.from({ length: nEq }, (_, r) => cols.map((c) => c[r] as number));
  return { unknowns: cols.length, equations: nEq, rank: matrixRank(rows) };
}

/** Group member endpoints into a canonical, order-independent key list. */
export function memberKeys(model: TrussModel, mapNode: (id: string) => string = (id) => id): string[] {
  return model.members.map((m) => [mapNode(m.start), mapNode(m.end)].sort().join('|')).sort();
}

/** Map each node to the id of the node at its mirror image (x -> span - x), or undefined if none. */
export function mirrorMap(model: TrussModel, span: number, tol = 1e-6): Map<string, string> | undefined {
  const map = new Map<string, string>();
  for (const n of model.nodes) {
    const twin = model.nodes.find((m) => Math.abs(m.x - (span - n.x)) <= tol && Math.abs(m.y - n.y) <= tol);
    if (!twin) return undefined;
    map.set(n.id, twin.id);
  }
  return map;
}
