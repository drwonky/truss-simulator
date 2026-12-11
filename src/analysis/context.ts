/**
 * TrussModel -> AnalysisContext: turns user-level members (lumber + section names) into solver
 * elements with numeric E, A, I, subdividing chords so mid-panel bending and the deflected shape
 * resolve smoothly.
 *
 * Naming (stable, relied on by src/loads):
 *  - element ids: `${memberId}:${k}`, k = 1.. from the member's start node (webs: `${memberId}:1`)
 *  - subdivision node ids: `${memberId}#${k}`, k = 1..N-1 (real truss nodes keep their ids)
 */
import { getLumberValues, getSection } from '@/data';
import type {
  AnalysisElement,
  AnalysisNode,
  AnalysisSpring,
  AnalysisSupport,
  ElementId,
  MemberId,
  TrussMember,
  TrussModel,
} from '@/model/types';
import { getSteelGrade, STEEL_E, type SteelGrade } from '@/steel/grades';
import { isSteelSection, steelProperties } from '@/steel/catalog';
import type { HssSection } from '@/steel/section';
import type { AnalysisContext, ElementInfo, MemberInfo, SteelMemberInfo } from './types';

export interface BuildContextOptions {
  /** Elements per chord member (user-level chord segment between nodes). Default 4, minimum 1. */
  chordSubdivisions?: number;
}

export const DEFAULT_CHORD_SUBDIVISIONS = 4;

/** Id of the k-th (1-based) element of a member. */
export const elementId = (member: MemberId, k: number): ElementId => `${member}:${k}`;
/** Id of the k-th (1-based) interior subdivision node of a member. */
export const subdivisionNodeId = (member: MemberId, k: number): string => `${member}#${k}`;

function memberProperties(m: TrussMember): { b: number; d: number; A: number; I: number; S: number; E: number; steel?: SteelMemberInfo } {
  if (isSteelSection(m.section)) {
    let grade: SteelGrade;
    let sec: HssSection;
    try {
      grade = getSteelGrade(m.lumber);
      sec = steelProperties(m.section, m.lumber);
    } catch (e) {
      throw new Error(`Member "${m.id}": steel section "${m.section}" grade "${m.lumber}" is not usable (${(e as Error).message})`, { cause: e });
    }
    return { b: sec.B, d: sec.H, A: sec.A, I: sec.Ix, S: sec.Sx, E: STEEL_E * 1000, steel: { grade, sec } };
  }
  let sec;
  try {
    sec = getSection(m.section);
  } catch (e) {
    throw new Error(`Member "${m.id}": unknown section "${m.section}" (${(e as Error).message})`, { cause: e });
  }
  const nominalWidth = Number(sec.nominal.split('x')[1] ?? m.section.split('x')[1]);
  let E: number | null;
  try {
    E = getLumberValues(m.lumber, nominalWidth).E;
  } catch (e) {
    throw new Error(`Member "${m.id}": lumber "${m.lumber}" is not usable (${(e as Error).message})`, { cause: e });
  }
  if (E === null || !(E > 0)) {
    throw new Error(`Member "${m.id}": lumber "${m.lumber}" has no modulus of elasticity`);
  }
  return { b: sec.b, d: sec.d, A: sec.A, I: sec.I, S: sec.S, E };
}

export function buildAnalysisContext(truss: TrussModel, opts: BuildContextOptions = {}): AnalysisContext {
  const nSub = Math.max(1, Math.floor(opts.chordSubdivisions ?? DEFAULT_CHORD_SUBDIVISIONS));
  const byId = new Map(truss.nodes.map((n) => [n.id, n]));

  const nodes: AnalysisNode[] = truss.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y }));
  const elements: AnalysisElement[] = [];
  const elementInfo: Record<ElementId, ElementInfo> = {};
  const memberInfo: Record<MemberId, MemberInfo> = {};

  for (const m of truss.members) {
    const a = byId.get(m.start);
    const b = byId.get(m.end);
    if (!a) throw new Error(`Member "${m.id}" references unknown node "${m.start}"`);
    if (!b) throw new Error(`Member "${m.id}" references unknown node "${m.end}"`);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(length > 0)) throw new Error(`Member "${m.id}" has zero length`);
    const props = memberProperties(m);
    const n = m.role === 'web' ? 1 : nSub;

    // Node ids along the member: start, interior subdivision nodes, end.
    const ids: string[] = [m.start];
    for (let k = 1; k < n; k++) {
      const id = subdivisionNodeId(m.id, k);
      if (byId.has(id)) throw new Error(`Subdivision node id "${id}" collides with a truss node`);
      const t = k / n;
      nodes.push({ id, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      ids.push(id);
    }
    ids.push(m.end);

    const memberElements: ElementId[] = [];
    for (let k = 1; k <= n; k++) {
      const id = elementId(m.id, k);
      elements.push({
        id,
        member: m.id,
        i: ids[k - 1]!,
        j: ids[k]!,
        E: props.E,
        A: props.A,
        I: props.I,
        releaseI: k === 1 ? m.releaseStart : false,
        releaseJ: k === n ? m.releaseEnd : false,
      });
      elementInfo[id] = {
        element: id,
        member: m.id,
        role: m.role,
        i: ids[k - 1]!,
        j: ids[k]!,
        sStart: (length * (k - 1)) / n,
        sEnd: (length * k) / n,
      };
      memberElements.push(id);
    }
    memberInfo[m.id] = {
      member: m.id,
      role: m.role,
      elements: memberElements,
      length,
      section: m.section,
      lumber: m.lumber,
      ...props,
    };
  }

  const springs = applyHeelFixity(truss, nodes, elements, elementInfo);

  const supports: AnalysisSupport[] = truss.supports.map((s) => {
    if (!byId.has(s.node)) throw new Error(`Support references unknown node "${s.node}"`);
    return { node: s.node, ux: s.type === 'pin', uy: true, rz: false };
  });

  // Top chord extent (overhang tails included) and peak (highest top-chord node).
  const topNodeIds = new Set<string>();
  for (const m of truss.members) {
    if (m.role === 'topChord') {
      topNodeIds.add(m.start);
      topNodeIds.add(m.end);
    }
  }
  const top = [...topNodeIds].map((id) => byId.get(id)!);
  let xMin = 0;
  let xMax = 0;
  let xPeak = 0;
  if (top.length > 0) {
    xMin = Math.min(...top.map((p) => p.x));
    xMax = Math.max(...top.map((p) => p.x));
    const yMax = Math.max(...top.map((p) => p.y));
    const tied = top.filter((p) => p.y >= yMax - 1e-6).map((p) => p.x);
    // A flat top (several nodes at the highest level) peaks at the middle of the flat.
    xPeak = (Math.min(...tied) + Math.max(...tied)) / 2;
  } else if (truss.nodes.length > 0) {
    xMin = Math.min(...truss.nodes.map((p) => p.x));
    xMax = Math.max(...truss.nodes.map((p) => p.x));
    xPeak = (xMin + xMax) / 2;
  }

  return {
    truss,
    analysis: { nodes, elements, supports, ...(springs.length ? { springs } : {}) },
    elements: elementInfo,
    members: memberInfo,
    spacing: truss.spacing,
    xMin,
    xMax,
    xPeak,
  };
}

/** Default rotational stiffness for a semi-rigid heel, in-lb/rad (illustrative, user-adjustable). */
export const DEFAULT_HEEL_ROTATIONAL_STIFFNESS = 100_000;
/** Translational stiffness tying the split heel nodes together, lb/in (effectively rigid). */
const HEEL_TIE_STIFFNESS = 1e9;

/**
 * Heel joints: the top chord (with its overhang tail) stays continuous through the heel, and
 * the bottom chord end is connected to it as 'pinned' (moment release, the default),
 * 'semiRigid' (a rotational spring between split coincident nodes) or 'rigid' (unchanged).
 */
function applyHeelFixity(
  truss: TrussModel,
  nodes: AnalysisNode[],
  elements: AnalysisElement[],
  info: Record<ElementId, ElementInfo>,
): AnalysisSpring[] {
  const springs: AnalysisSpring[] = [];
  for (const joint of truss.joints) {
    if (!joint.isHeel) continue;
    const fixity = joint.heelFixity ?? 'pinned';
    if (fixity === 'rigid') continue;
    const bottom = elements.filter(
      (e) => info[e.id]?.role === 'bottomChord' && (e.i === joint.node || e.j === joint.node),
    );
    if (bottom.length === 0) continue;
    if (fixity === 'pinned') {
      for (const e of bottom) {
        if (e.i === joint.node) e.releaseI = true;
        if (e.j === joint.node) e.releaseJ = true;
      }
      continue;
    }
    const at = nodes.find((n) => n.id === joint.node)!;
    const dup = `${joint.node}~bc`;
    nodes.push({ id: dup, x: at.x, y: at.y });
    for (const e of bottom) {
      const ei = info[e.id]!;
      if (e.i === joint.node) e.i = ei.i = dup;
      if (e.j === joint.node) e.j = ei.j = dup;
    }
    springs.push({
      id: `heel:${joint.node}`,
      i: joint.node,
      j: dup,
      kx: HEEL_TIE_STIFFNESS,
      ky: HEEL_TIE_STIFFNESS,
      kr: joint.rotationalStiffness ?? DEFAULT_HEEL_ROTATIONAL_STIFFNESS,
    });
  }
  return springs;
}
