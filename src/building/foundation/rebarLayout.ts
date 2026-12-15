/**
 * Rebar layout: turns each designed footing (FootingDesign: shape, dimensions, pilasters, pier, bar groups) into bar
 * polylines. One source for the 3D view (src/render3d), the side view and the section sketches (rebarSide.ts, sketch.ts)
 * and the report drawing, so they cannot disagree. Pure; no DOM, no WebGL. Inches. z = 0 is the top of the concrete
 * (the same as the 3D scene), z up.
 *
 * Coordinates: each footing has a local frame (u along the centre line of a strip or grade beam, v across it, z up; a
 * pad or pier: u = x, v = y about its centre). Every bar carries its polyline in the frame (`local`) and in building
 * coordinates (`points`).
 *
 * Cover (to the bar surface): 3 in on surfaces cast against the earth (bottom, sides and ends of the slab, the pad,
 * the base), 1.5 in on formed or finished surfaces (the stem, the pilasters, the Sonotube form, the top of a slab or pad), ACI 318-19 20.5.1.3.
 *
 * ROLE MAPPING. A BarGroup is placed from its `role` string, lower case, tested top to bottom, first match wins:
 *
 *   role contains                                        placed as (kind of footing)
 *   -------------------------------------------------   ---------------------------------------------------------
 *   "dowel"                                              dowel: vertical bar with a 90 degree hook into the slab,
 *                                                        at `spacing` along the line (continuous footing, strip)
 *   "pilaster" + ("tie" | "stirrup" | "hoop")            pilaster ties: horizontal rectangles in plan (continuous)
 *   "pilaster"                                           pilaster verticals round the pilaster perimeter
 *   "pier|tube|column" + ("tie" | "spiral" | "hoop" |    pier circular ties, closer over the top zone (pier)
 *       "circular")
 *   "pier|tube|column"                                   pier verticals on a circle, hooked into the base (pier)
 *   "stirrup" | "ties" | "tie" | "hoop"                  closed stirrup loops round the stem bars (continuous)
 *   "each way" | "two-way" | "mat"                       two-way mat at the bottom (spread pad, base of a pier)
 *   "transverse" | "across" | "cross"                    bars across the footing at `spacing` (strip, continuous)
 *   "top" and "bottom" (longitudinal)                    half of the bars at the top, the rest at the bottom
 *   "top"                                                longitudinal, top (in the stem)
 *   "bottom" | "longitudinal" | "continuous" | "along"   longitudinal, bottom
 *   anything else, or a role that does not fit the       NOT placed: listed in `unplaced` with the reason and in
 *   kind of footing                                      `notes` (the schedule still counts it)
 *
 * Stirrups are placed in the `zones` of the bar group ({ from, to, spacing } in inches along the line from its start, set
 * by the design in beam.ts; the text of `why` is never read). A group without zones whose stirrups do not fill the line is
 * placed in equal clusters centred on the posts (the note says so); stirrups that fill the line are spread over its length.
 */
import type { BaseReactions, FoundationConnector } from '../contract';
import { COVER, bar } from './codes';
import { COVER_TUBE, hookTail } from './codes2';
import type { BarGroup, FootingDesign } from './types';

export type V3 = [number, number, number];

/** Cover on surfaces cast against the earth and on formed surfaces, in (ACI 318-19 20.5.1.3). */
export const COVER_EARTH = COVER;
export const COVER_FORMED = 1.5;
/** Stock length of a bar, in: longer bars are lapped. */
export const STOCK_LENGTH = 240;

export type RebarRole =
  | 'longBottom'
  | 'longTop'
  | 'stirrup'
  | 'transverse'
  | 'dowel'
  | 'padMat'
  | 'pierVertical'
  | 'pierTie'
  | 'pilasterVertical'
  | 'pilasterTie'
  | 'anchor';

export interface RebarBar {
  footingId: string;
  /** Mark of the bar group ('B1'), 'AR' for anchor rods. */
  mark: string;
  role: RebarRole;
  size: number;
  /** Drawn diameter, in. */
  diameter: number;
  /** Index of the bar within its group (a lapped bar is several pieces with the same index). */
  index: number;
  piece: number;
  /** Polyline in the footing frame (u, v, z) and in building coordinates. */
  local: V3[];
  points: V3[];
  /** A closed loop (stirrup, tie): the last point joins the first. */
  closed: boolean;
  /** A corner L-bar: its bent part lies in the concrete of this other footing (the cover check skips it). */
  joint?: string;
}

export interface RebarFrame {
  x: number;
  y: number;
  ux: number;
  uy: number;
  /** Length along u, in (0 for a pad or a pier: u, v about the centre). */
  length: number;
}

/** A face of the concrete with the cover it needs (distance to the bar surface), for the cover check. */
type Face = { t: 'box'; lo: V3; hi: V3; cover: number } | { t: 'rev'; a: [number, number]; b: [number, number]; cover: number } | { t: 'sqring'; half: number; rIn: number; z: number; cover: number };

export interface StirrupZone {
  fromU: number;
  toU: number;
  count: number;
  /** Spacing of the schedule, in. */
  spacing: number;
  size: number;
  mark: string;
}

export interface RebarFooting {
  id: string;
  label: string;
  kind: FootingDesign['kind'];
  frame: RebarFrame;
  bars: RebarBar[];
  faces: Face[];
  /** Section of a continuous footing or strip: footing width and thickness, stem width and height, total depth. */
  section: { width: number; thickness: number; stemWidth: number; stemHeight: number; depth: number };
  stirrupZones: StirrupZone[];
  /** Lap splices of the longitudinal bars: along the line from u0 to u1 at height z. */
  laps: { mark: string; u0: number; u1: number; z: number }[];
  /** Posts on this footing (u along the line, in). */
  posts: { id: string; u: number }[];
  pilasters: { u0: number; u1: number; across: number; height: number }[];
  /** Length of the dowels' spacing etc. are read from the bars; this is the schedule of the groups placed. */
  placed: { mark: string; role: RebarRole; count: number; spacing: number; size: number }[];
}

export interface UnplacedGroup {
  footingId: string;
  mark: string;
  role: string;
  count: number;
  why: string;
}

export interface RebarLayout {
  footings: RebarFooting[];
  /** Every bar of every footing (anchor rods included). */
  bars: RebarBar[];
  unplaced: UnplacedGroup[];
  notes: string[];
}

export interface RebarOptions {
  /** The same plan snapping the 3D scene applies to footing and post coordinates (post and beam: the footings centre under the posts). */
  snapX?: (x: number) => number;
  snapY?: (y: number) => number;
  /** Connectors and base reactions: anchor rods, and the posts the footings carry (stirrup clusters, side view). */
  connectors?: FoundationConnector[];
  reactions?: BaseReactions;
}

/* ------------------------------------------------------------------ */
/* Role mapping                                                        */
/* ------------------------------------------------------------------ */

/** The kind of bar a group is, from its role text (null: not recognised; see the header table). */
export function classifyRole(role: string): { role: RebarRole; both?: boolean } | null {
  const r = role.toLowerCase();
  const tie = /\b(ties?|stirrups?|hoops?|spiral|circular)\b/.test(r);
  if (/dowel/.test(r)) return { role: 'dowel' };
  if (/pilaster/.test(r)) return { role: tie ? 'pilasterTie' : 'pilasterVertical' };
  if (/\b(pier|tube|column)\b/.test(r)) return { role: tie ? 'pierTie' : 'pierVertical' };
  if (tie) return { role: 'stirrup' };
  if (/each way|two.?way|\bmat\b/.test(r)) return { role: 'padMat' };
  if (/transverse|across|\bcross/.test(r)) return { role: 'transverse' };
  if (/top/.test(r) && /bottom/.test(r)) return { role: 'longBottom', both: true };
  if (/\btop\b/.test(r)) return { role: 'longTop' };
  if (/bottom|longitudinal|continuous|\balong\b/.test(r)) return { role: 'longBottom' };
  return null;
}

const FITS: Record<RebarRole, FootingDesign['kind'][]> = {
  longBottom: ['grade-beam', 'strip'],
  longTop: ['grade-beam', 'strip'],
  stirrup: ['grade-beam'],
  transverse: ['grade-beam', 'strip'],
  dowel: ['grade-beam', 'strip'],
  padMat: ['spread', 'pier'],
  pierVertical: ['pier'],
  pierTie: ['pier'],
  pilasterVertical: ['grade-beam'],
  pilasterTie: ['grade-beam'],
  anchor: ['grade-beam', 'strip', 'spread', 'pier'],
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const sum2 = (a: number[]): number => a.reduce((x, y) => x + y, 0);

/** n stations at spacing s centred in [lo, hi]; spread over the whole stretch when they do not fit at that spacing (or s = 0). */
export function runFit(n: number, s: number, lo: number, hi: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [(lo + hi) / 2];
  const avail = Math.max(0, hi - lo);
  const step = s > 0 && (n - 1) * s <= avail ? s : avail / (n - 1);
  const start = lo + (avail - step * (n - 1)) / 2;
  return Array.from({ length: n }, (_, i) => start + i * step);
}

/** n stations evenly from lo to hi (one: the middle). */
const evenly = (n: number, lo: number, hi: number): number[] => (n <= 0 ? [] : n === 1 ? [(lo + hi) / 2] : Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1)));

/** Middles of the free gaps between bars at `vs` inside [-half, half], widest first (where a dowel or an anchor rod can stand). */
function freeSlots(vs: number[], half: number): number[] {
  const pts = [-half, ...[...vs].sort((a, b) => a - b), half];
  const gaps: { mid: number; w: number }[] = [];
  for (let i = 0; i + 1 < pts.length; i++) gaps.push({ mid: (pts[i]! + pts[i + 1]!) / 2, w: pts[i + 1]! - pts[i]! });
  return gaps.sort((a, b) => b.w - a.w).map((g) => g.mid);
}

function circle(r: number, z: number, n = 24): V3[] {
  return Array.from({ length: n }, (_, i): V3 => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), z]);
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

interface Group {
  g: BarGroup;
  role: RebarRole;
  both: boolean;
  db: number;
}

interface Ctx {
  d: FootingDesign;
  o: RebarOptions;
  frame: RebarFrame;
  bars: RebarBar[];
  notes: string[];
  rf: RebarFooting;
  all: FootingDesign[];
  snap: { x: (x: number) => number; y: (y: number) => number };
}

function world(f: RebarFrame, [u, v, z]: V3): V3 {
  return [f.x + f.ux * u - f.uy * v, f.y + f.uy * u + f.ux * v, z];
}

function push(c: Ctx, g: { mark: string; role: RebarRole; size: number; db: number }, index: number, piece: number, local: V3[], closed = false, diameter = g.db): void {
  c.bars.push({ footingId: c.d.id, mark: g.mark, role: g.role, size: g.size, diameter, index, piece, local, points: local.map((p) => world(c.frame, p)), closed });
}

/** The bar groups of a footing with their kind; the unplaced ones go to `out`. */
function classify(d: FootingDesign, out: UnplacedGroup[]): Group[] {
  const groups: Group[] = [];
  for (const g of d.bars) {
    const k = classifyRole(g.role);
    if (!k) {
      out.push({ footingId: d.id, mark: g.mark, role: g.role, count: g.count, why: 'the role is not one the layout knows (see the role table in rebarLayout.ts)' });
      continue;
    }
    if (!FITS[k.role].includes(d.kind)) {
      out.push({ footingId: d.id, mark: g.mark, role: g.role, count: g.count, why: `a ${k.role} group does not belong in a ${d.kind} footing` });
      continue;
    }
    groups.push({ g, role: k.role, both: k.both === true, db: bar(g.size).db });
  }
  return groups;
}

export function layoutRebar(footings: FootingDesign[], o: RebarOptions = {}): RebarLayout {
  const sx = o.snapX ?? ((x: number): number => x);
  const sy = o.snapY ?? ((y: number): number => y);
  const unplaced: UnplacedGroup[] = [];
  const notes: string[] = [];
  const out: RebarFooting[] = [];
  const where = new Map<string, { x: number; y: number }>();
  for (const p of o.reactions?.points ?? []) where.set(p.id, { x: sx(p.x), y: sy(p.y) });
  for (const l of o.reactions?.lines ?? []) where.set(l.id, { x: sx((l.x0 + l.x1) / 2), y: sy((l.y0 + l.y1) / 2) });
  for (const d of footings) {
    const s = d.shape;
    const linear = d.kind === 'strip' || d.kind === 'grade-beam';
    const x0 = sx(s.x0);
    const y0 = sy(s.y0);
    const dx = sx(s.x1) - x0;
    const dy = sy(s.y1) - y0;
    const len = linear ? Math.hypot(dx, dy) || s.length : 0;
    const frame: RebarFrame = linear ? { x: x0, y: y0, ux: dx / (len || 1), uy: dy / (len || 1), length: len } : { x: x0, y: y0, ux: 1, uy: 0, length: 0 };
    const rf: RebarFooting = {
      id: d.id,
      label: d.label,
      kind: d.kind,
      frame,
      bars: [],
      faces: [],
      section: { width: d.dims.width, thickness: d.dims.thickness, stemWidth: 0, stemHeight: 0, depth: d.dims.totalDepth },
      stirrupZones: [],
      laps: [],
      posts: [],
      pilasters: [],
      placed: [],
    };
    const c: Ctx = { d, o, frame, bars: [], notes, rf, all: footings, snap: { x: sx, y: sy } };
    const groups = classify(d, unplaced);
    if (d.kind === 'grade-beam' || d.kind === 'strip') linearFooting(c, groups, where, sx, sy);
    else if (d.kind === 'spread') padFooting(c, groups);
    else pierFooting(c, groups);
    anchorRods(c, where);
    rf.bars = c.bars;
    out.push(rf);
  }
  for (const u of unplaced) notes.push(`Not drawn: ${u.mark} (${u.role}) on ${u.footingId}: ${u.why}.`);
  return { footings: out, bars: out.flatMap((f) => f.bars), unplaced, notes };
}

/* ------------------------------------------------------------------ */
/* Continuous footing and strip                                        */
/* ------------------------------------------------------------------ */

function linearFooting(c: Ctx, groups: Group[], where: Map<string, { x: number; y: number }>, sx: (x: number) => number, sy: (y: number) => number): void {
  const { d, frame, rf } = c;
  const L = frame.length;
  const b = d.shape.width;
  const t = d.shape.depth;
  const stem = d.shape.stem;
  const sh = stem ? stem.height : 0;
  const bw = stem ? stem.width : b;
  const H = t + sh;
  rf.section = { width: b, thickness: t, stemWidth: bw, stemHeight: sh, depth: H };
  // The top of the footing or the stem is formed (under the stem wall or exposed above grade): 1.5 in.
  const cf = COVER_FORMED;
  const E = COVER_EARTH;

  // Posts: the points this footing carries, along its line.
  for (const id of d.carries) {
    const p = where.get(id);
    if (!p) continue;
    const u = (p.x - frame.x) * frame.ux + (p.y - frame.y) * frame.uy;
    const v = -(p.x - frame.x) * frame.uy + (p.y - frame.y) * frame.ux;
    if (u >= -1 && u <= L + 1 && Math.abs(v) <= b) rf.posts.push({ id, u });
  }
  rf.posts.sort((p, q) => p.u - q.u);
  // Pilasters: along the line (u0..u1) and across.
  const alongX = Math.abs(frame.ux) >= Math.abs(frame.uy);
  for (const q of d.shape.pilasters ?? []) {
    const u = (sx(q.x) - frame.x) * frame.ux + (sy(q.y) - frame.y) * frame.uy;
    const along = alongX ? q.sx : q.sy;
    const across = Math.min(alongX ? q.sy : q.sx, b);
    rf.pilasters.push({ u0: u - along / 2, u1: u + along / 2, across, height: q.height });
  }
  // The concrete (for the cover check): the slab, the stem, the pilasters.
  buildBeamFaces(rf, L, b, bw, sh, H);

  const stirrupG = groups.filter((g) => g.role === 'stirrup');
  const transG = groups.filter((g) => g.role === 'transverse');
  const dT = transG.length ? Math.max(...transG.map((g) => g.db)) : 0;
  const ds = stirrupG.length ? Math.max(...stirrupG.map((g) => g.db)) : 0;

  // Heights (bar centres). From the bottom: cover, transverse bars, stirrup leg, longitudinal bars; from the top: cover, stirrup leg, bars.
  const zsb = -H + E + dT + ds / 2;
  const zst = -(cf + ds / 2);
  const vhNarrow = bw / 2 - cf - ds / 2;

  // Longitudinal bars.
  const longVs: { bottom: number[]; top: number[] } = { bottom: [], top: [] };
  for (const g of groups) {
    if (g.role !== 'longBottom' && g.role !== 'longTop') continue;
    const dL = g.db;
    const nTop = g.role === 'longTop' ? g.g.count : g.both ? Math.floor(g.g.count / 2) : 0;
    const nBot = g.g.count - nTop;
    const inside = stirrupG.length > 0;
    const bottomZ = inside ? zsb + ds / 2 + dL / 2 : -H + E + dT + dL / 2;
    const topZ = inside ? zst - ds / 2 - dL / 2 : -(cf + dL / 2);
    const interior = vhNarrow - ds / 2 - dL / 2;
    const rangeOf = (n: number, wide: number): number => (n > 1 && inside && (2 * interior) / (n - 1) >= dL ? interior : wide);
    const vBot = evenly(nBot, -rangeOf(nBot, b / 2 - E - dL / 2), rangeOf(nBot, b / 2 - E - dL / 2));
    const sideTop = sh > 0 ? cf : E; // the sides of a strip (no stem) are against the earth
    const vTop = evenly(nTop, -rangeOf(nTop, bw / 2 - sideTop - dL / 2), rangeOf(nTop, bw / 2 - sideTop - dL / 2));
    longVs.bottom.push(...vBot);
    longVs.top.push(...vTop);
    const rows: { vs: number[]; z: number; dir: 1 | -1 }[] = [
      { vs: vBot, z: bottomZ, dir: 1 },
      { vs: vTop, z: topZ, dir: -1 },
    ];
    // Splices: the schedule's length of one bar, less the clear run, is the lap allowance (spliceAllowance in common.ts).
    const nominal = d.kind === 'strip' ? L + b - 2 * E : L - 2 * E;
    const splices = Math.max(0, Math.ceil(nominal / STOCK_LENGTH) - 1);
    // (A lap is never more than a quarter of the run, whatever the length says.)
    const lap = splices > 0 ? Math.min(Math.max(24 * dL, (g.g.lengthIn - nominal) / splices), (L - 2 * E) / (4 * (splices + 1))) : 0;
    const c0 = E + dL / 2;
    const run = Math.max(1, L - 2 * c0);
    const pieceLen = (run + splices * lap) / (splices + 1);
    let idx = 0;
    for (const row of rows) {
      for (const v of row.vs) {
        for (let p = 0; p <= splices; p++) {
          const u0 = c0 + p * (pieceLen - lap);
          const z = row.z + row.dir * (p % 2) * dL;
          push(c, { mark: g.g.mark, role: row.dir === 1 ? 'longBottom' : 'longTop', size: g.g.size, db: dL }, idx, p, [[u0, v, z], [u0 + pieceLen, v, z]]);
          if (idx === 0 && p > 0) rf.laps.push({ mark: g.g.mark, u0, u1: u0 + lap, z: row.z });
        }
        idx++;
      }
    }
    rf.placed.push({ mark: g.g.mark, role: g.role, count: g.g.count, spacing: 0, size: g.g.size });
  }
  // Strip corners: the bar on the side of a strip that meets another strip bends into it (an L-bar).
  if (d.kind === 'strip') cornerBars(c);

  // Stirrups.
  const stationsU: number[] = [];
  for (const g of stirrupG) {
    const n = g.g.count;
    const s = g.g.spacing;
    const c0 = cf + g.db;
    const lo = E + g.db / 2;
    const hi = L - lo;
    const zones = placeStirrups(c, g.g, n, s, lo, hi);
    const us = zones.flatMap((z) => z.us);
    const wide = (u: number): { across: number } | undefined => rf.pilasters.find((q) => u >= q.u0 + c0 && u <= q.u1 - c0);
    us.forEach((u, i) => {
      const q = wide(u);
      const vh = q ? Math.min(q.across / 2 - cf, b / 2 - E) - g.db / 2 : vhNarrow;
      push(c, { mark: g.g.mark, role: 'stirrup', size: g.g.size, db: g.db }, i, 0, [[u, -vh, zst], [u, vh, zst], [u, vh, zsb], [u, -vh, zsb]], true);
      stationsU.push(u);
    });
    for (const z of zones) rf.stirrupZones.push({ fromU: z.us[0]!, toU: z.us[z.us.length - 1]!, count: z.us.length, spacing: z.spacing, size: g.g.size, mark: g.g.mark });
    rf.placed.push({ mark: g.g.mark, role: 'stirrup', count: n, spacing: s, size: g.g.size });
  }

  // Transverse bars across the footing at the bottom.
  for (const g of transG) {
    const c0 = E + g.db / 2;
    const zt = -H + E + g.db / 2;
    const half = b / 2 - E - g.db / 2;
    runFit(g.g.count, g.g.spacing, c0, L - c0).forEach((u, i) => push(c, { mark: g.g.mark, role: 'transverse', size: g.g.size, db: g.db }, i, 0, [[u, -half, zt], [u, half, zt]]));
    rf.placed.push({ mark: g.g.mark, role: 'transverse', count: g.g.count, spacing: g.g.spacing, size: g.g.size });
  }

  // Dowels: vertical, standing in the free gap between the longitudinal bars, hooked at the bottom into the slab.
  for (const g of groups.filter((x) => x.role === 'dowel')) {
    const dD = g.db;
    const half = vhNarrow > 0 ? vhNarrow - ds / 2 - dD / 2 : bw / 2 - cf - dD / 2;
    const slots = freeSlots([...longVs.bottom, ...longVs.top], half);
    const zh = (stirrupG.length ? zsb + ds / 2 : -H + E + dT) + dD / 2;
    const tail = hookTail(g.g.size);
    const vertical = Math.max(6, g.g.lengthIn - tail);
    const c0 = E + tail + dD;
    runFit(g.g.count, g.g.spacing, c0, L - c0).forEach((u0, i) => {
      // Keep clear of a stirrup standing at the same place.
      let u = u0;
      const clear = (ds + dD) / 2 + 0.05;
      if (stationsU.some((su) => Math.abs(su - u) < clear)) {
        const dir = u0 + (g.g.spacing || 8) / 2 < L - c0 ? 1 : -1;
        u = u0 + dir * Math.max(clear, (stirrupG[0]?.g.spacing ?? 8) / 2);
      }
      const v = slots[i % Math.min(2, slots.length)] ?? 0;
      const sign = i % 2 === 0 ? 1 : -1;
      push(c, { mark: g.g.mark, role: 'dowel', size: g.g.size, db: dD }, i, 0, [[u + sign * tail, v, zh], [u, v, zh], [u, v, zh + vertical]]);
    });
    rf.placed.push({ mark: g.g.mark, role: 'dowel', count: g.g.count, spacing: g.g.spacing, size: g.g.size });
  }

  // Pilaster bars (only when the schedule has them).
  pilasterBars(c, groups.filter((g) => g.role === 'pilasterVertical' || g.role === 'pilasterTie'), H, cf);
}

/**
/** Stations of the stirrups by zone: the zones of the group; else the whole line when they fill it; else clusters on the posts. */
function placeStirrups(c: Ctx, g: BarGroup, n: number, s: number, lo: number, hi: number): { us: number[]; spacing: number }[] {
  const L = c.frame.length;
  const posts = c.rf.posts.map((p) => p.u);
  for (const q of c.rf.pilasters) posts.push((q.u0 + q.u1) / 2);
  const stations = posts.sort((a, b) => a - b).filter((u, i, a) => i === 0 || u - a[i - 1]! > 6);
  const given = (g.zones ?? []).map((z) => ({ fromIn: z.from, toIn: z.to, spacing: z.spacing }));
  if (given.length) {
    // Count in each zone as the design counts it (floor(length / spacing) + 1); the last zone takes what is left of the schedule's count.
    const counts = given.map((z) => Math.max(1, Math.floor((z.toIn - z.fromIn) / z.spacing + 1e-9) + 1));
    let diff = n - sum2(counts);
    const longest = counts.indexOf(Math.max(...counts));
    counts[longest] = Math.max(1, counts[longest]! + diff);
    diff = n - sum2(counts);
    if (diff !== 0) counts[counts.length - 1] = Math.max(1, counts[counts.length - 1]! + diff);
    return given.map((z, i) => ({ us: runFit(counts[i]!, z.spacing, Math.max(lo, z.fromIn), Math.min(hi, z.toIn)), spacing: z.spacing }));
  }
  const fills = (n - 1) * s >= L - 4 * Math.max(s, 1) || s <= 0;
  if (fills || stations.length === 0) {
    if (!fills && s > 0) c.notes.push(`${c.d.label}: stirrups ${g.mark} do not fill the line and no zone is given: placed centred on the line.`);
    return [{ us: runFit(n, s, lo, hi), spacing: s }];
  }
  c.notes.push(`${c.d.label}: stirrups ${g.mark} placed in equal clusters centred on the ${stations.length} post${stations.length === 1 ? '' : 's'} (the schedule gives no zones).`);
  const base = Math.floor(n / stations.length);
  const extra = n - base * stations.length;
  const zones: { us: number[]; spacing: number }[] = [];
  stations.forEach((p, i) => {
    const m = base + (i < extra ? 1 : 0);
    if (m <= 0) return;
    const span = (m - 1) * s;
    const start = Math.min(Math.max(p - span / 2, lo), Math.max(lo, hi - span));
    zones.push({ us: Array.from({ length: m }, (_, k) => start + k * s), spacing: s });
  });
  return zones;
}

function buildBeamFaces(rf: RebarFooting, L: number, b: number, bw: number, sh: number, H: number): void {
  const E = COVER_EARTH;
  const F = COVER_FORMED;
  const box = (lo: V3, hi: V3, cover: number): void => void rf.faces.push({ t: 'box', lo, hi, cover });
  const zb = -H;
  const zs = -sh;
  // Bottom, the two ends of the slab, the sides of the slab.
  box([0, -b / 2, zb], [L, b / 2, zb], E);
  box([0, -b / 2, zb], [0, b / 2, zs], E);
  box([L, -b / 2, zb], [L, b / 2, zs], E);
  for (const s of [-1, 1]) box([0, (s * b) / 2, zb], [L, (s * b) / 2, zs], E);
  if (sh <= 0) {
    box([0, -b / 2, 0], [L, b / 2, 0], F);
    return;
  }
  // The stem: sides, top and ends, split at the pilasters; the slab top beside it.
  const ps = [...rf.pilasters].sort((p, q) => p.u0 - q.u0);
  const free: [number, number][] = [];
  let at = 0;
  for (const p of ps) {
    if (p.u0 > at) free.push([at, p.u0]);
    at = Math.max(at, p.u1);
  }
  if (at < L) free.push([at, L]);
  for (const [a, e] of free) {
    for (const s of [-1, 1]) {
      box([a, (s * bw) / 2, zs], [e, (s * bw) / 2, 0], F);
      box([a, Math.min(s * bw / 2, s * b / 2), zs], [e, (s * b) / 2, zs], F);
    }
  }
  box([0, -bw / 2, 0], [L, bw / 2, 0], F);
  box([0, -bw / 2, zs], [0, bw / 2, 0], F);
  box([L, -bw / 2, zs], [L, bw / 2, 0], F);
  for (const p of ps) {
    const pw = p.across;
    for (const s of [-1, 1]) {
      box([p.u0, (s * pw) / 2, zs], [p.u1, (s * pw) / 2, 0], F);
      if (pw < b) box([p.u0, s * pw / 2, zs], [p.u1, (s * b) / 2, zs], F);
    }
    for (const u of [p.u0, p.u1]) {
      box([u, -pw / 2, zs], [u, -bw / 2, 0], F);
      box([u, bw / 2, zs], [u, pw / 2, 0], F);
    }
    box([p.u0, -pw / 2, 0], [p.u1, pw / 2, 0], F);
  }
}

/**
 * Strip corners: where another strip meets the end of this one at a right angle, the outer bar of each layer on the side facing it bends
 * 90 degrees into it (an L-bar, lapped beside the outer bar of the other strip). The bent part lies in the other strip's concrete.
 */
function cornerBars(c: Ctx): void {
  const { d, frame } = c;
  const b = d.shape.width;
  const nx = -frame.uy;
  const ny = frame.ux;
  const E = COVER_EARTH;
  const ends: [0 | 1, number][] = [[0, 0], [1, frame.length]];
  for (const [end, uEnd] of ends) {
    const ex = frame.x + frame.ux * uEnd;
    const ey = frame.y + frame.uy * uEnd;
    for (const o of c.all) {
      if (o === d || o.kind !== 'strip') continue;
      const ox0 = c.snap.x(o.shape.x0);
      const oy0 = c.snap.y(o.shape.y0);
      const ox1 = c.snap.x(o.shape.x1);
      const oy1 = c.snap.y(o.shape.y1);
      const near0 = Math.hypot(ox0 - ex, oy0 - ey);
      const near1 = Math.hypot(ox1 - ex, oy1 - ey);
      if (Math.min(near0, near1) > Math.max(b, o.shape.width)) continue;
      const [fx, fy] = near0 <= near1 ? [ox1 - ox0, oy1 - oy0] : [ox0 - ox1, oy0 - oy1];
      const fl = Math.hypot(fx, fy) || 1;
      const dir = { x: fx / fl, y: fy / fl };
      if (Math.abs(dir.x * frame.ux + dir.y * frame.uy) > 0.2) continue;
      const side = Math.sign(dir.x * nx + dir.y * ny);
      if (!side) continue;
      for (const row of ['longBottom', 'longTop'] as const) {
        const rows = c.bars.filter((x) => x.role === row && x.footingId === d.id);
        if (!rows.length) continue;
        const vOf = (x: RebarBar): number => x.local[0]![1];
        const extreme = Math.max(...rows.map((x) => side * vOf(x)));
        const idx = rows.find((x) => Math.abs(side * vOf(x) - extreme) < 1e-6)!.index;
        const pieces = rows.filter((x) => x.index === idx);
        const piece = end === 0 ? pieces.find((x) => x.piece === 0) : pieces.reduce((a, x) => (x.piece > a.piece ? x : a));
        if (!piece) continue;
        const dd = piece.diameter;
        const ub = Math.max(E + dd / 2, o.shape.width / 2 - E - 1.5 * dd);
        const tail = Math.max(6, Math.min(36, fl - E - dd));
        const v = vOf(piece);
        const z = piece.local[0]![2];
        const far = end === 0 ? piece.local[1]! : piece.local[0]!;
        const bend: V3[] = end === 0 ? [[ub, v + side * tail, z], [ub, v, z], far] : [far, [uEnd - ub, v, z], [uEnd - ub, v + side * tail, z]];
        piece.local = bend;
        piece.points = bend.map((p) => world(frame, p));
        piece.joint = o.id;
      }
    }
  }
}

/** Vertical and tie bars of the pilasters, when the schedule has groups for them. */
function pilasterBars(c: Ctx, groups: Group[], H: number, cf: number): void {
  const { rf } = c;
  if (!groups.length) return;
  // Only the pilasters taller than 3 times their least dimension are reinforced (the schedule counts bars for those); a plain one has none.
  const slender = rf.pilasters.filter((q) => q.height > 3 * Math.min(q.across, q.u1 - q.u0) + 1e-9);
  const P = slender.length ? slender : rf.pilasters;
  if (!P.length) {
    for (const g of groups) c.notes.push(`${c.d.label}: ${g.g.mark} is a pilaster group but the footing has no pilaster: not drawn.`);
    return;
  }
  const zTop = -(cf + 0.2);
  const zBot = -H + COVER_EARTH + 1;
  for (const g of groups) {
    const base = Math.floor(g.g.count / P.length);
    const extra = g.g.count - base * P.length;
    let idx = 0;
    P.forEach((q, pi) => {
      const k = base + (pi < extra ? 1 : 0);
      const uc = (q.u0 + q.u1) / 2;
      const a = (q.u1 - q.u0) / 2 - cf - g.db / 2 - 0.375;
      const w = q.across / 2 - cf - g.db / 2 - 0.375;
      const rect = (z: number): V3[] => [[uc - a, -w, z], [uc + a, -w, z], [uc + a, w, z], [uc - a, w, z]];
      if (g.role === 'pilasterVertical') {
        const per = 4 * (a + w);
        for (let j = 0; j < k; j++) {
          let s = (j * per) / Math.max(1, k);
          // Walk the perimeter: -v side, +u side, +v side, -u side.
          let p: [number, number];
          if (s < 2 * a) p = [uc - a + s, -w];
          else if ((s -= 2 * a) < 2 * w) p = [uc + a, -w + s];
          else if ((s -= 2 * w) < 2 * a) p = [uc + a - s, w];
          else p = [uc - a, w - (s - 2 * a)];
          push(c, { mark: g.g.mark, role: 'pilasterVertical', size: g.g.size, db: g.db }, idx++, 0, [[p[0], p[1], zTop], [p[0], p[1], zBot]]);
        }
      } else {
        const sp = g.g.spacing > 0 ? g.g.spacing : 6;
        for (let j = 0; j < k; j++) push(c, { mark: g.g.mark, role: 'pilasterTie', size: g.g.size, db: g.db }, idx++, 0, rect(zTop - j * sp), true);
      }
    });
    rf.placed.push({ mark: g.g.mark, role: g.role, count: g.g.count, spacing: g.g.spacing, size: g.g.size });
  }
}

/* ------------------------------------------------------------------ */
/* Spread footing                                                      */
/* ------------------------------------------------------------------ */

/** The two layers of a mat of count bars (half each way): x bars at y positions, y bars at x positions, both hooked up when asked. */
function matBars(c: Ctx, g: Group, size: { x: number; y: number }, zBottom: number, halfAt: (w: number, z: number) => number, hooked: boolean, maxUp: number): void {
  const nx = Math.ceil(g.g.count / 2);
  const ny = g.g.count - nx;
  const E = COVER_EARTH;
  const tail = Math.min(hookTail(g.g.size), maxUp);
  const idx = { i: 0 };
  const layer = (n: number, along: 'x' | 'y', z: number, half: number): void => {
    const pos = g.g.spacing > 0 && n > 1 && (n - 1) * g.g.spacing <= 2 * (half - g.db / 2) ? runFit(n, g.g.spacing, -(half - g.db / 2), half - g.db / 2) : evenly(n, -(half - g.db / 2), half - g.db / 2);
    for (const w of pos) {
      const h = halfAt(w, z);
      const pts: V3[] = along === 'x' ? [[-h, w, z], [h, w, z]] : [[w, -h, z], [w, h, z]];
      if (hooked && tail > 0) {
        const first = pts[0]!;
        const last = pts[1]!;
        pts.unshift([first[0], first[1], z + tail]);
        pts.push([last[0], last[1], z + tail]);
      }
      push(c, { mark: g.g.mark, role: 'padMat', size: g.g.size, db: g.db }, idx.i++, 0, pts);
    }
  };
  layer(nx, 'x', zBottom + E + g.db / 2, size.y / 2);
  layer(ny, 'y', zBottom + E + g.db * 1.5, size.x / 2);
}

function padFooting(c: Ctx, groups: Group[]): void {
  const { d, rf } = c;
  const s = d.shape;
  const E = COVER_EARTH;
  const hx = s.width / 2;
  const hy = s.length / 2;
  const h = s.depth;
  const box = (lo: V3, hi: V3, cover = E): void => void rf.faces.push({ t: 'box', lo, hi, cover });
  box([-hx, -hy, -h], [hx, hy, -h]);
  box([-hx, -hy, 0], [hx, hy, 0], COVER_FORMED);
  for (const sg of [-1, 1]) {
    box([sg * hx, -hy, -h], [sg * hx, hy, 0]);
    box([-hx, sg * hy, -h], [hx, sg * hy, 0]);
  }
  rf.section = { width: s.width, thickness: h, stemWidth: d.dims.stemWidth, stemHeight: d.dims.stemHeight, depth: h };
  for (const g of groups) {
    if (g.role !== 'padMat') continue;
    const hooked = /hook/.test(g.g.role.toLowerCase());
    // The bars run the length of the pad less the cover; the hooks go up the sides.
    matBars(c, g, { x: s.width - 2 * E, y: s.length - 2 * E }, -h, () => hx - E - g.db / 2, hooked, Math.max(0, h - 2 * E - 2 * g.db));
    rf.placed.push({ mark: g.g.mark, role: 'padMat', count: g.g.count, spacing: g.g.spacing, size: g.g.size });
  }
}

/* ------------------------------------------------------------------ */
/* Pier                                                                */
/* ------------------------------------------------------------------ */

function pierFooting(c: Ctx, groups: Group[]): void {
  const { d, rf } = c;
  const s = d.shape;
  const D = s.diameter ?? d.pier?.diameter ?? s.width;
  const R = D / 2;
  const height = s.height ?? d.dims.stemHeight;
  const base = s.base ?? { shape: 'none' as const, width: D, depth: 0 };
  const E = COVER_EARTH;
  const zt = -height;
  const zb = -height - (base.shape === 'none' ? 0 : base.depth);
  rf.section = { width: base.shape === 'none' ? D : base.width, thickness: base.shape === 'none' ? height : base.depth, stemWidth: D, stemHeight: height, depth: -zb };
  // The concrete: the shaft in its form (formed cover), the bottom and the base against the earth.
  rf.faces.push({ t: 'rev', a: [R, 0], b: [R, zt], cover: COVER_TUBE }, { t: 'rev', a: [0, 0], b: [R, 0], cover: COVER_TUBE });
  if (base.shape === 'none') rf.faces.push({ t: 'rev', a: [0, zt], b: [R, zt], cover: E });
  else if (base.shape === 'bell') rf.faces.push({ t: 'rev', a: [0, zb], b: [base.width / 2, zb], cover: E }, { t: 'rev', a: [base.width / 2, zb], b: [R, zt], cover: E });
  else {
    const hw = base.width / 2;
    rf.faces.push({ t: 'box', lo: [-hw, -hw, zb], hi: [hw, hw, zb], cover: E }, { t: 'sqring', half: hw, rIn: R, z: zt, cover: COVER_FORMED });
    for (const sg of [-1, 1]) {
      rf.faces.push({ t: 'box', lo: [sg * hw, -hw, zb], hi: [sg * hw, hw, zt], cover: E }, { t: 'box', lo: [-hw, sg * hw, zb], hi: [hw, sg * hw, zt], cover: E });
    }
  }
  const tieG = groups.find((g) => g.role === 'pierTie');
  const dTie = tieG ? tieG.db : 0.375;
  // The mat of the base (pad or bell).
  let matTop = zb;
  // A bell is a frustum from the base width at the bottom to the shaft at the top of the base: its radius at a height, and the slope of its side.
  const rBellAt = (z: number): number => base.width / 2 + ((R - base.width / 2) * (z - zb)) / Math.max(1e-6, zt - zb);
  const bellSlope = base.shape === 'bell' ? Math.atan2(R - base.width / 2, Math.max(1e-6, zt - zb)) : 0;
  for (const g of groups) {
    if (g.role !== 'padMat') continue;
    if (base.shape === 'none') {
      c.notes.push(`${d.label}: a footing mat ${g.g.mark} on a straight pier: not drawn.`);
      rf.placed.push({ mark: g.g.mark, role: 'padMat', count: 0, spacing: 0, size: g.g.size });
      continue;
    }
    const hooked = /hook/.test(g.g.role.toLowerCase()) && base.shape === 'square';
    const hw = base.width / 2;
    const zl = zb + E + g.db / 2;
    const halfAt = (w: number, z: number): number => {
      if (base.shape === 'square') return hw - E - g.db / 2;
      const r = rBellAt(z) - (E + g.db / 2) / Math.cos(bellSlope);
      return Math.sqrt(Math.max(0.25, r * r - w * w));
    };
    matBars(c, g, { x: base.width, y: base.width }, zb, halfAt, hooked, Math.max(0, base.depth - 2 * E - 2 * g.db));
    matTop = zl + g.db * 1.5;
    rf.placed.push({ mark: g.g.mark, role: 'padMat', count: g.g.count, spacing: g.g.spacing, size: g.g.size });
  }
  // Verticals on a circle inside the ties, hooked into the base.
  const vG = groups.find((g) => g.role === 'pierVertical');
  if (vG) {
    const rv = R - COVER_TUBE - dTie - vG.db / 2;
    const footed = base.shape !== 'none';
    const zTop = -(COVER_TUBE + vG.db / 2);
    const zHook = footed ? Math.max(zb + E + vG.db / 2, matTop + vG.db / 2) : zb + E + vG.db / 2;
    const tail = footed ? hookTail(vG.g.size) : 0;
    // The hook goes outward, along the radius, as far as the base allows.
    const room = !footed ? 0 : base.shape === 'bell' ? rBellAt(zHook) - (E + vG.db / 2) / Math.cos(bellSlope) - rv : base.width / 2 - E - vG.db / 2 - rv;
    const t2 = Math.max(0, Math.min(tail, room));
    for (let i = 0; i < vG.g.count; i++) {
      const a = (2 * Math.PI * i) / vG.g.count - Math.PI / 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const pts: V3[] = [[rv * ca, rv * sa, zTop], [rv * ca, rv * sa, zHook]];
      if (t2 > 0) pts.push([(rv + t2) * ca, (rv + t2) * sa, zHook]);
      push(c, { mark: vG.g.mark, role: 'pierVertical', size: vG.g.size, db: vG.db }, i, 0, pts);
    }
    rf.placed.push({ mark: vG.g.mark, role: 'pierVertical', count: vG.g.count, spacing: 0, size: vG.g.size });
  }
  // Circular ties, closer over the top zone.
  if (tieG) {
    const rt = R - COVER_TUBE - tieG.db / 2;
    const info = d.pier?.ties;
    const spTop = info?.spacingTop ?? tieG.g.spacing;
    const spBelow = info?.spacingBelow ?? tieG.g.spacing;
    const zone = info?.zone ?? 0;
    const zFirst = -(COVER_TUBE + tieG.db / 2);
    // The last tie stands the earth cover above the bottom of a straight pier, or above the top of its base.
    const zEnd = base.shape === 'none' ? zb + E + tieG.db / 2 : zt + E + tieG.db / 2;
    const nTop = spTop > 0 ? Math.floor(zone / spTop) + 1 : 1;
    const zs = Array.from({ length: tieG.g.count }, (_, i) => zFirst - (i < nTop ? i * spTop : zone + (i - nTop + 1) * spBelow));
    // Ties that would fall below that height are spread between the last one above it and that height.
    const k = zs.findIndex((z) => z < zEnd);
    if (k >= 0) {
      const zPrev = k > 0 ? zs[k - 1]! : zFirst;
      const m = tieG.g.count - k;
      for (let j = k; j < tieG.g.count; j++) zs[j] = k > 0 ? zPrev + ((zEnd - zPrev) * (j - k + 1)) / m : zFirst + ((zEnd - zFirst) * j) / Math.max(1, tieG.g.count - 1);
    }
    zs.forEach((z, i) => push(c, { mark: tieG.g.mark, role: 'pierTie', size: tieG.g.size, db: tieG.db }, i, 0, circle(rt, z), true));
    rf.placed.push({ mark: tieG.g.mark, role: 'pierTie', count: tieG.g.count, spacing: tieG.g.spacing, size: tieG.g.size });
  }
}

/* ------------------------------------------------------------------ */
/* Anchor rods                                                         */
/* ------------------------------------------------------------------ */

const ANCHOR_KINDS = new Set<FoundationConnector['kind']>(['anchor-bolt', 'holddown', 'post-base', 'base-plate']);

function anchorRods(c: Ctx, where: Map<string, { x: number; y: number }>): void {
  const { d, frame } = c;
  const list = (c.o.connectors ?? []).filter((x) => ANCHOR_KINDS.has(x.kind) && d.carries.includes(x.at));
  let k = 0;
  for (const cn of list) {
    const at = where.get(cn.at);
    if (!at) continue;
    const dxp = at.x - frame.x;
    const dyp = at.y - frame.y;
    let u = dxp * frame.ux + dyp * frame.uy;
    let v = -dxp * frame.uy + dyp * frame.ux;
    if (d.kind === 'spread' || d.kind === 'pier') {
      u = dxp;
      v = dyp;
    }
    if (d.kind === 'grade-beam' || d.kind === 'strip') {
      if (u < -1 || u > frame.length + 1 || Math.abs(v) > d.shape.width) continue;
    }
    const n = cn.kind === 'base-plate' ? Number(/(\d+)\s+F1554/i.exec(cn.label)?.[1] ?? (cn.rodRadius && cn.rodRadius > 0 ? 4 : 1)) : 1;
    const rd = cn.rodDiameter ?? Number(/([\d.]+)\s*in\s*F1554/i.exec(cn.label)?.[1] ?? NaN);
    const diameter = Number.isFinite(rd) && rd > 0 ? rd : (() => {
      const m = /(\d+)\/(\d+)\s*in\s*rods?/i.exec(cn.label);
      return m ? Number(m[1]) / Number(m[2]) : 0.625;
    })();
    const r = cn.rodRadius ?? 0;
    const offs: [number, number][] = n >= 4 && r > 0 ? [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => [(a! * r) / Math.SQRT2, (b! * r) / Math.SQRT2]) : n >= 2 && r > 0 ? Array.from({ length: n }, (_, i): [number, number] => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]) : [[0, 0]];
    // A single rod on a stem: beside the bars, in the free gap.
    if (offs.length === 1 && (d.kind === 'grade-beam' || d.kind === 'strip')) {
      const vs = c.bars.filter((b) => b.role === 'longTop' || b.role === 'longBottom').map((b) => b.local[0]![1]);
      const half = Math.max(0.5, (d.shape.stem?.width ?? d.shape.width) / 2 - COVER_FORMED - 0.375 - diameter / 2);
      const slot = freeSlots(vs, half)[0] ?? 0;
      v = slot;
    }
    const topAt = cn.kind === 'base-plate' ? (cn.plateThickness ?? 0.75) + 0.875 * diameter + 0.25 : 0;
    const bottom = -Math.min(cn.embedment, d.dims.totalDepth - COVER_EARTH - 0.5);
    const mk = `AR${++k}`;
    offs.forEach(([ou, ov], i) => {
      const lu = u + ou;
      const lv = v + ov;
      const g = { mark: mk, role: 'anchor' as const, size: 0, db: diameter };
      push(c, g, i, 0, [[lu, lv, bottom], [lu, lv, topAt]]);
      // The head at the embedded end, and a nut above a base plate.
      push(c, g, i, 1, [[lu, lv, bottom], [lu, lv, bottom + 0.5 * diameter]], false, 1.7 * diameter);
      if (cn.kind === 'base-plate') push(c, g, i, 2, [[lu, lv, (cn.plateThickness ?? 0.75)], [lu, lv, (cn.plateThickness ?? 0.75) + 0.875 * diameter]], false, 1.7 * diameter);
    });
  }
}

/* ------------------------------------------------------------------ */
/* Cover check                                                         */
/* ------------------------------------------------------------------ */

function boxDist(p: V3, lo: V3, hi: V3): number {
  const ax = (i: 0 | 1 | 2): number => Math.max(Math.min(lo[i], hi[i]) - p[i], 0, p[i] - Math.max(lo[i], hi[i]));
  return Math.hypot(ax(0), ax(1), ax(2));
}

function segDist(px: number, pz: number, a: [number, number], b: [number, number]): number {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const l2 = vx * vx + vz * vz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * vx + (pz - a[1]) * vz) / l2)) : 0;
  return Math.hypot(px - (a[0] + t * vx), pz - (a[1] + t * vz));
}

/**
 * Margin of a point on a bar centre line of diameter `d` to the cover the nearest face needs, in: distance to the face less the bar radius
 * less the cover. Not negative when the bar has its cover. Looks at the faces of the concrete only (the boundary), so a bar in the middle has a large margin.
 */
export function coverMargin(f: RebarFooting, p: V3, d: number): number {
  let m = Infinity;
  for (const face of f.faces) {
    let dist: number;
    if (face.t === 'box') dist = boxDist(p, face.lo, face.hi);
    else if (face.t === 'rev') dist = segDist(Math.hypot(p[0], p[1]), p[2], face.a, face.b);
    else {
      const rho = Math.hypot(p[0], p[1]);
      const dz = Math.abs(p[2] - face.z);
      dist = rho <= face.rIn ? Math.hypot(face.rIn - rho, dz) : Math.hypot(Math.max(Math.abs(p[0]) - face.half, 0), Math.max(Math.abs(p[1]) - face.half, 0), dz);
    }
    m = Math.min(m, dist - d / 2 - face.cover);
  }
  return m;
}
