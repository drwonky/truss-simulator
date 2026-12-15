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
import { CHAR_WIDTH, LabelPlacer, type LabelCandidate } from './labels';
import { createRng } from './rng';
import { clipConvex, clipHalfPlane, edgeNormal, extentAlong, hexRadius, hexagon, offsetConvex } from './steel';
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
  /** Steel tube: board colour (blended with the force colour), weld bead and doubler plate colours. */
  steelColor: string;
  weldColor: string;
  doublerColor: string;
  supportWidth: number;
  supportHeight: number;
  defaultBoardColor: string;
  defaultDepth: number;
  /** Gap between arrow heads / load bands and the lumber or support they act on. */
  arrowClearance: number;
  /** Colors of the squeeze / pull arrows on force labels (match the tension / compression scale). */
  compressionColor: string;
  tensionColor: string;
  /** Bolted joints: steel side plate (dark), bolt hardware, utilisation warning outline. */
  boltPlateColor: string;
  boltSteelColor: string;
  boltWarnColor: string;
  /** Utilisation (ratio) from which a bolted joint is outlined in amber. */
  boltWarnRatio: number;
  /** Bolt hardware is drawn at least this big (inches of bolt diameter) so it reads when zoomed out. */
  boltMinDiameter: number;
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
  steelColor: '#8f98a3',
  weldColor: '#2d3136',
  doublerColor: '#6f7882',
  supportWidth: 13,
  supportHeight: 10,
  defaultBoardColor: '#c9b48a',
  defaultDepth: 3.5,
  arrowClearance: 2,
  compressionColor: '#c4561a',
  tensionColor: '#16407a',
  boltPlateColor: '#3a3d42',
  boltSteelColor: '#9097a0',
  boltWarnColor: '#e8a317',
  boltWarnRatio: 0.8,
  boltMinDiameter: 0.9,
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

interface PendingLabel {
  text: string;
  color: string;
  candidates: LabelCandidate[];
  /** Lower goes first (gets the best spot). */
  priority: number;
  /** Axial force sense: draw squeeze (→ ←) or pull (← →) arrows either side of the text. */
  force?: 'compression' | 'tension';
  /** Draw a circle around the text (panel point numbers). */
  circled?: boolean;
  /** Text size; default the tuning label size. */
  size?: number;
}

interface Ctx {
  style: SketchStyle;
  t: RenderTuning;
  out: DrawCommand[];
  root: ReturnType<typeof createRng>;
  placer: LabelPlacer;
  labels: PendingLabel[];
  /** Per support node: bottom of the drawn support (world y), its centre x and half width. */
  supportBase: Map<string, { x: number; bottom: number; mid: number; half: number }>;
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
  const steel = m.material === 'steel';
  const colors = m.segmentColors.map((c) => (steel ? mix(t.steelColor, c.color, 0.42) : c.color));
  if (colors.length === 0) colors.push(steel ? t.steelColor : t.defaultBoardColor);
  for (let i = 0; i + 1 < board.left.length && i + 1 < board.right.length; i++) {
    ctx.placer.addObstacle([board.left[i]!, board.left[i + 1]!, board.right[i + 1]!, board.right[i]!]);
  }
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
  if (steel) {
    // Hollow tube: the inside face of the wall (the wall drawn at least 0.3 in thick so it reads), and a bright stripe along the lit side.
    const wall = Math.max(0.3, m.wall ?? 0.12);
    const inner = boardOutline(centerline, Math.max(0.4, m.depth - 2 * wall));
    if (inner) {
      for (const e of [inner.left, inner.right]) {
        pushStrokes(ctx, sketchyPolyline(e, { ...style, passes: 1, wobble: style.wobble * 0.5 }, rng.fork('wall', e.length), { width: 0.28, color: style.ink, alpha: 0.5, layer: layer + 0.003 }));
      }
    }
  }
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
  const candidates: LabelCandidate[] = [];
  // Beside the board, near the middle first; preferred side is screen-up (right for verticals).
  for (const u of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    const { p, dir } = along(centerline, u);
    const rotation = readableAngle(Math.atan2(dir.y, dir.x));
    let nx = -dir.y;
    let ny = dir.x;
    if (ny > 0 || (Math.abs(ny) < 1e-6 && nx < 0)) {
      nx = -nx;
      ny = -ny;
    }
    const off = m.depth / 2 + t.labelSize * 0.72;
    for (const side of [1, -1]) candidates.push({ at: { x: p.x + nx * off * side, y: p.y + ny * off * side }, rotation });
  }
  ctx.labels.push({
    text: m.label,
    color: m.overstressed ? t.overstressColor : ctx.style.ink,
    candidates,
    priority: 1,
    ...(m.force ? { force: m.force } : {}),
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

/** True when two chords at this joint meet at an angle (not one continuous straight chord). */
function chordAngleJoint(frame: VizFrame, at: Pt, near: VizMember[]): boolean {
  const dirs = near.filter((m) => m.role !== 'web').map((m) => memberDirectionAt(m, at));
  for (let i = 0; i < dirs.length; i++) {
    for (let k = i + 1; k < dirs.length; k++) {
      // Directions point away from the joint: a straight chord gives ~ -1, a bend anything above.
      if (dirs[i]!.x * dirs[k]!.x + dirs[i]!.y * dirs[k]!.y > -0.985) return true;
    }
  }
  void frame;
  return false;
}

/** Convex hull (monotone chain), counter-clockwise. */
function convexHull(points: Pt[]): Pt[] {
  const p = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * Plate covering the ends of every member at a joint (world coords): the hull of a short pad over
 * each member end, plus the points where the chords' edges meet, which make the sharp corners.
 */
export function shapedPlate(frame: VizFrame, atModel: Pt, near: VizMember[], length: number, pad: number): Pt[] {
  const at = toWorld(atModel);
  const pts: Pt[] = [];
  const edges: { p: Pt; d: Pt }[] = [];
  for (const m of near) {
    const dm = memberDirectionAt(m, atModel);
    const d = { x: dm.x, y: -dm.y };
    const n = { x: -d.y, y: d.x };
    const hw = m.depth / 2 + pad;
    const len = m.role === 'web' ? length * 0.8 : length;
    for (const side of [-1, 1]) {
      const p0 = { x: at.x + n.x * hw * side, y: at.y + n.y * hw * side };
      pts.push(p0, { x: p0.x + d.x * len, y: p0.y + d.y * len });
      if (m.role !== 'web') edges.push({ p: p0, d });
    }
  }
  // Where chord edges cross near the joint (e.g. the ridge line over a peak).
  for (let i = 0; i < edges.length; i++) {
    for (let k = i + 1; k < edges.length; k++) {
      const a = edges[i]!;
      const b = edges[k]!;
      const den = a.d.x * b.d.y - a.d.y * b.d.x;
      if (Math.abs(den) < 0.05) continue;
      const u = ((b.p.x - a.p.x) * b.d.y - (b.p.y - a.p.y) * b.d.x) / den;
      const x = { x: a.p.x + a.d.x * u, y: a.p.y + a.d.y * u };
      if (Math.hypot(x.x - at.x, x.y - at.y) < length * 1.5) pts.push(x);
    }
  }
  void frame;
  return convexHull(pts);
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

  if (j.connection === 'welded') {
    drawWeldedJoint(ctx, j, layer, rng);
    return;
  }

  if (j.connection === 'bolted' && j.bolts && j.bolts.length > 0) {
    drawBoltedJoint(ctx, frame, j, near, layer, rng);
    return;
  }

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
  } else if (chordAngleJoint(frame, j.at, near)) {
    // Chords meet at an angle (peak, heel, pitch break): the plate wraps the lumber ends and comes
    // to a point along the outer edges, so a ridge plate follows the roof line.
    poly = shapedPlate(frame, j.at, near, maxDepth * 1.05 + 1.2, 1.1);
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

/** Welded steel joint: the doubler plate on the chord face (if any) and a fillet weld bead at each web edge. */
function drawWeldedJoint(ctx: Ctx, j: VizJoint, layer: number, rng: ReturnType<typeof createRng>): void {
  const { style, t } = ctx;
  if (j.doubler) {
    const poly = j.doubler.polygon.map(toWorld);
    ctx.out.push({ kind: 'fill', polygon: poly, color: t.doublerColor, alpha: 1, layer });
    pushStrokes(ctx, sketchyPolygon(poly, { ...style, passes: 1, wobble: style.wobble * 0.4 }, rng.fork('doubler'), { width: 0.55, alpha: 0.95, layer: layer + 0.002, overshootStart: 0.4, overshootEnd: 0.4 }));
    ctx.placer.addObstacle(poly);
  }
  (j.welds ?? []).forEach((w, i) => {
    const poly = w.map(toWorld);
    ctx.out.push({ kind: 'fill', polygon: poly, color: j.failed ? t.overstressColor : t.weldColor, alpha: 1, layer: layer + 0.003 });
    pushStrokes(ctx, sketchyPolygon(poly, { ...style, passes: 1, wobble: style.wobble * 0.3 }, rng.fork('weld', i), { width: 0.3, alpha: 0.9, layer: layer + 0.004, overshootStart: 0, overshootEnd: 0 }));
  });
}

type BoltState = 'ok' | 'warn' | 'fail';

/** Shade a convex plate: darker strips along the lower-right edges, a thin light edge on the upper-left. */
function shadePlate(ctx: Ctx, poly: Pt[], base: string, layer: number, shadowWidth: number, edgeWidth: number): void {
  const shadow = mix(base, '#000000', 0.5);
  const lit = mix(base, '#ffffff', 0.32);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const n = edgeNormal(poly, i);
    const facing = n.x * 0.45 + n.y * 0.89; // light comes from the upper left (world y is down)
    if (Math.abs(facing) < 0.25) continue;
    const w = facing > 0 ? shadowWidth : edgeWidth;
    const strip = [a, b, { x: b.x - n.x * w, y: b.y - n.y * w }, { x: a.x - n.x * w, y: a.y - n.y * w }];
    const clipped = clipConvex(strip, poly);
    if (clipped.length >= 3) {
      ctx.out.push({ kind: 'fill', polygon: clipped, color: facing > 0 ? shadow : lit, alpha: 1, layer: layer + (facing > 0 ? 0.001 : 0.0015) });
    }
  }
}

/** One through-bolt: washer, hex nut and a highlight; a failed bolt is sheared in two. */
function drawBolt(ctx: Ctx, c: Pt, radial: Pt, D: number, state: BoltState, layer: number, rng: ReturnType<typeof createRng>): void {
  const { style, t } = ctx;
  const failed = state === 'fail';
  const steel = failed ? mix(t.boltSteelColor, t.overstressColor, 0.45) : t.boltSteelColor;
  const washerFill = lighten(steel, 0.06);
  const nutFill = mix(steel, '#000000', 0.12);
  const washerR = 1.1 * D;
  const nutR = hexRadius(1.6 * D);
  const rot = rng.fork('rot').range(0, Math.PI / 3);
  const washer = circlePoly(c, washerR, 16);
  const nut = hexagon(c, nutR, rot);
  const ink = { ...style, passes: 1, wobble: Math.min(style.wobble * 0.3, D * 0.12), overshoot: D * 0.12 };
  const w = Math.max(0.22, D * 0.3);

  if (!failed) {
    ctx.out.push({ kind: 'fill', polygon: washer, color: washerFill, alpha: 1, layer });
    ctx.out.push({ kind: 'fill', polygon: nut, color: nutFill, alpha: 1, layer: layer + 0.0001 });
    // shine on the upper-left of the nut and a small lit spot on the washer
    ctx.out.push({ kind: 'fill', polygon: hexagon({ x: c.x - nutR * 0.12, y: c.y - nutR * 0.14 }, nutR * 0.5, rot), color: lighten(nutFill, 0.1), alpha: 1, layer: layer + 0.0002 });
    ctx.out.push({ kind: 'stroke', points: [{ x: c.x - nutR * 0.72, y: c.y - nutR * 0.1 }, { x: c.x - nutR * 0.3, y: c.y - nutR * 0.68 }], width: w * 0.8, color: '#e3e7ec', alpha: 0.9, layer: layer + 0.0004 });
    pushStrokes(ctx, sketchyCircle(c, washerR, ink, rng.fork('w'), { width: w, color: style.ink, alpha: 0.9, layer: layer + 0.0003 }));
    pushStrokes(ctx, sketchyPolygon(nut, ink, rng.fork('n'), { width: w, color: style.ink, alpha: 0.95, layer: layer + 0.0003, overshootStart: 0, overshootEnd: 0 }));
    return;
  }

  // Sheared: both halves of washer and nut slide apart along the member axis, split by a jagged crack.
  const dir = radial;
  const across = { x: -dir.y, y: dir.x };
  const slip = D * 0.5;
  const halves: [number, Pt][] = [[1, { x: dir.x * slip * 0.5, y: dir.y * slip * 0.5 }], [-1, { x: -dir.x * slip * 0.5, y: -dir.y * slip * 0.5 }]];
  for (const [sign, off] of halves) {
    const normal = { x: dir.x * sign, y: dir.y * sign };
    const shift = (poly: Pt[]): Pt[] => clipHalfPlane(poly, c, normal).map((p) => ({ x: p.x + off.x, y: p.y + off.y }));
    const wh = shift(washer);
    const nh = shift(nut);
    if (wh.length >= 3) ctx.out.push({ kind: 'fill', polygon: wh, color: mix(t.boltSteelColor, t.overstressColor, 0.7), alpha: 1, layer });
    if (nh.length >= 3) ctx.out.push({ kind: 'fill', polygon: nh, color: lighten(t.overstressColor, 0.08), alpha: 1, layer: layer + 0.0001 });
    for (const poly of [wh, nh]) {
      if (poly.length >= 3) {
        pushStrokes(ctx, sketchyPolygon(poly, ink, rng.fork('h', sign * (poly === wh ? 1 : 2)), { width: w, color: style.ink, alpha: 0.95, layer: layer + 0.0003, overshootStart: 0, overshootEnd: 0 }));
      }
    }
  }
  // the crack: a zig-zag across the bolt, in red over a dark gap
  const R = washerR * 1.15;
  const pts = [-1, -0.5, -0.1, 0.35, 0.7, 1].map((k, i) => {
    const jig = (i % 2 ? 1 : -1) * D * 0.14;
    return { x: c.x + across.x * R * k + dir.x * jig, y: c.y + across.y * R * k + dir.y * jig };
  });
  ctx.out.push({ kind: 'stroke', points: pts, width: w * 1.5, color: '#14100f', alpha: 1, layer: layer + 0.0004 });
}

/** Candidate spots for a joint label: a ring around the plate, open directions (away from members) first. */
function jointLabelCandidates(plate: Pt[], centre: Pt, near: VizMember[], at: Pt, text: string, size: number): LabelCandidate[] {
  const dirs = near.map((m) => {
    const d = memberDirectionAt(m, at);
    return Math.atan2(-d.y, d.x);
  });
  const hw = (text.length * CHAR_WIDTH * size) / 2 + 0.15 * size;
  const hh = size * 0.65;
  const cands: { c: LabelCandidate; score: number }[] = [];
  const N = 24;
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2;
    const u = { x: Math.cos(a), y: Math.sin(a) };
    let gap = Math.PI;
    for (const d of dirs) {
      let diff = Math.abs(a - d) % (Math.PI * 2);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      gap = Math.min(gap, diff);
    }
    const base = extentAlong(plate.map((p) => ({ x: p.x - centre.x, y: p.y - centre.y })), u) + Math.abs(u.x) * hw + Math.abs(u.y) * hh;
    for (const [ring, extra] of [1, size * 0.9, size * 2, size * 3.4].entries()) {
      cands.push({ c: { at: { x: centre.x + u.x * (base + extra), y: centre.y + u.y * (base + extra) }, rotation: 0 }, score: gap - ring * 0.3 });
    }
  }
  return cands.sort((p, q) => q.score - p.score).map((x) => x.c);
}

function drawBoltedJoint(ctx: Ctx, frame: VizFrame, j: VizJoint, near: VizMember[], layer: number, rng: ReturnType<typeof createRng>): void {
  const { style, t } = ctx;
  const bolts = (j.bolts ?? []).map(toWorld);
  const centre = toWorld(j.at);
  const D = Math.max(j.boltDiameter ?? 0.625, t.boltMinDiameter);
  const maxDepth = Math.max(t.defaultDepth, ...near.map((m) => m.depth));
  const state: BoltState = j.failed ? 'fail' : (j.ratio ?? 0) >= t.boltWarnRatio ? 'warn' : 'ok';
  let plate = j.plate && j.plate.length >= 3 ? j.plate.map(toWorld) : shapedPlate(frame, j.at, near, maxDepth * 1.05 + 1.2, 1.1);
  if (plate.length < 3) plate = circlePoly(centre, maxDepth * 0.6, 12);
  // Draw the plate big enough to take the (possibly enlarged) hardware.
  const base = j.color ?? t.boltPlateColor;

  ctx.out.push({ kind: 'fill', polygon: plate, color: base, alpha: 1, layer });
  shadePlate(ctx, plate, base, layer, 1.0, 0.45);

  // Utilisation outline: amber glow when close to the limit, red when it fails.
  if (state !== 'ok') {
    const col = state === 'fail' ? t.overstressColor : t.boltWarnColor;
    const halo = offsetConvex(plate, 0.9);
    ctx.out.push({ kind: 'fill', polygon: halo, color: col, alpha: 0.35, layer: layer - 0.0005 });
    pushStrokes(ctx, sketchyPolygon(halo, { ...style, passes: 1, wobble: style.wobble * 0.5, overshoot: 0.8 }, rng.fork('halo'), { width: 1.15, color: col, alpha: 0.95, layer: layer + 0.0025, overshootStart: 0.8, overshootEnd: 0.8 }));
  }
  // crisp ink outline, no teeth
  pushStrokes(ctx, sketchyPolygon(plate, { ...style, passes: 1, wobble: style.wobble * 0.4, overshoot: 0.5 }, rng.fork('outline'), { width: 0.7, alpha: 0.95, layer: layer + 0.003, overshootStart: 0.5, overshootEnd: 0.5 }));

  bolts.forEach((b, i) => {
    let radial = { x: b.x - centre.x, y: b.y - centre.y };
    const rl = Math.hypot(radial.x, radial.y);
    radial = rl < 1e-6 ? { x: 1, y: 0 } : { x: radial.x / rl, y: radial.y / rl };
    drawBolt(ctx, b, radial, D, state, layer + 0.004 + i * 0.00001, rng.fork('bolt', i));
  });

  ctx.placer.addObstacle(plate);
  if (j.failed) {
    const text = 'BOLTS FAIL';
    ctx.labels.push({ text, color: t.overstressColor, candidates: jointLabelCandidates(plate, centre, near, j.at, text, t.labelSize), priority: -1 });
  }
  if (j.stressLabel) {
    const text = `τ ${j.stressLabel}`;
    ctx.labels.push({
      text,
      color: j.failed ? t.overstressColor : mix(t.boltPlateColor, style.ink, 0.5),
      candidates: jointLabelCandidates(plate, centre, near, j.at, text, t.labelSize),
      // A failing joint's stress is essential; otherwise it yields to point numbers and forces.
      priority: j.failed ? -0.9 : 1.5,
    });
  }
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
  const bottom = groundY + 3.6;
  ctx.supportBase.set(s.node, { x: apex.x, bottom, mid: apex.y + h / 2, half: w * 0.95 });
  ctx.placer.addObstacle([
    { x: apex.x - w * 0.95, y: apex.y },
    { x: apex.x + w * 0.95, y: apex.y },
    { x: apex.x + w * 0.95, y: bottom },
    { x: apex.x - w * 0.95, y: bottom },
  ]);
}

function drawArrow(ctx: Ctx, from: Pt, to: Pt, color: string, layer: number, rng: ReturnType<typeof createRng>, label?: string, kind: 'load' | 'reaction' = 'load'): void {
  const { style, t } = ctx;
  pushStrokes(ctx, sketchyArrow(from, to, style, rng, { width: t.arrowWidth, color, alpha: 0.95, layer, headAngle: 0.42 }));
  ctx.placer.addPolyline([from, to], 1.6);
  if (label) {
    const dx = from.x - to.x;
    const dy = from.y - to.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const size = t.labelSize;
    const w = (label.length * 0.5 * size) / 2;
    // Beyond the tail, then beside the tail on either side.
    const candidates: LabelCandidate[] = [
      { at: { x: from.x + ux * size * 0.9, y: from.y + uy * size * 0.9 }, rotation: 0 },
      { at: { x: from.x + w + size * 0.6, y: from.y }, rotation: 0 },
      { at: { x: from.x - w - size * 0.6, y: from.y }, rotation: 0 },
    ];
    ctx.labels.push({ text: label, color, candidates, priority: kind === 'reaction' ? 0 : 3 });
  }
}

/** Split a polyline into the pieces that lie outside the given x intervals. */
function clipOutsideX(points: Pt[], holes: [number, number][]): Pt[][] {
  if (!holes.length) return [points];
  const inHole = (x: number): boolean => holes.some(([a, b]) => x > a && x < b);
  const pieces: Pt[][] = [];
  let cur: Pt[] = [];
  const cut = (p: Pt, q: Pt, x: number): Pt => {
    const u = (x - p.x) / (q.x - p.x || 1);
    return { x, y: p.y + (q.y - p.y) * u };
  };
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (!inHole(p.x)) cur.push(p);
    const q = points[i + 1];
    if (!q) break;
    // Hole edges crossed by this segment, in order along it.
    const xs = holes.flat().filter((x) => (x - p.x) * (x - q.x) < 0).sort((a, b) => (q.x > p.x ? a - b : b - a));
    for (const x of xs) {
      const c = cut(p, q, x);
      if (cur.length) {
        cur.push(c);
        pieces.push(cur);
        cur = [];
      } else cur = [c];
    }
  }
  if (cur.length) pieces.push(cur);
  return pieces.filter((pc) => pc.length >= 2 && Math.abs(pc[pc.length - 1]!.x - pc[0]!.x) > 3);
}

/** Vertical clearance above / below a board of `depth` whose centreline runs along `dir`. */
function verticalClearance(depth: number, dir: Pt, gap: number): number {
  return depth / 2 / Math.max(0.25, Math.abs(dir.x)) + gap;
}

function drawLoadBand(ctx: Ctx, band: VizFrame['loadBands'][number], index: number, labelIt: boolean): void {
  const { style, t } = ctx;
  if (band.along.length < 2) return;
  const rng = ctx.root.fork('band', index);
  const layer = LAYER.loads + index * 0.01;
  const depth = band.depth ?? t.defaultDepth;
  // Bottom chord loads (ceiling) hang below the chord so their arrows never cross the webs; others
  // sit above the member. Either way the arrows stop short of the lumber.
  const hang = band.role === 'bottomChord' && band.height > 0;
  const base = band.along.map(toWorld);
  const shifted = base.map((p, i) => {
    const a = base[Math.max(0, i - 1)]!;
    const b = base[Math.min(base.length - 1, i + 1)]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const c = verticalClearance(depth, { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, t.arrowClearance);
    return { x: p.x, y: hang ? p.y + c : p.y - Math.sign(band.height || 1) * c };
  });
  // Keep hanging bands clear of the supports at the bearings.
  const holes: [number, number][] = hang
    ? [...ctx.supportBase.values()].map((sb) => [sb.x - sb.half - t.arrowClearance, sb.x + sb.half + t.arrowClearance])
    : [];
  const h = Math.abs(band.height);
  const pieces = clipOutsideX(shifted, holes);
  let longest: { line: Pt[]; far: Pt[]; len: number } | null = null;
  pieces.forEach((line, pi) => {
    // `line` is where the heads stop; `far` is where the tails start.
    const far = line.map((p) => ({ x: p.x, y: hang ? p.y + h : band.height > 0 ? p.y - h : p.y + h }));
    ctx.out.push({ kind: 'fill', polygon: [...far, ...line.slice().reverse()], color: '#7fa2d0', alpha: 0.16, layer });
    for (let i = 0; i + 1 < line.length; i++) ctx.placer.addObstacle([line[i]!, line[i + 1]!, far[i + 1]!, far[i]!]);
    const prng = rng.fork('piece', pi);
    const tailLine = hang ? line : far;
    const headLine = hang ? far : line;
    pushStrokes(ctx, sketchyPolyline(far, style, prng.fork('top'), { width: 0.55, color: t.loadColor, alpha: 0.9, layer: layer + 0.001 }));
    let total = 0;
    for (let i = 0; i + 1 < line.length; i++) total += Math.hypot(line[i + 1]!.x - line[i]!.x, line[i + 1]!.y - line[i]!.y);
    const n = Math.max(2, Math.round(total / t.loadSpacing) + 1);
    for (let k = 0; k < n; k++) {
      const u = k / (n - 1);
      drawArrowShaft(ctx, along(tailLine, u).p, along(headLine, u).p, t.loadColor, layer + 0.002, prng.fork('a', k));
    }
    if (!longest || total > longest.len) longest = { line, far, len: total };
  });
  const best = longest as { line: Pt[]; far: Pt[]; len: number } | null;
  if (band.label && labelIt && best) {
    const size = t.labelSize;
    const out = hang ? 1 : -1; // away from the member
    // Follow the band's slope, just outside its far edge.
    const candidates: LabelCandidate[] = [0.5, 0.3, 0.7, 0.15, 0.85].map((u) => {
      const { p, dir } = along(best.far, u);
      const rotation = readableAngle(Math.atan2(dir.y, dir.x));
      let nx = -Math.sin(rotation);
      let ny = Math.cos(rotation);
      if (Math.sign(ny) !== out) {
        nx = -nx;
        ny = -ny;
      }
      const off = size * 0.9;
      return { at: { x: p.x + nx * off, y: p.y + ny * off }, rotation };
    });
    ctx.labels.push({ text: band.label, color: t.loadColor, candidates, priority: 2 });
  }
}

/** An arrow without a label that does not register itself as a label obstacle (the band does). */
function drawArrowShaft(ctx: Ctx, from: Pt, to: Pt, color: string, layer: number, rng: ReturnType<typeof createRng>): void {
  pushStrokes(ctx, sketchyArrow(from, to, ctx.style, rng, { width: ctx.t.arrowWidth, color, alpha: 0.95, layer, headAngle: 0.42 }));
}

function drawLabels(ctx: Ctx): void {
  const { style, t } = ctx;
  const order = ctx.labels.map((l, i) => ({ l, i })).sort((a, b) => a.l.priority - b.l.priority || a.i - b.i);
  order.forEach(({ l }, k) => {
    const size = l.size ?? t.labelSize;
    const arrowLen = size * 1.15;
    const gap = size * 0.25;
    const placed = ctx.placer.place(l.text, size, l.candidates, l.force ? arrowLen + gap : 0);
    if (!placed) return;
    if (l.circled) {
      const c = placed.candidate.at;
      const r = Math.max(size * 0.72, (l.text.length * CHAR_WIDTH * size) / 2 + size * 0.3);
      ctx.out.push({ kind: 'fill', polygon: circlePoly(c, r), color: style.paper, alpha: 0.95, layer: LAYER.labels - 1 + k * 0.0001 });
      pushStrokes(ctx, sketchyCircle(c, r, { ...style, wobble: style.wobble * 0.3 }, ctx.root.fork('pp', k), { width: 0.4, alpha: 0.85, layer: LAYER.labels - 0.9, passes: 1 }));
    } else {
      // Paper backing so the text reads cleanly over the grid.
      ctx.out.push({ kind: 'fill', polygon: placed.box, color: style.paper, alpha: 0.85, layer: LAYER.labels - 1 + k * 0.0001 });
    }
    ctx.out.push({
      kind: 'text',
      at: placed.candidate.at,
      text: l.text,
      size,
      color: l.color,
      align: 'center',
      rotation: placed.candidate.rotation,
      layer: LAYER.labels,
    });
    if (l.force) drawForceArrows(ctx, placed.candidate, l.text, l.force, arrowLen, gap, k);
  });
}

/**
 * Two small arrows either side of a force label, along the member: pointing in at the number for
 * compression (the member is squeezed), pointing out for tension (it is pulled apart).
 */
function drawForceArrows(
  ctx: Ctx,
  c: LabelCandidate,
  text: string,
  force: 'compression' | 'tension',
  arrowLen: number,
  gap: number,
  k: number,
): void {
  const { t, style } = ctx;
  const hw = (text.length * CHAR_WIDTH * t.labelSize) / 2 + gap;
  const cos = Math.cos(c.rotation);
  const sin = Math.sin(c.rotation);
  const at = (x: number): Pt => ({ x: c.at.x + x * cos, y: c.at.y + x * sin });
  const color = force === 'compression' ? t.compressionColor : t.tensionColor;
  const rng = ctx.root.fork('force', k);
  for (const side of [-1, 1]) {
    const inner = at(side * hw);
    const outer = at(side * (hw + arrowLen));
    const [from, to] = force === 'compression' ? [outer, inner] : [inner, outer];
    pushStrokes(
      ctx,
      sketchyArrow(from, to, { ...style, passes: 1 }, rng.fork('a', side), {
        width: t.arrowWidth * 0.9,
        color,
        alpha: 1,
        layer: LAYER.labels - 0.5,
        headLength: arrowLen * 0.45,
        headAngle: 0.5,
        wobble: 0.15,
        overshootStart: 0,
      }),
    );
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
  const ctx: Ctx = { style, t, out: [], root: createRng(style.seed), placer: new LabelPlacer(), labels: [], supportBase: new Map() };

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

  frame.joints.forEach((j, i) => {
    drawJoint(ctx, frame, j, i);
    const c = toWorld(j.at);
    ctx.placer.addObstacle([{ x: c.x - 4, y: c.y - 4 }, { x: c.x + 4, y: c.y - 4 }, { x: c.x + 4, y: c.y + 4 }, { x: c.x - 4, y: c.y + 4 }]);
  });
  frame.supports.forEach((s, i) => drawSupport(ctx, frame, s, i));
  // Panel point numbers: small circled numbers just off each joint, wherever there is room.
  for (const pp of frame.panelPoints ?? []) {
    const c = toWorld(pp.at);
    const size = t.labelSize * 0.8;
    const candidates: LabelCandidate[] = [];
    for (const rad of [size * 1.6, size * 2.4, size * 3.3, size * 4.4, size * 5.6]) {
      for (const a of [-90, -45, -135, 0, 180, 45, 135, 90, -67.5, -112.5, -22.5, -157.5, 22.5, 157.5, 67.5, 112.5]) {
        const r = (a * Math.PI) / 180;
        candidates.push({ at: { x: c.x + Math.cos(r) * rad, y: c.y + Math.sin(r) * rad }, rotation: 0 });
      }
    }
    ctx.labels.push({ text: String(pp.number), color: style.ink, candidates, priority: 0.5, circled: true, size });
  }

  // Label each distinct distributed load once (on its longest band), not on every member.
  const bandLen = (b: VizFrame['loadBands'][number]): number =>
    b.along.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - b.along[i - 1]!.x, p.y - b.along[i - 1]!.y) : 0), 0);
  const labelled = new Map<string, number>();
  frame.loadBands.forEach((b, i) => {
    if (!b.label) return;
    const key = `${b.label}|${b.role === 'bottomChord'}`;
    const prev = labelled.get(key);
    if (prev === undefined || bandLen(b) > bandLen(frame.loadBands[prev]!)) labelled.set(key, i);
  });
  const labelledSet = new Set(labelled.values());
  frame.loadBands.forEach((b, i) => drawLoadBand(ctx, b, i, labelledSet.has(i)));
  frame.arrows.forEach((a, i) => {
    const reaction = a.kind === 'reaction';
    const rng = ctx.root.fork('arrow', i);
    const [from, to] = clearArrow(ctx, frame, a);
    drawArrow(
      ctx,
      from,
      to,
      reaction ? t.reactionColor : t.loadColor,
      (reaction ? LAYER.reactions : LAYER.loads + 0.5) + i * 0.001,
      rng,
      a.label,
      a.kind,
    );
  });

  drawLabels(ctx);
  if (frame.message) drawMessage(ctx, frame, frame.message);

  return ctx.out.filter(isFinite_).sort((a, b) => a.layer - b.layer);
}

/**
 * Move an arrow so its head stops short of what it acts on: reactions end below (or beside) the
 * drawn support, point loads end just off the lumber. Returns world coordinates.
 */
function clearArrow(ctx: Ctx, frame: VizFrame, a: VizFrame['arrows'][number]): [Pt, Pt] {
  const { t } = ctx;
  const from = toWorld(a.from);
  const to = toWorld(a.to);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  if (a.kind === 'reaction') {
    const s = frame.supports.find((q) => Math.hypot(q.at.x - a.to.x, q.at.y - a.to.y) < 1e-6);
    const base = s && ctx.supportBase.get(s.node);
    if (base) {
      const head =
        Math.abs(uy) >= Math.abs(ux)
          ? { x: to.x, y: uy < 0 ? base.bottom + t.arrowClearance : to.y - t.arrowClearance }
          : { x: base.x - Math.sign(ux) * (base.half + t.arrowClearance), y: base.mid };
      return [{ x: head.x - ux * len, y: head.y - uy * len }, head];
    }
  }
  const near = connectedMembers(frame, a.to);
  const depth = Math.max(t.defaultDepth, ...near.map((m) => m.depth));
  const back = depth * 0.65 + t.arrowClearance;
  return [
    { x: from.x - ux * back, y: from.y - uy * back },
    { x: to.x - ux * back, y: to.y - uy * back },
  ];
}

function isFinite_(c: DrawCommand): boolean {
  if (!Number.isFinite(c.layer)) return false;
  if (c.kind === 'text') return finite(c.at) && Number.isFinite(c.size) && Number.isFinite(c.rotation);
  const pts = c.kind === 'stroke' ? c.points : c.polygon;
  return pts.every(finite);
}

