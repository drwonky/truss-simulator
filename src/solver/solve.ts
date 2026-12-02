/**
 * Linear static solver for 2D frames/trusses (Euler–Bernoulli frame elements with end releases).
 *
 * Pipeline: validate → element matrices (condensed for releases) → assemble K, F → classify DOFs
 * (free / prescribed / inactive) → scaled LDLᵀ with mechanism detection → displacements →
 * reactions → element end forces and stations → equilibrium check.
 *
 * Global DOFs per node: ux, uy (inches), rz (radians, counter-clockwise positive).
 */
import type {
  AnalysisElement,
  AnalysisLoad,
  AnalysisModel,
  ElementResult,
  NodeDisplacement,
  Reaction,
  SolveFailure,
  SolveOutcome,
} from '@/model/types';
import {
  ROT_I,
  ROT_J,
  condense,
  frameLocalStiffness,
  mul6,
  recoverReleased,
  rotateStiffness,
  toGlobal,
  toLocal,
  type Condensed,
} from './frame';
import { ldlFactor, ldlSolve, nullVector } from './linalg';
import { buildLocalLoads, consistentLoads, loadResultant, sectionForces, type LocalLoads } from './memberLoads';
import { computeStations } from './stations';
import { validateInput } from './validate';

export interface SolveOptions {
  /** Evenly spaced stations per element (load discontinuities are added). Default 11, min 2. */
  stations?: number;
  /** Pivot tolerance of the Jacobi-scaled LDLᵀ (scaled diagonal = 1). Default 1e-10. */
  pivotTolerance?: number;
}

const FREE = 0;
const PRESCRIBED = 1;
const INACTIVE = 2;

interface ElementWork {
  el: AnalysisElement;
  ni: number;
  nj: number;
  L: number;
  c: number;
  s: number;
  kLocal: Float64Array;
  fLocal: Float64Array;
  cond: Condensed;
  loads: LocalLoads;
  dofs: number[];
}

function mechanism(nodes: string[], detail: string): SolveFailure {
  const list = nodes.length > 0 ? ` at node(s) ${nodes.join(', ')}` : '';
  return {
    ok: false,
    reason: 'mechanism',
    message: `Structure is unstable (mechanism)${list}: ${detail}`,
    nodes,
  };
}

export function solve(model: AnalysisModel, loads: AnalysisLoad[], options: SolveOptions = {}): SolveOutcome {
  const problem = validateInput(model, loads);
  if (problem) return { ok: false, reason: 'invalid-model', message: problem };

  const nStations = Math.max(2, Math.floor(options.stations ?? 11));
  const tol = options.pivotTolerance ?? 1e-10;

  const nodeIndex = new Map<string, number>();
  model.nodes.forEach((n, i) => nodeIndex.set(n.id, i));
  const nn = model.nodes.length;
  const nd = 3 * nn;
  const K = new Float64Array(nd * nd);
  const F = new Float64Array(nd);
  const connected = new Uint8Array(nn);

  const addK = (dofs: number[], kg: Float64Array, m: number): void => {
    for (let a = 0; a < m; a++) {
      const row = dofs[a]! * nd;
      for (let b = 0; b < m; b++) {
        const v = kg[a * m + b]!;
        if (v !== 0) K[row + dofs[b]!] = K[row + dofs[b]!]! + v;
      }
    }
  };

  /* ---------------- elements ---------------- */
  const loadsByElement = new Map<string, AnalysisLoad[]>();
  for (const ld of loads) {
    if (ld.kind === 'nodal') continue;
    const list = loadsByElement.get(ld.element);
    if (list) list.push(ld);
    else loadsByElement.set(ld.element, [ld]);
  }

  const work: ElementWork[] = model.elements.map((el) => {
    const ni = nodeIndex.get(el.i)!;
    const nj = nodeIndex.get(el.j)!;
    const a = model.nodes[ni]!;
    const b = model.nodes[nj]!;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const c = (b.x - a.x) / L;
    const s = (b.y - a.y) / L;
    const kLocal = frameLocalStiffness(el.E, el.A, el.I, L);
    const lds = buildLocalLoads(loadsByElement.get(el.id) ?? [], L, c, s);
    const fLocal = consistentLoads(lds, L, el.E * el.A);
    const released: number[] = [];
    if (el.releaseI) released.push(ROT_I);
    if (el.releaseJ) released.push(ROT_J);
    const cond = condense(kLocal, fLocal, released);
    const dofs = [3 * ni, 3 * ni + 1, 3 * ni + 2, 3 * nj, 3 * nj + 1, 3 * nj + 2];
    addK(dofs, rotateStiffness(cond.k, c, s), 6);
    const fg = toGlobal(cond.f, c, s);
    for (let q = 0; q < 6; q++) F[dofs[q]!] = F[dofs[q]!]! + fg[q]!;
    connected[ni] = 1;
    connected[nj] = 1;
    return { el, ni, nj, L, c, s, kLocal, fLocal, cond, loads: lds, dofs };
  });

  /* ---------------- springs ---------------- */
  // Ground stiffness per DOF, so spring-to-ground forces can be reported as reactions.
  const groundK = new Float64Array(nd);
  for (const sp of model.springs ?? []) {
    const i = nodeIndex.get(sp.i)!;
    connected[i] = 1;
    const comps: [number, number | undefined][] = [
      [0, sp.kx],
      [1, sp.ky],
      [2, sp.kr],
    ];
    if (sp.j === undefined) {
      for (const [o, kv] of comps) {
        if (!kv) continue;
        const q = 3 * i + o;
        K[q * nd + q] = K[q * nd + q]! + kv;
        groundK[q] = groundK[q]! + kv;
      }
      continue;
    }
    const j = nodeIndex.get(sp.j)!;
    connected[j] = 1;
    for (const [o, kv] of comps) {
      if (!kv) continue;
      addK([3 * i + o, 3 * j + o], new Float64Array([kv, -kv, -kv, kv]), 2);
    }
    if (sp.k) {
      const A = model.nodes[i]!;
      const B = model.nodes[j]!;
      const len = Math.hypot(B.x - A.x, B.y - A.y);
      const cx = (B.x - A.x) / len;
      const cy = (B.y - A.y) / len;
      const kv = sp.k;
      const m = [cx * cx, cx * cy, cy * cy];
      const k4 = new Float64Array([
        m[0]!, m[1]!, -m[0]!, -m[1]!,
        m[1]!, m[2]!, -m[1]!, -m[2]!,
        -m[0]!, -m[1]!, m[0]!, m[1]!,
        -m[1]!, -m[2]!, m[1]!, m[2]!,
      ]).map((v) => v * kv);
      addK([3 * i, 3 * i + 1, 3 * j, 3 * j + 1], k4, 4);
    }
  }

  /* ---------------- nodal loads ---------------- */
  for (const ld of loads) {
    if (ld.kind !== 'nodal') continue;
    const n = nodeIndex.get(ld.node)!;
    F[3 * n] = F[3 * n]! + ld.fx;
    F[3 * n + 1] = F[3 * n + 1]! + ld.fy;
    F[3 * n + 2] = F[3 * n + 2]! + (ld.mz ?? 0);
  }

  /* ---------------- DOF classification ---------------- */
  const status = new Uint8Array(nd); // FREE
  const d = new Float64Array(nd);
  for (const sup of model.supports) {
    const n = nodeIndex.get(sup.node)!;
    if (sup.ux) status[3 * n] = PRESCRIBED;
    if (sup.uy) {
      status[3 * n + 1] = PRESCRIBED;
      if (sup.settlementY !== undefined) d[3 * n + 1] = sup.settlementY;
    }
    if (sup.rz) status[3 * n + 2] = PRESCRIBED;
  }

  const mechNodes = new Set<number>();
  for (let q = 0; q < nd; q++) {
    if (status[q] !== FREE || K[q * nd + q] !== 0) continue;
    // Zero stiffness on this DOF. A rotation where every element is released (or a DOF of an
    // orphan node) is simply held: it carries no force, unless a load is applied to it. A
    // translation of a connected node with no stiffness (e.g. a dangling pinned bar) is a mechanism.
    const n = Math.floor(q / 3);
    status[q] = INACTIVE;
    if (F[q] !== 0 || (q % 3 !== 2 && connected[n])) mechNodes.add(n);
  }

  const freeDofs: number[] = [];
  for (let q = 0; q < nd; q++) if (status[q] === FREE) freeDofs.push(q);
  const nf = freeDofs.length;

  if (nf > 0) {
    const Kff = new Float64Array(nf * nf);
    const rhs = new Float64Array(nf);
    for (let a = 0; a < nf; a++) {
      const qa = freeDofs[a]!;
      const row = qa * nd;
      for (let b = 0; b < nf; b++) Kff[a * nf + b] = K[row + freeDofs[b]!]!;
      let r = F[qa]!;
      for (let q = 0; q < nd; q++) {
        if (status[q] === PRESCRIBED && d[q] !== 0) r -= K[row + q]! * d[q]!;
      }
      rhs[a] = r;
    }
    const fac = ldlFactor(Kff, nf, tol);
    if (fac.failed.length > 0) {
      for (const j of fac.failed.slice(0, 20)) {
        const qj = freeDofs[j]!;
        mechNodes.add(Math.floor(qj / 3));
        const z = nullVector(fac, j);
        const wantRot = qj % 3 === 2;
        let max = 0;
        for (let a = 0; a <= j; a++) {
          if ((freeDofs[a]! % 3 === 2) === wantRot) max = Math.max(max, Math.abs(z[a]!));
        }
        for (let a = 0; a <= j; a++) {
          const qa = freeDofs[a]!;
          if ((qa % 3 === 2) === wantRot && Math.abs(z[a]!) > 1e-3 * max) mechNodes.add(Math.floor(qa / 3));
        }
      }
    }
    if (mechNodes.size === 0) {
      const x = ldlSolve(fac, rhs);
      for (let a = 0; a < nf; a++) d[freeDofs[a]!] = x[a]!;
    }
  }

  if (mechNodes.size > 0) {
    const ids = [...mechNodes].sort((p, q) => p - q).map((n) => model.nodes[n]!.id);
    return mechanism(ids, 'add a web or support, or restrain the node(s) listed.');
  }

  /* ---------------- reactions ---------------- */
  const reactions: Reaction[] = [];
  const reactionNodes: number[] = [];
  const seen = new Set<number>();
  const pushNode = (n: number): void => {
    if (!seen.has(n)) {
      seen.add(n);
      reactionNodes.push(n);
    }
  };
  for (const sup of model.supports) pushNode(nodeIndex.get(sup.node)!);
  for (const sp of model.springs ?? []) if (sp.j === undefined) pushNode(nodeIndex.get(sp.i)!);
  const groundForce = (q: number): number => {
    if (status[q] === PRESCRIBED) {
      let r = -F[q]!;
      const row = q * nd;
      for (let p = 0; p < nd; p++) r += K[row + p]! * d[p]!;
      return r;
    }
    return -groundK[q]! * d[q]!;
  };
  for (const n of reactionNodes) {
    reactions.push({
      node: model.nodes[n]!.id,
      rx: groundForce(3 * n),
      ry: groundForce(3 * n + 1),
      mz: groundForce(3 * n + 2),
    });
  }

  /* ---------------- element recovery ---------------- */
  const rotSum = new Float64Array(nn);
  const rotCount = new Uint16Array(nn);
  const elements: ElementResult[] = work.map((w) => {
    const dg = w.dofs.map((q) => d[q]!);
    const dl = toLocal(dg, w.c, w.s);
    recoverReleased(w.kLocal, w.fLocal, w.cond, dl);
    const kd = mul6(w.kLocal, dl);
    const fe = new Float64Array(6);
    for (let q = 0; q < 6; q++) fe[q] = kd[q]! - w.fLocal[q]!;
    for (const r of w.cond.released) fe[r] = 0; // exactly zero by construction
    rotSum[w.ni] = rotSum[w.ni]! + dl[ROT_I]!;
    rotCount[w.ni] = rotCount[w.ni]! + 1;
    rotSum[w.nj] = rotSum[w.nj]! + dl[ROT_J]!;
    rotCount[w.nj] = rotCount[w.nj]! + 1;

    const EA = w.el.E * w.el.A;
    const EI = w.el.E * w.el.I;
    const end = { fx: fe[0]!, fy: fe[1]!, mz: fe[2]! };
    const stations = computeStations({
      L: w.L,
      EA,
      EI,
      loads: w.loads,
      end,
      fixedEnd: { fx: -w.fLocal[0]!, fy: -w.fLocal[1]!, mz: -w.fLocal[2]! },
      d: dl,
      n: nStations,
    });
    const n0 = sectionForces(end, w.loads, 0, true).N;
    const nL = sectionForces(end, w.loads, w.L, false).N;
    return {
      element: w.el.id,
      member: w.el.member,
      length: w.L,
      // `+ 0` turns −0 into 0 so released ends print as 0.
      axial: (n0 + nL) / 2 + 0,
      axialI: n0 + 0,
      axialJ: nL + 0,
      shearI: fe[1]! + 0,
      shearJ: -fe[4]! + 0,
      momentI: -fe[2]! + 0,
      momentJ: fe[5]! + 0,
      stations,
    };
  });

  /* ---------------- displacements ---------------- */
  const displacements: NodeDisplacement[] = model.nodes.map((node, n) => {
    let rz = d[3 * n + 2]!;
    if (status[3 * n + 2] === INACTIVE && rotCount[n]! > 0) rz = rotSum[n]! / rotCount[n]!;
    return { node: node.id, ux: d[3 * n]!, uy: d[3 * n + 1]!, rz };
  });

  /* ---------------- equilibrium ---------------- */
  let ex = 0;
  let ey = 0;
  let em = 0;
  for (const r of reactions) {
    const p = model.nodes[nodeIndex.get(r.node)!]!;
    ex += r.rx;
    ey += r.ry;
    em += r.mz + p.x * r.ry - p.y * r.rx;
  }
  for (const ld of loads) {
    if (ld.kind !== 'nodal') continue;
    const p = model.nodes[nodeIndex.get(ld.node)!]!;
    ex += ld.fx;
    ey += ld.fy;
    em += (ld.mz ?? 0) + p.x * ld.fy - p.y * ld.fx;
  }
  for (const w of work) {
    const p = model.nodes[w.ni]!;
    const res = loadResultant(w.loads, p.x, p.y, w.c, w.s);
    ex += res.fx;
    ey += res.fy;
    em += res.mz;
  }

  const result: SolveOutcome = {
    ok: true,
    displacements,
    reactions,
    elements,
    equilibriumError: { fx: ex, fy: ey, mz: em },
  };
  if (!allFinite(result) || !Number.isFinite(ex + ey + em)) {
    return mechanism([], 'the stiffness matrix is numerically singular or the results overflow (non-finite values).');
  }
  return result;
}

function allFinite(r: { displacements: NodeDisplacement[]; reactions: Reaction[]; elements: ElementResult[] }): boolean {
  for (const d of r.displacements) if (!Number.isFinite(d.ux + d.uy + d.rz)) return false;
  for (const x of r.reactions) if (!Number.isFinite(x.rx + x.ry + x.mz)) return false;
  for (const e of r.elements) {
    if (!Number.isFinite(e.axial + e.shearI + e.shearJ + e.momentI + e.momentJ)) return false;
    for (const s of e.stations) if (!Number.isFinite(s.N + s.V + s.M + s.dx + s.dy)) return false;
  }
  return true;
}
