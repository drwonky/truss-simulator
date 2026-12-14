/**
 * Knee-braced frame of one wall line, analysed with the app's 2D frame solver (src/solver).
 *
 * Model (in the plane of the wall): posts at even bays along the line, pinned at the base (post bases
 * are not moment connections). Each post is a continuous frame member from the base to the beam, pinned
 * to the beam at the top (beam on top of the post, T-cap or cap plate). The beam (eave strut) is a
 * continuous frame member along the whole line. A knee brace at every post-to-beam corner (one on each side
 * of an interior post) runs at 45 degrees from the post, a leg `a` below the beam, to the beam, a leg `a`
 * from the post; braces are pinned at both ends (axial only). The line force is applied at the beam level
 * at the post tops, by tributary length.
 *
 * Results are per pound of line force. The portal method gives a hand check: every post shares the line
 * shear by tributary (end posts half), and a post's braces carry its shear times h / a in horizontal
 * component, so every brace carries sqrt(2) F h / (2 n a) for n bays.
 */
import type { AnalysisElement, AnalysisLoad, AnalysisModel, AnalysisNode, AnalysisSupport } from '@/model/types';
import { solve } from '@/solver';
import type { FrameAnalysis } from './types';

export interface FrameMember {
  /** psi, in^2, in^4 (I about the axis of bending in the wall plane). */
  E: number;
  A: number;
  I: number;
}

export interface FrameSpec {
  bays: number;
  bayWidth: number;
  /** Post height, base to beam centre line, in. */
  height: number;
  /** Knee brace leg, in (vertical along the post and horizontal along the beam). */
  leg: number;
  post: FrameMember;
  beam: FrameMember;
  brace: { E: number; A: number };
}

/** Portal-method brace force per lb of line force: sqrt(2) h / (2 n a). */
export function portalBraceForce(height: number, leg: number, bays: number): number {
  return (Math.SQRT2 * height) / (2 * bays * leg);
}

/** Portal-method post moment at the knee per lb: the interior post shear 1 / n times (h - a) (end posts half). */
export function portalPostMoment(height: number, leg: number, bays: number): number {
  return (bays > 1 ? 1 / bays : 0.5) * (height - leg);
}

/** Analyse the frame under a unit line force (1 lb along +s at the beam level). */
export function analyzeFrame(spec: FrameSpec): FrameAnalysis {
  const { bays, bayWidth: w, height: h, leg: a } = spec;
  const nodes: AnalysisNode[] = [];
  const elements: AnalysisElement[] = [];
  const supports: AnalysisSupport[] = [];
  const loads: AnalysisLoad[] = [];
  const posts = bays + 1;
  const xs = Array.from({ length: posts }, (_, i) => i * w);
  const beamNodes: { id: string; x: number }[] = [];
  xs.forEach((x, i) => {
    nodes.push({ id: `b${i}`, x, y: 0 }, { id: `k${i}`, x, y: h - a }, { id: `t${i}`, x, y: h });
    supports.push({ node: `b${i}`, ux: true, uy: true, rz: false });
    elements.push(
      { id: `pl${i}`, member: `post${i}`, i: `b${i}`, j: `k${i}`, ...spec.post, releaseI: false, releaseJ: false },
      { id: `pu${i}`, member: `post${i}`, i: `k${i}`, j: `t${i}`, ...spec.post, releaseI: false, releaseJ: true },
    );
    if (i > 0) {
      nodes.push({ id: `l${i}`, x: x - a, y: h });
      beamNodes.push({ id: `l${i}`, x: x - a });
      elements.push({ id: `bl${i}`, member: `brace${i}L`, i: `k${i}`, j: `l${i}`, E: spec.brace.E, A: spec.brace.A, I: 1, releaseI: true, releaseJ: true });
    }
    beamNodes.push({ id: `t${i}`, x });
    if (i < posts - 1) {
      nodes.push({ id: `r${i}`, x: x + a, y: h });
      beamNodes.push({ id: `r${i}`, x: x + a });
      elements.push({ id: `br${i}`, member: `brace${i}R`, i: `k${i}`, j: `r${i}`, E: spec.brace.E, A: spec.brace.A, I: 1, releaseI: true, releaseJ: true });
    }
    const trib = posts === 1 ? 1 : i === 0 || i === posts - 1 ? 1 / (2 * bays) : 1 / bays;
    loads.push({ kind: 'nodal', node: `t${i}`, fx: trib, fy: 0 });
  });
  beamNodes.sort((p, q) => p.x - q.x);
  for (let k = 0; k + 1 < beamNodes.length; k++) {
    elements.push({ id: `beam${k}`, member: 'beam', i: beamNodes[k]!.id, j: beamNodes[k + 1]!.id, ...spec.beam, releaseI: false, releaseJ: false });
  }
  const model: AnalysisModel = { nodes, elements, supports };
  const out = solve(model, loads, { stations: 3 });
  if (!out.ok) throw new Error(`Knee-braced frame analysis failed: ${out.message}`);
  let braceForce = 0;
  let postMoment = 0;
  let postShear = 0;
  let postAxial = 0;
  let beamMoment = 0;
  let beamAxial = 0;
  // Signed beam moments (sagging +, the solver's convention) at the beam nodes: post tops t, brace points l / r.
  const beamAt = new Map<string, number>();
  for (const r of out.elements) {
    if (r.element.startsWith('b') && (r.element.startsWith('bl') || r.element.startsWith('br'))) {
      braceForce = Math.max(braceForce, Math.abs(r.axial));
    } else if (r.element.startsWith('pl') || r.element.startsWith('pu')) {
      postMoment = Math.max(postMoment, Math.abs(r.momentI), Math.abs(r.momentJ));
      if (r.element.startsWith('pl')) {
        postShear = Math.max(postShear, Math.abs(r.shearI));
        postAxial = Math.max(postAxial, Math.abs(r.axial));
      }
    } else if (r.element.startsWith('beam')) {
      beamMoment = Math.max(beamMoment, Math.abs(r.momentI), Math.abs(r.momentJ));
      const k = Number(r.element.slice('beam'.length));
      const ni = beamNodes[k]!.id;
      const nj = beamNodes[k + 1]!.id;
      if (!beamAt.has(ni) || Math.abs(r.momentI) > Math.abs(beamAt.get(ni)!)) beamAt.set(ni, r.momentI);
      if (!beamAt.has(nj) || Math.abs(r.momentJ) > Math.abs(beamAt.get(nj)!)) beamAt.set(nj, r.momentJ);
      beamAxial = Math.max(beamAxial, Math.abs(r.axial));
    }
  }
  // The beam carries no load between the brace points of a bay (r of one post to l of the next), so the moment is linear there.
  let beamMomentPost = 0;
  let beamMomentBrace = 0;
  let beamMomentMid = 0;
  for (let i = 0; i < posts; i++) {
    beamMomentPost = Math.max(beamMomentPost, Math.abs(beamAt.get(`t${i}`) ?? 0));
    if (i < posts - 1) {
      const mr = beamAt.get(`r${i}`) ?? 0;
      const ml = beamAt.get(`l${i + 1}`) ?? 0;
      beamMomentBrace = Math.max(beamMomentBrace, Math.abs(mr), Math.abs(ml));
      beamMomentMid = Math.max(beamMomentMid, Math.abs((mr + ml) / 2));
    }
  }
  const disp = new Map(out.displacements.map((d) => [d.node, d]));
  const driftPerLb = Math.max(...xs.map((_, i) => Math.abs(disp.get(`t${i}`)?.ux ?? 0)));
  const reactions = new Map(out.reactions.map((r) => [r.node, r]));
  const base = xs.map((x, i) => {
    const r = reactions.get(`b${i}`);
    // Force the structure applies to the footing = minus the support reaction on the structure.
    return { s: x, h: -(r?.rx ?? 0), v: -(r?.ry ?? 0) };
  });
  return { method: 'fem', bays, bayWidth: w, height: h, leg: a, braceForce, postMoment, postShear, postAxial, beamMoment, beamMomentPost, beamMomentBrace, beamMomentMid, beamAxial, driftPerLb, base };
}
