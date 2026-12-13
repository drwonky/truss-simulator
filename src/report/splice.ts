/**
 * Planning of weld splices for steel chord pieces longer than the stock bar: where to cut, and the splice check.
 *
 * Rule for the location (measured along the piece from its left long point, position a = length of the first segment):
 *  - both segments at least half a plate long (the plates lap each segment by half their length);
 *  - the plates clear every panel point (web footprint, heel and peak plates) by one tube depth + half the plate length + the deepest
 *    web, so no splice plate runs into a web weld or a doubler;
 *  - the first segment fits one bar; among the positions that satisfy this, the one that buys the fewest bars once the filler is
 *    nested (it can come from the drop of another bar), then the one where the plates are least stressed (axial force and moment
 *    from the analysis, all combinations, compared in steps of 0.05 of the splice ratio), then the longer first segment (a full-length
 *    bar and a short filler).
 * Positions are tried every 1/2 in. If the plate length has to grow to carry the weld force, the search is repeated with it.
 */
import type { AnalysisRun } from '@/analysis/types';
import type { TrussModel } from '@/model/types';
import { parseSteelSection } from '@/steel';
import { spliceCapacities, spliceGeometry, splicePlateThickness, worstSplice, type SpliceCapacities, type SpliceDemand, type SpliceGeometry, type SpliceRatios, type SpliceSpec } from '@/design/steel/splice';
import type { CutPiece } from './cuts';
import { nestPieces, type NestPiece } from './nesting';
import { stockLengthFt } from './cuts';
import { PANEL_PLATE_HALF, woodSpliceSizes, worstWoodSplice, type WoodSpliceGeom, type WoodSpliceRatios, type WoodSpliceSpec } from '@/design/woodSplice';

export interface SplicePlan {
  pieceId: string;
  /** Length of the first segment from the left long point, in (the filler is the rest). */
  at: number;
  segmentLengths: [number, number];
  /** Where the joint is, model coordinates (inches, y up), and the unit vector along the piece. */
  point: { x: number; y: number };
  dir: { x: number; y: number };
  geometry: SpliceGeometry;
  capacities: SpliceCapacities;
  grade: string;
  worst: SpliceRatios;
}

interface Axis {
  O: { x: number; y: number };
  u: { x: number; y: number };
  s0: number;
  nodeS: number[];
}

function axisOf(p: CutPiece, truss: TrussModel): Axis {
  const nodes = new Map(truss.nodes.map((n) => [n.id, n]));
  const ids = new Set<string>();
  for (const id of p.memberIds) {
    const m = truss.members.find((x) => x.id === id)!;
    ids.add(m.start);
    ids.add(m.end);
  }
  const pts = [...ids].map((id) => nodes.get(id)!);
  const lo = pts.reduce((a, b) => (b.x < a.x ? b : a));
  const hi = pts.reduce((a, b) => (b.x > a.x ? b : a));
  const len = Math.hypot(hi.x - lo.x, hi.y - lo.y) || 1;
  const u = { x: (hi.x - lo.x) / len, y: (hi.y - lo.y) / len };
  const O = { x: lo.x, y: lo.y };
  const proj = (q: { x: number; y: number }): number => (q.x - O.x) * u.x + (q.y - O.y) * u.y;
  return { O, u, s0: Math.min(...p.outline.map(proj)), nodeS: pts.map(proj) };
}

/** Axial force and moment at position s (from the left working point) along the piece, per combination. */
function demandsAt(run: AnalysisRun, truss: TrussModel, p: CutPiece, ax: Axis, s: number): SpliceDemand[] {
  const nodes = new Map(truss.nodes.map((n) => [n.id, n]));
  const proj = (id: string): number => {
    const n = nodes.get(id)!;
    return (n.x - ax.O.x) * ax.u.x + (n.y - ax.O.y) * ax.u.y;
  };
  let member = p.memberIds[0]!;
  let local = 0;
  for (const id of p.memberIds) {
    const m = truss.members.find((x) => x.id === id)!;
    const a = proj(m.start);
    const b = proj(m.end);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (s >= lo - 1e-6 && s <= hi + 1e-6) {
      member = id;
      local = a <= b ? s - a : a - s;
      break;
    }
  }
  const info = run.ctx.members[member]!;
  const eid = info.elements.find((e) => local <= run.ctx.elements[e]!.sEnd + 1e-6) ?? info.elements[info.elements.length - 1]!;
  const el = run.ctx.elements[eid]!;
  const x = Math.min(Math.max(local - el.sStart, 0), el.sEnd - el.sStart);
  const out: SpliceDemand[] = [];
  for (const c of run.combos) {
    if (!c.outcome.ok) continue;
    const r = c.outcome.elements.find((e) => e.element === eid);
    if (!r) continue;
    // Direction along the member vs along the piece does not matter: N is axial, M is taken in magnitude.
    let N: number;
    let M: number;
    const st = r.stations;
    if (st.length >= 2) {
      let i = 0;
      while (i < st.length - 2 && st[i + 1]!.x < x) i++;
      const a = st[i]!;
      const b = st[i + 1]!;
      const f = b.x > a.x ? Math.min(1, Math.max(0, (x - a.x) / (b.x - a.x))) : 0;
      N = a.N + (b.N - a.N) * f;
      M = Math.max(Math.abs(a.M), Math.abs(b.M), Math.abs(a.M + (b.M - a.M) * f));
    } else {
      const f = r.length > 0 ? x / r.length : 0;
      N = r.axialI + (r.axialJ - r.axialI) * f;
      M = Math.abs(r.momentI + (r.momentJ - r.momentI) * f);
    }
    out.push({ combo: c.combo.label, N, M, CD: c.combo.CD });
  }
  return out;
}


/**
 * The best position of a splice along a piece (the shared rule of steel and wood). Candidates are every 1/2 in from `lo` to `hi`
 * (position = length of the first segment) that are at least `clear` from every panel point. Among them the smallest `cost` vector
 * wins (steel: bars bought; wood: boards bought, then stock length), then the lowest ratio in steps of 0.05 (axial force and
 * moment from the analysis, all combinations), then the longer first segment.
 */
function bestPosition<R extends { ratio: number }>(
  ax: Axis,
  lo: number,
  hi: number,
  clear: number,
  worstAt: (s: number) => R,
  cost: (at: number) => number[],
): { at: number; cost: number[]; bucket: number; worst: R } | null {
  let best: { at: number; cost: number[]; bucket: number; worst: R } | null = null;
  const less = (a: number[], b: number[]): number => {
    for (let i = 0; i < a.length; i++) if (a[i]! !== b[i]!) return a[i]! < b[i]! ? -1 : 1;
    return 0;
  };
  for (let at = Math.ceil(lo * 2) / 2; at <= hi + 1e-9; at += 0.5) {
    const s = ax.s0 + at;
    if (ax.nodeS.some((ns) => Math.abs(ns - s) < clear)) continue;
    const c = cost(at);
    // Cost comes first: skip the (expensive) check of a candidate that cannot win on it.
    if (best && less(c, best.cost) > 0) continue;
    const worst = worstAt(s);
    const bucket = Math.round(worst.ratio / 0.05);
    if (!best || less(c, best.cost) < 0 || (less(c, best.cost) === 0 && (bucket < best.bucket || (bucket === best.bucket && at > best.at)))) best = { at, cost: c, bucket, worst };
  }
  return best;
}

const bars = (items: NestPiece[], stockIn: number, kerf: number): number => nestPieces(items, stockIn, kerf).length;

/**
 * Plan the splices of the steel pieces that are longer than the stock. Pieces that cannot be spliced (more than two bars long, no
 * clear position) are left out and stay flagged "over length" by the caller.
 */
export function planSplices(pieces: readonly CutPiece[], run: AnalysisRun, truss: TrussModel, stockIn: number, kerf: number, spec: SpliceSpec): SplicePlan[] {
  if (!spec.enabled) return [];
  const longOnes = pieces.filter((p) => p.steel && p.longPoint > stockIn + 1e-9);
  if (longOnes.length === 0) return [];
  const keyOf = (p: CutPiece): string => `${p.section}|${p.lumber}`;
  const webH = Math.max(0, ...truss.members.filter((m) => m.role === 'web').map((m) => run.ctx.members[m.id]?.d ?? 0));
  const plans: SplicePlan[] = [];
  const decided = new Map<string, number>();
  const itemsFor = (extra?: { id: string; at: number }): NestPiece[] => {
    const items: NestPiece[] = [];
    for (const p of pieces) {
      if (!p.steel) continue;
      const at = extra && extra.id === p.id ? extra.at : decided.get(p.id);
      if (at !== undefined) {
        items.push({ id: `${p.id}a`, length: at, key: keyOf(p) }, { id: `${p.id}b`, length: p.longPoint - at, key: keyOf(p) });
      } else items.push({ id: p.id, length: p.longPoint, key: keyOf(p) });
    }
    return items;
  };

  for (const p of longOnes) {
    if (p.longPoint > 2 * stockIn - kerf) continue;
    const { H, B, t } = parseSteelSection(p.section);
    const tp = splicePlateThickness(t, spec.thickness);
    const ax = axisOf(p, truss);
    let Lp = 4 * H;
    let chosen: { at: number; g: SpliceGeometry; cap: SpliceCapacities; worst: SpliceRatios } | null = null;
    for (let iter = 0; iter < 4; iter++) {
      const g = spliceGeometry(H, B, t, tp, Lp);
      const cap = spliceCapacities(g, spec.grade);
      const clear = H + Lp / 2 + webH;
      const lo = Math.max(Lp / 2, p.longPoint - stockIn);
      const hi = Math.min(stockIn, p.longPoint - Lp / 2);
      const best = bestPosition(ax, lo, hi, clear, (s) => worstSplice(g, cap, demandsAt(run, truss, p, ax, s)), (at) => [bars(itemsFor({ id: p.id, at }), stockIn, kerf)]);
      if (!best) break;
      chosen = { at: best.at, g, cap, worst: best.worst };
      // Weld length needed for the worst demand: grow the plates (the search is repeated with the new clearance).
      if (best.worst.weld <= 1 + 1e-9 || Lp >= 8 * H) break;
      Lp = Math.min(8 * H, Math.ceil(Lp * best.worst.weld * 4) / 4);
    }
    if (!chosen) continue;
    decided.set(p.id, chosen.at);
    plans.push({
      pieceId: p.id,
      at: chosen.at,
      segmentLengths: [chosen.at, p.longPoint - chosen.at],
      point: { x: ax.O.x + ax.u.x * (ax.s0 + chosen.at), y: ax.O.y + ax.u.y * (ax.s0 + chosen.at) },
      dir: ax.u,
      geometry: chosen.g,
      capacities: chosen.cap,
      grade: spec.grade,
      worst: chosen.worst,
    });
  }
  return plans;
}

/* ------------------------------------------------------------------ */
/* Wood                                                                 */
/* ------------------------------------------------------------------ */

export interface WoodSplicePlan {
  pieceId: string;
  at: number;
  segmentLengths: [number, number];
  /** Stock board of each segment, ft. */
  segmentStockFt: [number, number];
  point: { x: number; y: number };
  dir: { x: number; y: number };
  geometry: WoodSpliceGeom;
  type: WoodSpliceSpec['type'];
  worst: WoodSpliceRatios;
  /** The member the splice sits in (its section properties and grade). */
  memberId: string;
}

/**
 * Plan the splices of the wood chord pieces longer than the largest stock board (spec.maxStockFt): two segments with a square butt
 * joint, the splice (plates or scabs) centred on the joint. Same rule as steel (bestPosition): clear of every panel point by half
 * the splice plus the half-length of a panel point plate, both segments no longer than the stock and at least half a splice long;
 * boards bought (always two), then the lowest force and moment, then the longer first segment. The splice grows (longer plate, more
 * bolts) until it passes, or the largest one is used and fails. Webs and pieces more than two boards long are left out and stay
 * flagged "over length" by the caller.
 */
export function planWoodSplices(pieces: readonly CutPiece[], run: AnalysisRun, truss: TrussModel, spec: WoodSpliceSpec): WoodSplicePlan[] {
  if (!spec.enabled) return [];
  const stockIn = spec.maxStockFt * 12;
  const plans: WoodSplicePlan[] = [];
  for (const p of pieces) {
    if (p.steel || p.role === 'web' || p.longPoint <= stockIn + 1e-9 || p.longPoint > 2 * stockIn) continue;
    const info = run.ctx.members[p.memberIds[0]!]!;
    const ax = axisOf(p, truss);
    let chosen: { at: number; g: WoodSpliceGeom; worst: WoodSpliceRatios } | null = null;
    for (const g of woodSpliceSizes(spec.type, info)) {
      const half = g.length / 2;
      const lo = Math.max(half, p.longPoint - stockIn);
      const hi = Math.min(stockIn, p.longPoint - half);
      const best = bestPosition(ax, lo, hi, half + PANEL_PLATE_HALF, (s) => worstWoodSplice(g, info, run.ctx.spacing, demandsAt(run, truss, p, ax, s)), () => [2]);
      if (!best) continue;
      chosen = { at: best.at, g, worst: best.worst };
      if (best.worst.ratio <= 1 + 1e-9) break;
    }
    if (!chosen) continue;
    const a = chosen.at;
    const b = p.longPoint - a;
    plans.push({
      pieceId: p.id,
      at: a,
      segmentLengths: [a, b],
      segmentStockFt: [stockLengthFt(a) ?? spec.maxStockFt, stockLengthFt(b) ?? spec.maxStockFt],
      point: { x: ax.O.x + ax.u.x * (ax.s0 + a), y: ax.O.y + ax.u.y * (ax.s0 + a) },
      dir: ax.u,
      geometry: chosen.g,
      type: spec.type,
      worst: chosen.worst,
      memberId: p.memberIds[0]!,
    });
  }
  return plans;
}
