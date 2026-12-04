/**
 * Draw commands for the collapse: one command list per falling member (in the member's own
 * coordinates, origin at its centre, so a Phaser object can be moved and rotated with its body),
 * plus the static scene (grid, supports, walls, floor). Pure: only the sketch renderer is used.
 */
import type { DrawCommand, Pt, SketchStyle, VizFrame, VizJoint, VizMember } from '@/viz/types';
import { LAYER, renderFrame } from '@/render/sketch/renderFrame';
import { createRng } from '@/render/sketch/rng';
import { sketchyPolyline } from '@/render/sketch/strokes';
import { mix } from '@/render/sketch/color';
import { WALL_HALF_WIDTH, WALL_TOP_OFFSET, type CollapseModel } from './model';

/** Move every point of the commands by (dx, dy). */
export function translateCommands(commands: readonly DrawCommand[], dx: number, dy: number): DrawCommand[] {
  const mv = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
  return commands.map((c) => {
    if (c.kind === 'stroke') return { ...c, points: c.points.map(mv) };
    if (c.kind === 'fill') return { ...c, polygon: c.polygon.map(mv) };
    return { ...c, at: mv(c.at) };
  });
}

/** A frame containing only the given members and joints, with no labels, ghosts, arrows or legend. */
function slice(frame: VizFrame, members: VizMember[], joints: VizJoint[], supports: VizFrame['supports'] = []): VizFrame {
  const bare = members.map((m) => {
    const c: VizMember = { ...m, undeformed: [], selected: false };
    delete c.label;
    delete c.force;
    return c;
  });
  const { message: _message, failure: _failure, failures: _failures, ...rest } = frame;
  void _message;
  void _failure;
  void _failures;
  return { ...rest, members: bare, joints, supports, arrows: [], loadBands: [], legend: null };
}

const inBand = (c: DrawCommand, lo: number, hi: number): boolean => c.kind !== 'text' && c.layer >= lo && c.layer < hi;

/**
 * Commands per body id, relative to the body's centre: the board itself, plus the plates (and
 * bolts) of the joints it carries. The failed joint's bolts are left off: they fly off separately.
 */
export function pieceCommands(source: VizFrame, model: CollapseModel, style: SketchStyle): Map<string, DrawCommand[]> {
  // The model's own frame: members that break are already cut into pieces.
  const frame = model.frame ?? source;
  const out = new Map<string, DrawCommand[]>();
  const byMember = new Map(frame.members.map((m) => [m.member, m]));
  for (const b of model.bodies) {
    const m = byMember.get(b.member);
    if (!m) continue;
    const cmds = renderFrame(slice(frame, [m], []), style).filter((c) => inBand(c, LAYER.boards, LAYER.joints));
    out.set(b.id, translateCommands(cmds, -b.x, -b.y));
  }
  const bodies = new Map(model.bodies.map((b) => [b.id, b]));
  for (const n of model.nodes) {
    const joint = frame.joints.find((j) => j.node === n.node);
    const hub = bodies.get(n.hub);
    if (!joint || !hub) continue;
    const members = n.members.map((id) => byMember.get(id)).filter((m): m is VizMember => !!m);
    const shown: VizJoint = n.failed ? { ...joint, bolts: [], failed: false } : joint;
    const cmds = renderFrame(slice(frame, members, [shown]), style).filter((c) => inBand(c, LAYER.joints, LAYER.supports));
    out.set(hub.id, [...(out.get(hub.id) ?? []), ...translateCommands(cmds, -hub.x, -hub.y)]);
  }
  return out;
}

/** Wall posts under the supports and the floor, in the sketch look (world coordinates). */
export function floorCommands(model: CollapseModel, style: SketchStyle): DrawCommand[] {
  const out: DrawCommand[] = [];
  const rng = createRng(style.seed).fork('collapse-floor');
  const { top, x0, x1 } = model.floor;
  const wallFill = mix(style.paper, style.ink, 0.1);
  const layer = LAYER.supports - 1;
  for (const s of model.supports) {
    const half = WALL_HALF_WIDTH;
    const y0 = s.at.y + WALL_TOP_OFFSET;
    if (y0 >= top) continue;
    const post: Pt[] = [
      { x: s.at.x - half, y: y0 },
      { x: s.at.x + half, y: y0 },
      { x: s.at.x + half, y: top },
      { x: s.at.x - half, y: top },
    ];
    out.push({ kind: 'fill', polygon: post, color: wallFill, alpha: 1, layer });
    const r = rng.fork('post', s.node);
    for (const side of [-1, 1]) {
      out.push(...sketchyPolyline([{ x: s.at.x + side * half, y: y0 }, { x: s.at.x + side * half, y: top }], style, r.fork(side), { width: 0.7, alpha: 0.85, layer }));
    }
    for (let y = y0 + 6; y < top - 2; y += 7) {
      out.push({ kind: 'stroke', points: [{ x: s.at.x - half + 1.5, y: y + 3 }, { x: s.at.x + half - 1.5, y }], width: 0.16, color: style.ink, alpha: 0.35, layer });
    }
  }
  out.push(...sketchyPolyline([{ x: x0, y: top }, { x: x1, y: top }], style, rng.fork('line'), { width: 1.1, alpha: 0.95, layer }));
  for (let x = x0 + 2; x < x1; x += 6.5) {
    const j = rng.fork('tick', x).range(-0.8, 0.8);
    out.push({ kind: 'stroke', points: [{ x: x + 4, y: top + 0.6 }, { x: x - 0.5 + j, y: top + 6.5 }], width: 0.2, color: style.ink, alpha: 0.5, layer });
  }
  return out;
}

/** Everything that stays put during the collapse: grid, supports (but not the truss), walls, floor. */
export function sceneCommands(frame: VizFrame, model: CollapseModel, style: SketchStyle): DrawCommand[] {
  // The members stay in the frame so the supports are sized to the lumber; their strokes are dropped.
  const all = renderFrame(slice(frame, frame.members, [], frame.supports), style);
  const keep = all.filter((c) => c.kind !== 'text' && (c.layer <= LAYER.grid || (c.layer >= LAYER.supports && c.layer < LAYER.loads)));
  return [...keep, ...floorCommands(model, style)];
}
