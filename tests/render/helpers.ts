import type { DrawCommand, Pt, SketchStyle, VizFrame, VizMember } from '@/viz/types';

export const STYLE: SketchStyle = {
  seed: 42,
  wobble: 0.9,
  passes: 2,
  overshoot: 2.2,
  ink: '#2b2723',
  paper: '#f4eddc',
  hatchSpacing: 1.7,
};

export function distToLine(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function allPoints(c: DrawCommand): Pt[] {
  if (c.kind === 'stroke') return c.points;
  if (c.kind === 'fill') return c.polygon;
  return [c.at];
}

const P = (x: number, y: number): Pt => ({ x, y });

function member(id: string, role: VizMember['role'], a: Pt, b: Pt, extra: Partial<VizMember> = {}): VizMember {
  const n = 4;
  const line = (sag: number): Pt[] =>
    Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n;
      return P(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - sag * Math.sin(Math.PI * t));
    });
  return {
    member: id,
    role,
    depth: 3.5,
    centerline: line(1.5),
    undeformed: line(0),
    segmentColors: [0, 1, 1, 2].map((band) => ({ band, color: ['#6fa3d8', '#e6d27a', '#d9593f'][band]! })),
    selected: false,
    intensity: 0.5,
    ...extra,
  };
}

/** A small triangle truss, 120 x 40 inches, with every kind of element present. */
export function smallFrame(): VizFrame {
  return {
    members: [
      member('bot', 'bottomChord', P(0, 0), P(120, 0), { label: '900 T' }),
      member('top', 'topChord', P(0, 0), P(60, 40), { selected: true }),
      member('web', 'web', P(60, 0), P(60, 40), { overstressed: true }),
    ],
    joints: [
      { node: 'a', at: P(0, 0), connection: 'plate' },
      { node: 'b', at: P(60, 0), connection: 'bolted' },
      { node: 'c', at: P(60, 40), connection: 'plate', plate: [P(55, 36), P(65, 36), P(65, 44), P(55, 44)] },
    ],
    supports: [
      { node: 'a', at: P(0, 0), type: 'pin' },
      { node: 'd', at: P(120, 0), type: 'roller' },
    ],
    arrows: [
      { from: P(60, 80), to: P(60, 46), kind: 'load', label: '300 lb' },
      { from: P(0, -30), to: P(0, -4), kind: 'reaction', label: '150 lb' },
    ],
    loadBands: [{ along: [P(0, 4), P(60, 44)], height: 20, label: '35 psf' }],
    legend: null,
    exaggeration: 10,
    maxDeflection: 0.4,
    bounds: { x0: 0, x1: 120, y0: -30, y1: 90 },
  };
}
