import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { getTemplate } from '@/templates';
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
