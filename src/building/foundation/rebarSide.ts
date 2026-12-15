/**
 * Side view of a continuous footing (or strip) along its length, built from the rebar layout (rebarLayout.ts), so it can never disagree with the
 * 3D view: the concrete outline (slab, stem, pilasters), the longitudinal bars as lines with their lap splices, every stirrup as a vertical line
 * at its drawn position, only over the zones the layout places them, the dowels with their hooks, the posts and the anchor rods, and the
 * dimensions (zone length, spacing, laps). A long footing is drawn as its two ends (the first full post bay in each) with break lines between.
 *
 * Pure geometry in drawing units (inches, x along the footing with the breaks closed up, z up, z = 0 the top of the concrete); the Foundation tab
 * (sketch.ts, SVG) and the report (foundationDrawing.ts, DrawCommands) turn it into pixels and strokes.
 */
import { trimNumber } from '@/units';
import type { RebarBar, RebarFooting, V3 } from './rebarLayout';

export type SideStyle = 'concrete' | 'bar' | 'lap' | 'stirrup' | 'dowel' | 'anchor' | 'post' | 'dim' | 'break' | 'pilaster';

export interface SideLine {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  style: SideStyle;
  mark?: string;
}

export interface SideText {
  x: number;
  z: number;
  text: string;
  align: 'left' | 'center' | 'right';
  style: 'title' | 'label' | 'dim';
}

export interface SideDot {
  x: number;
  z: number;
  r: number;
  mark: string;
}

export interface SideView {
  lines: SideLine[];
  texts: SideText[];
  /** Concrete rectangles (the slab and the stem of each window), for a fill. */
  fills: { x0: number; z0: number; x1: number; z1: number; stem: boolean }[];
  dots: SideDot[];
  /** The stretches of the footing drawn (u0..u1 along the line) and the x where each starts. */
  windows: { u0: number; u1: number; x0: number }[];
  /** x of every stirrup drawn, with its u. */
  stirrups: { u: number; x: number }[];
  /** The first full bay between two posts, when there is one: its limits and the stirrups drawn inside it. */
  bay: { u0: number; u1: number; stirrups: number } | null;
  bounds: { x0: number; x1: number; z0: number; z1: number };
}

/** 4 ft 0 in. */
export function ftIn(inches: number): string {
  const ft = Math.floor(inches / 12 + 1e-9);
  const inch = Math.round((inches - ft * 12) * 10) / 10;
  return ft > 0 ? `${ft} ft ${trimNumber(inch, 1)} in` : `${trimNumber(inch, 1)} in`;
}

const FULL_BELOW = 360;
const GAP = 24;

/** Windows of the footing to draw: the whole line when it is short, else the first and last post bays with the ends. */
function windowsOf(f: RebarFooting): { u0: number; u1: number }[] {
  const L = f.frame.length;
  if (L <= FULL_BELOW) return [{ u0: 0, u1: L }];
  const us = f.posts.map((p) => p.u);
  const first = Math.min(L, (us[1] ?? us[0] ?? 108) + 36);
  const last = Math.max(0, (us[us.length - 2] ?? us[us.length - 1] ?? L - 108) - 36);
  if (first >= last - 60) return [{ u0: 0, u1: L }];
  const out = [
    { u0: 0, u1: first },
    { u0: last, u1: L },
  ];
  // A lap splice in the part left out gets a window of its own, so the lap and its length are shown.
  const lap = f.laps.find((l) => l.u0 > first && l.u1 < last);
  if (lap) {
    const w = { u0: Math.max(first + 36, lap.u0 - 36), u1: Math.min(last - 36, lap.u1 + 36) };
    if (w.u1 > w.u0) out.splice(1, 0, w);
  }
  return out;
}

const zRange = (b: RebarBar): [number, number] => {
  const zs = b.local.map((p) => p[2]);
  return [Math.min(...zs), Math.max(...zs)];
};

/** The side view of a grade beam or strip footing; null for any other kind. */
export function sideView(f: RebarFooting): SideView | null {
  if (f.kind !== 'grade-beam' && f.kind !== 'strip') return null;
  const L = f.frame.length;
  const { thickness: t, stemHeight: sh, depth: H } = f.section;
  const wins = windowsOf(f);
  const win: SideView['windows'] = [];
  let off = 0;
  for (const w of wins) {
    win.push({ u0: w.u0, u1: w.u1, x0: off });
    off += w.u1 - w.u0 + GAP;
  }
  const total = off - GAP;
  const size = Math.max(3.5, total / 75);
  const lines: SideLine[] = [];
  const texts: SideText[] = [];
  const dots: SideDot[] = [];
  const fills: SideView['fills'] = [];
  const stirrups: SideView['stirrups'] = [];
  const line = (x0: number, z0: number, x1: number, z1: number, style: SideStyle, mark?: string): void => void lines.push({ x0, z0, x1, z1, style, ...(mark ? { mark } : {}) });
  const xOf = (u: number): number | null => {
    for (const w of win) if (u >= w.u0 - 1e-6 && u <= w.u1 + 1e-6) return w.x0 + (u - w.u0);
    return null;
  };
  /** The part of [u0, u1] inside a window, as x ranges. */
  const clip = (u0: number, u1: number): [number, number][] => {
    const out: [number, number][] = [];
    for (const w of win) {
      const a = Math.max(u0, w.u0);
      const e = Math.min(u1, w.u1);
      if (e > a - 1e-9 && (e > a || (u0 === u1 && a >= w.u0 && a <= w.u1))) out.push([w.x0 + (a - w.u0), w.x0 + (e - w.u0)]);
    }
    return out;
  };

  // Concrete outline per window: the slab, the stem, a zigzag where the line is cut.
  win.forEach((w, i) => {
    const xa = w.x0;
    const xb = w.x0 + (w.u1 - w.u0);
    const cutL = w.u0 > 0;
    const cutR = w.u1 < L;
    fills.push({ x0: xa, z0: -H, x1: xb, z1: -sh, stem: false });
    if (sh > 0) fills.push({ x0: xa, z0: -sh, x1: xb, z1: 0, stem: true });
    line(xa, -H, xb, -H, 'concrete');
    line(xa, -sh, xb, -sh, 'concrete');
    if (sh > 0) line(xa, 0, xb, 0, 'concrete');
    const side = (x: number, cut: boolean): void => {
      if (!cut) {
        line(x, -H, x, sh > 0 ? 0 : -H + t, 'concrete');
        return;
      }
      // Break line: a zigzag across the whole depth.
      const top = sh > 0 ? 0 : -H + t;
      const n = 6;
      let px = x;
      let pz = -H;
      for (let k = 1; k <= n; k++) {
        const z = -H + ((top + H) * k) / n;
        const nx = x + (k % 2 === 0 ? -1 : 1) * size * 0.5 * (k < n ? 1 : 0);
        line(px, pz, nx, z, 'break');
        px = nx;
        pz = z;
      }
    };
    side(xa, cutL);
    side(xb, cutR);
    if (i > 0) texts.push({ x: xa - GAP / 2, z: -H / 2, text: 'break', align: 'center', style: 'dim' });
  });
  for (const q of f.pilasters) {
    const a = xOf(Math.max(0, q.u0));
    const e = xOf(Math.min(L, q.u1));
    if (a === null || e === null || e <= a) continue;
    line(a, -sh, e, -sh, 'pilaster');
    line(a, -sh, a, 0, 'pilaster');
    line(e, -sh, e, 0, 'pilaster');
    texts.push({ x: (a + e) / 2, z: -sh / 2, text: `pilaster ${trimNumber(q.across, 1)} in`, align: 'center', style: 'dim' });
  }

  // Longitudinal bars: one line per distinct height and run, the laps drawn as the overlap of two lines.
  const seen = new Set<string>();
  for (const b2 of f.bars) {
    if (b2.role !== 'longBottom' && b2.role !== 'longTop') continue;
    const [z] = zRange(b2);
    const u0 = Math.min(b2.local[0]![0], b2.local[b2.local.length - 1]![0]);
    const u1 = Math.max(b2.local[0]![0], b2.local[b2.local.length - 1]![0]);
    const key = `${b2.mark}:${b2.piece}:${z.toFixed(3)}:${u0.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [xa, xb] of clip(u0, u1)) line(xa, z, xb, z, b2.piece % 2 === 1 ? 'lap' : 'bar', b2.mark);
  }
  for (const lap of f.laps) {
    for (const [xa, xb] of clip(lap.u0, lap.u1)) {
      const zz = lap.z + (lap.z < -H / 2 ? -3.5 : 3.5) * 1;
      line(xa, zz, xb, zz, 'dim');
      line(xa, zz - 1, xa, zz + 1, 'dim');
      line(xb, zz - 1, xb, zz + 1, 'dim');
      texts.push({ x: (xa + xb) / 2, z: zz + (lap.z < -H / 2 ? -size * 1.1 : size * 0.4), text: `lap ${trimNumber(lap.u1 - lap.u0, 0)} in`, align: 'center', style: 'dim' });
    }
  }

  // Stirrups: one vertical line each; and the transverse bars as dots, the dowels with their hooks, the anchor rods.
  for (const b2 of f.bars) {
    if (b2.role === 'stirrup') {
      const u = b2.local[0]![0];
      const x = xOf(u);
      if (x === null) continue;
      const [z0, z1] = zRange(b2);
      line(x, z0, x, z1, 'stirrup', b2.mark);
      stirrups.push({ u, x });
    } else if (b2.role === 'transverse') {
      const x = xOf(b2.local[0]![0]);
      if (x !== null) dots.push({ x, z: b2.local[0]![2], r: b2.diameter / 2, mark: b2.mark });
    } else if (b2.role === 'dowel') {
      const pts = b2.local;
      const x = xOf(pts[1]![0]);
      const xh = xOf(pts[0]![0]);
      if (x === null || xh === null) continue;
      line(xh, pts[0]![2], x, pts[0]![2], 'dowel', b2.mark);
      line(x, pts[1]![2], x, pts[2]![2], 'dowel', b2.mark);
    } else if (b2.role === 'anchor' && b2.piece === 0) {
      const x = xOf(b2.local[0]![0]);
      if (x === null) continue;
      line(x, b2.local[0]![2], x, b2.local[1]![2], 'anchor', b2.mark);
      line(x - b2.diameter, b2.local[0]![2], x + b2.diameter, b2.local[0]![2], 'anchor', b2.mark);
    }
  }
  stirrups.sort((p, q) => p.u - q.u);
  for (const p of f.posts) {
    const x = xOf(p.u);
    if (x === null) continue;
    line(x, 0, x, size * 2.4, 'post');
    texts.push({ x, z: size * 2.9, text: 'post', align: 'center', style: 'dim' });
  }

  // Dimensions.
  const zDim = -H - size * 2.4;
  const used: string[] = [];
  for (const z of f.stirrupZones) {
    for (const w of win) {
      const a = Math.max(z.fromU, w.u0);
      const e = Math.min(z.toU, w.u1);
      if (e < a) continue;
      const xa = w.x0 + (a - w.u0);
      const xe = w.x0 + (e - w.u0);
      line(xa, zDim, xe, zDim, 'dim');
      line(xa, zDim - 1.5, xa, zDim + 1.5, 'dim');
      line(xe, zDim - 1.5, xe, zDim + 1.5, 'dim');
      const full = z.toU - z.fromU >= L - 4 * z.spacing - 12;
      const nearPost = f.posts.find((p) => Math.abs((z.fromU + z.toU) / 2 - p.u) < Math.max(z.spacing, 6));
      const label = full
        ? `#${z.size} at ${trimNumber(z.spacing, 1)} in over the length (${z.count})`
        : nearPost
          ? `#${z.size} at ${trimNumber(z.spacing, 1)} in, ${ftIn((z.toU - z.fromU) / 2)} each side of post (${z.count})`
          : `#${z.size} at ${trimNumber(z.spacing, 1)} in over ${ftIn(z.toU - z.fromU)} (${z.count})`;
      if (!used.includes(label + w.x0)) {
        texts.push({ x: (xa + xe) / 2, z: zDim - size * 1.2, text: label, align: 'center', style: 'dim' });
        used.push(label + w.x0);
      }
    }
  }
  // Callouts of the bar groups on the left.
  let zc = size * 5.5;
  const left = win[0]!.x0;
  for (const p of f.placed) {
    if (p.role === 'stirrup' || p.role === 'transverse') continue;
    const what = p.role === 'longBottom' ? 'bottom' : p.role === 'longTop' ? 'top' : p.role === 'dowel' ? `dowels at ${trimNumber(p.spacing, 1)} in, 90 degree hook` : p.role;
    texts.push({ x: left, z: zc, text: `${p.mark}: ${p.count} #${p.size} ${what}`, align: 'left', style: 'label' });
    zc += size * 1.4;
  }
  const tr = f.placed.find((p) => p.role === 'transverse');
  if (tr) texts.push({ x: left, z: zc, text: `${tr.mark}: #${tr.size} across at ${trimNumber(tr.spacing, 1)} in (dots)`, align: 'left', style: 'label' });

  // The first full bay between two posts: the stirrups drawn inside it.
  let bay: SideView['bay'] = null;
  for (let i = 0; i + 1 < f.posts.length && !bay; i++) {
    const a = f.posts[i]!.u;
    const e = f.posts[i + 1]!.u;
    if (win.some((w) => a >= w.u0 && e <= w.u1)) bay = { u0: a, u1: e, stirrups: stirrups.filter((s) => s.u > a && s.u < e).length };
  }
  return { lines, texts, fills, dots, windows: win, stirrups, bay, bounds: { x0: -size * 2, x1: total + size * 2, z0: zDim - size * 3, z1: zc + size * 2 } };
}

/** Number of stirrups of the layout between two stations along the line (a test and the report's schedule check). */
export function stirrupsBetween(f: RebarFooting, u0: number, u1: number): number {
  return f.bars.filter((b) => b.role === 'stirrup' && b.local[0]![0] > u0 && b.local[0]![0] < u1).length;
}

export type { V3 };
