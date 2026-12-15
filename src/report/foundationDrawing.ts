/**
 * Plan of the footings as DrawCommands (world coordinates: inches, y DOWN, the same contract as the other report drawings), so the
 * PDF draws it as vectors: the footings to scale with their sizes written next to them, the building outline, and the front gable
 * (y = 0) at the bottom of the page. Pure; no DOM. The same layout as the plan sketch of the Foundation tab (building/foundation/sketch.ts).
 */
import type { FootingShape } from '@/building/contract';
import { layoutRebar, type RebarOptions } from '@/building/foundation/rebarLayout';
import { sideView, type SideStyle } from '@/building/foundation/rebarSide';
import type { FoundationResult } from '@/building/foundation';
import type { DrawCommand, Pt } from '@/viz/types';
import { boundsOf } from './drawing';
import type { ReportDrawing } from './types';

const INK = '#22201c';
const CONCRETE = '#d8d4c8';
const FAIL = '#f2b8a8';
const CENTRE = '#b5541c';
const OUTLINE = '#8a8578';

export function foundationDrawing(result: FoundationResult, span: number, length: number): ReportDrawing {
  const out: DrawCommand[] = [];
  const Y = (y: number): number => length - y;
  const ok = new Map(result.footings.map((f) => [f.id, f.ok]));
  const stroke = (points: Pt[], color: string, width: number, layer: number, alpha = 1): void => {
    out.push({ kind: 'stroke', points, width, color, alpha, layer });
  };
  // Building outline (outside faces of the walls).
  stroke([{ x: 0, y: Y(0) }, { x: span, y: Y(0) }, { x: span, y: Y(length) }, { x: 0, y: Y(length) }, { x: 0, y: Y(0) }], OUTLINE, 1, 0);
  const size = Math.max(6, Math.max(span, length) / 55);
  const footing = (f: FootingShape): void => {
    const fill = ok.get(f.id) === false ? FAIL : CONCRETE;
    let poly: Pt[];
    if (f.kind === 'pier' && f.base?.shape !== 'square') {
      // A round pier or a bell footing: the circle as a polygon.
      const r = (f.base?.shape === 'bell' ? f.base.width : (f.diameter ?? f.width)) / 2;
      poly = Array.from({ length: 24 }, (_, i) => ({ x: f.x0 + r * Math.cos((2 * Math.PI * i) / 24), y: f.y0 + r * Math.sin((2 * Math.PI * i) / 24) }));
    } else if (f.kind === 'spread' || f.kind === 'pier') {
      const hx = f.width / 2;
      const hy = f.length / 2;
      poly = [{ x: f.x0 - hx, y: f.y0 - hy }, { x: f.x0 + hx, y: f.y0 - hy }, { x: f.x0 + hx, y: f.y0 + hy }, { x: f.x0 - hx, y: f.y0 + hy }];
    } else {
      const dx = f.x1 - f.x0;
      const dy = f.y1 - f.y0;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * (f.width / 2);
      const ny = (dx / len) * (f.width / 2);
      poly = [{ x: f.x0 + nx, y: f.y0 + ny }, { x: f.x1 + nx, y: f.y1 + ny }, { x: f.x1 - nx, y: f.y1 - ny }, { x: f.x0 - nx, y: f.y0 - ny }];
    }
    const pts = poly.map((p) => ({ x: p.x, y: Y(p.y) }));
    out.push({ kind: 'fill', polygon: pts, color: fill, alpha: 1, layer: 1 });
    stroke([...pts, pts[0]!], INK, 0.8, 2);
    if (f.kind === 'strip' || f.kind === 'grade-beam') stroke([{ x: f.x0, y: Y(f.y0) }, { x: f.x1, y: Y(f.y1) }], CENTRE, 0.6, 3);
    for (const q of f.pilasters ?? []) {
      const qp = [{ x: q.x - q.sx / 2, y: Y(q.y - q.sy / 2) }, { x: q.x + q.sx / 2, y: Y(q.y - q.sy / 2) }, { x: q.x + q.sx / 2, y: Y(q.y + q.sy / 2) }, { x: q.x - q.sx / 2, y: Y(q.y + q.sy / 2) }];
      stroke([...qp, qp[0]!], INK, 0.6, 3);
    }
  };
  for (const f of result.shapes) footing(f);
  for (const d of result.footings) {
    const f = d.shape;
    const isPt = d.kind === 'spread' || d.kind === 'pier';
    const label = isPt ? `${Math.round(f.width)}` : `${d.kind === 'strip' ? 'strip' : 'footing'} ${Math.round(f.width)} in`;
    const cx = (f.x0 + f.x1) / 2;
    const cy = (f.y0 + f.y1) / 2;
    // Spread footings are labelled above the pad, strips and beams beside the centre line.
    const at = isPt ? { x: cx, y: Y(cy) - f.length / 2 - size * 0.8 } : { x: cx + (f.x0 === f.x1 ? f.width / 2 + size * 0.4 : 0), y: Y(cy) - (f.x0 === f.x1 ? 0 : f.width / 2 + size) };
    out.push({ kind: 'text', at, text: label, size, color: INK, align: isPt ? 'center' : f.x0 === f.x1 ? 'left' : 'center', rotation: 0, layer: 4 });
  }
  out.push({ kind: 'text', at: { x: span / 2, y: Y(0) + size * 3 }, text: 'Front gable end (y = 0)', size, color: OUTLINE, align: 'center', rotation: 0, layer: 4 });
  return { commands: out, bounds: boundsOf(out) };
}

const SIDE_COLOR: Record<SideStyle, { color: string; width: number }> = {
  concrete: { color: INK, width: 1.1 },
  break: { color: INK, width: 0.9 },
  bar: { color: '#6d7480', width: 2.4 },
  lap: { color: '#3d5266', width: 2.4 },
  stirrup: { color: '#8a5a2b', width: 0.9 },
  dowel: { color: '#2f6f4f', width: 1.8 },
  anchor: { color: CENTRE, width: 2.6 },
  post: { color: INK, width: 1.2 },
  dim: { color: INK, width: 0.6 },
  pilaster: { color: INK, width: 0.8 },
};

/**
 * Side view along the longest continuous footing (or strip) as DrawCommands (x along the footing with the breaks closed up, y DOWN, inches), from the
 * same rebar layout as the 3D view and the Foundation tab: the concrete, the longitudinal bars with their laps, every stirrup over its zone, the
 * dowels with their hooks, the posts and anchor rods, dimensioned. Undefined when the foundation has no continuous footing or strip.
 */
export function foundationSideDrawing(result: FoundationResult, rebar: RebarOptions = {}): ReportDrawing | undefined {
  const layout = layoutRebar(result.footings, rebar);
  const rf = layout.footings.filter((f) => f.kind === 'grade-beam' || f.kind === 'strip').sort((a, b) => b.frame.length - a.frame.length)[0];
  const view = rf ? sideView(rf) : null;
  if (!rf || !view) return undefined;
  const out: DrawCommand[] = [];
  const unit = Math.max(0.3, (view.bounds.x1 - view.bounds.x0) / 700);
  const P = (x: number, z: number): Pt => ({ x, y: -z });
  for (const f of view.fills) out.push({ kind: 'fill', polygon: [P(f.x0, f.z0), P(f.x1, f.z0), P(f.x1, f.z1), P(f.x0, f.z1)], color: f.stem ? '#c4bfae' : CONCRETE, alpha: 1, layer: 1 });
  for (const l of view.lines) {
    const s = SIDE_COLOR[l.style];
    out.push({ kind: 'stroke', points: [P(l.x0, l.z0), P(l.x1, l.z1)], width: s.width * unit * 0.6, color: s.color, alpha: 1, layer: l.style === 'concrete' || l.style === 'break' ? 2 : l.style === 'stirrup' ? 3 : 4 });
  }
  for (const d of view.dots) {
    const r = Math.max(d.r, unit * 0.9);
    out.push({ kind: 'fill', polygon: Array.from({ length: 8 }, (_, i) => P(d.x + r * Math.cos((Math.PI * i) / 4), d.z + r * Math.sin((Math.PI * i) / 4))), color: '#6d7480', alpha: 1, layer: 4 });
  }
  for (const t of view.texts) out.push({ kind: 'text', at: P(t.x, t.z), text: t.text, size: (t.style === 'label' ? 7.5 : 6.5) * unit, color: t.style === 'dim' ? '#5a544a' : INK, align: t.align, rotation: 0, layer: 5 });
  out.push({ kind: 'text', at: P(view.bounds.x0, view.bounds.z1), text: `${rf.label}: ${(rf.frame.length / 12).toFixed(1)} ft long, side view`, size: 8 * unit, color: INK, align: 'left', rotation: 0, layer: 5 });
  return { commands: out, bounds: boundsOf(out) };
}
