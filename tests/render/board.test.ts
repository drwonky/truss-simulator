import { describe, expect, it } from 'vitest';
import { boardOutline, padBoard } from '@/render/sketch/board';
import { distToLine, distToSegment, pointInPolygon } from './helpers';

describe('boardOutline', () => {
  it('is a depth-wide rectangle around a straight centreline', () => {
    const b = boardOutline([{ x: 0, y: 0 }, { x: 100, y: 0 }], 3.5)!;
    expect(b.polygon).toHaveLength(4);
    for (const p of b.left) expect(distToLine(p, { x: 0, y: 0 }, { x: 100, y: 0 })).toBeCloseTo(1.75, 9);
    for (const p of b.right) expect(distToLine(p, { x: 0, y: 0 }, { x: 100, y: 0 })).toBeCloseTo(1.75, 9);
    expect(Math.hypot(b.left[0]!.x - b.right[0]!.x, b.left[0]!.y - b.right[0]!.y)).toBeCloseTo(3.5, 9);
    expect(b.left[0]!.y).toBeGreaterThan(0); // left normal is (-dy, dx)
    expect(b.startCap[1]).toEqual(b.left[0]);
    expect(b.endCap[1]).toEqual(b.right[1]);
  });

  it('keeps the board width around a curve and contains the centreline', () => {
    const cl = Array.from({ length: 21 }, (_, i) => ({ x: i * 10, y: 6 * Math.sin((i / 20) * Math.PI) }));
    const b = boardOutline(cl, 5.5)!;
    expect(b.left).toHaveLength(cl.length);
    for (const p of cl.slice(1, -1)) expect(pointInPolygon(p, b.polygon)).toBe(true); // ends lie on the caps
    for (const p of [...b.left, ...b.right]) {
      let d = Infinity;
      for (let i = 0; i + 1 < cl.length; i++) d = Math.min(d, distToSegment(p, cl[i]!, cl[i + 1]!));
      expect(d).toBeGreaterThan(2.75 - 0.15);
      expect(d).toBeLessThan(2.75 + 0.15);
    }
  });

  it('miters a bend so the offset stays depth/2 from both segments', () => {
    const b = boardOutline([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 30 }], 4)!;
    const v = b.left[1]!;
    expect(distToLine(v, { x: 0, y: 0 }, { x: 50, y: 0 })).toBeCloseTo(2, 6);
    expect(distToLine(v, { x: 50, y: 0 }, { x: 100, y: 30 })).toBeCloseTo(2, 6);
  });

  it('clips a very sharp miter', () => {
    const b = boardOutline([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 0, y: 1 }], 4)!;
    for (const p of [b.left[1]!, b.right[1]!]) expect(Math.hypot(p.x - 50, p.y)).toBeLessThanOrEqual(2 * 2.2 + 1e-9);
    const rev = boardOutline([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 0, y: 0 }], 4)!;
    expect(rev.left.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it('keeps indices through duplicate points and rejects degenerate input', () => {
    const b = boardOutline([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }], 2)!;
    expect(b.left).toHaveLength(4);
    expect(b.left.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    expect(boardOutline([{ x: 0, y: 0 }], 2)).toBeNull();
    expect(boardOutline([{ x: 1, y: 1 }, { x: 1, y: 1 }], 2)).toBeNull();
  });

  it('padBoard grows the depth on both sides', () => {
    const b = padBoard([{ x: 0, y: 0 }, { x: 10, y: 0 }], 4, 1)!;
    expect(b.depth).toBe(6);
    expect(Math.abs(b.left[0]!.y)).toBeCloseTo(3, 9);
  });
});
