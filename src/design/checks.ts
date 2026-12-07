/**
 * The Checks tab's engine: runs every design check of a pipeline result and summarises it in plain
 * language. Pure; no DOM.
 *
 *  - members: NDS 2024 ASD member checks per combination and the governing one (./member.ts)
 *  - bearing and deflection (./service.ts)
 *  - joints: truss plates (./plates.ts) or the bolted joint results the pipeline already computed
 *    (./bolted.ts), depending on the truss's connection type
 */
import type { AnalysisRun } from '@/analysis/types';
import type { TrussModel } from '@/model/types';
import { checkBoltedJoints } from './bolted';
import { checkMembers, type MemberCheck, type MemberChecks, type MemberMode } from './member';
import { checkPlates, type PlateChecks, type PlateJointCheck, type PlateSize } from './plates';
import {
  checkBearing,
  checkDeflection,
  DEFAULT_BEARING_WIDTH,
  DEFAULT_LIVE_LIMIT,
  DEFAULT_TOTAL_LIMIT,
  type BearingCheck,
  type DeflectionCheck,
} from './service';
import type { BoltSpec, JointChecks } from './types';

export interface ChecksOptions {
  /** Live load deflection limit L/n (default 240). */
  liveLimit?: number;
  /** Total load deflection limit L/n (default 180). */
  totalLimit?: number;
  /**
   * Bearing length at the supports, inches. Default: each support's own `bearingWidth` (the
   * template's "Bearing (wall plate) width", the one value that also locates the reaction).
   */
  bearingWidth?: number;
  /** Plate quality control factor Cq (default from the data). */
  Cq?: number;
  /** Plate sizes by joint node (default: sized automatically). */
  plateSizes?: Record<string, PlateSize>;
  /** Already computed bolted joint checks (default: computed from `bolt` when the truss is bolted). */
  bolted?: JointChecks | null;
  bolt?: BoltSpec;
}

export type IssueKind = 'member' | 'plate' | 'bolts' | 'bearing' | 'deflection';

/** One thing that fails (or, in `worst` lists, the closest to failing), with a plain-language sentence. */
export interface CheckIssue {
  kind: IssueKind;
  /** Use of capacity (1 = at the limit). */
  ratio: number;
  text: string;
}

export interface ChecksSummary {
  ok: boolean;
  /** One sentence for a non-engineer: what fails first, or that everything passes. */
  headline: string;
  /** Every failing item, worst first. */
  issues: CheckIssue[];
  worstMember: MemberCheck | null;
  worstPlate: PlateJointCheck | null;
  /** Bolted joint with the highest use, if the truss is bolted. */
  worstBolted: { point: number | null; ratio: number; combo: string } | null;
  worstBearing: BearingCheck | null;
}

/** One bolted joint in the Checks tab (worst piece under the worst combination). */
export interface BoltedJointRow {
  node: string;
  point: number | null;
  /** Members of the worst piece, as display names. */
  members: string[];
  ratio: number;
  /** Combination label. */
  combo: string;
  /** 'bolts shear' (steel) or 'wood crushes under bolts'. */
  mode: string;
  /** Bolts per piece and diameter, inches. */
  bolts: number;
  diameter: number;
  ok: boolean;
}

export interface Checks {
  members: MemberChecks;
  /** Plate joint checks; null when the truss is bolted. */
  plates: PlateChecks | null;
  /** Bolted joint checks; null for plates. */
  bolted: JointChecks | null;
  /** The bolted joints as table rows, in truss joint order. */
  boltedRows: BoltedJointRow[];
  bearing: BearingCheck[];
  deflection: DeflectionCheck;
  summary: ChecksSummary;
  options: Required<Pick<ChecksOptions, 'liveLimit' | 'totalLimit' | 'bearingWidth'>>;
}

const ROLE_WORD = { topChord: 'Top chord', bottomChord: 'Bottom chord', web: 'Web' } as const;

const num = (v: number, d = 2): string => (Number.isFinite(v) ? v.toFixed(d) : '∞');
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const psi = (v: number): string => `${Math.round(v).toLocaleString('en-US')} psi`;

/** Plain-language description of the member failure. */
export function describeMember(m: MemberCheck): string {
  const who = `${ROLE_WORD[m.role]} ${m.name}`;
  const under = `under ${m.comboLabel.replace(/\s*\+\s*/g, '+')}`;
  const mode: MemberMode = m.mode;
  switch (mode) {
    case 'shear':
      return `${who} is overstressed in shear: shear stress ${psi(m.fv)} against ${psi(m.Fv)} allowed (index ${num(m.ratio)}) ${under}`;
    case 'slenderness':
      return `${who} is too slender for compression: length/depth = ${num(m.slenderness, 0)}, the limit is 50 ${under}`;
    case 'compression + bending':
      return `${who} is overstressed: combined stress index ${num(m.ratio)} (bending + compression) ${under}`;
    case 'tension + bending':
      return `${who} is overstressed: combined stress index ${num(m.ratio)} (bending + tension) ${under}`;
    default:
      return `${who} is overstressed: stress index ${num(m.ratio)} (${mode}) ${under}`;
  }
}

function describePlate(p: PlateJointCheck): string {
  const size = `${p.size.width} x ${p.size.length} in`;
  const tail = p.auto ? `even with the largest standard plate (${size})` : `with a ${size} plate`;
  return `Joint ${p.point ?? p.node}: the truss plate is overloaded to ${pct(p.ratio)} of its capacity (${p.mode}) under ${p.combo}, ${tail}`;
}

function describeBearing(b: BearingCheck): string {
  return `Bearing at joint ${b.point ?? b.node} crushes the wood: ${psi(b.stress)} against ${psi(b.allowable)} allowed (${num(b.length, 1)} in bearing). Use a longer bearing`;
}

/** Runs every check of a pipeline result. */
export function runChecks(
  run: AnalysisRun,
  truss: TrussModel,
  opts: ChecksOptions = {},
): Checks {
  const liveLimit = opts.liveLimit ?? DEFAULT_LIVE_LIMIT;
  const totalLimit = opts.totalLimit ?? DEFAULT_TOTAL_LIMIT;
  const bearing = checkBearing(run, truss, opts.bearingWidth);
  // One number for display: the override, else the widest support (they are all equal for a template).
  const bearingWidth = opts.bearingWidth ?? (Math.max(0, ...truss.supports.map((s) => s.bearingWidth)) || DEFAULT_BEARING_WIDTH);
  const members = checkMembers(run, truss);
  const deflection = checkDeflection(run, truss, liveLimit, totalLimit);
  const anyBolted = truss.joints.some((j) => j.connection === 'bolted');
  const anyPlate = truss.joints.some((j) => j.connection === 'plate');
  const bolted = anyBolted ? (opts.bolted ?? (opts.bolt ? checkBoltedJoints(run, truss, opts.bolt) : null)) : null;
  const plates = anyPlate
    ? checkPlates(run, truss, { ...(opts.Cq !== undefined ? { Cq: opts.Cq } : {}), ...(opts.plateSizes ? { plateSizes: opts.plateSizes } : {}) })
    : null;

  const issues: CheckIssue[] = [];
  for (const m of members.envelope) if (!m.ok) issues.push({ kind: 'member', ratio: m.ratio, text: describeMember(m) });
  for (const p of plates?.joints ?? []) if (!p.ok) issues.push({ kind: 'plate', ratio: p.ratio, text: describePlate(p) });
  const point = new Map(truss.nodes.map((n) => [n.id, n.point ?? null]));
  let worstBolted: ChecksSummary['worstBolted'] = null;
  const boltedRows: BoltedJointRow[] = [];
  const memberLabel = (id: string): string => truss.members.find((m) => m.id === id)?.name ?? id;
  for (const j of bolted?.envelope ?? []) {
    const worst = j.pieces.reduce((a, b) => (b.ratio > a.ratio ? b : a), j.pieces[0]!);
    boltedRows.push({
      node: j.node,
      point: point.get(j.node) ?? null,
      members: worst.members.map(memberLabel),
      ratio: j.ratio,
      combo: j.combo,
      mode: worst.mode === 'steel' ? 'bolts shear' : 'wood crushes under bolts',
      bolts: worst.bolts,
      diameter: bolted!.spec.diameter,
      ok: j.ratio <= 1 + 1e-9,
    });
    if (!worstBolted || j.ratio > worstBolted.ratio) worstBolted = { point: point.get(j.node) ?? null, ratio: j.ratio, combo: j.combo };
    if (j.ratio > 1 + 1e-9) {
      issues.push({
        kind: 'bolts',
        ratio: j.ratio,
        text: `Joint ${point.get(j.node) ?? j.node}: the bolts are overloaded to ${pct(j.ratio)} of their capacity under ${j.combo}. Use bigger or more bolts`,
      });
    }
  }
  for (const b of bearing) if (!b.ok) issues.push({ kind: 'bearing', ratio: b.ratio, text: describeBearing(b) });
  for (const d of [deflection.live, deflection.total]) {
    if (!d || d.ok) continue;
    const what = d.kind === 'live' ? 'Live load' : 'Total load';
    const where = d.where === 'overhang' ? 'overhang' : 'span';
    issues.push({
      kind: 'deflection',
      ratio: d.utilization,
      text: `${what} deflection of the ${where} is L/${Math.round(d.ratio)} (${num(d.delta, 2)} in), more than the L/${d.limit} limit`,
    });
  }
  issues.sort((a, b) => b.ratio - a.ratio);

  const worstMember = members.envelope.reduce<MemberCheck | null>((a, b) => (!a || b.ratio > a.ratio ? b : a), null);
  const worstBearing = bearing.reduce<BearingCheck | null>((a, b) => (!a || b.ratio > a.ratio ? b : a), null);
  const ok = issues.length === 0 && members.envelope.length > 0;
  let headline: string;
  if (issues.length > 0) {
    const more = issues.length > 1 ? ` (and ${issues.length - 1} more problem${issues.length > 2 ? 's' : ''})` : '';
    headline = `${issues[0]!.text}${more}`;
  } else if (!worstMember) {
    headline = 'Nothing to check yet.';
  } else {
    headline = `Everything passes. The most heavily used member is ${ROLE_WORD[worstMember.role].toLowerCase()} ${worstMember.name} at stress index ${num(worstMember.ratio)}.`;
  }
  return {
    members,
    plates,
    bolted,
    boltedRows,
    bearing,
    deflection,
    options: { liveLimit, totalLimit, bearingWidth },
    summary: {
      ok,
      headline,
      issues,
      worstMember,
      worstPlate: plates?.worst ?? null,
      worstBolted,
      worstBearing,
    },
  };
}
