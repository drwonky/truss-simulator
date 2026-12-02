/**
 * Input validation for the solver. Returns a human-readable message for the first problem
 * found, or null when the model and loads are usable.
 */
import type { AnalysisLoad, AnalysisModel } from '@/model/types';

const fin = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x);
const optFin = (x: unknown): boolean => x === undefined || fin(x);

/** Coincident-node tolerance for relative springs, inches. */
export const COINCIDENT_TOL = 1e-6;

export function validateInput(model: AnalysisModel, loads: AnalysisLoad[]): string | null {
  if (!model || !Array.isArray(model.nodes) || !Array.isArray(model.elements) || !Array.isArray(model.supports)) {
    return 'Model must have nodes, elements and supports arrays.';
  }
  if (!Array.isArray(loads)) return 'Loads must be an array.';
  if (model.nodes.length === 0) return 'Model has no nodes.';

  const nodes = new Map<string, { x: number; y: number }>();
  let extent = 0;
  for (const n of model.nodes) {
    if (nodes.has(n.id)) return `Duplicate node id "${n.id}".`;
    if (!fin(n.x) || !fin(n.y)) return `Node "${n.id}" has non-finite coordinates.`;
    nodes.set(n.id, n);
    extent = Math.max(extent, Math.abs(n.x), Math.abs(n.y));
  }
  const minLen = 1e-9 * Math.max(1, extent);

  const lengths = new Map<string, number>();
  for (const e of model.elements) {
    if (lengths.has(e.id)) return `Duplicate element id "${e.id}".`;
    const a = nodes.get(e.i);
    const b = nodes.get(e.j);
    if (!a) return `Element "${e.id}" references unknown node "${e.i}".`;
    if (!b) return `Element "${e.id}" references unknown node "${e.j}".`;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(L > minLen)) return `Element "${e.id}" has zero length.`;
    for (const key of ['E', 'A', 'I'] as const) {
      const v = e[key];
      if (!fin(v) || v <= 0) return `Element "${e.id}" has non-positive or invalid ${key}.`;
    }
    lengths.set(e.id, L);
  }

  const settlement = new Map<string, number>();
  for (const s of model.supports) {
    if (!nodes.has(s.node)) return `Support references unknown node "${s.node}".`;
    if (s.settlementY !== undefined) {
      if (!fin(s.settlementY)) return `Support at "${s.node}" has invalid settlementY.`;
      if (!s.uy) return `Support at "${s.node}" has settlementY but uy is not restrained.`;
      const prev = settlement.get(s.node);
      if (prev !== undefined && prev !== s.settlementY) {
        return `Conflicting settlementY values at node "${s.node}".`;
      }
      settlement.set(s.node, s.settlementY);
    }
  }

  const springIds = new Set<string>();
  for (const sp of model.springs ?? []) {
    if (springIds.has(sp.id)) return `Duplicate spring id "${sp.id}".`;
    springIds.add(sp.id);
    const a = nodes.get(sp.i);
    if (!a) return `Spring "${sp.id}" references unknown node "${sp.i}".`;
    for (const key of ['k', 'kx', 'ky', 'kr'] as const) {
      const v = sp[key];
      if (!optFin(v) || (v !== undefined && v < 0)) return `Spring "${sp.id}" has negative or invalid ${key}.`;
    }
    if (sp.j === undefined) {
      if (sp.k !== undefined && sp.k !== 0) {
        return `Spring "${sp.id}" has an axial stiffness k but no second node j (use kx/ky for ground springs).`;
      }
      continue;
    }
    const b = nodes.get(sp.j);
    if (!b) return `Spring "${sp.id}" references unknown node "${sp.j}".`;
    if (sp.j === sp.i) return `Spring "${sp.id}" connects node "${sp.i}" to itself.`;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (sp.k && !(len > COINCIDENT_TOL)) {
      return `Spring "${sp.id}" has an axial stiffness k between coincident nodes (direction undefined).`;
    }
    if ((sp.kx || sp.ky) && len > COINCIDENT_TOL) {
      return `Spring "${sp.id}" has kx/ky between non-coincident nodes (use k for an axial spring).`;
    }
  }

  for (const ld of loads) {
    switch (ld.kind) {
      case 'nodal':
        if (!nodes.has(ld.node)) return `Nodal load references unknown node "${ld.node}".`;
        if (!fin(ld.fx) || !fin(ld.fy) || !optFin(ld.mz)) return `Nodal load at "${ld.node}" has invalid values.`;
        break;
      case 'distributed': {
        const L = lengths.get(ld.element);
        if (L === undefined) return `Distributed load references unknown element "${ld.element}".`;
        if (!fin(ld.wStart) || !fin(ld.wEnd) || !optFin(ld.a) || !optFin(ld.b)) {
          return `Distributed load on "${ld.element}" has invalid values.`;
        }
        if (!['global', 'projected', 'local'].includes(ld.direction)) {
          return `Distributed load on "${ld.element}" has unknown direction "${String(ld.direction)}".`;
        }
        const a = ld.a ?? 0;
        const b = ld.b ?? L;
        const tol = 1e-9 * Math.max(1, L);
        if (a < -tol || b > L + tol || a > b + tol) {
          return `Distributed load on "${ld.element}" has a..b outside 0..${L.toFixed(3)} or a > b.`;
        }
        break;
      }
      case 'elementPoint': {
        const L = lengths.get(ld.element);
        if (L === undefined) return `Element point load references unknown element "${ld.element}".`;
        if (!fin(ld.at) || !fin(ld.fx) || !fin(ld.fy)) return `Element point load on "${ld.element}" has invalid values.`;
        const tol = 1e-9 * Math.max(1, L);
        if (ld.at < -tol || ld.at > L + tol) return `Element point load on "${ld.element}" is outside the element.`;
        break;
      }
      case 'initialStrain':
        if (!lengths.has(ld.element)) return `Initial strain references unknown element "${ld.element}".`;
        if (!fin(ld.strain)) return `Initial strain on "${ld.element}" is invalid.`;
        break;
      default:
        return `Unknown load kind "${String((ld as { kind?: unknown }).kind)}".`;
    }
  }
  return null;
}
