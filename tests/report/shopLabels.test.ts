import { describe, expect, it } from 'vitest';
import type { DrawCommand } from '@/viz/types';
import { NICE_RATIOS, niceScale, tableLayout, wrapText } from '@/report/shopCanvas';
import { hitsObstacle, obstaclesOf, placeLabels, textWidth } from '@/report/shopLabels';
import { commandsToSvg } from '@/report/svg';

const board = (x0: number, y0: number, x1: number, y1: number): DrawCommand => ({
  kind: 'fill',
  polygon: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
  color: '#eee',
  alpha: 1,
  layer: 40,
});

describe('label placement', () => {
  it('puts labels in free space, clear of boards and of each other, with a leader when away from the member', () => {
    // A long horizontal board across the middle and a short one above it.
    const cmds: DrawCommand[] = [board(0, 48, 200, 52), board(80, 10, 90, 40)];
    const obs = obstaclesOf(cmds);
    const reqs = [0, 1, 2].map((i) => ({
      id: `L${i}`,
      variants: [['P1  W1-2', `${i}'-0"`, 'L 26.6°  R 26.6°']],
      size: 6,
      target: { a: { x: 20 + i * 60, y: 50 }, b: { x: 60 + i * 60, y: 50 } },
    }));
    const out = placeLabels(reqs, obs, { region: { x0: -10, y0: -10, x1: 210, y1: 110 }, step: 3, margin: 1.5, boards: [] });
    expect(out.every((p) => p !== null)).toBe(true);
    const rects = out.map((p) => p!.rect);
    for (const r of rects) for (const o of obs) expect(hitsObstacle(r, o)).toBe(false);
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i]!;
        const b = rects[j]!;
        expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false);
      }
    }
    // Text lines are inside their rectangle.
    for (const p of out) for (const l of p!.lines) expect(l.at.y).toBeGreaterThan(p!.rect.y0);
  });

  it('falls back to a shorter variant when the full label does not fit, and gives null when nothing fits', () => {
    const obs = obstaclesOf([board(0, 0, 100, 100)]);
    const region = { x0: 0, y0: 0, x1: 100, y1: 100 };
    const target = { a: { x: 10, y: 50 }, b: { x: 90, y: 50 } };
    const none = placeLabels([{ id: 'a', variants: [['label']], size: 6, target }], obs, { region, step: 4, margin: 1, boards: [] });
    expect(none[0]).toBeNull();
    const free = obstaclesOf([board(0, 40, 100, 60)]);
    const r2 = { x0: 0, y0: 0, x1: 100, y1: 100 };
    const out = placeLabels([{ id: 'a', variants: [['a very long label that cannot fit in this narrow window at all'], ['short']], size: 6, target }], free, { region: r2, step: 4, margin: 1, boards: [] });
    expect(out[0]?.variant).toBe(1);
  });

  it('text width is proportional to the size and wider for more characters', () => {
    expect(textWidth('12', 10)).toBeCloseTo(11.12, 2);
    expect(textWidth('1234', 10)).toBeGreaterThan(textWidth('12', 10));
    expect(textWidth('1234', 20)).toBeCloseTo(2 * textWidth('1234', 10), 6);
  });
});

describe('scales and tables', () => {
  it('snaps to a standard ratio that is not larger than the room allows', () => {
    const s = niceScale(1.7);
    expect(s.n).toBe(48);
    expect(s.s).toBeCloseTo(1.5, 6);
    expect(s.text).toBe('1:48');
    expect(niceScale(100).n).toBe(1);
    for (let i = 1; i < NICE_RATIOS.length; i++) expect(NICE_RATIOS[i]! / NICE_RATIOS[i - 1]!).toBeLessThanOrEqual(1.5);
  });

  it('table columns fit the width, shrinking the font before squeezing', () => {
    const t = { columns: [{ label: 'A' }, { label: 'Bee' }], rows: [['1', 'x'.repeat(60)]] };
    const wide = tableLayout(t, 700);
    expect(wide.widths.reduce((a, v) => a + v, 0)).toBeLessThanOrEqual(700);
    const narrow = tableLayout(t, 150);
    expect(narrow.size).toBeLessThan(wide.size);
    expect(narrow.widths.reduce((a, v) => a + v, 0)).toBeLessThanOrEqual(150.001);
  });

  it('wraps text to a width', () => {
    const lines = wrapText('alpha beta gamma delta epsilon zeta', 40, 6);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('alpha beta gamma delta epsilon zeta');
  });
});

describe('SVG', () => {
  it('draws strokes, fills and text in layer order and escapes the text', () => {
    const cmds: DrawCommand[] = [
      { kind: 'text', at: { x: 5, y: 6 }, text: 'a < b & "c"', size: 8, color: '#123456', align: 'center', rotation: Math.PI / 2, layer: 9 },
      { kind: 'fill', polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], color: '#aabbcc', alpha: 1, layer: 1 },
      { kind: 'stroke', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }], width: 1, color: '#000000', alpha: 1, layer: 5 },
    ];
    const svg = commandsToSvg(cmds, 792, 612);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('viewBox="0 0 792 612"');
    expect(svg.indexOf('<polygon')).toBeLessThan(svg.indexOf('<polyline'));
    expect(svg.indexOf('<polyline')).toBeLessThan(svg.indexOf('<text'));
    expect(svg).toContain('a &lt; b &amp; &quot;c&quot;');
    expect(svg).toContain('rotate(90 5 6)');
    expect(svg).toContain('text-anchor="middle"');
  });
});
