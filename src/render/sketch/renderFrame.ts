/**
 * VizFrame (model coordinates, inches, y up) -> DrawCommand[] (world coordinates, inches, y down)
 * in the graphite-pencil + flat-marker look. Pure and deterministic for a given style.seed; every
 * element draws from its own forked random stream, so changing one member (selection, colour,
 * deflection) never re-rolls the wobble of the others.
 */
import type { DrawCommand, Pt, SketchStyle, VizFrame, VizJoint, VizMember } from '@/viz/types';
import { boardOutline, padBoard } from './board';
import { hatchPolygon, shadeBoard } from './cel';
import { lighten, mix } from './color';
import { createRng } from './rng';
import {
  sketchyArrow,
  sketchyCircle,
  sketchyPolygon,
  sketchyPolyline,
  type StrokeCommand,
} from './strokes';

/** Draw order bands. Boards use LAYER.boards + index * 0.01 (+ 0.001 sub-layers). */
export const LAYER = {
  grid: 10,
  ghost: 20,
  selection: 30,
  boards: 40,
  joints: 60,
  supports: 70,
  loads: 80,
  reactions: 85,
  labels: 100,
  message: 110,
} as const;

/** Sizes in world inches, tuned for a ~28 ft truss shown at roughly 1 screen px per 0.35 in. */
export interface RenderTuning {
  gridSpacing: number;
  gridMargin: number;
  gridAlpha: number;
  outlineWidth: number;
  ghostWidth: number;
  ghostDash: number;
  ghostGap: number;
  selectionPad: number;
  selectionColor: string;
  overstressColor: string;
  labelSize: number;
  arrowWidth: number;
  loadColor: string;
  reactionColor: string;
  loadSpacing: number;
  plateColor: string;
  supportWidth: number;
  supportHeight: number;
  defaultBoardColor: string;
  defaultDepth: number;
}

export const DEFAULT_TUNING: RenderTuning = {
  gridSpacing: 12,
  gridMargin: 24,
  gridAlpha: 0.13,
  outlineWidth: 0.75,
  ghostWidth: 0.32,
  ghostDash: 7,
  ghostGap: 4.5,
  selectionPad: 2.6,
  selectionColor: '#ffd43b',
  overstressColor: '#c0301f',
  labelSize: 6,
  arrowWidth: 0.7,
  loadColor: '#2f5c99',
  reactionColor: '#2e7d4f',
  loadSpacing: 15,
  plateColor: '#b3b9bd',
  supportWidth: 13,
  supportHeight: 10,
  defaultBoardColor: '#c9b48a',
  defaultDepth: 3.5,
};

const ROLE_ORDER: Record<string, number> = { web: 0, bottomChord: 1, topChord: 2 };

const toWorld = (p: Pt): Pt => ({ x: p.x, y: -p.y });

function finite(p: Pt): boolean {
  return Number.isFinite(p.x) && Number.isFinite(p.y);
}

/** Split a polyline into dashes of `dash` length separated by `gap`. */
export function dashPolyline(points: Pt[], dash: number, gap: number): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  let drawing = true;
  let left = dash;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-9) continue;
    let pos = 0;
    if (drawing && cur.length === 0) cur = [a];
    while (len - pos > left) {
      pos += left;
      const t = pos / len;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (drawing) {
        cur.push(p);
        out.push(cur);
        cur = [];
        left = gap;
      } else {
        cur = [p];
        left = dash;
      }
      drawing = !drawing;
    }
    left -= len - pos;
    if (drawing) cur.push(b);
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** Point at fraction t (0..1) of a polyline's length, plus the local direction. */
function along(points: Pt[], t: number): { p: Pt; dir: Pt } {
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    total += Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.y - points[i]!.y);
  }
  let target = total * t;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (target <= len || i === points.length - 2) {
      const u = len < 1e-9 ? 0 : Math.min(1, target / len);
      const dx = len < 1e-9 ? 1 : (b.x - a.x) / len;
      const dy = len < 1e-9 ? 0 : (b.y - a.y) / len;
      return { p: { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, dir: { x: dx, y: dy } };
    }
    target -= len;
  }
  return { p: points[0] ?? { x: 0, y: 0 }, dir: { x: 1, y: 0 } };
}

interface Ctx {
  style: SketchStyle;
  t: RenderTuning;
  out: DrawCommand[];
  root: ReturnType<typeof createRng>;
}

function pushStrokes(ctx: Ctx, cmds: StrokeCommand[]): void {
  for (const c of cmds) ctx.out.push(c);
}

function drawGrid(ctx: Ctx, frame: VizFrame): void {
  const { bounds } = frame;
  const { style, t } = ctx;
  let sp = t.gridSpacing;
  const x0 = Math.floor((bounds.x0 - t.gridMargin) / sp) * sp;
  const x1 = Math.ceil((bounds.x1 + t.gridMargin) / sp) * sp;
  const y0 = Math.floor((bounds.y0 - t.gridMargin) / sp) * sp;
  const y1 = Math.ceil((bounds.y1 + t.gridMargin) / sp) * sp;
  if (![x0, x1, y0, y1].every(Number.isFinite)) return;
  while ((x1 - x0) / sp + (y1 - y0) / sp > 160) sp *= 2;
  const gs: SketchStyle = { ...style, wobble: style.wobble * 0.55, passes: 1, overshoot: style.overshoot * 1.2 };
  const rng = ctx.root.fork('grid');
  const stepFor = (len: number): number => Math.max(12, len / 60);
  const opts = { width: 0.14, color: style.ink, alpha: t.gridAlpha, layer: LAYER.grid };
  for (let x = Math.ceil(x0 / sp) * sp; x <= x1 + 1e-6; x += sp) {
    pushStrokes(ctx, sketchyPolyline([toWorld({ x, y: y0 }), toWorld({ x, y: y1 })], gs, rng.fork('v', x), { ...opts, step: stepFor(y1 - y0) }));
  }
  for (let y = Math.ceil(y0 / sp) * sp; y <= y1 + 1e-6; y += sp) {
    pushStrokes(ctx, sketchyPolyline([toWorld({ x: x0, y }), toWorld({ x: x1, y })], gs, rng.fork('h', y), { ...opts, step: stepFor(x1 - x0) }));
  }
}

function drawGhost(ctx: Ctx, m: VizMember, index: number): void {
  const { style, t } = ctx;
  if (m.undeformed.length < 2) return;
  // skip when it coincides with the drawn centreline (no deflection to show)
  let moved = 0;
  const n = Math.min(m.undeformed.length, m.centerline.length);
  if (m.undeformed.length !== m.centerline.length) moved = Infinity;
  for (let i = 0; i < n; i++) {
    moved = Math.max(moved, Math.hypot(m.undeformed[i]!.x - m.centerline[i]!.x, m.undeformed[i]!.y - m.centerline[i]!.y));
  }
  if (moved < 0.02) return;
  const board = boardOutline(m.undeformed.map(toWorld), m.depth);
  if (!board) return;
  const rng = ctx.root.fork('ghost', m.member);
  const gs: SketchStyle = { ...style, passes: 1, overshoot: 0.4, wobble: style.wobble * 0.6 };
  const layer = LAYER.ghost + index * 0.0001;
  for (const edge of [board.left, board.right, board.startCap, board.endCap]) {
    for (const dash of dashPolyline(edge, t.ghostDash, t.ghostGap)) {
      pushStrokes(
        ctx,
        sketchyPolyline(dash, gs, rng, { width: t.ghostWidth, alpha: 0.4, layer, overshootStart: 0.2, overshootEnd: 0.2 }),
      );
    }
  }
}

function drawSelection(ctx: Ctx, m: VizMember, centerline: Pt[], index: number): void {
  const { style, t } = ctx;
  const board = padBoard(centerline, m.depth, t.selectionPad);
  if (!board) return;
  const layer = LAYER.selection + index * 0.001;
  const rng = ctx.root.fork('select', m.member);
  ctx.out.push({ kind: 'fill', polygon: board.polygon, color: t.selectionColor, alpha: 0.62, layer });
  // a fatter, wobbly marker edge around it
  const edge: SketchStyle = { ...style, passes: 1, wobble: style.wobble * 1.4, overshoot: 3 };
  for (const e of [board.left, board.right, board.startCap, board.endCap]) {
    pushStrokes(ctx, sketchyPolyline(e, edge, rng, { width: 1.6, color: t.selectionColor, alpha: 0.5, layer: layer + 0.0005 }));
  }
}

function drawBoard(ctx: Ctx, m: VizMember, centerline: Pt[], index: number, count: number): void {
  const { style, t } = ctx;
  const board = boardOutline(centerline, m.depth);
  if (!board) return;
  const layer = LAYER.boards + (index / Math.max(1, count)) * 9.5;
  const rng = ctx.root.fork('board', m.member);
  const colors = m.segmentColors.map((c) => c.color);
  if (colors.length === 0) colors.push(t.defaultBoardColor);
  const shaded = shadeBoard(board, colors, style, rng.fork('cel'), { layer });
  for (const c of shaded.commands) ctx.out.push(c);
  // bold ink outline: two long edges plus the end grain
  const ink = { width: t.outlineWidth, color: style.ink, alpha: 0.92, layer: layer + 0.004 };
  const parts: Pt[][] = [board.left, board.right, board.startCap, board.endCap];
  parts.forEach((e, k) => {
    // end caps are short: keep their overshoot and wobble modest so the corners still read as crossings
    const cap = k >= 2;
    pushStrokes(
      ctx,
      sketchyPolyline(e, style, rng.fork('edge', k), {
        ...ink,
        overshootStart: cap ? style.overshoot * 0.6 : undefined,
        overshootEnd: cap ? style.overshoot * 0.6 : undefined,
        wobble: cap ? style.wobble * 0.5 : undefined,
      }),
    );
  });
  if (m.overstressed) {
    // red pencil retrace outside the outline
    const big = padBoard(centerline, m.depth, 0.9);
    if (big) {
      const red: SketchStyle = { ...style, passes: 1, wobble: style.wobble * 1.3 };
      for (const e of [big.left, big.right, big.startCap, big.endCap]) {
        pushStrokes(ctx, sketchyPolyline(e, red, rng.fork('over', e.length), { width: 0.6, color: t.overstressColor, alpha: 0.85, layer: layer + 0.005 }));
      }
    }
  }
}

/** Rotate a text angle into the readable half-turn. */
function readableAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI / 2) a -= Math.PI;
  while (a < -Math.PI / 2) a += Math.PI;
  return a;
}

function drawMemberLabel(ctx: Ctx, m: VizMember, centerline: Pt[]): void {
  if (!m.label) return;
  const { t } = ctx;
  const { p, dir } = along(centerline, 0.5);
  const angle = readableAngle(Math.atan2(dir.y, dir.x));
  // offset toward screen-up (or right for vertical members) so the text sits beside the board
  let nx = -dir.y;
  let ny = dir.x;
  if (ny > 0 || (Math.abs(ny) < 1e-6 && nx < 0)) {
    nx = -nx;
    ny = -ny;
  }
  const off = m.depth / 2 + t.labelSize * 0.62;
  ctx.out.push({
    kind: 'text',
    at: { x: p.x + nx * off, y: p.y + ny * off },
    text: m.label,
    size: t.labelSize,
    color: m.overstressed ? t.overstressColor : ctx.style.ink,
    align: 'center',
    rotation: angle,
    layer: LAYER.labels,
  });
}

function connectedMembers(frame: VizFrame, at: Pt): VizMember[] {
  const res: VizMember[] = [];
  for (const m of frame.members) {
    const a = m.centerline[0];
    const b = m.centerline[m.centerline.length - 1];
    const tol = Math.max(1, m.depth * 0.6);
    if ((a && Math.hypot(a.x - at.x, a.y - at.y) < tol) || (b && Math.hypot(b.x - at.x, b.y - at.y) < tol)) res.push(m);
  }
  return res;
}

function memberDirectionAt(m: VizMember, at: Pt): Pt {
  const c = m.centerline;
  const a = c[0]!;
  const b = c[c.length - 1]!;
  const atStart = Math.hypot(a.x - at.x, a.y - at.y) <= Math.hypot(b.x - at.x, b.y - at.y);
  const p = atStart ? a : b;
  const q = atStart ? c[1]! : c[c.length - 2]!;
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  return { x: (q.x - p.x) / len, y: (q.y - p.y) / len };
}

function drawJoint(ctx: Ctx, frame: VizFrame, j: VizJoint, index: number): void {
  const { style, t } = ctx;
  const rng = ctx.root.fork('joint', j.node);
  const layer = LAYER.joints + index * 0.01;
  const steel = j.color ?? t.plateColor;
  const at = toWorld(j.at);
  const near = connectedMembers(frame, j.at);
  const maxDepth = Math.max(t.defaultDepth, ...near.map((m) => m.depth));

  if (j.connection === 'bolted') {
    const washer = Math.max(1.8, maxDepth * 0.42);
    ctx.out.push({ kind: 'fill', polygon: circlePoly(at, washer), color: steel, alpha: 1, layer });
    ctx.out.push({ kind: 'fill', polygon: circlePoly({ x: at.x + 0.25, y: at.y + 0.3 }, washer * 0.55), color: mix(steel, style.ink, 0.35), alpha: 1, layer: layer + 0.001 });
    pushStrokes(ctx, sketchyCircle(at, washer, style, rng.fork('w'), { width: 0.6, alpha: 0.9, layer: layer + 0.002 }));
    pushStrokes(ctx, sketchyCircle(at, washer * 0.55, style, rng.fork('b'), { width: 0.5, alpha: 0.9, layer: layer + 0.002, passes: 1 }));
    // slot on the bolt head
    pushStrokes(ctx, sketchyPolyline([{ x: at.x - washer * 0.4, y: at.y + washer * 0.1 }, { x: at.x + washer * 0.4, y: at.y - washer * 0.1 }], style, rng.fork('s'), { width: 0.4, alpha: 0.8, layer: layer + 0.002, passes: 1, overshootStart: 0, overshootEnd: 0 }));
    return;
  }

  let poly: Pt[];
  if (j.plate && j.plate.length >= 3) {
    poly = j.plate.map(toWorld);
  } else {
    // default gusset: aligned with the heaviest chord at the joint (or horizontal), a bit larger than the lumber
    const chords = near.filter((m) => m.role !== 'web');
    const ref = (chords.length ? chords : near).slice().sort((a, b) => b.depth - a.depth)[0];
    const d = ref ? memberDirectionAt(ref, j.at) : { x: 1, y: 0 };
    const ax = d.x;
    const ay = -d.y; // to world
    const hw = maxDepth * 1.05 + 1.2;
    const hh = maxDepth * 0.5 + 1.1;
    poly = [
      { x: at.x - ax * hw + ay * hh, y: at.y - ay * hw - ax * hh },
      { x: at.x + ax * hw + ay * hh, y: at.y + ay * hw - ax * hh },
      { x: at.x + ax * hw - ay * hh, y: at.y + ay * hw + ax * hh },
      { x: at.x - ax * hw - ay * hh, y: at.y - ay * hw + ax * hh },
    ];
  }
  ctx.out.push({ kind: 'fill', polygon: poly, color: steel, alpha: 1, layer });
  // shadow along the lower edge and a few pencil teeth marks
  const shadow = mix(steel, style.ink, 0.28);
  const lowIdx = lowestEdge(poly);
  const a = poly[lowIdx]!;
  const b = poly[(lowIdx + 1) % poly.length]!;
  const ci = poly[(lowIdx + 2) % poly.length]!;
  const di = poly[(lowIdx + 3) % poly.length]!;
  if (poly.length === 4) {
    const k = 0.28;
    ctx.out.push({
      kind: 'fill',
      polygon: [a, b, { x: b.x + (ci.x - b.x) * k, y: b.y + (ci.y - b.y) * k }, { x: a.x + (di.x - a.x) * k, y: a.y + (di.y - a.y) * k }],
      color: shadow,
      alpha: 1,
      layer: layer + 0.001,
    });
  }
  const tick = style.hatchSpacing * 0.95;
  for (const [p, q] of hatchPolygon(shrink(poly, 0.9), tick, rng.fork('teeth'), { angle: -0.35, inset: 0.15, minLength: 0.3 })) {
    // break each line into tiny tooth dashes
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    const nTeeth = Math.max(1, Math.floor(len / 1.4));
    for (let i = 0; i < nTeeth; i++) {
      const u0 = (i + 0.15) / nTeeth;
      const u1 = (i + 0.7) / nTeeth;
      ctx.out.push({
        kind: 'stroke',
        points: [
          { x: p.x + (q.x - p.x) * u0, y: p.y + (q.y - p.y) * u0 },
          { x: p.x + (q.x - p.x) * u1, y: p.y + (q.y - p.y) * u1 },
        ],
        width: 0.13,
        color: style.ink,
        alpha: 0.5,
        layer: layer + 0.002,
      });
    }
  }
  pushStrokes(ctx, sketchyPolygon(poly, style, rng.fork('outline'), { width: 0.55, alpha: 0.9, layer: layer + 0.003, overshootStart: 0.9, overshootEnd: 0.9 }));
}

function lowestEdge(poly: Pt[]): number {
  let best = 0;
  let bestY = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const y = (poly[i]!.y + poly[(i + 1) % poly.length]!.y) / 2;
    if (y > bestY) {
      bestY = y;
      best = i;
    }
  }
  return best;
}

/** Pull a polygon's vertices toward its centroid by `d` world units (rough inset, fine for rectangles). */
function shrink(poly: Pt[], d: number): Pt[] {
  const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
  const cy = poly.reduce((s, p) => s + p.y, 0) / poly.length;
  return poly.map((p) => {
    const l = Math.hypot(p.x - cx, p.y - cy) || 1;
    const k = Math.max(0, (l - d) / l);
    return { x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k };
  });
}

function circlePoly(c: Pt, r: number, n = 20): Pt[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
  });
}

function groundHatch(ctx: Ctx, rng: ReturnType<typeof createRng>, cx: number, y: number, half: number, layer: number): void {
  const { style } = ctx;
  pushStrokes(ctx, sketchyPolyline([{ x: cx - half, y }, { x: cx + half, y }], style, rng.fork('ground'), { width: 0.7, alpha: 0.9, layer }));
  const sp = 2.6;
  for (let x = cx - half + 1; x <= cx + half - 0.5; x += sp) {
    const j = rng.fork('tick', x).range(-0.3, 0.3);
    ctx.out.push({ kind: 'stroke', points: [{ x: x + 2.4, y: y + 0.3 }, { x: x - 0.4 + j, y: y + 3.4 }], width: 0.22, color: style.ink, alpha: 0.65, layer });
  }
}

function drawSupport(ctx: Ctx, frame: VizFrame, s: VizFrame['supports'][number], index: number): void {
  const { style, t } = ctx;
  const rng = ctx.root.fork('support', s.node);
  const layer = LAYER.supports + index * 0.01;
  const near = connectedMembers(frame, s.at);
  const half = Math.max(t.defaultDepth, ...near.map((m) => m.depth)) / 2;
  const at = toWorld(s.at);
  const apex = { x: at.x, y: at.y + half };
  const w = t.supportWidth;
  const h = s.type === 'roller' ? t.supportHeight * 0.72 : t.supportHeight;
  const tri = [apex, { x: apex.x - w / 2, y: apex.y + h }, { x: apex.x + w / 2, y: apex.y + h }];
  const paper = mix(style.paper, style.ink, 0.1);
  ctx.out.push({ kind: 'fill', polygon: tri, color: lighten(paper, 0.1), alpha: 1, layer });
  const lit = [tri[0]!, tri[1]!, { x: apex.x - w * 0.18, y: apex.y + h }, { x: apex.x - w * 0.06, y: apex.y + h * 0.4 }];
  ctx.out.push({ kind: 'fill', polygon: lit, color: mix(paper, style.ink, 0.12), alpha: 1, layer: layer + 0.001 });
  for (const [a, b] of hatchPolygon(tri, style.hatchSpacing * 1.4, rng.fork('hatch'), { angle: -0.9, inset: 0.6 })) {
    ctx.out.push({ kind: 'stroke', points: [a, b], width: 0.16, color: style.ink, alpha: 0.5, layer: layer + 0.002 });
  }
  pushStrokes(ctx, sketchyPolygon(tri, style, rng.fork('tri'), { width: 0.65, alpha: 0.9, layer: layer + 0.003, overshootStart: 1, overshootEnd: 1 }));
  let groundY = apex.y + h;
  if (s.type === 'roller') {
    const r = 1.9;
    for (const dx of [-w * 0.24, w * 0.24]) {
      const c = { x: apex.x + dx, y: groundY + r + 0.4 };
      ctx.out.push({ kind: 'fill', polygon: circlePoly(c, r), color: lighten(paper, 0.2), alpha: 1, layer: layer + 0.001 });
      pushStrokes(ctx, sketchyCircle(c, r, style, rng.fork('wheel', dx), { width: 0.55, alpha: 0.9, layer: layer + 0.003, passes: 1 }));
    }
    groundY += r * 2 + 0.8;
  }
  groundHatch(ctx, rng, apex.x, groundY, w * 0.95, layer + 0.003);
}

function drawArrow(ctx: Ctx, from: Pt, to: Pt, color: string, layer: number, rng: ReturnType<typeof createRng>, label?: string, kind: 'load' | 'reaction' = 'load'): void {
  const { style, t } = ctx;
  pushStrokes(ctx, sketchyArrow(from, to, style, rng, { width: t.arrowWidth, color, alpha: 0.95, layer, headAngle: 0.42 }));
  if (label) {
    const dx = from.x - to.x;
    const dy = from.y - to.y;
    const len = Math.hypot(dx, dy) || 1;
    const off = t.labelSize * 0.85;
    ctx.out.push({
      kind: 'text',
      at: { x: from.x + (dx / len) * off, y: from.y + (dy / len) * off + (kind === 'reaction' ? t.labelSize * 0.25 : 0) },
      text: label,
      size: t.labelSize,
      color,
      align: 'center',
      rotation: 0,
      layer: LAYER.labels,
    });
  }
}

function drawLoadBand(ctx: Ctx, band: VizFrame['loadBands'][number], index: number): void {
  const { style, t } = ctx;
  if (band.along.length < 2) return;
  const rng = ctx.root.fork('band', index);
  const layer = LAYER.loads + index * 0.01;
  const top = band.along.map((p) => toWorld({ x: p.x, y: p.y + band.height }));
  const base = band.along.map(toWorld);
  ctx.out.push({ kind: 'fill', polygon: [...top, ...base.slice().reverse()], color: '#7fa2d0', alpha: 0.16, layer });
  pushStrokes(ctx, sketchyPolyline(top, style, rng.fork('top'), { width: 0.55, color: t.loadColor, alpha: 0.9, layer: layer + 0.001 }));
  let total = 0;
  for (let i = 0; i + 1 < base.length; i++) total += Math.hypot(base[i + 1]!.x - base[i]!.x, base[i + 1]!.y - base[i]!.y);
  const n = Math.max(2, Math.round(total / t.loadSpacing) + 1);
  for (let k = 0; k < n; k++) {
    const u = n === 1 ? 0.5 : k / (n - 1);
    const p = along(base, u).p;
    const tail = along(top, u).p;
    const r = rng.fork('a', k);
    drawArrow(ctx, tail, { x: p.x, y: p.y - 0.4 }, t.loadColor, layer + 0.002, r);
  }
  if (band.label) {
    const mid = along(top, 0.5).p;
    ctx.out.push({ kind: 'text', at: { x: mid.x, y: mid.y - t.labelSize * 0.9 }, text: band.label, size: t.labelSize, color: t.loadColor, align: 'center', rotation: 0, layer: LAYER.labels });
  }
}

function drawMessage(ctx: Ctx, frame: VizFrame, text: string): void {
  const { style, t } = ctx;
  const cx = (frame.bounds.x0 + frame.bounds.x1) / 2;
  const cy = -(frame.bounds.y0 + frame.bounds.y1) / 2;
  const size = t.labelSize * 1.8;
  const w = Math.max(40, text.length * size * 0.46 + size * 1.6);
  const h = size * 2;
  const rng = ctx.root.fork('message');
  ctx.out.push({ kind: 'fill', polygon: [{ x: cx - w / 2, y: cy - h / 2 }, { x: cx + w / 2, y: cy - h / 2 }, { x: cx + w / 2, y: cy + h / 2 }, { x: cx - w / 2, y: cy + h / 2 }], color: style.paper, alpha: 0.88, layer: LAYER.message });
  pushStrokes(ctx, sketchyPolygon([{ x: cx - w / 2, y: cy - h / 2 }, { x: cx + w / 2, y: cy - h / 2 }, { x: cx + w / 2, y: cy + h / 2 }, { x: cx - w / 2, y: cy + h / 2 }], style, rng, { width: 0.7, alpha: 0.9, layer: LAYER.message + 0.001 }));
  ctx.out.push({ kind: 'text', at: { x: cx, y: cy }, text, size, color: style.ink, align: 'center', rotation: 0, layer: LAYER.message + 0.002 });
}

/**
 * Convert a frame into draw commands, sorted by layer (stable). Pure: same frame + style => same output.
 */
export function renderFrame(frame: VizFrame, style: SketchStyle, tuning: Partial<RenderTuning> = {}): DrawCommand[] {
  const t = { ...DEFAULT_TUNING, ...tuning };
  const ctx: Ctx = { style, t, out: [], root: createRng(style.seed) };

  drawGrid(ctx, frame);

  const order = frame.members
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => m.centerline.length >= 2 && m.centerline.every(finite))
    .sort((a, b) => (ROLE_ORDER[a.m.role] ?? 0) - (ROLE_ORDER[b.m.role] ?? 0) || a.i - b.i);
  order.forEach(({ m }, k) => {
    const cl = m.centerline.map(toWorld);
    drawGhost(ctx, m, k);
    if (m.selected) drawSelection(ctx, m, cl, k);
    drawBoard(ctx, m, cl, k, order.length);
    drawMemberLabel(ctx, m, cl);
  });

  frame.joints.forEach((j, i) => drawJoint(ctx, frame, j, i));
  frame.supports.forEach((s, i) => drawSupport(ctx, frame, s, i));

  frame.loadBands.forEach((b, i) => drawLoadBand(ctx, b, i));
  frame.arrows.forEach((a, i) => {
    const reaction = a.kind === 'reaction';
    const rng = ctx.root.fork('arrow', i);
    drawArrow(
      ctx,
      toWorld(a.from),
      toWorld(a.to),
      reaction ? t.reactionColor : t.loadColor,
      (reaction ? LAYER.reactions : LAYER.loads + 0.5) + i * 0.001,
      rng,
      a.label,
      a.kind,
    );
  });

  if (frame.message) drawMessage(ctx, frame, frame.message);

  return ctx.out.filter(isFinite_).sort((a, b) => a.layer - b.layer);
}

function isFinite_(c: DrawCommand): boolean {
  if (!Number.isFinite(c.layer)) return false;
  if (c.kind === 'text') return finite(c.at) && Number.isFinite(c.size) && Number.isFinite(c.rotation);
  const pts = c.kind === 'stroke' ? c.points : c.polygon;
  return pts.every(finite);
}

