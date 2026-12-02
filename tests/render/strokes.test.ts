import { describe, expect, it } from 'vitest';
import { createRng } from '@/render/sketch/rng';
import {
  sketchyArrow,
  sketchyCircle,
  sketchyPolygon,
  sketchyPolyline,
  sketchyRect,
  WOBBLE_BOUND,
} from '@/render/sketch/strokes';
import { distToLine, STYLE } from './helpers';

const A = { x: 0, y: 0 };
const B = { x: 200, y: 0 };

describe('sketchyPolyline', () => {
  it('is deterministic for a seed and differs for another', () => {
    const one = sketchyPolyline([A, B], STYLE, createRng(1));
    expect(sketchyPolyline([A, B], STYLE, createRng(1))).toEqual(one);
    expect(sketchyPolyline([A, B], STYLE, createRng(2))).not.toEqual(one);
  });

  it('emits several passes, the extra ones fainter and thinner', () => {
    const cmds = sketchyPolyline([A, B], { ...STYLE, passes: 3 }, createRng(1), { width: 1, alpha: 0.9 });
    const alphas = [...new Set(cmds.map((c) => c.alpha))];
    expect(alphas.length).toBe(3);
    expect(Math.max(...alphas)).toBeCloseTo(0.9);
    expect(Math.min(...alphas)).toBeLessThan(0.4);
    const w = (a: number) => Math.max(...cmds.filter((c) => c.alpha === a).map((c) => c.width));
    expect(w(Math.min(...alphas))).toBeLessThan(w(Math.max(...alphas)));
  });

  it('honours the pass count and clamps it to 1..3', () => {
    const alphaCount = (passes: number) =>
      new Set(sketchyPolyline([A, B], { ...STYLE, passes }, createRng(1)).map((c) => c.alpha)).size;
    expect(alphaCount(1)).toBe(1);
    expect(alphaCount(2)).toBe(2);
    expect(alphaCount(9)).toBe(3);
    expect(alphaCount(0)).toBe(1);
  });

  it('stays within the wobble bound of the source line', () => {
    for (let seed = 0; seed < 20; seed++) {
      const cmds = sketchyPolyline([A, B], STYLE, createRng(seed));
      for (const c of cmds) for (const p of c.points) expect(distToLine(p, A, B)).toBeLessThanOrEqual(STYLE.wobble * WOBBLE_BOUND + 1e-9);
    }
  });

  it('is a slow wave, not jitter: neighbouring offsets change gently', () => {
    const cmds = sketchyPolyline([A, { x: 400, y: 0 }], { ...STYLE, passes: 1 }, createRng(3), { step: 2 });
    const ys = cmds.flatMap((c) => c.points.map((p) => p.y));
    let maxStep = 0;
    for (let i = 1; i < ys.length; i++) maxStep = Math.max(maxStep, Math.abs(ys[i]! - ys[i - 1]!));
    expect(maxStep).toBeLessThan(STYLE.wobble * 0.25);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(STYLE.wobble * 0.4); // visibly wavy
  });

  it('overshoots both ends by about style.overshoot', () => {
    const style = { ...STYLE, passes: 1, wobble: 0 };
    const pts = sketchyPolyline([A, B], style, createRng(4)).flatMap((c) => c.points);
    const xs = pts.map((p) => p.x);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    expect(lo).toBeLessThan(0);
    expect(hi).toBeGreaterThan(200);
    expect(-lo).toBeGreaterThan(style.overshoot * 0.5);
    expect(-lo).toBeLessThan(style.overshoot * 1.3);
    expect(hi - 200).toBeLessThan(style.overshoot * 1.3);
  });

  it('can switch overshoot off per end', () => {
    const style = { ...STYLE, passes: 1, wobble: 0 };
    const xs = sketchyPolyline([A, B], style, createRng(4), { overshootStart: 0, overshootEnd: 0 }).flatMap((c) => c.points.map((p) => p.x));
    expect(Math.min(...xs)).toBeCloseTo(0, 9);
    expect(Math.max(...xs)).toBeCloseTo(200, 9);
  });

  it('tapers the width at the ends and keeps chunks connected', () => {
    const cmds = sketchyPolyline([A, B], { ...STYLE, passes: 1 }, createRng(5), { width: 1 });
    expect(cmds.length).toBeGreaterThan(3);
    expect(cmds[0]!.width).toBeLessThan(Math.max(...cmds.map((c) => c.width)));
    for (let i = 1; i < cmds.length; i++) {
      expect(cmds[i]!.points[0]).toEqual(cmds[i - 1]!.points[cmds[i - 1]!.points.length - 1]);
    }
  });

  it('keeps corners of a polyline', () => {
    const corner = { x: 50, y: 50 };
    const cmds = sketchyPolyline([A, corner, { x: 100, y: 0 }], { ...STYLE, passes: 1, wobble: 0 }, createRng(1), {
      overshootStart: 0,
      overshootEnd: 0,
    });
    expect(cmds.flatMap((c) => c.points).some((p) => Math.hypot(p.x - 50, p.y - 50) < 1e-9)).toBe(true);
  });

  it('handles degenerate input', () => {
    expect(sketchyPolyline([A], STYLE, createRng(1))).toEqual([]);
    expect(sketchyPolyline([A, A], STYLE, createRng(1))).toEqual([]);
    expect(sketchyPolyline([A, A, B], STYLE, createRng(1)).length).toBeGreaterThan(0);
    expect(sketchyPolyline([A, B, B], STYLE, createRng(1)).length).toBeGreaterThan(0);
  });

  it('uses option defaults and overrides', () => {
    const c = sketchyPolyline([A, B], STYLE, createRng(1), { color: '#ff0000', layer: 7, alpha: 0.5 })[0]!;
    expect(c).toMatchObject({ kind: 'stroke', color: '#ff0000', layer: 7 });
    expect(sketchyPolyline([A, B], STYLE, createRng(1))[0]!.color).toBe(STYLE.ink);
  });
});

describe('sketchyCircle', () => {
  const C = { x: 10, y: 20 };
  it('stays near the radius and overlaps itself without closing exactly', () => {
    const cmds = sketchyCircle(C, 5, { ...STYLE, passes: 1 }, createRng(1));
    const pts = cmds.flatMap((c) => c.points);
    for (const p of pts) expect(Math.abs(Math.hypot(p.x - C.x, p.y - C.y) - 5)).toBeLessThan(5 * 0.25);
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    expect(Math.hypot(first.x - last.x, first.y - last.y)).toBeGreaterThan(0.01);
    expect(sketchyCircle(C, 5, STYLE, createRng(1))).toEqual(sketchyCircle(C, 5, STYLE, createRng(1)));
  });
  it('ignores empty circles', () => {
    expect(sketchyCircle(C, 0, STYLE, createRng(1))).toEqual([]);
  });
});

describe('sketchyArrow', () => {
  it('draws a shaft and a head that reaches the tip', () => {
    const style = { ...STYLE, passes: 1, wobble: 0 };
    const to = { x: 0, y: 40 };
    const cmds = sketchyArrow({ x: 0, y: 0 }, to, style, createRng(1));
    expect(cmds.length).toBeGreaterThan(2);
    // head vertex = tip
    expect(cmds.flatMap((c) => c.points).some((p) => Math.hypot(p.x - to.x, p.y - to.y) < 1e-6)).toBe(true);
    // shaft does not overshoot past the tip; head wings are behind the tip
    const ys = cmds.flatMap((c) => c.points.map((p) => p.y));
    expect(Math.max(...ys)).toBeLessThan(40 + 1e-6 + style.overshoot * 0.25 * 1.3 + 1);
  });
  it('is empty for a zero-length arrow', () => {
    expect(sketchyArrow(A, A, STYLE, createRng(1))).toEqual([]);
  });
});

describe('sketchyRect / sketchyPolygon', () => {
  it('draws four separate overshooting edges', () => {
    const style = { ...STYLE, passes: 1 };
    const cmds = sketchyRect(0, 0, 40, 20, style, createRng(1));
    const xs = cmds.flatMap((c) => c.points.map((p) => p.x));
    expect(Math.min(...xs)).toBeLessThan(-0.5);
    expect(Math.max(...xs)).toBeGreaterThan(40.5);
    expect(sketchyPolygon([A, B, { x: 100, y: 50 }], style, createRng(1)).length).toBeGreaterThan(3);
  });
});
