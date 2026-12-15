import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { buildTruss } from '@/geometry';
import { defaultLoadInputs } from '@/loads';
import type { TrussModel } from '@/model/types';
import { TemplateParamError, getTemplate, type TemplateParams } from '@/templates';
import { riseToAngle } from '@/units';
import { memberKeys, mirrorMap, pinJointedRigidity } from './helpers';

const gambrel = getTemplate('gambrel')!;
const build = (params: Partial<TemplateParams> = {}): TrussModel => gambrel.build({ overhang: 0, ...params });
const span = 336;
const half = span / 2;

const nodeMap = (t: TrussModel) => new Map(t.nodes.map((n) => [n.id, n]));
const webs = (t: TrussModel) => t.members.filter((m) => m.role === 'web');

describe('Gambrel geometry', () => {
  it('defaults: classic 60/30 pitches, break at 35% of the run, knee posts under the breaks', () => {
    const t = build();
    const n = nodeMap(t);
    const d = 0.35 * half;
    const slope1 = Math.tan(riseToAngle(21));
    const slope2 = Math.tan(riseToAngle(7));
    // The break is at 35% of the half span on the top EDGE; the chord centre lines are the edges moved down by
    // v = 1.75 sqrt(1 + slope^2) and meet at bx = d + (v1 - v2) / (s1 - s2), a little inside the edge break.
    const v1 = 1.75 * Math.sqrt(1 + slope1 ** 2);
    const v2 = 1.75 * Math.sqrt(1 + slope2 ** 2);
    const bx = d + (v1 - v2) / (slope1 - slope2);
    expect(n.get('breakL1')).toMatchObject({ x: expect.closeTo(bx, 6), y: expect.closeTo(3.5 + slope1 * bx - v1, 6) });
    expect(n.get('breakR1')!.x).toBeCloseTo(span - bx, 6);
    const peak = t.nodes.reduce((a, b) => (b.y > a.y ? b : a));
    expect(peak.x).toBeCloseTo(half, 6);
    expect(peak.y).toBeCloseTo(3.5 + slope1 * d + slope2 * (half - d) - v2, 6);
    // knee post: break straight down to a bottom chord node
    const post = t.members.find((m) => m.id === 'KL')!;
    expect(post).toMatchObject({ role: 'web', start: 'breakL1', end: 'bcL' });
    // the post is vertical: its foot is on the bottom chord centre line (1.75 above the bottom edge) under the break
    expect(n.get('bcL')).toMatchObject({ x: expect.closeTo(bx, 6), y: 1.75 });
  });

  it('top chord bends at the breaks; the lower slope is the steeper one', () => {
    const t = build({ lowerPitch: riseToAngle(18), upperPitch: riseToAngle(5), breakPosition: 40 });
    const n = nodeMap(t);
    const heel = n.get('heelL')!;
    const brk = n.get('breakL1')!;
    const peak = n.get('peak')!;
    expect((brk.y - heel.y) / (brk.x - heel.x)).toBeCloseTo(18 / 12, 9);
    expect((peak.y - brk.y) / (peak.x - brk.x)).toBeCloseTo(5 / 12, 9);
  });

  it('is a mirror image, with symmetric members', () => {
    for (const w of [4, 5, 6, 7, 8, 9]) {
      const t = build({ webs: w });
      const map = mirrorMap(t, span);
      expect(map, `webs ${w}`).toBeDefined();
      const f = (id: string) => map!.get(id)!;
      expect(memberKeys(t, f)).toEqual(memberKeys(t));
    }
  });

  it('adds overhang tails along the lower pitch', () => {
    const t = gambrel.build({ overhang: 24 });
    const n = nodeMap(t);
    const tail = n.get('tailL')!;
    expect(tail.x).toBeCloseTo(-24, 6);
    // top edge at the tail tip, moved down to the centre line by 1.75 sqrt(1 + slope^2)
    expect(tail.y).toBeCloseTo(3.5 - (24 * 21) / 12 - 1.75 * Math.sqrt(1 + (21 / 12) ** 2), 6);
  });
});

describe('Gambrel webs', () => {
  it.each([4, 5, 6, 7, 8, 9])('%i webs: right count, symmetric, solves, rigid', (w) => {
    const t = build({ webs: w });
    expect(webs(t)).toHaveLength(w);
    const r = pinJointedRigidity(t);
    expect(r.rank).toBe(r.equations);
    const out = runPipeline({ templateId: 'gambrel', params: { webs: w, overhang: 0 }, loads: defaultLoadInputs() });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(Math.max(...out.run.envelope.map((r) => Math.abs(r.axial)))).toBeGreaterThan(0);
  });

  it.each([4, 5, 6, 7, 8, 9])('%i webs: only the knee posts and the center post are vertical', (w) => {
    const t = build({ webs: w });
    const n = nodeMap(t);
    const verticals = webs(t).filter((m) => Math.abs(n.get(m.start)!.x - n.get(m.end)!.x) < 1e-6);
    const ids = verticals.map((m) => m.id).sort();
    expect(ids).toEqual(w % 2 === 1 ? ['KL', 'KR', `W${w - 2}`] : ['KL', 'KR']);
    const post = verticals.find((m) => m.id.startsWith('W'));
    if (post) expect([post.start, post.end].sort()).toEqual(['bmid', 'peak']);
    // the knee posts span from the break (top chord) to the bottom chord
    for (const k of ['KL', 'KR']) {
      const m = verticals.find((v) => v.id === k)!;
      expect(n.get(m.start)!.y).toBeGreaterThan(n.get(m.end)!.y);
      expect(n.get(m.end)!.y).toBeCloseTo(1.75, 9); // the bottom chord centre line
    }
  });

  it.each([4, 5, 6, 7, 8, 9])('%i webs: a web meets the top chord at every break, and no web lies along a chord', (w) => {
    const t = build({ webs: w });
    for (const id of ['breakL1', 'breakR1']) {
      expect(webs(t).some((m) => m.start === id || m.end === id), id).toBe(true);
    }
    const onBottom = new Set(t.members.filter((m) => m.role === 'bottomChord').flatMap((m) => [m.start, m.end]));
    for (const m of webs(t)) expect(onBottom.has(m.start) && onBottom.has(m.end), m.id).toBe(false);
  });

  it('4 webs: knee posts and a diagonal from each post foot to the peak', () => {
    const t = build({ webs: 4 });
    expect(webs(t).map((m) => `${m.start}-${m.end}`).sort()).toEqual(['bcL-peak', 'breakL1-bcL', 'breakR1-bcR', 'peak-bcR']);
  });

  it('6 webs: a W between each break and the peak', () => {
    const t = build({ webs: 6 });
    const n = nodeMap(t);
    expect(webs(t).map((m) => `${m.start}-${m.end}`)).toEqual(
      expect.arrayContaining(['breakL1-bL1', 'bL1-peak', 'peak-bR1', 'bR1-breakR1', 'breakL1-bcL', 'breakR1-bcR']),
    );
    // free point: evenly between the break (35%) and the peak: 67.5% of the half span
    expect(n.get('bL1')!.x).toBeCloseTo(0.675 * half, 6);
  });

  it('manual positions move the free panel points', () => {
    const t = build({ webs: 8, autoPoints: false, point1: 55, point2: 80 });
    const n = nodeMap(t);
    expect(n.get('tL1')!.x).toBeCloseTo(0.55 * half, 6);
    expect(n.get('bL2')!.x).toBeCloseTo(0.8 * half, 6);
    // the top node sits on the upper slope
    const brk = n.get('breakL1')!;
    expect(n.get('tL1')!.y).toBeCloseTo(brk.y + Math.tan(riseToAngle(7)) * (0.55 * half - brk.x), 6);
  });

  it('normalize shows the positions in use and resets them when webs or the break change', () => {
    const base = { ...gambrel.normalize({ ...Object.fromEntries(Object.entries(gambrel.paramSchema.properties).map(([k, v]) => [k, v.default])), webs: 8 }) };
    expect(base.point1).toBeCloseTo(35 + 65 / 3, 9);
    expect(base.point2).toBeCloseTo(35 + 130 / 3, 9);
    const fewer = gambrel.normalize({ ...base, webs: 6 }, base);
    expect(fewer.point1).toBeCloseTo(67.5, 9);
    expect(fewer.point2).toBe(0);
    const moved = gambrel.normalize({ ...base, breakPosition: 45 }, base);
    expect(moved.point1).toBeCloseTo(45 + 55 / 3, 9);
  });

  it('rejects bad web counts and web points', () => {
    expect(() => build({ webs: 3 })).toThrow(TemplateParamError);
    expect(() => build({ webs: 10 })).toThrow(TemplateParamError);
    expect(() => build({ webs: 8, autoPoints: false, point1: 37, point2: 80 })).toThrow(/at least 5% beyond the break/);
    expect(() => build({ webs: 8, autoPoints: false, point1: 60, point2: 62 })).toThrow(/at least 5% beyond web point 1/);
    expect(() => build({ webs: 8, autoPoints: false, point1: 60, point2: 97 })).toThrow(/at most/);
  });
});

describe('Gambrel validation', () => {
  it('requires the lower slope to be steeper than the upper', () => {
    expect(() => build({ lowerPitch: riseToAngle(12), upperPitch: riseToAngle(12) })).toThrow(TemplateParamError);
    expect(() => build({ lowerPitch: riseToAngle(12), upperPitch: riseToAngle(12) })).toThrow(/Gambrel: .*must be steeper than the upper pitch/);
    expect(() => build({ lowerPitch: riseToAngle(12), upperPitch: riseToAngle(12) })).toThrow(/Dual-pitch/);
    try {
      build({ lowerPitch: riseToAngle(12), upperPitch: riseToAngle(12) });
    } catch (e) {
      expect((e as TemplateParamError).param).toBe('lowerPitch');
    }
  });

  it('rejects pitches and break positions out of range', () => {
    expect(() => build({ lowerPitch: riseToAngle(40) })).toThrow(TemplateParamError);
    expect(() => build({ breakPosition: 10 })).toThrow(/Break position/);
    expect(() => build({ breakPosition: 90 })).toThrow(/Break position/);
  });
});

describe('Gambrel across its ranges', () => {
  it('builds cleanly and analyses (no mechanisms) over spans, pitches, breaks and web counts', () => {
    for (const s of [192, 336, 600]) {
      for (const [lo, up] of [[12, 3], [21, 7], [30, 12], [16, 10]] as const) {
        for (const bp of [20, 35, 60]) {
          for (const w of [4, 5, 6, 7, 8, 9]) {
            const params = { span: s, lowerPitch: riseToAngle(lo), upperPitch: riseToAngle(up), breakPosition: bp, webs: w };
            const def = gambrel.definition(params);
            const r = buildTruss(def);
            expect(r.warnings, JSON.stringify(params)).toEqual([]);
            const out = runPipeline({ templateId: 'gambrel', params, loads: defaultLoadInputs() });
            expect(out.ok, JSON.stringify(params) + (out.ok ? '' : out.error)).toBe(true);
          }
        }
      }
    }
  }, 120_000);
});
