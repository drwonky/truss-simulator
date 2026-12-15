/**
 * Bearing at the supports and deflection checks.
 *
 * What the truss sits on decides what is checked (`BearingSupport`, designed in the Walls & Beams tab; when it is not
 * known a wood wall plate is assumed and the message says so):
 *
 *  - Wood truss: the bottom chord crushes (NDS 3.10): fc,perp = R / (b lb) against Fc,perp' = Fc,perp Cb (CM = Ct = Ci = 1;
 *    CD does not apply to Fc,perp). R is the largest downward reaction of any load combination, b the thickness of the
 *    bottom chord at the support, lb the bearing length (a setting, default 3.5 in). Cb = (lb + 0.375) / lb for lb under
 *    6 in (NDS 3.10.4), but only when the bearing is at least 3 in from the member end: here only where the bottom chord
 *    runs on through the support (an interior bearing). At a heel the chord ends at the support, so Cb = 1. The wall
 *    plate under a wood truss is checked with the wall (truss bearing on the top plate).
 *  - Steel truss: the tube cannot crush a steel support, but it loads its own side walls: web local yielding, local
 *    crippling and compression buckling of the HSS walls under the reaction (AISC 360-22 J10, ./steel/bearing.ts). Where the
 *    support is wood (a stud wall's top plate or a wood beam) the wood under the tube is checked too: Fc,perp of the
 *    plate's or the beam's own lumber over the tube width B x lb, with Cb for the length B along the plate's grain.
 *    On a steel beam the beam's web (J10) is checked with the wall design, not here.
 *
 * Deflection (IBC Table 1604.3 style limits, configurable): the live-load deflection (snow, roof
 * live and any other live load acting alone) against L/n and the total (dead + live, the largest
 * of the combinations) against L/n. Deflection is vertical, measured from the straight line between
 * the supports' displaced positions; L is the span between supports. For an overhang the deflection
 * is measured from the support's level and L is twice the tail length (the usual cantilever rule).
 */
import { getLumber, getLumberValues } from '@/data';
import { combineLoads } from '@/loads';
import { solve } from '@/solver';
import type { AnalysisRun, Combination } from '@/analysis/types';
import type { SolveResult, TrussModel } from '@/model/types';
import { steelLabel } from '@/steel';
import { nominalWidth } from './member';
import { hssWallBearing } from './steel/bearing';

/** Fc,perp of the wood wall plate assumed under a steel truss when the wall is not known, psi (SPF No. 2). */
export const ASSUMED_PLATE_FC_PERP = 425;
/** Default bearing length, in. */
export const DEFAULT_BEARING_WIDTH = 3.5;
/** Default deflection limits: live L/240, total L/180. */
export const DEFAULT_LIVE_LIMIT = 240;
export const DEFAULT_TOTAL_LIMIT = 180;

/** Cb of NDS 3.10.4 for a bearing length in inches (1 from 6 in up). */
export function bearingAreaFactor(lb: number): number {
  return lb < 6 ? (lb + 0.375) / lb : 1;
}

/** What the truss rests on at the supports. */
export type BearingSupport =
  /** A wood wall top plate (stud wall) of this lumber: Fc,perp in psi. `assumed`: not from the wall design. */
  | { kind: 'plate'; label: string; FcPerp: number; assumed?: boolean }
  /** The wood (sawn, LVL or glulam) beam of a post and beam wall: Fc,perp in psi, Cb applies, total width in. */
  | { kind: 'wood-beam'; label: string; FcPerp: number; cb: boolean; width: number }
  /** The steel beam of a steel post and beam wall (its web under the truss is checked with the wall). */
  | { kind: 'steel-beam'; label: string };

/** The support assumed when the wall is not known: an SPF No. 2 wall plate. */
export const ASSUMED_SUPPORT: BearingSupport = { kind: 'plate', label: 'SPF No. 2', FcPerp: ASSUMED_PLATE_FC_PERP, assumed: true };

export type BearingLimitId = 'chord-crushing' | 'plate-crushing' | 'beam-crushing' | 'wall-yielding' | 'wall-crippling' | 'wall-buckling';

/** One limit state of a support: a demand against an allowable, with the material and the code section. */
export interface BearingLimit {
  id: BearingLimitId;
  /** Plain name of what fails, e.g. 'wall top plate crushing'. */
  name: string;
  /** The material and its value, e.g. 'SPF No. 2, Fc,perp 425 psi' or 'HSS 2x1x0.065 A500C, Fy 50 ksi, t 0.0605 in'. */
  material: string;
  /** Code reference, e.g. 'NDS 3.10' or 'AISC 360-22 J10.3'. */
  ref: string;
  unit: 'psi' | 'lb';
  demand: number;
  allowable: number;
  /** Extra numbers for the sentence and the report ('Cb 1.375, 1.00 x 2.00 in contact'). */
  detail: string;
  ratio: number;
  ok: boolean;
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
  /** Contact pressure of the reaction over the bearing area (b x lb), psi. */
  stress: number;
  /** Allowable Fc,perp' (psi) of the wood the pressure acts on (chord, plate or beam) and the Cb used; Infinity when the tube sits on steel. */
  allowable: number;
  Cb: number;
  /** Highest use of any limit state, and whether every one passes. */
  ratio: number;
  ok: boolean;
  /** Every limit state checked at this support, and the one with the highest use. */
  limits: BearingLimit[];
  limit: BearingLimit;
  /** 'wood' or 'steel' truss, the support it was checked on, and whether the support was assumed. */
  truss: 'wood' | 'steel';
  support: BearingSupport;
  supportAssumed: boolean;
  /** Steel truss: the chord ends on the support (the end equations of J10 apply). */
  chordEnd: boolean;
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

const fmt = (v: number, d = 0): string => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const trim = (v: number, d: number): string => String(Math.round(v * 10 ** d) / 10 ** d);

/** 'SPF No. 2' for a lumber id (the id itself when it is unknown). */
function lumberName(id: string): string {
  try {
    const r = getLumber(id);
    return `${r.species} ${r.grade}`;
  } catch {
    return id;
  }
}

const limitOf = (l: Omit<BearingLimit, 'ratio' | 'ok'>): BearingLimit => {
  const ratio = l.allowable > 0 ? l.demand / l.allowable : Infinity;
  return { ...l, ratio, ok: ratio <= 1 + 1e-9 };
};

/**
 * Bearing checks at every support. `bearingWidth` overrides the per-support value of the model; `support` is what the
 * truss rests on (default: an assumed SPF No. 2 wall plate).
 */
export function checkBearing(run: AnalysisRun, truss: TrussModel, bearingWidth?: number, support?: BearingSupport): BearingCheck[] {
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
    const continues = member?.role === 'bottomChord' && chordContinues(truss, s.node);
    const area = b * lb;
    const stress = lb > 0 ? reaction / area : Infinity;
    const limits: BearingLimit[] = [];
    let allowable = Infinity;
    let Cb = 1;
    const sup = support ?? ASSUMED_SUPPORT;
    const assumed = !support || (sup.kind === 'plate' && !!sup.assumed);
    // Pressure on a wood part over b x contactLength (the bearing length, or the width of a narrower beam).
    const pressure = (id: 'chord-crushing' | 'plate-crushing' | 'beam-crushing', name: string, material: string, FcPerp: number, cb: number, contactLength = lb): void => {
      allowable = FcPerp > 0 ? FcPerp * cb : Infinity;
      Cb = cb;
      const demand = contactLength > 0 ? reaction / (b * contactLength) : Infinity;
      limits.push(limitOf({ id, name, material, ref: 'NDS 3.10', unit: 'psi', demand, allowable, detail: `${cb !== 1 ? `Cb ${trim(cb, 3)}, ` : ''}${trim(b, 3)} x ${trim(contactLength, 2)} in contact` }));
    };
    const truss_: 'wood' | 'steel' = info?.steel ? 'steel' : 'wood';
    if (info?.steel) {
      // The tube's own side walls (AISC 360-22 J10).
      const wall = hssWallBearing(info.steel.sec, info.steel.grade.Fy, lb, !continues);
      const tube = steelLabel(info.section, info.lumber);
      const material = `${tube}, Fy ${info.steel.grade.Fy} ksi, design wall ${trim(wall.t, 4)} in${assumedWall(info.steel.grade.tdesFactor)}`;
      for (const l of wall.limits) {
        limits.push(
          limitOf({ id: l.id, name: `chord ${l.name}`, material, ref: l.ref, unit: 'lb', demand: reaction, allowable: l.Ra, detail: `Pn ${fmt(l.Rn)} lb / Omega ${l.Omega}, ${wall.end ? 'end of the chord' : 'along the chord'}, bearing ${trim(lb, 2)} in on a ${trim(info.steel.sec.H, 3)} in deep tube` }),
        );
      }
      // The support under the tube, when it is wood.
      if (sup.kind === 'plate') {
        pressure('plate-crushing', 'wall top plate crushing', `${sup.label}, Fc,perp ${fmt(sup.FcPerp)} psi`, sup.FcPerp, bearingAreaFactor(b));
      } else if (sup.kind === 'wood-beam') {
        pressure('beam-crushing', 'wood beam crushing', `${sup.label}, Fc,perp ${fmt(sup.FcPerp)} psi`, sup.FcPerp, sup.cb ? bearingAreaFactor(b) : 1, Math.min(lb, sup.width));
      }
    } else if (info) {
      let FcPerp: number | null;
      try {
        FcPerp = getLumberValues(info.lumber, nominalWidth(info)).Fc_perp;
      } catch {
        FcPerp = null;
      }
      pressure('chord-crushing', 'bottom chord crushing', `${lumberName(info.lumber)}, Fc,perp ${FcPerp ? fmt(FcPerp) : '-'} psi`, FcPerp ?? 0, continues ? bearingAreaFactor(lb) : 1);
    } else {
      allowable = Infinity;
    }
    const first = limits[0];
    const governing = limits.reduce<BearingLimit | null>((a, l) => (!a || l.ratio > a.ratio ? l : a), null) ?? first ?? limitOf({ id: 'chord-crushing', name: 'bottom chord crushing', material: '', ref: 'NDS 3.10', unit: 'psi', demand: stress, allowable: Infinity, detail: '' });
    // The pressure fields describe the wood the reaction presses on (the governing pressure limit).
    const pressureLimit = limits.filter((l) => l.unit === 'psi').reduce<BearingLimit | null>((a, l) => (!a || l.ratio > a.ratio ? l : a), null);
    out.push({
      node: s.node,
      point: truss.nodes.find((n) => n.id === s.node)?.point ?? null,
      members: touching.map((m) => m.name ?? m.id),
      reaction,
      combo,
      uplift,
      length: lb,
      thickness: b,
      stress: pressureLimit ? pressureLimit.demand : stress,
      allowable: pressureLimit ? pressureLimit.allowable : allowable,
      Cb,
      ratio: governing.ratio,
      ok: limits.every((l) => l.ok),
      limits: limits.length > 0 ? limits : [governing],
      limit: governing,
      truss: truss_,
      support: sup,
      supportAssumed: assumed,
      chordEnd: truss_ === 'steel' && !continues,
    });
  }
  return out;
}

/** ' (0.93 t nom)' for the ERW grades, '' for a grade whose design wall is the nominal. */
function assumedWall(factor: number): string {
  return factor === 1 ? ' (nominal wall)' : ` (${trim(factor, 2)} x nominal)`;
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
