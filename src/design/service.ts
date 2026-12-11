/**
 * Bearing (compression perpendicular to grain at the supports) and deflection checks.
 *
 * Bearing (NDS 3.10): fc,perp = R / (b lb) against Fc,perp' = Fc,perp Cb (CM = Ct = Ci = 1; CD does
 * not apply to Fc,perp). R is the largest downward reaction of any load combination, b the
 * thickness of the bottom chord at the support, lb the bearing length (a setting, default 3.5 in).
 * A steel chord bears on a wood wall plate here: the plate's Fc,perp (SPF No. 2, 425 psi) is the allowable and the
 * contact width is the tube width B (a bearing plate or the wall detail is outside the scope).
 * Cb = (lb + 0.375) / lb for lb under 6 in (NDS 3.10.4), but only when the bearing is at least 3 in
 * from the member end: here only where the bottom chord runs on through the support (an interior
 * bearing). At a heel the chord ends at the support, so Cb = 1.
 *
 * Deflection (IBC Table 1604.3 style limits, configurable): the live-load deflection (snow, roof
 * live and any other live load acting alone) against L/n and the total (dead + live, the largest
 * of the combinations) against L/n. Deflection is vertical, measured from the straight line between
 * the supports' displaced positions; L is the span between supports. For an overhang the deflection
 * is measured from the support's level and L is twice the tail length (the usual cantilever rule).
 */
import { getLumberValues } from '@/data';
import { combineLoads } from '@/loads';
import { solve } from '@/solver';
import type { AnalysisRun, Combination } from '@/analysis/types';
import type { SolveResult, TrussModel } from '@/model/types';
import { nominalWidth } from './member';

/** Fc,perp of the wood wall plate a steel truss is assumed to bear on, psi (SPF No. 2). */
export const STEEL_BEARING_PLATE_FC_PERP = 425;
/** Default bearing length, in. */
export const DEFAULT_BEARING_WIDTH = 3.5;
/** Default deflection limits: live L/240, total L/180. */
export const DEFAULT_LIVE_LIMIT = 240;
export const DEFAULT_TOTAL_LIMIT = 180;

/** Cb of NDS 3.10.4 for a bearing length in inches (1 from 6 in up). */
export function bearingAreaFactor(lb: number): number {
  return lb < 6 ? (lb + 0.375) / lb : 1;
}

export interface BearingCheck {
  /** Support node and its panel point number. */
  node: string;
  point: number | null;
  /** Members meeting at the support, as display names. */
  members: string[];
  /** Largest downward reaction, lb (0 when the support only ever uplifts). */
  reaction: number;
  /** Combination with the largest reaction. */
  combo: string;
  /** Largest uplift (negative reaction) over all combinations, lb (0 if none). */
  uplift: number;
  /** Bearing length and member thickness, in. */
  length: number;
  thickness: number;
  /** Bearing stress, psi. */
  stress: number;
  /** Allowable Fc,perp' (psi) and the Cb used. */
  allowable: number;
  Cb: number;
  ratio: number;
  ok: boolean;
}

const COLLINEAR = -0.985;

/**
 * True if the bottom chord runs on through the node (two collinear bottom chord segments). The heel stub
 * (heel joint to bearing node) is the end of the board, not a run-on: the board ends at the heel, within
 * the wall plate, so a heel bearing never gets the bearing area factor.
 */
function chordContinues(truss: TrussModel, node: string): boolean {
  const at = truss.nodes.find((n) => n.id === node);
  if (!at) return false;
  const dirs: { x: number; y: number }[] = [];
  for (const m of truss.members) {
    if (m.role !== 'bottomChord' || m.heelStub || (m.start !== node && m.end !== node)) continue;
    const other = truss.nodes.find((n) => n.id === (m.start === node ? m.end : m.start));
    if (!other) continue;
    const len = Math.hypot(other.x - at.x, other.y - at.y);
    dirs.push({ x: (other.x - at.x) / len, y: (other.y - at.y) / len });
  }
  for (let i = 0; i < dirs.length; i++) {
    for (let j = i + 1; j < dirs.length; j++) {
      if (dirs[i]!.x * dirs[j]!.x + dirs[i]!.y * dirs[j]!.y < COLLINEAR) return true;
    }
  }
  return false;
}

/** Bearing checks at every support. `bearingWidth` overrides the per-support value of the model. */
export function checkBearing(run: AnalysisRun, truss: TrussModel, bearingWidth?: number): BearingCheck[] {
  const out: BearingCheck[] = [];
  for (const s of truss.supports) {
    let reaction = 0;
    let combo = '';
    let uplift = 0;
    for (const c of run.combos) {
      const r = c.reactions.find((x) => x.node === s.node);
      if (!r) continue;
      if (r.ry > reaction) {
        reaction = r.ry;
        combo = c.combo.label;
      }
      uplift = Math.max(uplift, -r.ry);
    }
    const touching = truss.members.filter((m) => m.start === s.node || m.end === s.node);
    const member = touching.find((m) => m.role === 'bottomChord') ?? touching[0];
    const info = member ? run.ctx.members[member.id] : undefined;
    const lb = bearingWidth ?? s.bearingWidth;
    const b = info?.b ?? 1.5;
    let FcPerp: number | null = null;
    if (info?.steel) {
      FcPerp = STEEL_BEARING_PLATE_FC_PERP;
    } else if (info) {
      try {
        FcPerp = getLumberValues(info.lumber, nominalWidth(info)).Fc_perp;
      } catch {
        FcPerp = null;
      }
    }
    const Cb = member?.role === 'bottomChord' && chordContinues(truss, s.node) ? bearingAreaFactor(lb) : 1;
    const allowable = FcPerp !== null && FcPerp > 0 ? FcPerp * Cb : Infinity;
    const stress = lb > 0 ? reaction / (b * lb) : Infinity;
    const ratio = stress / allowable;
    out.push({
      node: s.node,
      point: truss.nodes.find((n) => n.id === s.node)?.point ?? null,
      members: touching.map((m) => m.name ?? m.id),
      reaction,
      combo,
      uplift,
      length: lb,
      thickness: b,
      stress,
      allowable,
      Cb,
      ratio,
      ok: ratio <= 1 + 1e-9,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Deflection                                                          */
/* ------------------------------------------------------------------ */

export type DeflectionKind = 'live' | 'total';

export interface DeflectionItem {
  kind: DeflectionKind;
  /** 'span' between two supports, or an 'overhang' beyond the outer supports. */
  where: 'span' | 'overhang';
  /** Largest downward deflection, inches. */
  delta: number;
  /** Length the limit applies to: the span, or 2 x tail length for an overhang. */
  L: number;
  /** L / delta (Infinity when the deflection is negligible). */
  ratio: number;
  /** Limit n of L/n. */
  limit: number;
  /** delta / (L/n): 1 or less passes. */
  utilization: number;
  ok: boolean;
  /** Label of the load (combination or live load case) that gives it. */
  load: string;
}

export interface DeflectionCheck {
  liveLimit: number;
  totalLimit: number;
  items: DeflectionItem[];
  /** The governing (highest utilization) live and total items; null when there is nothing to check. */
  live: DeflectionItem | null;
  total: DeflectionItem | null;
  ok: boolean;
}

interface Anchor {
  x: number;
  uy: number;
}

/** Deflection items of one solved load (a combination, or a live load alone). */
function deflectionOf(
  run: AnalysisRun,
  r: SolveResult,
  supports: { x: number; node: string }[],
  kind: DeflectionKind,
  limit: number,
  load: string,
): DeflectionItem[] {
  const disp = new Map(r.displacements.map((d) => [d.node, d.uy]));
  const nodes = run.ctx.analysis.nodes;
  const anchors: Anchor[] = supports.map((s) => ({ x: s.x, uy: disp.get(s.node) ?? 0 }));
  const items: DeflectionItem[] = [];
  const item = (where: 'span' | 'overhang', delta: number, L: number): DeflectionItem => {
    const d = Math.max(0, delta);
    return {
      kind,
      where,
      delta: d,
      L,
      ratio: d > 1e-9 ? L / d : Infinity,
      limit,
      utilization: L > 0 ? d / (L / limit) : 0,
      ok: L <= 0 || d <= L / limit + 1e-12,
      load,
    };
  };
  for (let k = 0; k + 1 < anchors.length; k++) {
    const a = anchors[k]!;
    const b = anchors[k + 1]!;
    const L = b.x - a.x;
    if (L <= 0) continue;
    let delta = 0;
    for (const n of nodes) {
      if (n.x < a.x - 1e-9 || n.x > b.x + 1e-9) continue;
      const line = a.uy + ((b.uy - a.uy) * (n.x - a.x)) / L;
      delta = Math.max(delta, line - (disp.get(n.id) ?? 0));
    }
    items.push(item('span', delta, L));
  }
  if (anchors.length > 0) {
    const first = anchors[0]!;
    const last = anchors[anchors.length - 1]!;
    for (const [edge, sign] of [[first, -1], [last, 1]] as const) {
      let tail = 0;
      let delta = 0;
      for (const n of nodes) {
        const beyond = sign < 0 ? edge.x - n.x : n.x - edge.x;
        if (beyond <= 1e-9) continue;
        tail = Math.max(tail, beyond);
        delta = Math.max(delta, edge.uy - (disp.get(n.id) ?? 0));
      }
      if (tail > 0) items.push(item('overhang', delta, 2 * tail));
    }
  }
  return items;
}

const LIVE_TYPES = ['S', 'Lr', 'L'] as const;

/** Deflection checks: live loads alone against L/liveLimit, every combination (total) against L/totalLimit. */
export function checkDeflection(
  run: AnalysisRun,
  truss: TrussModel,
  liveLimit: number = DEFAULT_LIVE_LIMIT,
  totalLimit: number = DEFAULT_TOTAL_LIMIT,
): DeflectionCheck {
  const nodeAt = new Map(run.ctx.analysis.nodes.map((n) => [n.id, n]));
  const supports = truss.supports
    .map((s) => ({ node: s.node, x: nodeAt.get(s.node)?.x }))
    .filter((s): s is { node: string; x: number } => s.x !== undefined)
    .sort((a, b) => a.x - b.x);
  const items: DeflectionItem[] = [];
  if (supports.length > 0) {
    for (const c of run.combos) {
      if (c.outcome.ok) items.push(...deflectionOf(run, c.outcome, supports, 'total', totalLimit, c.combo.label));
    }
    for (const lc of run.cases) {
      if (!(LIVE_TYPES as readonly string[]).includes(lc.type)) continue;
      const combo: Combination = {
        id: `live-${lc.id}`,
        label: lc.label,
        terms: [{ type: lc.type, factor: 1 }],
        variants: { [lc.type]: lc.id },
        CD: 1,
      };
      const out = solve(run.ctx.analysis, combineLoads(combo, run.cases));
      if (out.ok) items.push(...deflectionOf(run, out, supports, 'live', liveLimit, lc.label));
    }
  }
  const worst = (kind: DeflectionKind): DeflectionItem | null =>
    items.filter((i) => i.kind === kind).reduce<DeflectionItem | null>((a, b) => (!a || b.utilization > a.utilization ? b : a), null);
  const live = worst('live');
  const total = worst('total');
  return { liveLimit, totalLimit, items, live, total, ok: items.every((i) => i.ok) };
}
