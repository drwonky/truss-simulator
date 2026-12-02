/**
 * Run the solver for each load combination and aggregate element results per user member.
 */
import { solve } from '@/solver';
import type { ElementResult, LoadCase, SolveResult } from '@/model/types';
import type {
  AnalysisContext,
  AnalysisRun,
  Combination,
  ComboResult,
  CombineLoads,
  EnvelopeRow,
  MemberResult,
  NodeResult,
  ReactionResult,
} from './types';

/** Reactions below this (lb) are not reported as uplift (numerical noise). */
export const UPLIFT_TOLERANCE = 1e-6;
/** Axial forces below this (lb) are neither tension nor compression for the envelope. */
const FORCE_TOLERANCE = 1e-6;

function aggregateMember(ctx: AnalysisContext, member: string, els: ElementResult[]): MemberResult {
  let axial = 0;
  let axialMax = -Infinity;
  let axialMin = Infinity;
  let moment = 0;
  let shear = 0;
  const axialSample = (n: number): void => {
    if (n > axialMax) axialMax = n;
    if (n < axialMin) axialMin = n;
    if (Math.abs(n) > Math.abs(axial)) axial = n;
  };
  for (const e of els) {
    axialSample(e.axialI);
    axialSample(e.axialJ);
    for (const s of e.stations) {
      axialSample(s.N);
      if (Math.abs(s.M) > Math.abs(moment)) moment = s.M;
      shear = Math.max(shear, Math.abs(s.V));
    }
    for (const m of [e.momentI, e.momentJ]) if (Math.abs(m) > Math.abs(moment)) moment = m;
    shear = Math.max(shear, Math.abs(e.shearI), Math.abs(e.shearJ));
  }
  if (!Number.isFinite(axialMax)) {
    axialMax = 0;
    axialMin = 0;
  }
  return memberResult(ctx, member, axial, axialMax, axialMin, moment, shear);
}

function memberResult(
  ctx: AnalysisContext,
  member: string,
  axial: number,
  axialMax: number,
  axialMin: number,
  moment: number,
  shear: number,
): MemberResult {
  const info = ctx.members[member]!;
  return {
    member,
    role: info.role,
    section: info.section,
    lumber: info.lumber,
    length: info.length,
    axial,
    axialMax,
    axialMin,
    moment,
    shear,
    fa: axial / info.A,
    fb: Math.abs(moment) / info.S,
  };
}

function successResult(ctx: AnalysisContext, combo: Combination, r: SolveResult): ComboResult {
  const byMember = new Map<string, ElementResult[]>();
  for (const e of r.elements) {
    const list = byMember.get(e.member);
    if (list) list.push(e);
    else byMember.set(e.member, [e]);
  }
  const members = ctx.truss.members.map((m) => aggregateMember(ctx, m.id, byMember.get(m.id) ?? []));
  const disp = new Map(r.displacements.map((d) => [d.node, d]));
  const nodes: NodeResult[] = ctx.truss.nodes.map((n) => {
    const d = disp.get(n.id);
    return { node: n.id, ux: d?.ux ?? 0, uy: d?.uy ?? 0 };
  });
  const reactions: ReactionResult[] = r.reactions.map((q) => ({
    node: q.node,
    rx: q.rx,
    ry: q.ry,
    uplift: q.ry < -UPLIFT_TOLERANCE,
  }));
  // Chord subdivision nodes count: the largest sag is usually mid-panel.
  let maxDeflection = 0;
  for (const d of r.displacements) maxDeflection = Math.max(maxDeflection, -d.uy);
  return { combo, outcome: r, members, nodes, reactions, maxDeflection };
}

/** Governing values across the combinations that solved; failed combinations are ignored. */
export function buildEnvelope(ctx: AnalysisContext, combos: ComboResult[]): EnvelopeRow[] {
  const ok = combos.filter((c) => c.outcome.ok);
  if (ok.length === 0) return [];
  return ctx.truss.members.map((m): EnvelopeRow => {
    let axial = 0;
    let axialMax = -Infinity;
    let axialMin = Infinity;
    let moment = 0;
    let shear = 0;
    let tension: string | undefined;
    let compression: string | undefined;
    let momentCombo: string | undefined;
    for (const c of ok) {
      const r = c.members.find((x) => x.member === m.id);
      if (!r) continue;
      if (r.axialMax > axialMax) {
        axialMax = r.axialMax;
        tension = c.combo.id;
      }
      if (r.axialMin < axialMin) {
        axialMin = r.axialMin;
        compression = c.combo.id;
      }
      if (Math.abs(r.axial) > Math.abs(axial)) axial = r.axial;
      if (Math.abs(r.moment) > Math.abs(moment)) {
        moment = r.moment;
        momentCombo = c.combo.id;
      }
      shear = Math.max(shear, r.shear);
    }
    if (!Number.isFinite(axialMax)) {
      axialMax = 0;
      axialMin = 0;
    }
    const row: EnvelopeRow = memberResult(ctx, m.id, axial, axialMax, axialMin, moment, shear);
    if (axialMax > FORCE_TOLERANCE) row.governsTension = tension;
    if (axialMin < -FORCE_TOLERANCE) row.governsCompression = compression;
    if (Math.abs(moment) > FORCE_TOLERANCE) row.governsMoment = momentCombo;
    return row;
  });
}

/**
 * Solve every combination. `combine` (from src/loads) turns a combination plus the load cases into
 * concrete analysis loads. A combination whose solve fails (mechanism, invalid model) stays in
 * the result with its failure outcome and empty arrays.
 */
export function runAnalysis(
  ctx: AnalysisContext,
  cases: LoadCase[],
  combos: Combination[],
  combine: CombineLoads,
): AnalysisRun {
  const results: ComboResult[] = combos.map((combo) => {
    const outcome = solve(ctx.analysis, combine(combo, cases));
    if (!outcome.ok) return { combo, outcome, members: [], nodes: [], reactions: [], maxDeflection: 0 };
    return successResult(ctx, combo, outcome);
  });
  return { ctx, cases, combos: results, envelope: buildEnvelope(ctx, results) };
}
