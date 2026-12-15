import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { buildTruss } from '@/geometry';
import { defaultLoadInputs } from '@/loads';
import type { TrussModel } from '@/model/types';
import { TemplateParamError, getTemplate, type TemplateParams } from '@/templates';
import { riseToAngle } from '@/units';
import { memberKeys, mirrorMap, pinJointedRigidity } from './helpers';

const dual = getTemplate('dual-pitch')!;
const build = (params: Partial<TemplateParams> = {}): TrussModel => dual.build({ overhang: 0, ...params });
const span = 336;
const half = span / 2;

const nodeMap = (t: TrussModel) => new Map(t.nodes.map((n) => [n.id, n]));
const webs = (t: TrussModel) => t.members.filter((m) => m.role === 'web');

describe('Dual-pitch (Florida style) geometry', () => {
  it('defaults: flat lower slope 3/12 flaring to 6/12 above a break at 35% of the run', () => {
    const t = build();
    const n = nodeMap(t);
    // The break is at 35% of the half span on the top EDGE (the wall face is x = 0). The working line (chord
    // centre line) is the edge offset by half the 3.5" depth, so it is v = 1.75 sqrt(1 + slope^2) lower
    // (vertically) on each slope and bends where the two offset lines meet, a little further out than the edge.
    const d = 0.35 * half;
    const v1 = 1.75 * Math.sqrt(1 + (3 / 12) ** 2);
    const v2 = 1.75 * Math.sqrt(1 + (6 / 12) ** 2);
    const bx = d + (v2 - v1) / (6 / 12 - 3 / 12);
    expect(n.get('breakL1')!.x).toBeCloseTo(bx, 6);
    expect(n.get('breakL1')!.y).toBeCloseTo(3.5 + (3 / 12) * d - v1 + (3 / 12) * (bx - d), 6);
    expect(n.get('breakR1')!.x).toBeCloseTo(span - bx, 6);
    const peak = n.get('peak')!;
    expect(peak.x).toBeCloseTo(half, 6);
    expect(peak.y).toBeCloseTo(3.5 + (3 / 12) * d + (6 / 12) * (half - d) - v2, 6);
  });

  it('the lower slope is flatter than the upper slope', () => {
    const t = build({ lowerPitch: riseToAngle(2.5), upperPitch: riseToAngle(5), breakPosition: 30 });
    const n = nodeMap(t);
    const heel = n.get('heelL')!;
    const brk = n.get('breakL1')!;
    const peak = n.get('peak')!;
    const lower = (brk.y - heel.y) / (brk.x - heel.x);
    const upper = (peak.y - brk.y) / (peak.x - brk.x);
    expect(lower).toBeCloseTo(2.5 / 12, 9);
    expect(upper).toBeCloseTo(5 / 12, 9);
    expect(lower).toBeLessThan(upper);
  });

  it('overhang tails continue the lower slope', () => {
    const t = dual.build({ overhang: 24 });
    const tail = nodeMap(t).get('tailL')!;
    expect(tail.x).toBeCloseTo(-24, 6);
    // the top edge at the tail tip (3.5 - 24 * 3/12) moved down to the chord centre line by 1.75 sqrt(1 + (3/12)^2)
    expect(tail.y).toBeCloseTo(3.5 - (24 * 3) / 12 - 1.75 * Math.sqrt(1 + (3 / 12) ** 2), 6);
  });

  it('is a mirror image, with symmetric members', () => {
    for (const w of [3, 4, 5, 6, 7, 8, 9]) {
      const t = build({ webs: w });
      const map = mirrorMap(t, span);
      expect(map, `webs ${w}`).toBeDefined();
      const f = (id: string) => map!.get(id)!;
      expect(memberKeys(t, f)).toEqual(memberKeys(t));
    }
  });
});

describe('Dual-pitch webs', () => {
  it('defaults to 4 webs: a W whose top panel point is the break', () => {
    const t = build();
    expect(webs(t).map((m) => `${m.start}-${m.end}`)).toEqual(['breakL1-bL1', 'bL1-peak', 'peak-bR1', 'bR1-breakR1']);
    // bottom point: midway between the break (35%) and the peak
    expect(nodeMap(t).get('bL1')!.x).toBeCloseTo(0.675 * half, 6);
  });

  it.each([3, 4, 5, 6, 7, 8, 9])('%i webs: right count, symmetric, rigid, solves', (w) => {
    const t = build({ webs: w });
    expect(webs(t)).toHaveLength(w);
    const r = pinJointedRigidity(t);
    expect(r.rank).toBe(r.equations);
    const out = runPipeline({ templateId: 'dual-pitch', params: { webs: w, overhang: 0 }, loads: defaultLoadInputs() });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(Math.max(...out.run.envelope.map((r) => Math.abs(r.axial)))).toBeGreaterThan(0);
  });

  it.each([3, 4, 5, 6, 7, 8, 9])('%i webs: all webs angled except an odd count\'s center post; the break is a panel point', (w) => {
    const t = build({ webs: w });
    const n = nodeMap(t);
    const verticals = webs(t).filter((m) => Math.abs(n.get(m.start)!.x - n.get(m.end)!.x) < 1e-6);
    expect(verticals).toHaveLength(w % 2);
    if (w % 2) expect([verticals[0]!.start, verticals[0]!.end].sort()).toEqual(['bmid', 'peak']);
    for (const id of ['breakL1', 'breakR1']) {
      expect(webs(t).some((m) => m.start === id || m.end === id), id).toBe(true);
    }
    const onBottom = new Set(t.members.filter((m) => m.role === 'bottomChord').flatMap((m) => [m.start, m.end]));
    for (const m of webs(t)) expect(onBottom.has(m.start) && onBottom.has(m.end), m.id).toBe(false);
  });

  it('6 webs: starts on the bottom chord before the break so the zig-zag ends at the peak', () => {
    const t = build({ webs: 6 });
    const n = nodeMap(t);
    expect(webs(t).map((m) => `${m.start}-${m.end}`)).toEqual([
      'bL0-breakL1',
      'breakL1-bL2',
      'bL2-peak',
      'peak-bR2',
      'bR2-breakR1',
      'breakR1-bR0',
    ]);
    expect(n.get('bL0')!.x).toBeCloseTo((0.35 / 2) * half, 6);
    expect(n.get('bL2')!.x).toBeCloseTo(0.675 * half, 6);
    const normalized = dual.normalize({ ...Object.fromEntries(Object.entries(dual.paramSchema.properties).map(([k, v]) => [k, v.default])), webs: 6 });
    expect(normalized.point1).toBeCloseTo((0.35 / 2) * 100, 9);
    expect(normalized.point2).toBeCloseTo(67.5, 9);
    // manual positions: point 1 is before the break
    const manual = build({ webs: 6, autoPoints: false, point1: 10, point2: 60 });
    expect(nodeMap(manual).get('bL0')!.x).toBeCloseTo(0.1 * half, 6);
    expect(() => build({ webs: 6, autoPoints: false, point1: 33, point2: 60 })).toThrow(/Web point 1 must be at least 5% before the break/);
    expect(() => build({ webs: 6, autoPoints: false, point1: 10, point2: 38 })).toThrow(/Web point 2 must be at least 5% beyond the break/);
  });

  it('manual positions move the free panel points; the break stays a panel point', () => {
    const lowerSlope = 3 / 12;
    const upperSlope = 6 / 12;
    const t = build({ webs: 8, autoPoints: false, point1: 50, point2: 70, point3: 90, breakPosition: 25 });
    const n = nodeMap(t);
    // the break stays at 25% of the half span on the top edge; the centre line breaks 4 (v2 - v1) further out
    const v1 = 1.75 * Math.sqrt(1 + (lowerSlope) ** 2);
    const v2 = 1.75 * Math.sqrt(1 + (upperSlope) ** 2);
    expect(n.get('breakL1')!.x).toBeCloseTo(0.25 * half + (v2 - v1) / (upperSlope - lowerSlope), 6);
    expect(n.get('bL1')!.x).toBeCloseTo(0.5 * half, 6);
    expect(n.get('tL2')!.x).toBeCloseTo(0.7 * half, 6);
    expect(n.get('bL3')!.x).toBeCloseTo(0.9 * half, 6);
    expect(webs(t).some((m) => m.start === 'breakL1')).toBe(true);
  });

  it('normalize shows the positions in use and resets them when webs or the break change', () => {
    const defaults = Object.fromEntries(Object.entries(dual.paramSchema.properties).map(([k, v]) => [k, v.default]));
    const base = dual.normalize({ ...defaults, webs: 8 });
    expect(base.point1).toBeCloseTo(35 + 65 / 4, 9);
    expect(base.point3).toBeCloseTo(35 + (3 * 65) / 4, 9);
    const fewer = dual.normalize({ ...base, webs: 4 }, base);
    expect(fewer.point1).toBeCloseTo(67.5, 9);
    expect(fewer.point2).toBe(0);
    expect(fewer.point3).toBe(0);
    const moved = dual.normalize({ ...base, breakPosition: 50 }, base);
    expect(moved.point1).toBeCloseTo(50 + 12.5, 9);
  });

  it('rejects bad web counts and web points', () => {
    expect(() => build({ webs: 2 })).toThrow(TemplateParamError);
    expect(() => build({ webs: 10 })).toThrow(TemplateParamError);
    expect(() => build({ webs: 8, autoPoints: false, point1: 37 })).toThrow(/at least 5% beyond the break/);
    expect(() => build({ webs: 8, autoPoints: false, point1: 60, point2: 62 })).toThrow(/at least 5% beyond web point 1/);
    expect(() => build({ webs: 8, autoPoints: false, point1: 60, point2: 97 })).toThrow(/at most/);
  });
});

describe('Dual-pitch validation', () => {
  it('requires the lower pitch to be flatter than the upper pitch', () => {
    const bad = { lowerPitch: riseToAngle(6), upperPitch: riseToAngle(6) };
    expect(() => build(bad)).toThrow(TemplateParamError);
    expect(() => build(bad)).toThrow(/Dual-pitch: .*must be flatter than the upper pitch/);
    expect(() => build(bad)).toThrow(/Gambrel/);
    expect(() => build({ lowerPitch: riseToAngle(8), upperPitch: riseToAngle(4) })).toThrow(/must be flatter/);
    try {
      build(bad);
    } catch (e) {
      expect((e as TemplateParamError).param).toBe('lowerPitch');
    }
  });

  it('rejects a heel end that would be too shallow', () => {
    const shallow = { span: 120, lowerPitch: riseToAngle(1), breakPosition: 15 };
    expect(() => build(shallow)).toThrow(TemplateParamError);
    expect(() => build(shallow)).toThrow(/only .* above the bottom chord at the break/);
    expect(() => build({ ...shallow, breakPosition: 50 })).not.toThrow();
  });

  it('rejects pitches and break positions out of range', () => {
    expect(() => build({ lowerPitch: riseToAngle(12) })).toThrow(TemplateParamError);
    expect(() => build({ breakPosition: 5 })).toThrow(/Break position/);
    expect(() => build({ breakPosition: 90 })).toThrow(/Break position/);
  });
});

describe('Dual-pitch across its ranges', () => {
  it('builds cleanly and analyses (no mechanisms) over spans, pitches, breaks and web counts', () => {
    for (const s of [240, 336, 600, 840]) {
      for (const [lo, up] of [[1, 2], [3, 6], [2.5, 5], [8, 12], [4, 9]] as const) {
        for (const bp of [25, 35, 70]) {
          for (const w of [3, 4, 5, 6, 7, 8, 9]) {
            const params = { span: s, lowerPitch: riseToAngle(lo), upperPitch: riseToAngle(up), breakPosition: bp, webs: w };
            const r = buildTruss(dual.definition(params));
            expect(r.warnings, JSON.stringify(params)).toEqual([]);
            const out = runPipeline({ templateId: 'dual-pitch', params, loads: defaultLoadInputs() });
            expect(out.ok, JSON.stringify(params) + (out.ok ? '' : out.error)).toBe(true);
          }
        }
      }
    }
  }, 120_000);
});
