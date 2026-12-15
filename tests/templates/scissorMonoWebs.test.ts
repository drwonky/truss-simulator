import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { getTemplate } from '@/templates';
import { pinJointedRigidity } from './helpers';
import type { TrussModel } from '@/model/types';

const build = (id: string, params: Record<string, number | string | boolean>): TrussModel => getTemplate(id)!.build(params);

/** Webs that are vertical, as [id, other end id]. */
function verticalWebs(m: TrussModel): { id: string; ends: string[] }[] {
  const node = new Map(m.nodes.map((n) => [n.id, n]));
  return m.members
    .filter((w) => w.role === 'web')
    .filter((w) => Math.abs(node.get(w.start)!.x - node.get(w.end)!.x) < 1e-6)
    .map((w) => ({ id: w.id, ends: [w.start, w.end] }));
}

const lengths = (m: TrussModel): number[] => {
  const node = new Map(m.nodes.map((n) => [n.id, n]));
  return m.members
    .filter((w) => w.role === 'web')
    .map((w) => Math.hypot(node.get(w.start)!.x - node.get(w.end)!.x, node.get(w.start)!.y - node.get(w.end)!.y));
};

describe('Scissor webs', () => {
  it('defaults to 5 webs including the center post', () => {
    expect(build('scissor', {}).members.filter((m) => m.role === 'web')).toHaveLength(5);
  });

  it.each([3, 5, 7, 9])('%i webs: angled except the center post; analyses cleanly', (n) => {
    const m = build('scissor', { webs: n });
    expect(m.members.filter((w) => w.role === 'web')).toHaveLength(n);
    const vertical = verticalWebs(m);
    expect(vertical).toHaveLength(n % 2);
    for (const v of vertical) expect(v.ends).toContain('peak');
    const out = runPipeline({ templateId: 'scissor', params: { webs: n }, loads: defaultLoadInputs() });
    expect(out.ok).toBe(true);
  });

  it('even counts are rejected (the apex needs the center post)', () => {
    expect(() => build('scissor', { webs: 4 })).toThrow(/odd number of webs/);
  });

  it('even counts are rejected (the apex needs the center post)', () => {
    expect(() => build('scissor', { webs: 4 })).toThrow(/odd number of webs/);
  });

  it('default layout has no short or flat web', () => {
    for (const n of [3, 5, 7, 9]) expect(Math.min(...lengths(build('scissor', { webs: n, overhang: 0 })))).toBeGreaterThan(12);
  });

  it('normalize shows the real positions and validates explicit ones', () => {
    const t = getTemplate('scissor')!;
    const v = t.normalize({ webs: 5, autoPoints: true });
    expect(v.point1).toBe(50);
    expect(v.point2).toBeCloseTo(200 / 3, 9);
    expect(() => t.build({ autoPoints: false, point1: 50, point2: 52 })).toThrow(/Web point 2/);
  });
});

describe('Mono webs', () => {
  it('defaults to 5 angled webs plus the end post', () => {
    const m = build('mono', {});
    expect(m.members.filter((w) => w.role === 'web')).toHaveLength(6);
  });

  it.each([2, 3, 4, 5, 6, 7, 8, 9])('%i webs: only the end post is vertical; analyses cleanly', (n) => {
    for (const highEnd of ['right', 'left']) {
      const m = build('mono', { webs: n, highEnd });
      expect(m.members.filter((w) => w.role === 'web')).toHaveLength(n + 1);
      expect(verticalWebs(m).map((v) => v.id)).toEqual(['EP']);
    }
    const out = runPipeline({ templateId: 'mono', params: { webs: n }, loads: defaultLoadInputs() });
    expect(out.ok).toBe(true);
  });

  it('default layout has no short web, none flatter than 15 degrees, and no zero-force chord stub', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) {
      const m = build('mono', { webs: n, overhang: 0 });
      expect(Math.min(...lengths(m))).toBeGreaterThan(12);
      const node = new Map(m.nodes.map((x) => [x.id, x]));
      for (const w of m.members.filter((x) => x.role === 'web')) {
        const a = node.get(w.start)!;
        const b = node.get(w.end)!;
        expect(Math.atan2(Math.abs(a.y - b.y), Math.abs(a.x - b.x))).toBeGreaterThan((15 * Math.PI) / 180);
      }
      // the last web lands on the high heel, so the bottom chord has no node past the last web
      expect(m.members.find((x) => x.id === `W${n}`)!.end).toBe('heelR');
    }
  });

  it('explicit positions are honoured and validated', () => {
    const t = getTemplate('mono')!;
    const m = t.build({ webs: 3, autoPoints: false, point1: 20, point2: 50, point3: 80, overhang: 0 });
    expect(m.nodes.find((x) => x.id === 't1')!.x).toBeCloseTo(0.2 * 192, 9);
    expect(m.nodes.find((x) => x.id === 'b2')!.x).toBeCloseTo(0.5 * 192, 9);
    expect(() => t.build({ webs: 3, autoPoints: false, point1: 20, point2: 22 })).toThrow(/Web point 2/);
  });
});

describe('pin-jointed rigidity: no web count leaves a mechanism', () => {
  const rigid = (m: TrussModel): void => {
    const r = pinJointedRigidity(m);
    expect(r.rank, `rank ${r.rank} of ${r.equations}`).toBe(r.equations);
  };
  it.each([3, 4, 5, 6, 7, 8, 9])('fink, %i webs', (n) => rigid(build('fink', { webs: n, overhang: 0 })));
  it.each([3, 5, 7, 9])('scissor, %i webs', (n) => rigid(build('scissor', { webs: n, overhang: 0 })));
  it.each([2, 3, 4, 5, 6, 7, 8, 9])('mono, %i webs, both high ends', (n) => {
    rigid(build('mono', { webs: n, overhang: 0 }));
    rigid(build('mono', { webs: n, overhang: 0, highEnd: 'left' }));
  });
});
