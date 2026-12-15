/**
 * Progressive failure analysis.
 *
 * A single linear analysis says only "the heel bolts are 2.6 times overstressed". It does not say
 * what happens next: once a connection lets go the load finds another path, which overstresses the
 * next thing, and so on until the truss stands (damaged) or comes down. This module follows that
 * chain for one load combination:
 *
 *  1. Solve the current structure under the full (shown) load. Everything is linear, so a
 *     "ratio" at full load becomes the load factor lambda at which that thing fails:
 *       - bolted piece (joint): lambda = 1 / (force / capacity), from `checkPiece` in bolted.ts;
 *       - member (lumber): combined stress index CSI = 1, see below.
 *  2. The smallest lambda wins. Its failure happens at max(lambda of the previous failure, lambda)
 *     (the load never goes down; a failure caused by redistribution happens at once).
 *     No failure at lambda <= 1: the structure is 'stable'.
 *  3. Apply it by splitting the model (never by deleting stiffness), then repeat:
 *       - failed bolted piece: the piece's members are moved to a new node at the joint's location,
 *         connected to nothing (they let go of the plates);
 *       - failed member: the member is cut at the point of maximum stress (an element is split there
 *         and the two halves get separate nodes at the same place: a break with no axial, shear or
 *         moment continuity).
 *     Loads stay where they were: distributed loads on their elements (cut in two at a break),
 *     nodal loads on their node.
 *  4. Pieces left with no connection to a support, and hinged stubs hanging from one pin, have
 *     fallen: they are dropped from the model (with their loads). If what remains is a mechanism
 *     (the solver finds a singular stiffness) or it deflects by more than half the span, the truss
 *     is in 'collapse'. After MAX_EVENTS failures it is also called a collapse.
 *
 * Member failure criterion: the same full member check as the Checks tab (./member.ts, ANSI/TPI 1
 * Chapter 7: tension + bending E7.3-5/6, compression Fc' with CP and the amplified bending interaction
 * E7.3-7, panel point checks, shear), per station along the member. Stresses scale with the load
 * factor lambda, and the member fails at the lambda where its use reaches 1 (found by bisection, since
 * the amplification makes it nonlinear). The member's buckling length, CT and Km are those of the
 * member as built (a break does not change them).
  * Bolted joints are checked by the existing bolt checks; with truss plates no joint failure is
 * modelled (members can still fail). Welded steel joints fail by the AISC Chapter K limit states (see
 * weldedCandidates). Welded steel joints fail by the AISC Chapter K limit states
 * (src/design/steel/joints.ts): a branch whose limit state use r exceeds 1 lets go of the chord at load factor 1/r.
 *
 * Pure and deterministic.
 */
import { combineLoads } from '@/loads';
import { solve } from '@/solver';
import type { AnalysisRun, Combination } from '@/analysis/types';
import type {
  AnalysisElement,
  AnalysisLoad,
  AnalysisNode,
  AnalysisSpring,
  AnalysisSupport,
  ElementResult,
  MemberId,
  NodeId,
  Point,
  SolveResult,
  TrussMember,
  TrussModel,
} from '@/model/types';
import { checkPiece, groupPieces, type End } from './bolted';
import { checkStress, demand, failureLoadFactor, memberContext, memberGeometry, type MemberGeom, type Station } from './member';
import type { BoltSpec } from './types';
import type { JointLimitState, SteelJointCheck, SteelJointChecks } from './steel/joints';

/** At most this many failures are followed; more is called a collapse. */
export const MAX_EVENTS = 25;
/** The structure has "blown up" when a node moves farther than this fraction of the span. */
export const BLOWUP_SPAN_FRACTION = 0.5;
/** Tolerance (relative) for deciding a ratio exceeds 1. */
const FAIL_TOL = 1e-9;

export type ProgressiveStatus = 'stable' | 'collapse';

export interface ProgressiveEvent {
  /** 'joint': a bolted piece lets go of its joint. 'member': a board breaks. */
  kind: 'joint' | 'member';
  /** Joint: the joint. Member: set when the break is right at a member end (a joint). */
  node?: NodeId;
  /** Joint: the members of the failed piece. Member: the broken member. */
  members: MemberId[];
  /** Member break: where (model coordinates, inches, y up) and the distance along the member from its start. */
  at?: Point;
  s?: number;
  /** Load factor (0..1 of the full shown load) at which it happens. Never decreases along the list. */
  atLoadFactor: number;
  /** Cause with the numbers at full load, e.g. "bolts shear: 2,642 lb vs 1,014 lb", "bending: CSI 6.5". */
  reason: string;
  /** Short cause: 'bolts' (steel shear), 'crush' (wood bearing under the bolts), 'weld' (a welded steel joint: AISC Chapter K limit state), 'bending', 'tension', 'compression'. */
  cause: 'bolts' | 'crush' | 'weld' | 'bending' | 'tension' | 'compression';
  /** Members that lose their last connection to a support with this event (they fall). */
  fallen?: MemberId[];
}

export interface ProgressiveAnalysis {
  events: ProgressiveEvent[];
  status: ProgressiveStatus;
  /** Why the structure is in collapse: the remains are a mechanism, sag by more than half the span, or the failures never stopped. */
  collapse?: 'mechanism' | 'sag' | 'cascade';
}

/** Results for every solved combination and the one to show for the envelope view. */
export interface ProgressiveResults {
  byCombo: Record<string, ProgressiveAnalysis>;
  /** The combination whose first failure comes earliest (null: nothing fails anywhere). */
  envelope: ProgressiveAnalysis & { combo: string | null };
}

export interface ProgressiveInput {
  run: AnalysisRun;
  truss: TrussModel;
  /** The load combination to follow. */
  combo: Combination;
  /** Bolt specification (bolted connections): joints can fail. Omit for plates (members only). */
  bolt?: BoltSpec;
  /** Welded steel joint checks of this combination (AISC Chapter K): a branch whose connection fails lets go of the chord. */
  steelJoints?: SteelJointCheck[];
  maxEvents?: number;
}

/* ------------------------------------------------------------------ */
/* Working structure                                                   */
/* ------------------------------------------------------------------ */

interface WorkElement extends AnalysisElement {
  /** Distances of end i / end j from the start of the user member, inches. */
  s0: number;
  s1: number;
}

interface Work {
  nodes: Map<string, AnalysisNode>;
  elements: WorkElement[];
  springs: AnalysisSpring[];
  supports: AnalysisSupport[];
  loads: AnalysisLoad[];
  seq: number;
}

const POS_TOL = 1e-6;

function startWork(input: ProgressiveInput, loads: AnalysisLoad[]): Work {
  const { ctx } = input.run;
  return {
    nodes: new Map(ctx.analysis.nodes.map((n) => [n.id, { ...n }])),
    elements: ctx.analysis.elements.map((e) => {
      const info = ctx.elements[e.id]!;
      return { ...e, s0: info.sStart, s1: info.sEnd };
    }),
    springs: (ctx.analysis.springs ?? []).map((s) => ({ ...s })),
    supports: ctx.analysis.supports.map((s) => ({ ...s })),
    loads: loads.map((l) => ({ ...l })),
    seq: 0,
  };
}

/** A new node at the same place as `node` (for the free side of a split). */
function copyNode(w: Work, node: string): string {
  const at = w.nodes.get(node)!;
  const id = `${node.replace(/~[fb]\d+$/, '')}~f${++w.seq}`;
  w.nodes.set(id, { id, x: at.x, y: at.y });
  return id;
}

/** Split loads of element `id` (length L) at distance x into elements `a` (0..x) and `b` (x..L). */
export function splitLoads(loads: AnalysisLoad[], id: string, L: number, x: number, a: string, b: string): AnalysisLoad[] {
  const out: AnalysisLoad[] = [];
  for (const ld of loads) {
    if (ld.kind === 'nodal' || ld.element !== id) {
      out.push(ld);
      continue;
    }
    if (ld.kind === 'initialStrain') {
      out.push({ ...ld, element: a }, { ...ld, element: b });
    } else if (ld.kind === 'elementPoint') {
      if (ld.at <= x) out.push({ ...ld, element: a });
      else out.push({ ...ld, element: b, at: ld.at - x });
    } else {
      const from = ld.a ?? 0;
      const to = ld.b ?? L;
      const w = (t: number): number => (to - from > 0 ? ld.wStart + ((ld.wEnd - ld.wStart) * (t - from)) / (to - from) : ld.wStart);
      const aTo = Math.min(to, x);
      if (aTo - from > POS_TOL) out.push({ ...ld, element: a, a: from, b: aTo, wStart: w(from), wEnd: w(aTo) });
      const bFrom = Math.max(from, x);
      if (to - bFrom > POS_TOL) out.push({ ...ld, element: b, a: bFrom - x, b: to - x, wStart: w(bFrom), wEnd: w(to) });
    }
  }
  return out;
}

function elementLength(w: Work, e: AnalysisElement): number {
  const a = w.nodes.get(e.i)!;
  const b = w.nodes.get(e.j)!;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Cut `element` at distance x from its end i; returns the break point. */
function cutElement(w: Work, element: WorkElement, x: number): Point {
  const L = elementLength(w, element);
  const a = w.nodes.get(element.i)!;
  const b = w.nodes.get(element.j)!;
  const at = { x: a.x + ((b.x - a.x) * x) / L, y: a.y + ((b.y - a.y) * x) / L };
  const k = ++w.seq;
  const na = `${element.member}!${k}a`;
  const nb = `${element.member}!${k}b`;
  w.nodes.set(na, { id: na, x: at.x, y: at.y });
  w.nodes.set(nb, { id: nb, x: at.x, y: at.y });
  const idA = `${element.id}/${k}a`;
  const idB = `${element.id}/${k}b`;
  const first: WorkElement = { ...element, id: idA, j: na, releaseJ: false, s1: element.s0 + x };
  const second: WorkElement = { ...element, id: idB, i: nb, releaseI: false, s0: element.s0 + x };
  w.loads = splitLoads(w.loads, element.id, L, x, idA, idB);
  w.elements.splice(w.elements.indexOf(element), 1, first, second);
  return at;
}

/* ------------------------------------------------------------------ */
/* Pruning: what has fallen                                            */
/* ------------------------------------------------------------------ */

/** Remove pieces with no path to a support and hinged stubs; returns the members that vanished entirely. */
function prune(w: Work): MemberId[] {
  const before = new Set(w.elements.map((e) => e.member));
  let changed = true;
  while (changed) {
    changed = false;
    // Connected components over elements and springs.
    const parent = new Map<string, string>();
    const find = (n: string): string => {
      let r = n;
      while (parent.get(r) !== r) r = parent.get(r)!;
      parent.set(n, r);
      return r;
    };
    for (const id of w.nodes.keys()) parent.set(id, id);
    const union = (a: string, b: string): void => void parent.set(find(a), find(b));
    for (const e of w.elements) union(e.i, e.j);
    for (const s of w.springs) if (s.j !== undefined) union(s.i, s.j);
    const grounded = new Set<string>();
    for (const s of w.supports) grounded.add(find(s.node));
    for (const s of w.springs) if (s.j === undefined) grounded.add(find(s.i));
    const keep = w.elements.filter((e) => grounded.has(find(e.i)));
    if (keep.length !== w.elements.length) {
      w.elements = keep;
      changed = true;
    }
    // A bar hinged at one end with nothing at the other end hangs (a mechanism): it has fallen too.
    const degree = new Map<string, number>();
    const bump = (n: string): void => void degree.set(n, (degree.get(n) ?? 0) + 1);
    for (const e of w.elements) {
      bump(e.i);
      bump(e.j);
    }
    for (const s of w.springs) {
      bump(s.i);
      if (s.j !== undefined) bump(s.j);
    }
    const supported = new Set(w.supports.map((s) => s.node));
    const stay = w.elements.filter((e) => {
      const freeI = degree.get(e.i) === 1 && !supported.has(e.i);
      const freeJ = degree.get(e.j) === 1 && !supported.has(e.j);
      return !((freeI && e.releaseJ) || (freeJ && e.releaseI));
    });
    if (stay.length !== w.elements.length) {
      w.elements = stay;
      changed = true;
    }
  }
  // Drop what is no longer connected to anything: nodes, springs, loads.
  const used = new Set<string>();
  for (const e of w.elements) {
    used.add(e.i);
    used.add(e.j);
  }
  for (const s of w.supports) used.add(s.node);
  w.springs = w.springs.filter((s) => used.has(s.i) && (s.j === undefined || used.has(s.j)));
  for (const s of w.springs) {
    used.add(s.i);
    if (s.j !== undefined) used.add(s.j);
  }
  for (const id of [...w.nodes.keys()]) if (!used.has(id)) w.nodes.delete(id);
  w.supports = w.supports.filter((s) => w.nodes.has(s.node));
  const ids = new Set(w.elements.map((e) => e.id));
  w.loads = w.loads.filter((l) => (l.kind === 'nodal' ? w.nodes.has(l.node) : ids.has(l.element)));
  const after = new Set(w.elements.map((e) => e.member));
  return [...before].filter((m) => !after.has(m));
}

/* ------------------------------------------------------------------ */
/* One analysis pass                                                   */
/* ------------------------------------------------------------------ */

interface Candidate {
  /** Load factor at which it fails (at full-load forces). */
  lambda: number;
  /** Apply the failure; null when what it acts on is gone (it fell off earlier in the same step). */
  apply(w: Work): Omit<ProgressiveEvent, 'atLoadFactor' | 'fallen'> | null;
}

const fmt = (v: number): string => Math.round(v).toLocaleString('en-US');
const csiText = (v: number): string => (!Number.isFinite(v) ? '100+' : v >= 100 ? fmt(v) : v.toFixed(1));

function memberCandidates(
  input: ProgressiveInput,
  w: Work,
  result: SolveResult,
  geom: Record<MemberId, MemberGeom>,
): Candidate[] {
  const { ctx } = input.run;
  const byElement = new Map<string, ElementResult>(result.elements.map((e) => [e.element, e]));
  interface Best {
    lambda: number;
    el: WorkElement;
    x: number;
    csi: number;
    bendingShare: number;
    sense: 'tension' | 'compression';
  }
  const best = new Map<MemberId, Best>();
  // What each member's stations say (compression + bending for CT, moments for Km), then its capacities.
  const stationsOf = new Map<MemberId, Station[]>();
  // The heel stub is part of the heel joint (TrussMember.heelStub): it never fails as a member.
  const stubs = new Set(input.truss.members.filter((m) => m.heelStub).map((m) => m.id));
  for (const el of w.elements) {
    const r = byElement.get(el.id);
    if (!r || stubs.has(el.member)) continue;
    const list = stationsOf.get(el.member) ?? [];
    for (const st of r.stations) list.push({ s: el.s0 + st.x, N: st.N, M: st.M, V: st.V });
    stationsOf.set(el.member, list);
  }
  const contexts = new Map<MemberId, ReturnType<typeof memberContext>>();
  for (const [member, list] of stationsOf) {
    const info = ctx.members[member]!;
    const g = geom[member]!;
    contexts.set(member, memberContext(info, input.truss.spacing, input.combo.CD, g, demand(info, g, list)));
  }
  for (const el of w.elements) {
    const r = byElement.get(el.id);
    if (!r || stubs.has(el.member)) continue;
    const info = ctx.members[el.member]!;
    const mc = contexts.get(el.member)!;
    const mid = info.length / 2;
    for (const st of r.stations) {
      const s = el.s0 + st.x;
      const station: Station = { s, N: st.N, M: st.M, V: st.V };
      const lambda = failureLoadFactor(info, mc, station);
      if (!Number.isFinite(lambda)) continue;
      const cur = best.get(el.member);
      const better =
        !cur ||
        lambda < cur.lambda * (1 - 1e-6) ||
        (lambda <= cur.lambda * (1 + 1e-6) && Math.abs(s - mid) < Math.abs(cur.el.s0 + cur.x - mid) - 1e-9);
      if (!better) continue;
      const q = checkStress(info, mc, st.N, st.M, st.V, s <= POS_TOL || s >= info.length - POS_TOL);
      const csi = Math.max(q.combined, q.shear);
      best.set(el.member, {
        lambda,
        el,
        x: st.x,
        csi,
        bendingShare: Number.isFinite(csi) && csi > 0 ? Math.min(1, q.bending / csi) : 1,
        sense: st.N >= 0 ? 'tension' : 'compression',
      });
    }
  }
  const out: Candidate[] = [];
  for (const [member, b] of best) {
    out.push({
      lambda: b.lambda,
      apply: (work) => {
        const el = work.elements.find((e) => e.id === b.el.id);
        if (!el) return null;
        const L = elementLength(work, el);
        const tol = Math.max(POS_TOL, 1e-4 * L);
        let at: Point;
        const length = ctx.members[member]!.length;
        if (b.x <= tol || b.x >= L - tol) {
          // Right at an element boundary: separate the member there.
          const atEnd = b.x >= L - tol;
          const node = atEnd ? el.j : el.i;
          // Inside the member the element on the far side of the node moves; at a member end there is none.
          const far = work.elements.find((e) => e !== el && e.member === member && (e.i === node || e.j === node));
          const target = far ?? el;
          const moved = copyNode(work, node);
          if (target.i === node) target.i = moved;
          else target.j = moved;
          const p = work.nodes.get(node)!;
          at = { x: p.x, y: p.y };
        } else {
          at = cutElement(work, el, b.x);
        }
        const s = b.el.s0 + b.x;
        const jointEnd = s <= POS_TOL || s >= length - POS_TOL;
        const m = input.truss.members.find((x) => x.id === member)!;
        const node = jointEnd ? (s <= POS_TOL ? m.start : m.end) : undefined;
        const mode: ProgressiveEvent['cause'] = b.bendingShare >= 0.5 ? 'bending' : b.sense;
        return {
          kind: 'member',
          ...(node !== undefined ? { node } : {}),
          members: [member],
          at,
          s,
          cause: mode,
          reason: `${mode}: CSI ${csiText(b.csi)}`,
        };
      },
    });
  }
  return out;
}

/** Joint ends (member ends sitting on a truss joint) in the working structure, by joint node. */
function jointEnds(input: ProgressiveInput, w: Work, result: SolveResult): Map<NodeId, { end: End; el: WorkElement; side: 'i' | 'j' }[]> {
  const { ctx } = input.run;
  const jointNodes = new Set(input.truss.joints.filter((j) => j.connection === 'bolted').map((j) => j.node));
  const byMember = new Map<MemberId, TrussMember>(input.truss.members.map((m) => [m.id, m]));
  const byElement = new Map<string, ElementResult>(result.elements.map((e) => [e.element, e]));
  const out = new Map<NodeId, { end: End; el: WorkElement; side: 'i' | 'j' }[]>();
  for (const el of w.elements) {
    const length = ctx.members[el.member]!.length;
    const r = byElement.get(el.id);
    if (!r) continue;
    for (const side of ['i', 'j'] as const) {
      const isMemberEnd = side === 'i' ? el.s0 <= POS_TOL : el.s1 >= length - POS_TOL;
      if (!isMemberEnd) continue;
      const node = side === 'i' ? el.i : el.j;
      const key = node.replace(/~bc$/, '');
      if (!jointNodes.has(key)) continue;
      const here = w.nodes.get(node)!;
      const there = w.nodes.get(side === 'i' ? el.j : el.i)!;
      const len = Math.hypot(there.x - here.x, there.y - here.y);
      const u = { x: (there.x - here.x) / len, y: (there.y - here.y) / len };
      const N = side === 'i' ? r.axialI : r.axialJ;
      const list = out.get(key) ?? [];
      list.push({ end: { member: byMember.get(el.member)!, u, fx: N * u.x, fy: N * u.y, N }, el, side });
      out.set(key, list);
    }
  }
  return out;
}

function jointCandidates(input: ProgressiveInput, w: Work, result: SolveResult, spec: BoltSpec, CD: number): Candidate[] {
  const out: Candidate[] = [];
  for (const [node, list] of jointEnds(input, w, result)) {
    const pieces = groupPieces(list.map((l) => l.end));
    // One piece alone (e.g. the member left at a joint after the others let go) has nothing to connect.
    if (pieces.length < 2) continue;
    for (const piece of pieces) {
      const checked = checkPiece(input.run, piece, spec, CD);
      if (!(checked.ratio > 0)) continue;
      out.push({
        lambda: 1 / checked.ratio,
        apply: (work) => {
          const members = new Set(checked.members);
          if (!work.nodes.has(node)) return null;
          const moved = copyNode(work, node);
          let count = 0;
          for (const el of work.elements) {
            if (!members.has(el.member)) continue;
            const length = input.run.ctx.members[el.member]!.length;
            if (el.s0 <= POS_TOL && el.i.replace(/~bc$/, '') === node) {
              el.i = moved;
              count++;
            }
            if (el.s1 >= length - POS_TOL && el.j.replace(/~bc$/, '') === node) {
              el.j = moved;
              count++;
            }
          }
          if (count === 0) {
            work.nodes.delete(moved);
            return null;
          }
          const crush = checked.mode !== 'steel';
          return {
            kind: 'joint',
            node,
            members: [...checked.members],
            cause: crush ? 'crush' : 'bolts',
            reason: `${crush ? 'bolts crush the wood' : 'bolts shear'}: ${fmt(checked.force)} lb vs ${fmt(checked.capacity)} lb`,
          };
        },
      });
    }
  }
  return out;
}

/**
 * Welded steel joints: each branch of a joint whose Chapter K check (intact truss, this combination) has a limit
 * state with use r fails at load factor 1/r, and the web lets go of the chord there (it moves to a free node). The
 * checks are those of the intact structure (not recomputed after other failures), and a failed branch stays failed.
 */
function weldedCandidates(input: ProgressiveInput, applied: Set<string>): Candidate[] {
  const checks = input.steelJoints ?? [];
  const out: Candidate[] = [];
  const byName = new Map(input.truss.members.map((m) => [m.name ?? m.id, m]));
  for (const c of checks) {
    const perMember = new Map<string, JointLimitState>();
    for (const ls of c.limitStates) {
      if (!ls.member || !(ls.ratio > 0)) continue;
      const cur = perMember.get(ls.member);
      if (!cur || ls.ratio > cur.ratio) perMember.set(ls.member, ls);
    }
    for (const [name, ls] of perMember) {
      const member = byName.get(name);
      if (!member || applied.has(`${c.node}|${member.id}`)) continue;
      out.push({
        lambda: 1 / ls.ratio,
        apply: (work) => {
          applied.add(`${c.node}|${member.id}`);
          if (!work.nodes.has(c.node)) return null;
          const length = input.run.ctx.members[member.id]!.length;
          const moved = copyNode(work, c.node);
          let count = 0;
          for (const el of work.elements) {
            if (el.member !== member.id) continue;
            if (el.s0 <= POS_TOL && el.i.replace(/~bc$/, '') === c.node) {
              el.i = moved;
              count++;
            }
            if (el.s1 >= length - POS_TOL && el.j.replace(/~bc$/, '') === c.node) {
              el.j = moved;
              count++;
            }
          }
          if (count === 0) {
            work.nodes.delete(moved);
            return null;
          }
          return {
            kind: 'joint',
            node: c.node,
            members: [member.id],
            cause: 'weld',
            reason: `${ls.name}: ${fmt(ls.demand * 1000)} lb vs ${fmt(ls.capacity * 1000)} lb`,
          };
        },
      });
    }
  }
  return out;
}

function model(w: Work): { nodes: AnalysisNode[]; elements: AnalysisElement[]; supports: AnalysisSupport[]; springs?: AnalysisSpring[] } {
  return {
    nodes: [...w.nodes.values()],
    elements: w.elements,
    supports: w.supports,
    ...(w.springs.length ? { springs: w.springs } : {}),
  };
}

/** Largest node movement (inches) in a solved structure at full load. */
function maxMovement(r: SolveResult): number {
  let m = 0;
  for (const d of r.displacements) m = Math.max(m, Math.hypot(d.ux, d.uy));
  return m;
}

/** Follow the failure chain of one combination. */
export function runProgressive(input: ProgressiveInput): ProgressiveAnalysis {
  const { run, truss, combo } = input;
  const cap = input.maxEvents ?? MAX_EVENTS;
  let loads: AnalysisLoad[];
  try {
    loads = combineLoads(combo, run.cases);
  } catch {
    return { events: [], status: 'stable' };
  }
  const w = startWork(input, loads);
  const geom = memberGeometry(run, truss);
  const xs = truss.nodes.map((n) => n.x);
  const span = Math.max(1, Math.max(...xs) - Math.min(...xs));

  const events: ProgressiveEvent[] = [];
  const appliedWelds = new Set<string>();
  let lambda = 0;
  /** Failures of the previous state that were not applied (all of them overstressed at the same time). */
  let others: Candidate[] = [];
  const record = (c: Candidate): void => {
    const info = c.apply(w);
    if (!info) return;
    const fallen = prune(w);
    events.push({ ...info, atLoadFactor: lambda, ...(fallen.length ? { fallen } : {}) });
  };
  for (;;) {
    const outcome = solve(model(w), w.loads);
    if (!outcome.ok) {
      if (events.length === 0) return { events, status: 'stable' };
      // The last failure left a mechanism. Whatever else was overstressed in the state before it, at
      // this load, gives way too as the structure comes down.
      for (const c of others) {
        if (events.length >= cap) break;
        if (c.lambda <= lambda * (1 + 1e-9)) record(c);
      }
      return { events, status: 'collapse', collapse: 'mechanism' };
    }
    const candidates: Candidate[] = [];
    if (input.bolt) candidates.push(...jointCandidates(input, w, outcome, input.bolt, combo.CD));
    candidates.push(...weldedCandidates(input, appliedWelds));
    candidates.push(...memberCandidates(input, w, outcome, geom));
    candidates.sort((a, b) => a.lambda - b.lambda);
    const next = candidates[0];
    const nextLambda = next && next.lambda < 1 - FAIL_TOL ? next.lambda : null;
    // Excessive sag at the load this state has to carry (up to the next failure, or the full load).
    if (events.length > 0 && maxMovement(outcome) * Math.max(lambda, Math.min(1, nextLambda ?? 1)) > BLOWUP_SPAN_FRACTION * span) {
      return { events, status: 'collapse', collapse: 'sag' };
    }
    if (!next || nextLambda === null) return { events, status: 'stable' };
    if (events.length >= cap) return { events, status: 'collapse', collapse: 'cascade' };
    lambda = Math.max(lambda, nextLambda);
    others = candidates.slice(1);
    record(next);
  }
}

/** Progressive analysis of every solved combination, plus the envelope (the earliest first failure). */
export function runProgressiveAll(run: AnalysisRun, truss: TrussModel, bolt?: BoltSpec, steelJoints?: SteelJointChecks): ProgressiveResults {
  const byCombo: Record<string, ProgressiveAnalysis> = {};
  let worst: { combo: string; analysis: ProgressiveAnalysis } | null = null;
  const rank = (a: ProgressiveAnalysis): [number, number, number] => [
    a.events[0]!.atLoadFactor,
    a.status === 'collapse' ? 0 : 1,
    -a.events.length,
  ];
  for (const c of run.combos) {
    if (!c.outcome.ok) continue;
    const analysis = runProgressive({ run, truss, combo: c.combo, ...(bolt ? { bolt } : {}), ...(steelJoints?.byCombo[c.combo.id] ? { steelJoints: steelJoints.byCombo[c.combo.id]! } : {}) });
    byCombo[c.combo.id] = analysis;
    if (analysis.events.length === 0) continue;
    if (!worst) {
      worst = { combo: c.combo.id, analysis };
      continue;
    }
    const a = rank(analysis);
    const b = rank(worst.analysis);
    for (let i = 0; i < a.length; i++) {
      if (a[i]! === b[i]!) continue;
      if (a[i]! < b[i]!) worst = { combo: c.combo.id, analysis };
      break;
    }
  }
  return { byCombo, envelope: worst ? { ...worst.analysis, combo: worst.combo } : { events: [], status: 'stable', combo: null } };
}
