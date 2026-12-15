/**
 * The Checks tab's engine: runs every design check of a pipeline result and summarises it in plain
 * language. Pure; no DOM.
 *
 *  - members: NDS 2024 ASD member checks per combination and the governing one (./member.ts)
 *  - bearing and deflection (./service.ts)
 *  - joints: truss plates (./plates.ts) or the bolted joint results the pipeline already computed
 *    (./bolted.ts), depending on the truss's connection type; welded steel joints: AISC 360-22 Chapter K
 *    (./steel/joints.ts)
 *  - steel members: AISC 360-22 ASD (./steel/check.ts, through ./member.ts)
 */
import type { AnalysisRun } from '@/analysis/types';
import type { TrussModel } from '@/model/types';
import { checkBoltedJoints } from './bolted';
import { checkSteelJoints, hasWeldedJoints, DEFAULT_STEEL_JOINT_SPEC, type SteelJointChecks, type SteelJointSpec } from './steel/joints';
import { checkMembers, type MemberCheck, type MemberChecks, type MemberMode } from './member';
import { checkPlates, type PlateChecks, type PlateJointCheck, type PlateSize } from './plates';
import {
  ASSUMED_SUPPORT,
  checkBearing,
  checkDeflection,
  DEFAULT_BEARING_WIDTH,
  DEFAULT_LIVE_LIMIT,
  DEFAULT_TOTAL_LIMIT,
  type BearingCheck,
  type BearingSupport,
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
  /**
   * What the truss rests on (`walls.bearingSupportOf`): the wall's top plate, a wood beam or a steel beam. Default: an
   * assumed SPF No. 2 wall plate, and the messages say it is assumed.
   */
  support?: BearingSupport;
  /** Plate quality control factor Cq (default from the data). */
  Cq?: number;
  /** Plate sizes by joint node (default: sized automatically). */
  plateSizes?: Record<string, PlateSize>;
  /** Already computed bolted joint checks (default: computed from `bolt` when the truss is bolted). */
  bolted?: JointChecks | null;
  bolt?: BoltSpec;
  /** Already computed welded steel joint checks (default: computed from `steelJoint` when the truss is welded). */
  steelJoints?: SteelJointChecks | null;
  /** The doubler option of a steel truss (default: none). */
  steelJoint?: SteelJointSpec;
}

export type IssueKind = 'member' | 'plate' | 'bolts' | 'weld' | 'bearing' | 'deflection';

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
  /** Steel: the welded joint with the highest use, and notes (joints outside the Chapter K limits, slenderness advisories). */
  worstWelded: { point: number | null; ratio: number; combo: string } | null;
  notices: string[];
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
  /** Welded steel joint checks (AISC 360 Chapter K); null unless the truss is steel. */
  steelJoints: SteelJointChecks | null;
  /** The bolted joints as table rows, in truss joint order. */
  boltedRows: BoltedJointRow[];
  bearing: BearingCheck[];
  /** What the bearing was checked on (assumed when the wall was not given). */
  bearingSupport: BearingSupport;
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
  if (m.steel) return `${who} is overstressed: ${m.steel.governing} (AISC 360 ${m.steel.section}) at ${num(m.ratio)} of its allowable ${under}`;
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

const lbText = (v: number): string => `${Math.round(v).toLocaleString('en-US')} lb`;

/** Words for the support the bearing was checked on, for the headline of the report and the panel. */
export function describeBearingSupport(s: BearingSupport): string {
  if (s.kind === 'plate') return `${s.assumed ? 'an assumed ' : 'the '}${s.label} wall top plate`;
  return `the ${s.label} beam`;
}

/**
 * Plain-language description of the governing bearing failure at one or more supports (points joined by 'and'): names the
 * limit state, the material and the code section, with the fix that applies.
 */
export function describeBearing(b: BearingCheck, points: (number | string)[] = [b.point ?? b.node]): string {
  const l = b.limit;
  const where = points.length > 1 ? `joints ${points.slice(0, -1).join(', ')} and ${points[points.length - 1]}` : `joint ${points[0]}`;
  const bearing = `${num(b.length, 1)} in bearing`;
  if (l.unit === 'lb') {
    return `Bearing at ${where}: ${l.name} (${l.ref}): ${lbText(l.demand)} reaction against ${lbText(l.allowable)} allowed (${l.material}; ${bearing}). ${l.id === 'wall-buckling' ? 'A longer bearing does not raise this limit: put a stiffener or cap plate in the tube under the load, or use a heavier chord wall' : 'Use a longer bearing, a bearing plate or stiffener (cap plate) under the chord, or a heavier chord wall'}`;
  }
  const verb = l.id === 'chord-crushing' ? 'crushes the bottom chord' : l.id === 'plate-crushing' ? 'crushes the wall top plate' : 'crushes the wood beam';
  const numbers = `${psi(l.demand)} against ${psi(l.allowable)} allowed (${l.detail}; ${bearing})`;
  if (l.id === 'chord-crushing') return `Bearing at ${where} ${verb} (${l.material}): ${numbers}. Use a longer bearing or a stronger bottom chord grade`;
  if (l.id === 'plate-crushing') {
    const assumed = b.supportAssumed ? ' The wall plate is assumed (no wall is chosen): set the wall in Walls & Beams.' : '';
    return `Bearing at ${where} ${verb} (${l.material}): ${numbers}.${assumed} Use a longer bearing, a bearing plate under the chord, or a stronger plate grade`;
  }
  return `Bearing at ${where} ${verb} (${l.material}): ${numbers}. Use a longer bearing, a bearing plate under the chord, or a wider beam`;
}

/** Runs every check of a pipeline result. */
export function runChecks(
  run: AnalysisRun,
  truss: TrussModel,
  opts: ChecksOptions = {},
): Checks {
  const liveLimit = opts.liveLimit ?? DEFAULT_LIVE_LIMIT;
  const totalLimit = opts.totalLimit ?? DEFAULT_TOTAL_LIMIT;
  const bearing = checkBearing(run, truss, opts.bearingWidth, opts.support);
  // One number for display: the override, else the widest support (they are all equal for a template).
  const bearingWidth = opts.bearingWidth ?? (Math.max(0, ...truss.supports.map((s) => s.bearingWidth)) || DEFAULT_BEARING_WIDTH);
  const members = checkMembers(run, truss);
  const deflection = checkDeflection(run, truss, liveLimit, totalLimit);
  const anyBolted = truss.joints.some((j) => j.connection === 'bolted');
  const anyPlate = truss.joints.some((j) => j.connection === 'plate');
  const bolted = anyBolted ? (opts.bolted ?? (opts.bolt ? checkBoltedJoints(run, truss, opts.bolt) : null)) : null;
  const steelJoints = hasWeldedJoints(truss) ? (opts.steelJoints ?? checkSteelJoints(run, truss, opts.steelJoint ?? DEFAULT_STEEL_JOINT_SPEC)) : null;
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
  const point2 = new Map(truss.nodes.map((n) => [n.id, n.point ?? null]));
  let worstWelded: ChecksSummary['worstWelded'] = null;
  const notices: string[] = [];
  let outside = 0;
  for (const j of steelJoints?.envelope ?? []) {
    if (j.status === 'outside') outside++;
    if (j.status === 'ok' || j.status === 'fail') {
      if (!worstWelded || j.ratio > worstWelded.ratio) worstWelded = { point: point2.get(j.node) ?? null, ratio: j.ratio, combo: j.combo };
    }
    if (j.status === 'fail') {
      issues.push({
        kind: 'weld',
        ratio: j.ratio,
        text: `Joint ${point2.get(j.node) ?? j.node}: the welded connection is overloaded to ${pct(j.ratio)} of its capacity (${j.governing}) under ${j.combo}${j.doubler ? ', even with the reinforcing plate' : '. Use a heavier chord wall, smaller webs, or add a reinforcing plate (doubler)'}`,
      });
    }
  }
  if (outside > 0) notices.push(`${outside} welded joint${outside > 1 ? 's are' : ' is'} outside the limits of applicability of AISC 360 Chapter K and ${outside > 1 ? 'are' : 'is'} not verified: see the joint table`);
  for (const m of members.envelope) {
    for (const a of m.steel?.advisories ?? []) notices.push(`${m.name}: ${a}`);
  }
  // Supports that fail the same way (the two ends of a symmetric truss) are one problem.
  const failing = new Map<string, { first: BearingCheck; points: (number | string)[]; ratio: number }>();
  for (const b of bearing) {
    if (b.ok) continue;
    const key = describeBearing(b, ['@']);
    const g = failing.get(key);
    if (g) {
      g.points.push(b.point ?? b.node);
      g.ratio = Math.max(g.ratio, b.ratio);
    } else failing.set(key, { first: b, points: [b.point ?? b.node], ratio: b.ratio });
  }
  for (const g of failing.values()) issues.push({ kind: 'bearing', ratio: g.ratio, text: describeBearing(g.first, g.points.sort((a, c) => Number(a) - Number(c))) });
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
    if (outside > 0) headline += ` ${outside} welded joint${outside > 1 ? 's are' : ' is'} outside the Chapter K limits and not verified.`;
  }
  return {
    members,
    plates,
    bolted,
    steelJoints,
    boltedRows,
    bearing,
    bearingSupport: opts.support ?? ASSUMED_SUPPORT,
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
      worstWelded,
      notices,
    },
  };
}
