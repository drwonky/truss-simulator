/**
 * Label placement for the shop drawing: find a free spot for a block of text near a piece, away from
 * the boards, the text and the lines already on the drawing, and join it to the piece with a leader
 * when it ends up away from it. Pure geometry on DrawCommands (any coordinate system, y down).
 */
import type { DrawCommand, Pt } from '@/viz/types';

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/* Helvetica advance widths (per 1000 em) for the characters a shop drawing uses; anything else counts as 556. */
const W: Record<string, number> = {
  ' ': 278, '!': 278, '"': 355, "'": 191, '(': 333, ')': 333, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278, ':': 278, '=': 584, '°': 400, 'x': 500, '×': 584,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, y: 500, z: 500,
};

/** Width of a text in Helvetica at `size`, in the same unit as size. */
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) w += W[ch] ?? 556;
  return (w * size) / 1000;
}

/** The text of a command as a rotated rectangle (4 corners). */
export function textBox(c: Extract<DrawCommand, { kind: 'text' }>): Pt[] {
  const w = textWidth(c.text, c.size);
  const left = c.align === 'left' ? 0 : c.align === 'right' ? -w : -w / 2;
  const cos = Math.cos(c.rotation);
  const sin = Math.sin(c.rotation);
  const h = c.size * 0.55;
  return ([[left, -h], [left + w, -h], [left + w, h], [left, h]] as const).map(([u, v]) => ({ x: c.at.x + u * cos - v * sin, y: c.at.y + u * sin + v * cos }));
}

export type Obstacle = { kind: 'poly'; pts: Pt[]; box: Rect } | { kind: 'seg'; a: Pt; b: Pt; box: Rect };

const boxOf = (pts: Pt[]): Rect => ({ x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)) });

/** Everything on a drawing that a label must stay clear of: fills (boards, patches, circles), text, and the lines of dimensions (not the board outlines, the fills cover them). */
export function obstaclesOf(commands: readonly DrawCommand[]): Obstacle[] {
  const out: Obstacle[] = [];
  for (const c of commands) {
    if (c.kind === 'fill') {
      if (c.polygon.length >= 3) out.push({ kind: 'poly', pts: c.polygon, box: boxOf(c.polygon) });
    } else if (c.kind === 'text') {
      if (c.text.trim() === '') continue;
      const pts = textBox(c);
      out.push({ kind: 'poly', pts, box: boxOf(pts) });
    } else if (c.layer >= 50) {
      for (let i = 0; i + 1 < c.points.length; i++) out.push({ kind: 'seg', a: c.points[i]!, b: c.points[i + 1]!, box: boxOf([c.points[i]!, c.points[i + 1]!]) });
    }
  }
  return out;
}

const overlapBox = (a: Rect, b: Rect): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Convex polygon against an axis-aligned rectangle (separating axis test). */
function polyHitsRect(pts: Pt[], r: Rect): boolean {
  const box = boxOf(pts);
  if (!overlapBox(box, r)) return false;
  const rc = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    const n = { x: -(q.y - p.y), y: q.x - p.x };
    if (Math.abs(n.x) + Math.abs(n.y) < 1e-12) continue;
    const pr = pts.map((v) => n.x * v.x + n.y * v.y);
    const rr = rc.map((v) => n.x * v.x + n.y * v.y);
    if (Math.max(...pr) <= Math.min(...rr) || Math.max(...rr) <= Math.min(...pr)) return false;
  }
  return true;
}

function segHitsRect(a: Pt, b: Pt, r: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - r.x0], [dx, r.x1 - a.x], [-dy, a.y - r.y0], [dy, r.y1 - a.y]] as const) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

export function hitsObstacle(r: Rect, o: Obstacle): boolean {
  if (!overlapBox(o.box, r)) return false;
  return o.kind === 'poly' ? polyHitsRect(o.pts, r) : segHitsRect(o.a, o.b, r);
}

function segSeg(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/** Does the segment ab cross the polygon's outline or lie inside it? */
function segCrossesPoly(a: Pt, b: Pt, pts: Pt[]): boolean {
  for (let i = 0; i < pts.length; i++) if (segSeg(a, b, pts[i]!, pts[(i + 1) % pts.length]!)) return true;
  return false;
}

/** Nearest point to p on the segment ab. */
export function nearestOnSegment(p: Pt, a: Pt, b: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** Nearest point to p on the outline of a polygon. */
export function nearestOnPolygon(p: Pt, poly: Pt[]): Pt {
  let best = poly[0]!;
  let bd = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const q = nearestOnSegment(p, poly[i]!, poly[(i + 1) % poly.length]!);
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  return best;
}

export interface LabelRequest {
  id: string;
  /** Text blocks to try in order (a full label, then shorter ones when there is no room for it). */
  variants: string[][];
  size: number;
  /** The thing the label belongs to: a segment (a piece's centerline) or a point (a joint, a === b). */
  target: { a: Pt; b: Pt };
  /** The outline of the thing; a leader may cross it without penalty. */
  outline?: Pt[];
  /** Other things a label could be mistaken for (their segments): a spot nearer to one of them than to the target is avoided. */
  others?: { a: Pt; b: Pt }[];
}

export interface Placement {
  id: string;
  /** Which variant was placed. */
  variant: number;
  /** Rectangle of the text block (with its clear margin). */
  rect: Rect;
  /** Text lines with the left end and vertical middle of each. */
  lines: { text: string; at: Pt }[];
  /** Leader from the block to the target, or null when the block touches it. */
  leader: [Pt, Pt] | null;
}

export interface PlaceOptions {
  region: Rect;
  /** Grid step of the search, and the clear space kept around a label. */
  step: number;
  margin: number;
  /** Outlines a leader should not cross if it can be helped. */
  boards: Pt[][];
}

/**
 * Place the requests in order. Each goes to the free spot nearest its target (tried on a grid) whose
 * leader crosses no other board; null when no spot is free for any variant.
 */
export function placeLabels(requests: readonly LabelRequest[], obstacles: Obstacle[], opt: PlaceOptions): (Placement | null)[] {
  const placed: Obstacle[] = [];
  const out: (Placement | null)[] = [];
  for (const rq of requests) {
    const obs = [...obstacles, ...placed];
    let result: Placement | null = null;
    for (const [vi, block] of rq.variants.entries()) {
      const w = Math.max(...block.map((l) => textWidth(l, rq.size)));
      const lh = rq.size * 1.28;
      const h = block.length * lh;
      const cands: { c: Pt; d: number; near: Pt }[] = [];
      const mid = { x: (rq.target.a.x + rq.target.b.x) / 2, y: (rq.target.a.y + rq.target.b.y) / 2 };
      for (let x = opt.region.x0 + w / 2; x <= opt.region.x1 - w / 2; x += opt.step) {
        for (let y = opt.region.y0 + h / 2; y <= opt.region.y1 - h / 2; y += opt.step) {
          const c = { x, y };
          const near = nearestOnSegment(c, rq.target.a, rq.target.b);
          // Distance from the block's edge (not its centre) to the target, so wide labels are not pushed away.
          const dx = Math.max(Math.abs(c.x - near.x) - w / 2, 0);
          const dy = Math.max(Math.abs(c.y - near.y) - h / 2, 0);
          cands.push({ c, d: Math.hypot(dx, dy) + 0.02 * Math.hypot(c.x - mid.x, c.y - mid.y), near });
        }
      }
      cands.sort((p, q) => p.d - q.d);
      let best: { cand: (typeof cands)[number]; rect: Rect; cost: number } | null = null;
      let tried = 0;
      for (const cand of cands) {
        const rect = { x0: cand.c.x - w / 2 - opt.margin, x1: cand.c.x + w / 2 + opt.margin, y0: cand.c.y - h / 2 - opt.margin, y1: cand.c.y + h / 2 + opt.margin };
        if (obs.some((o) => hitsObstacle(rect, o))) continue;
        const from = { x: Math.max(rect.x0, Math.min(rect.x1, cand.near.x)), y: Math.max(rect.y0, Math.min(rect.y1, cand.near.y)) };
        const len = Math.hypot(from.x - cand.near.x, from.y - cand.near.y);
        let cost = cand.d;
        if (len > opt.margin * 0.5) for (const b of opt.boards) if (b !== rq.outline && segCrossesPoly(from, cand.near, b)) cost += opt.step * 6;
        // A label nearer to another member than to its own reads as that member's.
        const edgeDist = (seg: { a: Pt; b: Pt }): number => {
          const nr = nearestOnSegment(cand.c, seg.a, seg.b);
          return Math.hypot(Math.max(Math.abs(cand.c.x - nr.x) - w / 2, 0), Math.max(Math.abs(cand.c.y - nr.y) - h / 2, 0));
        };
        const own = edgeDist(rq.target);
        if (rq.others?.some((o) => edgeDist(o) < own - 1e-6)) cost += opt.step * 5;
        if (!best || cost < best.cost) best = { cand, rect, cost };
        if (cost <= cand.d + 1e-9) break;
        if (++tried >= 24) break;
      }
      if (!best) continue;
      const { cand, rect } = best;
      // The leader ends on the edge of the board nearest to the label (so it does not run over the member's name).
      const end = rq.outline ? nearestOnPolygon(cand.c, rq.outline) : cand.near;
      const from = { x: Math.max(rect.x0, Math.min(rect.x1, end.x)), y: Math.max(rect.y0, Math.min(rect.y1, end.y)) };
      const len = Math.hypot(from.x - end.x, from.y - end.y);
      const leader: [Pt, Pt] | null = len > opt.margin * 0.5 ? [from, end] : null;
      const lines = block.map((text, i) => ({ text, at: { x: cand.c.x - w / 2, y: cand.c.y - h / 2 + lh * (i + 0.5) } }));
      result = { id: rq.id, variant: vi, rect, lines, leader };
      break;
    }
    if (result) {
      placed.push({ kind: 'poly', pts: [{ x: result.rect.x0, y: result.rect.y0 }, { x: result.rect.x1, y: result.rect.y0 }, { x: result.rect.x1, y: result.rect.y1 }, { x: result.rect.x0, y: result.rect.y1 }], box: result.rect });
      if (result.leader) placed.push({ kind: 'seg', a: result.leader[0], b: result.leader[1], box: boxOf(result.leader) });
    }
    out.push(result);
  }
  return out;
}
