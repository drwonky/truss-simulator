import { describe, expect, it } from 'vitest';
import type { BaseReactionPoint } from '@/building/contract';
import { DEFAULT_FOUNDATION_INPUT, designFoundation } from '@/building/foundation';
import type { FoundationInput, FoundationResult } from '@/building/foundation';
import { chain } from '../../buildingChain';
import { geometry, postConnectors, postReactions } from './fixture';

/**
 * The longitudinal steel and stirrups of the continuous footing are the larger of the strength need and the minimum of a FOOTING
 * (not a beam's ACI 9.6.1.2 and 9.6.3.4): one #4 top and one #4 bottom under the IRC setting, 0.0018 Ag under ACI, the footing tie
 * force in SDC D to F, and stirrups only over the length where Vu exceeds phi Vc.
 */
const input = (patch: Partial<FoundationInput> = {}): FoundationInput => ({ ...DEFAULT_FOUNDATION_INPUT, type: 'continuous', minimums: 'irc', soilBearing: 3000, ...patch });
const woodGeometry = { ...geometry, wallMaterial: 'wood' as const };
const find = (r: FoundationResult, id: string, f = 0) => r.footings[f]!.checks.find((c) => c.id === id)!;
const groups = (r: FoundationResult, f = 0) => Object.fromEntries(r.footings[f]!.bars.map((g) => [g.mark, g]));
const FC = 3000;
const sqrtFc = Math.sqrt(FC);

/** Three posts 20 ft apart under a very heavy roof: the shear passes phi Vc between the posts. */
const heavyLine = (P: number): BaseReactionPoint[] => [0, 1, 2].map((i) => ({ id: `p${i}`, x: 0, y: i * 240, kind: 'post' as const, loads: { D: { fx: 0, fy: 0, fz: -P * 0.4 }, S: { fx: 0, fy: 0, fz: -P * 0.6 } } }));

describe('the user case: 20 x 32 ft, snow 30 psf, lateral off', () => {
  for (const material of ['wood', 'steel'] as const) {
    const c = chain({ material, which: 'none', span: 240, wallLength: 384, snowPsf: 30 });
    const f = c.b.foundation;
    it(`${material}: one #4 top and one #4 bottom (2 #4 in all), no stirrups, a plain slab, every bar group says why`, () => {
      expect(f.ok).toBe(true);
      for (const x of f.footings.filter((y) => y.kind === 'grade-beam')) {
        expect(x.plain).toBe(true);
        expect(x.bars.map((g) => `${g.mark} ${g.count} #${g.size}`)).toEqual(['B1 1 #4', 'B2 1 #4']);
        expect(x.bars.some((g) => g.role.includes('stirrup'))).toBe(false);
        expect(x.reinforcement).toBe('1 #4 bottom, 1 #4 top continuous, no stirrups, plain slab');
        for (const g of x.bars) expect(g.why).toMatch(/minimum/);
        // 2 #4 x (line length - 2 x 3 in cover) at 0.668 lb/ft, no lap on a line under 20 ft; longer lines add the lap allowance
        const lenBar = x.dims.length - 6;
        expect(x.rebarLb).toBeGreaterThanOrEqual((2 * lenBar * 0.668) / 12 - 1e-6);
        expect(x.rebarLb).toBeLessThan(((2 * lenBar + 2 * 60) * 0.668) / 12 + 1e-6);
      }
    });
  }
  it('is a fraction of the rebar of the beam rules it replaces (4 #4 + #3 stirrups at 8 in, 413 lb under the old rules)', () => {
    const c = chain({ material: 'wood', which: 'none', span: 240, wallLength: 384, snowPsf: 30 });
    expect(c.b.foundation.totals.rebarLb).toBeLessThan(0.35 * 413);
  });
});

describe('hand calculations behind the schedule', () => {
  const pr = postReactions();
  const grav: typeof pr = { lines: [], points: pr.points.map((p) => ({ ...p, loads: { D: p.loads.D!, S: p.loads.S!, Lr: p.loads.Lr! }, loadsReversed: undefined })) };
  const r = designFoundation(input(), grav, postConnectors(pr.points), woodGeometry);
  const f = r.footings[0]!;
  const bw = f.dims.stemWidth;
  const H = f.dims.totalDepth;
  // #4 bar 0.5 in, #3 stirrup 0.375 in, 3 in cover at the bottom of the footing: d = H - 3 - 0.375 - 0.25
  const dBot = H - 3 - 0.375 - 0.25;

  it('phi Vc of the stem without stirrups: phi 0.75 x 8 rho^(1/3) sqrt(fc) bw d, rho = 0.20 / (bw d), capped at 5 sqrt(fc)', () => {
    const rho = 0.2 / (bw * dBot);
    const vc = Math.min(8 * Math.cbrt(rho) * sqrtFc, 5 * sqrtFc) * bw * dBot;
    const shear = find(r, 'beam-shear');
    expect(shear.capacity).toBeCloseTo(0.75 * vc, 1);
    expect(shear.demand).toBeLessThan(shear.capacity);
  });

  it('phi Mn of the bottom bar: 0.9 As fy (d - a / 2), a = As fy / (0.85 fc bw); two #4 give the old 336,759 in-lb', () => {
    const phiMn = (as: number): number => 0.9 * as * 60000 * (dBot - (as * 60000) / (0.85 * FC * bw) / 2);
    expect(find(r, 'beam-flexure').capacity).toBeCloseTo(phiMn(0.2), 0);
    expect(phiMn(0.4)).toBeCloseTo(336758.8, 0);
    expect(find(r, 'beam-flexure').demand).toBeLessThan(phiMn(0.2));
  });
});

describe('a heavy line: bars where the moment needs them, stirrups only where Vu exceeds phi Vc', () => {
  const pts = heavyLine(60000);
  const r = designFoundation(input(), { points: pts, lines: [] }, postConnectors(pts), woodGeometry);
  const f = r.footings[0]!;
  const g = groups(r);

  it('passes, with more top than bottom steel (hogging between the posts is the larger need) and the reason for each group', () => {
    expect(f.ok).toBe(true);
    expect(g.B2!.count * g.B2!.size ** 2).toBeGreaterThan(g.B1!.count * g.B1!.size ** 2);
    expect(g.B2!.why).toMatch(/flexure, strength needs/);
    expect(g.B1!.why).toBeTruthy();
  });

  it('stirrups exist, over part of the length only, listed by zone in the schedule, and the shear check passes with them', () => {
    expect(g.S1).toBeDefined();
    expect(g.S1!.why).toMatch(/exceeds phi Vc/);
    expect(g.S1!.why).toMatch(/Zones along the line: \d/);
    // fewer stirrups than #3 at the minimum spacing over the whole line
    expect(g.S1!.count).toBeLessThan(Math.floor(f.dims.length / g.S1!.spacing) + 1);
    const shear = find(r, 'beam-shear');
    expect(shear.ok).toBe(true);
    expect(shear.section).toMatch(/22\.5/);
    expect(find(r, 'beam-shear').name).toMatch(/stirrups where Vu exceeds phi Vc/);
    expect(find(r, 'min-stirrups').ok).toBe(true);
    expect(find(r, 'shear-limit').ok).toBe(true);
    expect(find(r, 'stirrup-spacing').ok).toBe(true);
  });

  it('the stirrup demand is above phi Vc of the plain stem (that is why they are there)', () => {
    const phiVcPlain = Number(/phi Vc (\d+) lb/.exec(g.S1!.why!)![1]);
    const vu = Number(/Vu up to (\d+) lb/.exec(g.S1!.why!)![1]);
    expect(vu).toBeGreaterThan(phiVcPlain);
  });

  it('the weight is the sum of the groups and the takeoff counts the stirrups', () => {
    expect(f.rebarLb).toBeCloseTo(f.bars.reduce((a, x) => a + x.weightLb, 0), 6);
    expect(r.totals.rebarLb).toBeCloseTo(r.footings.reduce((a, x) => a + x.rebarLb, 0), 6);
  });
});

describe('footing tie force (ASCE 7-22 12.13) in SDC D to F', () => {
  const pr = postReactions();
  const grav: typeof pr = { lines: [], points: pr.points.map((p) => ({ ...p, loads: { D: p.loads.D!, S: p.loads.S!, Lr: p.loads.Lr! }, loadsReversed: undefined })) };
  const run = (sdc: 'B' | 'D', sds: number) => designFoundation(input(), grav, postConnectors(pr.points), woodGeometry, { sdc, SDS: sds });

  it('SDS/10 x the larger factored post load: 1.2D + 1.6S = 1.2 x 2,016 + 1.6 x 3,360 = 7,795 lb gives 779.5 lb at SDS 1.0, against phi fy As of the bars', () => {
    const r = run('D', 1.0);
    const t = find(r, 'footing-tie');
    expect(t.demand).toBeCloseTo(0.1 * 1.0 * (1.2 * 2016 + 1.6 * 3360), 1);
    expect(t.capacity).toBeCloseTo(0.9 * 60000 * 0.4, 6);
    expect(t.ok).toBe(true);
    expect(t.section).toMatch(/12\.13/);
  });
  it('scales with SDS, and there is no tie check in SDC B', () => {
    expect(find(run('D', 0.5), 'footing-tie').demand).toBeCloseTo(0.5 * find(run('D', 1.0), 'footing-tie').demand, 6);
    expect(run('B', 1.0).footings[0]!.checks.some((c) => c.id === 'footing-tie')).toBe(false);
  });
  it('the tie sets the number of bars when it governs (a stress value of SDS: 0.1 x 30 x 7,795 lb needs 0.43 in2, three #4)', () => {
    const r = run('D', 30);
    const f = r.footings[0]!;
    const total = f.bars.filter((x) => x.mark === 'B1' || x.mark === 'B2').reduce((a, x) => a + x.count * 0.2, 0);
    expect(total).toBeGreaterThanOrEqual(0.1 * 30 * (1.2 * 2016 + 1.6 * 3360) / (0.9 * 60000) - 1e-9);
    expect(f.bars.some((x) => /footing tie force/.test(x.why ?? ''))).toBe(true);
    expect(find(r, 'footing-tie').ok).toBe(true);
  });
  it('the ACI 318-19 18.13.3 closed ties and ln/20 size are not applied to a continuous footing', () => {
    const r = run('D', 1.0);
    expect(r.footings[0]!.checks.some((c) => c.id === 'seismic-ties' || c.id === 'seismic-dimension')).toBe(false);
    expect(r.footings[0]!.bars.some((x) => x.mark === 'S1')).toBe(false);
  });
});

describe('IRC and ACI footing minimums', () => {
  const pr = postReactions();
  const grav: typeof pr = { lines: [], points: pr.points.map((p) => ({ ...p, loads: { D: p.loads.D!, S: p.loads.S!, Lr: p.loads.Lr! }, loadsReversed: undefined })) };
  const run = (m: 'irc' | 'aci', extra: Partial<FoundationInput> = {}, sdc: 'B' | 'D' = 'B') => designFoundation(input({ minimums: m, ...extra }), grav, postConnectors(pr.points), woodGeometry, { sdc, SDS: 1.0 });

  it('IRC: 1 #4 top and 1 #4 bottom, one #4 each at 0.20 in2, no stirrups, no dowels in one pour', () => {
    const r = run('irc', {}, 'D');
    const g = groups(r);
    expect([g.B1!.count, g.B1!.size, g.B2!.count, g.B2!.size]).toEqual([1, 4, 1, 4]);
    expect(g.S1).toBeUndefined();
    expect(g.V1).toBeUndefined();
    expect(find(r, 'long-steel').section).toMatch(/R403\.1\.3/);
    expect(find(r, 'long-steel').demand).toBeCloseTo(0.2, 6);
  });

  it('IRC with a construction joint in SDC D: #4 dowels at 48 in with hooks; none without the joint, none in SDC B, none under ACI', () => {
    const joint = run('irc', { stemJoint: true }, 'D');
    const v = groups(joint).V1!;
    expect(v.size).toBe(4);
    expect(v.spacing).toBe(48);
    expect(v.count).toBe(Math.floor(joint.footings[0]!.dims.length / 48) + 1);
    // stem height + hook, from 3 in above the bottom to 1.5 in below the top: H - 4.5 + 12 db
    expect(v.lengthIn).toBeCloseTo(joint.footings[0]!.dims.totalDepth - 4.5 + 6, 6);
    expect(v.why).toMatch(/R403\.1\.3\.1/);
    expect(groups(run('irc', { stemJoint: true }, 'B')).V1).toBeUndefined();
    expect(groups(run('aci', { stemJoint: true }, 'D')).V1).toBeUndefined();
  });

  it('ACI: bars where the moment needs them, at least 0.0018 Ag in all (7.6.1.1, 24.4.3.2), the reason says so', () => {
    const r = run('aci');
    const f = r.footings[0]!;
    const ag = (f.dims.width * f.dims.thickness + f.dims.stemWidth * (f.dims.totalDepth - f.dims.thickness));
    const chk = find(r, 'long-steel');
    expect(chk.demand).toBeCloseTo(0.0018 * ag, 6);
    expect(chk.ok).toBe(true);
    const asProv = f.bars.filter((x) => x.mark === 'B1' || x.mark === 'B2').reduce((a, x) => a + x.count * (x.size === 4 ? 0.2 : 0.31), 0);
    expect(asProv).toBeGreaterThanOrEqual(0.0018 * ag - 1e-9);
    // far less than the old 2 + 2 (or 3 + 3) bars
    expect(f.bars.filter((x) => x.mark === 'B1' || x.mark === 'B2').reduce((a, x) => a + x.count, 0)).toBeLessThanOrEqual(3);
  });

  it('the setting changes the schedule: the ACI stem and slab are thicker, so the total steel is at least the IRC steel', () => {
    const irc = run('irc').footings[0]!;
    const aci = run('aci').footings[0]!;
    expect(aci.dims.stemWidth).toBeGreaterThan(irc.dims.stemWidth);
    expect(aci.rebarLb).toBeGreaterThanOrEqual(irc.rebarLb - 1e-6);
  });
});

describe('pilasters under steel posts', () => {
  it('a short pilaster is a plain pedestal: height not more than 3 times its least dimension, no bars', () => {
    const c = chain({ material: 'steel', which: 'none', foundation: { minimums: 'irc' } });
    const f = c.b.foundation.footings.find((x) => x.kind === 'grade-beam' && x.pilasters?.length)!;
    expect(f).toBeDefined();
    const chk = f.checks.find((x) => x.id === 'pilaster-ratio')!;
    expect(chk.ok).toBe(true);
    const q = f.pilasters![0]!;
    expect(chk.demand).toBeCloseTo(q.height / 3, 6);
    expect(chk.capacity).toBe(Math.min(q.width, q.length));
    expect(f.bars.some((g) => g.mark === 'P1')).toBe(false);
  });

  it('a tall pilaster (a deep frost line) is reinforced as a column: 4 #4 each, #3 ties, ACI 10.7.3.1', () => {
    const c = chain({ material: 'steel', which: 'none', foundation: { minimums: 'irc', frostDepth: 40 } });
    const f = c.b.foundation.footings.find((x) => x.kind === 'grade-beam' && x.pilasters?.length)!;
    const q = f.pilasters![0]!;
    expect(q.height).toBeGreaterThan(3 * Math.min(q.width, q.length));
    const p1 = f.bars.find((g) => g.mark === 'P1')!;
    expect(p1.count).toBe(4 * f.pilasters!.length);
    expect(p1.size).toBe(4);
    expect(f.bars.find((g) => g.mark === 'P2')!.size).toBe(3);
    expect(f.checks.find((x) => x.id === 'pilaster-bars')!.ok).toBe(true);
    expect(f.checks.some((x) => x.id === 'pilaster-ratio')).toBe(false);
    expect(c.b.foundation.ok).toBe(true);
  });
});
