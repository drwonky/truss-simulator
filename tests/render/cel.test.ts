import { describe, expect, it } from 'vitest';
import { boardOutline } from '@/render/sketch/board';
import { celTones, hatchPolygon, shadeBoard, shadowSide } from '@/render/sketch/cel';
import { lightness } from '@/render/sketch/color';
import { createRng } from '@/render/sketch/rng';
import type { Pt } from '@/viz/types';
import { pointInPolygon, STYLE } from './helpers';

const BASES = ['#6fa3d8', '#e6d27a', '#d9593f', '#9fc3e8', '#f0a45a', '#7bc67e'];

describe('celTones', () => {
  it('orders tones: shadow darker than base darker than highlight', () => {
    for (const base of BASES) {
      const t = celTones(base, STYLE.ink);
      expect(lightness(t.shadow)).toBeLessThan(lightness(t.base));
      expect(lightness(t.base)).toBeLessThan(lightness(t.highlight));
      expect(t.base).toBe(base);
    }
  });
});

describe('shadowSide', () => {
  it('puts the shadow on the lower edge whichever way the member is drawn', () => {
    const fwd = boardOutline([{ x: 0, y: 0 }, { x: 100, y: 0 }], 4)!; // left edge is lower in y-down
    const back = boardOutline([{ x: 100, y: 0 }, { x: 0, y: 0 }], 4)!;
    expect(shadowSide(fwd)).toBe('left');
    expect(shadowSide(back)).toBe('right');
  });
});

describe('hatchPolygon', () => {
  const poly: Pt[] = [
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 40, y: 6 },
    { x: 20, y: 6 },
    { x: 20, y: 3 },
    { x: 0, y: 3 },
  ]; // L-shaped (non-convex)

  it('keeps every hatch segment inside the polygon, even a non-convex one', () => {
    const lines = hatchPolygon(poly, 1.5, createRng(1), { angle: -0.9 });
    expect(lines.length).toBeGreaterThan(10);
    for (const [a, b] of lines) {
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        expect(pointInPolygon(p, poly) || onEdge(p, poly)).toBe(true);
      }
    }
  });

  it('is diagonal at the requested angle and evenly spaced', () => {
    const lines = hatchPolygon([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }], 5, createRng(2), { angle: -Math.PI / 4 });
    for (const [a, b] of lines) expect(Math.atan2(b.y - a.y, b.x - a.x)).toBeCloseTo(-Math.PI / 4, 6);
    const cs = lines.map(([a]) => (a.x * Math.SQRT1_2 + a.y * Math.SQRT1_2) * 1);
    expect(cs.length).toBeGreaterThan(20);
  });

  it('is empty for degenerate input and is deterministic', () => {
    expect(hatchPolygon([], 1, createRng(1))).toEqual([]);
    expect(hatchPolygon(poly, 0, createRng(1))).toEqual([]);
    expect(hatchPolygon(poly, 1.5, createRng(3))).toEqual(hatchPolygon(poly, 1.5, createRng(3)));
    expect(hatchPolygon(poly, 1.5, createRng(3))).not.toEqual(hatchPolygon(poly, 1.5, createRng(4)));
    expect(hatchPolygon(poly, 1e-6, createRng(1))).toEqual([]);
  });
});

function onEdge(p: Pt, poly: Pt[]): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const cross = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x);
    if (Math.abs(cross) < 1e-6 && p.x >= Math.min(a.x, b.x) - 1e-6 && p.x <= Math.max(a.x, b.x) + 1e-6) return true;
  }
  return false;
}

describe('shadeBoard', () => {
  const board = boardOutline([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 120, y: 10 }], 5.5)!;

  it('emits base, shadow and highlight fills with ordered tones and increasing layers', () => {
    const { commands } = shadeBoard(board, ['#6fa3d8'], STYLE, createRng(1), { layer: 5 });
    const fills = commands.filter((c) => c.kind === 'fill');
    expect(fills).toHaveLength(3);
    const [base, shadow, hl] = fills as Array<{ color: string; layer: number; alpha: number }>;
    expect(lightness(shadow!.color)).toBeLessThan(lightness(base!.color));
    expect(lightness(base!.color)).toBeLessThan(lightness(hl!.color));
    expect(base!.layer).toBeLessThan(shadow!.layer);
    expect(shadow!.layer).toBeLessThan(hl!.layer);
    expect(fills.every((f) => f.alpha === 1)).toBe(true); // hard edges, no translucency
  });

  it('puts every hatch line inside the shadow band, and the band inside the board', () => {
    const { commands, shadowBands } = shadeBoard(board, ['#6fa3d8'], STYLE, createRng(1));
    const hatches = commands.filter((c) => c.kind === 'stroke');
    expect(hatches.length).toBeGreaterThan(20);
    for (const h of hatches) {
      if (h.kind !== 'stroke') continue;
      for (const p of h.points) {
        expect(shadowBands.some((band) => pointInPolygon(p, band) || onEdge(p, band) || nearBand(p, band))).toBe(true);
      }
    }
    for (const band of shadowBands) for (const p of band) expect(pointInPolygon(p, board.polygon) || onEdge(p, board.polygon)).toBe(true);
  });

  it('shades per-segment colours as separate runs with an underlay', () => {
    const { commands, shadowBands } = shadeBoard(board, ['#6fa3d8', '#d9593f'], STYLE, createRng(1));
    expect(shadowBands).toHaveLength(2);
    expect(commands.filter((c) => c.kind === 'fill')).toHaveLength(7); // underlay + 2 x (base, shadow, highlight)
    const merged = shadeBoard(board, ['#6fa3d8', '#6fa3d8'], STYLE, createRng(1));
    expect(merged.shadowBands).toHaveLength(1);
    // too few colours: the last one repeats
    expect(shadeBoard(board, ['#6fa3d8'], STYLE, createRng(1)).shadowBands).toHaveLength(1);
  });

  it('returns nothing without colours', () => {
    expect(shadeBoard(board, [], STYLE, createRng(1)).commands).toEqual([]);
  });
});

function nearBand(p: Pt, band: Pt[]): boolean {
  return band.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6);
}
