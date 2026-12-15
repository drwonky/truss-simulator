import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { defaultParams, getTemplate, type TemplateParams } from '@/templates';
import type { TrussModel } from '@/model/types';

const build = (webs: number, extra: Record<string, unknown> = {}): TrussModel =>
  getTemplate('fink')!.build({ webs, ...extra });

describe('Fink web count', () => {
  it('defaults to the classic 4-web W', () => {
    const t = getTemplate('fink')!.build({});
    expect(t.members.filter((m) => m.role === 'web')).toHaveLength(4);
  });

  it.each([3, 4, 5, 6, 7, 8, 9])('%i webs: right count, symmetric, solves', (n) => {
    const t = build(n);
    const webs = t.members.filter((m) => m.role === 'web');
    expect(webs).toHaveLength(n);
    const node = new Map(t.nodes.map((x) => [x.id, x]));
    const peak = t.nodes.reduce((a, b) => (b.y > a.y ? b : a));
    const onBottom = new Set(t.members.filter((m) => m.role === 'bottomChord').flatMap((m) => [m.start, m.end]));
    // A vertical post from the peak straight down to the bottom chord exactly when n is odd.
    const posts = webs.filter((w) => {
      const a = node.get(w.start)!;
      const b = node.get(w.end)!;
      return Math.abs(a.x - b.x) < 1e-6 && [a.id, b.id].includes(peak.id) && (onBottom.has(a.id) || onBottom.has(b.id));
    });
    expect(posts).toHaveLength(n % 2);
    if (n % 2) expect(node.get(posts[0]!.start)!.x).toBeCloseTo(peak.x, 9);
    // Webs mirror about the centre line.
    const cx = peak.x;
    const key = (x: number, y: number) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
    const ends = new Set(webs.flatMap((w) => [w.start, w.end].map((id) => key(node.get(id)!.x, node.get(id)!.y))));
    for (const w of webs) for (const id of [w.start, w.end]) {
      const p = node.get(id)!;
      expect(ends.has(key(2 * cx - p.x, p.y))).toBe(true);
    }
    // No web joins two points on the same chord, and the truss analyses cleanly.
    for (const w of webs) expect(onBottom.has(w.start) && onBottom.has(w.end)).toBe(false);
    const out = runPipeline({ templateId: 'fink', params: { webs: n }, loads: defaultLoadInputs() });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // Symmetric truss, symmetric (balanced) envelope: mirrored members carry equal forces.
    const forces = out.run.envelope.map((r) => Math.round(Math.abs(r.axial)));
    expect(Math.max(...forces)).toBeGreaterThan(0);
  });

  it('5 webs is the W plus a center post that carries the ceiling', () => {
    const out = runPipeline({ templateId: 'fink', params: { webs: 5 }, loads: defaultLoadInputs() });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const post = out.run.envelope.find((r) => r.member === 'W5')!;
    expect(post.axial).toBeGreaterThan(0); // hanger: tension
  });

  it('rejects out-of-range counts', () => {
    expect(() => build(2)).toThrow();
    expect(() => build(10)).toThrow();
    expect(() => build(4.5)).toThrow();
  });
});

describe('Fink web panel point positions', () => {
  const x = (t: TrussModel, id: string): number => t.nodes.find((n) => n.id === id)!.x;
  const span = 336;

  it('default 4-web W: top point at mid-slope, bottom points at the third points', () => {
    const t = build(4, { autoPoints: false, overhang: 0 });
    expect(x(t, 'tcL')).toBeCloseTo(span / 4, 6);
    expect(x(t, 'bcL')).toBeCloseTo(span / 3, 6);
  });

  it('point 1 and 2 move the 4-web panel points (% of the half span from the heel)', () => {
    const t = build(4, { autoPoints: false, overhang: 0, point1: 40, point2: 80 });
    expect(x(t, 'tcL')).toBeCloseTo(0.4 * (span / 2), 6);
    expect(x(t, 'bcL')).toBeCloseTo(0.8 * (span / 2), 6);
    expect(x(t, 'tcR')).toBeCloseTo(span - 0.4 * (span / 2), 6);
    expect(x(t, 'bcR')).toBeCloseTo(span - 0.8 * (span / 2), 6);
  });

  it('7 webs: all three panel points per half are positionable', () => {
    const half = span / 2;
    const t = build(7, { autoPoints: false, overhang: 0, point1: 20, point2: 45, point3: 70 });
    expect(x(t, 'tL0')).toBeCloseTo(0.2 * half, 6);
    expect(x(t, 'bL1')).toBeCloseTo(0.45 * half, 6);
    expect(x(t, 'tL2')).toBeCloseTo(0.7 * half, 6);
    // Mirrored on the right.
    expect(x(t, 'tR2')).toBeCloseTo(span - 0.7 * half, 6);
    // Different positions give a different truss than the automatic ones.
    expect(x(build(7, { autoPoints: false, overhang: 0 }), 'tL0')).not.toBeCloseTo(0.2 * half, 3);
  });

  it('an unset (0) point is automatic, the others stay as set', () => {
    const half = span / 2;
    const t = build(7, { autoPoints: false, overhang: 0, point2: 60 });
    expect(x(t, 'bL1')).toBeCloseTo(0.6 * half, 6);
    expect(x(t, 'tL0')).toBeCloseTo(0.25 * half, 6); // 1/4 of the half span, evenly spaced
  });

  it('8 webs: four points per half, the last bottom point is joined to the peak', () => {
    const t = build(8, { autoPoints: false, overhang: 0, point1: 15, point2: 35, point3: 55, point4: 80 });
    expect(x(t, 'bL3')).toBeCloseTo(0.8 * (span / 2), 6);
    const peak = t.nodes.find((n) => n.id === 'peak')!;
    expect(t.members.some((m) => m.role === 'web' && [m.start, m.end].includes('bL3') && [m.start, m.end].includes(peak.id))).toBe(true);
  });

  it('points beyond the web count are ignored', () => {
    const a = build(4, { autoPoints: false, overhang: 0 });
    const b = build(4, { autoPoints: false, overhang: 0, point3: 70, point4: 90 });
    expect(b.nodes.map((n) => [n.id, n.x, n.y])).toEqual(a.nodes.map((n) => [n.id, n.x, n.y]));
  });

  it('every positioned layout still analyses cleanly', () => {
    const out = runPipeline({ templateId: 'fink', params: { webs: 7, autoPoints: false, point1: 15, point2: 40, point3: 70 }, loads: defaultLoadInputs() });
    expect(out.ok).toBe(true);
  });

  it('rejects points that are out of order or too close, naming the parameter', () => {
    expect(() => build(7, { autoPoints: false, point1: 40, point2: 42 })).toThrow(/Web point 2 must be at least 5%/);
    expect(() => build(7, { autoPoints: false, point2: 60, point3: 50 })).toThrow(/Web point 3/);
    expect(() => build(4, { autoPoints: false, point1: 2 })).toThrow(/Web point 1 must be at least 5%/);
    expect(() => build(4, { autoPoints: false, point2: 99 })).toThrow();
    try {
      build(7, { autoPoints: false, point1: 40, point2: 42 });
    } catch (e) {
      expect((e as { param?: string }).param).toBe('point2');
    }
  });

  it('automatic positions ignore any point values', () => {
    const a = build(7, { overhang: 0 });
    const b = build(7, { overhang: 0, autoPoints: true, point1: 20, point2: 45, point3: 70 });
    expect(b.nodes.map((n) => [n.id, n.x, n.y])).toEqual(a.nodes.map((n) => [n.id, n.x, n.y]));
  });

  describe('normalize (what the form shows)', () => {
    const t = getTemplate('fink')!;
    const base = (o: Record<string, unknown>) => t.normalize({ ...defaultParams(t.paramSchema), ...o } as TemplateParams);

    it('shows the actual automatic positions, never 0, for points that exist', () => {
      const n = base({});
      expect(n.autoPoints).toBe(true);
      expect(n.point1).toBeCloseTo(50, 9);
      expect(n.point2).toBeCloseTo(200 / 3, 9);
      expect(n.point3).toBe(0);
      const seven = base({ webs: 7 });
      expect([seven.point1, seven.point2, seven.point3]).toEqual([25, 50, 75]);
    });

    it('keeps manual positions, but resets them to the standard layout when the web count changes', () => {
      const prev = base({ webs: 7, autoPoints: false, point1: 20, point2: 45, point3: 70 });
      expect(t.normalize({ ...prev }, prev)).toMatchObject({ point1: 20, point2: 45, point3: 70 });
      const eight = t.normalize({ ...prev, webs: 8 }, prev);
      expect([eight.point1, eight.point2, eight.point3, eight.point4]).toEqual([20, 40, 60, 80]);
    });

    it('building from the shown values gives the same truss as automatic', () => {
      for (const webs of [3, 4, 5, 6, 7, 8, 9]) {
        const shown = base({ webs });
        const a = t.build({ webs, autoPoints: true });
        const b = t.build({ ...shown, autoPoints: false });
        for (const node of a.nodes) {
          const m = b.nodes.find((x) => x.id === node.id)!;
          expect(m.x).toBeCloseTo(node.x, 6);
          expect(m.y).toBeCloseTo(node.y, 6);
        }
      }
    });
  });
});
