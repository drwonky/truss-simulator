/**
 * Hand-drawn pencil strokes. Each logical line becomes 2-3 overlapping passes; every pass is a
 * resampled polyline displaced sideways by low-frequency noise (a slow wavy line, not jitter),
 * extended a little past both ends, and emitted in chunks so the pencil width can taper and vary.
 */
import type { DrawCommand, Pt, SketchStyle } from '@/viz/types';
import { smoothNoise1D, type Rng } from './rng';

export type StrokeCommand = Extract<DrawCommand, { kind: 'stroke' }>;

export interface StrokeOptions {
  /** Pencil width of the main pass, world units. Default 0.6. */
  width?: number;
  color?: string;
  /** Alpha of the main pass; extra passes are fainter. Default 0.9. */
  alpha?: number;
  layer?: number;
  /** Override style.overshoot at the start / end of the line. */
  overshootStart?: number;
  overshootEnd?: number;
  /** Override style.wobble. */
  wobble?: number;
  /** Override style.passes (1..3). */
  passes?: number;
  /** Resampling step, world units. Default 4. */
  step?: number;
}

/** Relative alpha and width of each pass: the first is the "main" line, the rest are lighter. */
const PASS_ALPHA = [1, 0.5, 0.35];
const PASS_WIDTH = [1, 0.62, 0.45];
/** Wavelength range of the main wobble, world units. */
const WAVE_MIN = 45;
const WAVE_MAX = 90;
/** Largest displacement as a fraction of the wobble amplitude (noise octaves sum to at most this). */
export const WOBBLE_BOUND = 1.5;
const CHUNK = 26;

interface Sampled {
  pts: Pt[];
  s: number[];
}

/** Resample along the polyline every `step` units, keeping the original vertices (so corners stay sharp). */
function resample(points: Pt[], step: number): Sampled {
  const pts: Pt[] = [points[0]!];
  const s: number[] = [0];
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-9) continue;
    const n = Math.max(1, Math.round(len / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      s.push(acc + len * t);
    }
    acc += len;
  }
  return { pts, s };
}

/** Extend the first / last segment by the given lengths (continuing in their own direction). */
function extend(points: Pt[], startBy: number, endBy: number): Pt[] {
  const out = points.slice();
  const n = out.length;
  if (n < 2) return out;
  const grow = (from: Pt, toward: Pt, by: number): Pt | null => {
    const dx = from.x - toward.x;
    const dy = from.y - toward.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9 || by <= 0) return null;
    return { x: from.x + (dx / len) * by, y: from.y + (dy / len) * by };
  };
  // find a distinct neighbour so zero-length end segments do not break the direction
  let j = 1;
  while (j < n - 1 && Math.hypot(out[j]!.x - out[0]!.x, out[j]!.y - out[0]!.y) < 1e-9) j++;
  const head = grow(out[0]!, out[j]!, startBy);
  let k = n - 2;
  while (k > 0 && Math.hypot(out[k]!.x - out[n - 1]!.x, out[k]!.y - out[n - 1]!.y) < 1e-9) k--;
  const tail = grow(out[n - 1]!, out[k]!, endBy);
  if (head) out.unshift(head);
  if (tail) out.push(tail);
  return out;
}

function smoothstep(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

interface PassParams {
  style: SketchStyle;
  rng: Rng;
  pass: number;
  width: number;
  alpha: number;
  color: string;
  layer: number;
  wobble: number;
  step: number;
  overshootStart: number;
  overshootEnd: number;
}

/** One pencil pass along `base` (already extended if wanted): returns its stroke chunks. */
function strokePass(base: Pt[], p: PassParams): StrokeCommand[] {
  const { pts, s } = resample(base, p.step);
  const n = pts.length;
  if (n < 2) return [];
  const total = s[n - 1]!;
  if (total < 1e-6) return [];

  const seedA = p.rng.u32();
  const seedB = p.rng.u32();
  const seedW = p.rng.u32();
  const wave = p.rng.range(WAVE_MIN, WAVE_MAX);
  const phase = p.rng.range(0, 500);
  const amp = p.wobble * Math.min(1, Math.max(0.2, total / 45));
  // retraced passes sit a little to one side of the first, like a second try at the same line
  const lateral = p.pass === 0 ? 0 : p.rng.range(-0.4, 0.4) * amp;

  const out: Pt[] = new Array<Pt>(n);
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)]!;
    const b = pts[Math.min(n - 1, i + 1)]!;
    let tx = b.x - a.x;
    let ty = b.y - a.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const x = s[i]! / wave + phase;
    const off = lateral + amp * (0.8 * smoothNoise1D(seedA, x) + 0.3 * smoothNoise1D(seedB, x * 3.1));
    out[i] = { x: pts[i]!.x - ty * off, y: pts[i]!.y + tx * off };
  }

  // chunk boundaries: finer at the tapering ends, ~CHUNK long in between
  const taperLen = Math.min(10, total * 0.18);
  const cuts: number[] = [0];
  if (total > 4 * taperLen) {
    cuts.push(taperLen * 0.5, taperLen);
    const chunk = Math.max(CHUNK, total / 30); // very long lines stay cheap
    for (let c = taperLen + chunk; c < total - taperLen - chunk * 0.4; c += chunk) cuts.push(c);
    cuts.push(total - taperLen, total - taperLen * 0.5);
  } else {
    cuts.push(total / 3, (2 * total) / 3);
  }
  cuts.push(total);
  const idx: number[] = [0];
  let ci = 1;
  for (let i = 1; i < n && ci < cuts.length; i++) {
    while (ci < cuts.length && s[i]! >= cuts[ci]! - 1e-9) {
      if (idx[idx.length - 1] !== i) idx.push(i);
      ci++;
    }
  }
  if (idx[idx.length - 1] !== n - 1) idx.push(n - 1);

  const cmds: StrokeCommand[] = [];
  for (let c = 0; c + 1 < idx.length; c++) {
    const lo = idx[c]!;
    const hi = idx[c + 1]!;
    const mid = (s[lo]! + s[hi]!) / 2;
    const pressure = 0.82 + 0.36 * (smoothNoise1D(seedW, mid / 55 + phase) * 0.5 + 0.5);
    const head = p.overshootStart > 0 ? 0.5 + 0.5 * smoothstep(mid / taperLen) : 1;
    const tail = p.overshootEnd > 0 ? 0.35 + 0.65 * smoothstep((total - mid) / taperLen) : 1;
    // the free end of a pencil stroke lifts off (thin); ends without overshoot are not tapered
    const taper = Math.min(head, tail);
    cmds.push({
      kind: 'stroke',
      points: out.slice(lo, hi + 1),
      width: Math.max(0.02, p.width * pressure * taper),
      color: p.color,
      alpha: p.alpha,
      layer: p.layer,
    });
  }
  return cmds;
}

function passCount(style: SketchStyle, o: StrokeOptions): number {
  return Math.max(1, Math.min(3, Math.round(o.passes ?? style.passes)));
}

function baseParams(style: SketchStyle, rng: Rng, o: StrokeOptions, pass: number): PassParams {
  return {
    style,
    rng,
    pass,
    width: (o.width ?? 0.6) * PASS_WIDTH[pass]!,
    alpha: (o.alpha ?? 0.9) * PASS_ALPHA[pass]!,
    color: o.color ?? style.ink,
    layer: o.layer ?? 0,
    wobble: o.wobble ?? style.wobble,
    step: Math.max(0.5, o.step ?? 4),
    overshootStart: 0,
    overshootEnd: 0,
  };
}

/**
 * A hand-drawn polyline. Straight runs become slow wavy lines; corners stay corners. Passes beyond
 * the first are fainter, thinner and wobble independently.
 */
export function sketchyPolyline(
  points: Pt[],
  style: SketchStyle,
  rng: Rng,
  options: StrokeOptions = {},
): StrokeCommand[] {
  if (points.length < 2) return [];
  const out: StrokeCommand[] = [];
  const passes = passCount(style, options);
  const os = options.overshootStart ?? style.overshoot;
  const oe = options.overshootEnd ?? style.overshoot;
  for (let k = 0; k < passes; k++) {
    // each pass overshoots by a slightly different amount, like retracing a line
    const a = os * rng.range(0.55, 1.25);
    const b = oe * rng.range(0.55, 1.25);
    const p = baseParams(style, rng, options, k);
    p.overshootStart = a;
    p.overshootEnd = b;
    out.push(...strokePass(extend(points, a, b), p));
  }
  return out;
}

/** Closed polygon drawn as separate edges (each overshoots its corners, like ruler-and-pencil work). */
export function sketchyPolygon(
  points: Pt[],
  style: SketchStyle,
  rng: Rng,
  options: StrokeOptions = {},
): StrokeCommand[] {
  const out: StrokeCommand[] = [];
  for (let i = 0; i < points.length; i++) {
    out.push(...sketchyPolyline([points[i]!, points[(i + 1) % points.length]!], style, rng, options));
  }
  return out;
}

/** Axis-aligned rectangle as four overshooting edges. */
export function sketchyRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  style: SketchStyle,
  rng: Rng,
  options: StrokeOptions = {},
): StrokeCommand[] {
  return sketchyPolygon(
    [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
    style,
    rng,
    options,
  );
}

/** A circle drawn as a loop that overlaps itself and does not quite close. */
export function sketchyCircle(
  center: Pt,
  radius: number,
  style: SketchStyle,
  rng: Rng,
  options: StrokeOptions = {},
): StrokeCommand[] {
  if (radius <= 0) return [];
  const out: StrokeCommand[] = [];
  const passes = passCount(style, options);
  for (let k = 0; k < passes; k++) {
    const a0 = rng.range(0, Math.PI * 2);
    const sweep = Math.PI * 2 + rng.range(0.12, 0.4);
    const drift = rng.range(-0.07, 0.07) * radius;
    const step = Math.max(0.5, options.step ?? 4);
    const n = Math.max(16, Math.ceil((sweep * radius) / Math.min(step, radius * 0.4)));
    const pts: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const r = radius + drift * t;
      const a = a0 + sweep * t;
      pts.push({ x: center.x + r * Math.cos(a), y: center.y + r * Math.sin(a) });
    }
    const p = baseParams(style, rng, options, k);
    p.wobble = Math.min(options.wobble ?? style.wobble, radius * 0.09);
    p.step = Math.max(0.5, Math.min(p.step, radius * 0.4));
    p.overshootStart = 1;
    p.overshootEnd = 1;
    out.push(...strokePass(pts, p));
  }
  return out;
}

export interface ArrowOptions extends StrokeOptions {
  /** Head length, world units. Default scales with the arrow (about 0.3 x length, 2.5..9). */
  headLength?: number;
  /** Half-angle of the head, radians. Default 0.45. */
  headAngle?: number;
}

/** An arrow: wavy shaft with a little overshoot at the tail, and a hand-drawn open "V" head at `to`. */
export function sketchyArrow(
  from: Pt,
  to: Pt,
  style: SketchStyle,
  rng: Rng,
  options: ArrowOptions = {},
): StrokeCommand[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return [];
  const ux = dx / len;
  const uy = dy / len;
  const out = sketchyPolyline([from, to], style, rng, {
    ...options,
    overshootStart: options.overshootStart ?? style.overshoot * 0.4,
    overshootEnd: options.overshootEnd ?? 0,
  });
  const head = options.headLength ?? Math.min(9, Math.max(2.5, len * 0.3));
  const spread = options.headAngle ?? 0.45;
  const wing = (sign: number): Pt => {
    const a = spread * sign + rng.range(-0.08, 0.08);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const h = head * rng.range(0.9, 1.1);
    return { x: to.x - h * (ux * c - uy * s), y: to.y - h * (uy * c + ux * s) };
  };
  const hs: StrokeOptions = {
    ...options,
    overshootStart: style.overshoot * 0.25,
    overshootEnd: style.overshoot * 0.25,
    wobble: (options.wobble ?? style.wobble) * 0.3,
    passes: Math.min(2, passCount(style, options)),
  };
  out.push(...sketchyPolyline([wing(1), to, wing(-1)], style, rng, hs));
  return out;
}
