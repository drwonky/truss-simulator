import { describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import { defaultLoadInputs } from '@/loads';
import type { ComboResult, MemberInfo } from '@/analysis/types';
import type { ElementResult } from '@/model/types';
import { getPlate, getPlateFactors, heelReductionFactor } from '@/data';
import {
  adjustedValues,
  bearingAreaFactor,
  checkMemberCombo,
  checkPlates,
  checkStress,
  clipPolygon,
  columnStabilityFactor,
  plateLateral,
  plateShear,
  plateTension,
  polygonArea,
  rectangle,
  runChecks,
  bendingModification,
  bucklingStiffnessFactor,
  effectiveLengthFactor,
  memberContext,
  memberGeometry,
  PLAIN_GEOM,
  type MemberGeom,
} from '@/design';
import { hankinson } from '@/design/bolted';

const info = (over: Partial<MemberInfo> = {}): MemberInfo => ({
  member: 'T',
  role: 'topChord',
  elements: ['T:1'],
  length: 48,
  section: '2x4',
  lumber: 'spf-no2',
  b: 1.5,
  d: 3.5,
  A: 5.25,
  I: 5.359375,
  S: 3.0625,
  E: 1_400_000,
  ...over,
});

function pipeline(over: Partial<Parameters<typeof runPipeline>[0]> = {}) {
  const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs(), ...over });
  if (!out.ok) throw new Error(out.error);
  return out;
}

const withSnow = (psf: number) => defaultLoadInputs().map((l) => (l.type === 'snow' ? { ...l, psf } : l));

const WEB: MemberGeom = { K: 0.8, continuous: false };
const noCond = { ct: false, Km: 1 };
const ctxOf = (m: MemberInfo, CD: number, geom: MemberGeom = PLAIN_GEOM, cond = noCond) => memberContext(m, 24, CD, geom, cond);

describe('adjusted values (TPI 1 / NDS 2024, SPF No. 2, 2x4, spacing 24 in)', () => {
  it('chord: Fb = 875 CD CF 1.15, Ft = 450 CD CF 1.10, Fc* = 1150 CD CF 1.10 (TPI 1 6.4.2.1(a)), Fv = 135 CD', () => {
    const v = adjustedValues(info(), 24, 1.15);
    expect(v.Fb).toBeCloseTo(875 * 1.15 * 1.5 * 1.15, 6); // 1735.78
    expect(v.Ft).toBeCloseTo(450 * 1.15 * 1.5 * 1.1, 6); // 853.88
    expect(v.FcStar).toBeCloseTo(1150 * 1.15 * 1.15 * 1.1, 6); // 1672.96
    expect(v.Fv).toBeCloseTo(135 * 1.15, 6);
    expect(v.FcPerp).toBe(425); // no CD on Fc,perp
    expect(v.Emin).toBeCloseTo(510_000 * 1.1, 6); // no CD on Emin, +10% for the repetitive chord
  });

  it('webs are not repetitive members (no Cr)', () => {
    const v = adjustedValues(info({ role: 'web' }), 24, 1.15);
    expect(v.Ft).toBeCloseTo(450 * 1.15 * 1.5, 6); // 776.25
    expect(v.FcStar).toBeCloseTo(1150 * 1.15 * 1.15, 6); // 1520.875
    expect(v.Fb).toBeCloseTo(875 * 1.15 * 1.5, 6);
    expect(v.Emin).toBe(510_000);
  });

  it('no Cr for spacing over 24 in', () => {
    const v = adjustedValues(info(), 32, 1);
    expect(v.Fb).toBeCloseTo(875 * 1.5, 6);
    expect(v.FcStar).toBeCloseTo(1150 * 1.15, 6);
  });

  it('Southern Pine uses its size-specific values (CF = 1)', () => {
    const v = adjustedValues(info({ lumber: 'sp-no2' }), 24, 1);
    expect(v.Fb).toBeCloseTo(1100 * 1.15, 6);
    expect(v.FcStar).toBeCloseTo(1450 * 1.1, 6);
  });
});

describe('TPI 1 buckling lengths, CT and Km by hand', () => {
  it('E7.2-1: K = 1 with no adjacent chord, 0.6908 with equal stiff neighbours on both sides (Na = Nb = 4)', () => {
    expect(effectiveLengthFactor(0, 0)).toBeCloseTo(1, 12);
    // sqrt((pi^2 + 8)^2 / (pi^2 + 16)^2) = 17.8696 / 25.8696
    expect(effectiveLengthFactor(4, 4)).toBeCloseTo(0.690757, 6);
  });

  it('default Fink chord geometry: K 0.691 (equal panels), 0.630 (next to the short tail panel), 2.1 on the overhang, webs 0.8', () => {
    const out = pipeline();
    const g = memberGeometry(out.run, out.truss);
    expect(g['TCL.3']!.K).toBeCloseTo(0.690757, 5);
    expect(g['TCL.2']!.K).toBeCloseTo(0.630181, 5);
    expect(g['TCL.1']!.K).toBe(2.1);
    expect(g['W1']!.K).toBe(0.8);
    expect(g['TCL.2']!.continuous).toBe(true);
  });

  it('E6.4-1: CT = 1 + 2300 L\' / (k E), k 0.59 visually graded (E = 1.4e6), 0.82 MSR; 2x4 top chords only', () => {
    expect(bucklingStiffnessFactor(info(), 50, true)).toBeCloseTo(1 + (2300 * 50) / (0.59 * 1.4e6), 9); // 1.1392
    expect(bucklingStiffnessFactor(info({ lumber: 'df-msr-1650f-1.5e', E: 1.5e6 }), 50, true)).toBeCloseTo(1 + (2300 * 50) / (0.82 * 1.5e6), 9);
    expect(bucklingStiffnessFactor(info(), 150, true)).toBeCloseTo(1 + (2300 * 96) / (0.59 * 1.4e6), 9); // L' capped at 96 in
    expect(bucklingStiffnessFactor(info(), 50, false)).toBe(1); // not in combined bending and compression
    expect(bucklingStiffnessFactor(info({ role: 'bottomChord' }), 50, true)).toBe(1); // no wood structural panel sheathing
    expect(bucklingStiffnessFactor(info({ section: '2x6', d: 5.5 }), 50, true)).toBe(1); // larger than 2x4
  });

  it('Table 6.4-2: Km rows, capped at 1.3 and never below 1', () => {
    const f = 8 ** (-1 / 6); // Lp/d = 8
    expect(bendingModification(28, 3.5, 6000, 3000, true)).toBeCloseTo((1.31 + 0.12 * 2) * f, 9); // row 1, M1/M2 = 2
    expect(bendingModification(28, 3.5, 1500, 3000, true)).toBeCloseTo((2.2 - 0.53 * 0.5 - 0.64 * 0.25 + 0.41 * 0.125) * f, 9); // row 2
    expect(bendingModification(28, 3.5, 3000, -1500, true)).toBeCloseTo(1.67 * f, 9); // ratio -2 is outside both rows: row 3
    expect(bendingModification(14, 3.5, -1000, 2000, true)).toBe(1.3); // row 2 gives 1.79, capped
    expect(bendingModification(28, 3.5, 1500, 3000, false)).toBeCloseTo(1.67 * f, 9); // row 3: not continuous
    expect(bendingModification(93.9, 3.5, 2965, -4313, true)).toBeCloseTo(1.2303, 4);
    expect(bendingModification(300, 3.5, 100, 100, false)).toBe(1); // 1.67 (85.7)^(-1/6) = 0.80 -> not below 1
  });
});

describe('member checks by hand', () => {
  it('tension member: ft / Ft\' = (1000 / 5.25) / 776.25 = 0.2454', () => {
    const w = info({ role: 'web', length: 60 });
    const r = checkStress(w, ctxOf(w, 1.15, WEB), 1000, 0, 0);
    expect(r.tension).toBeCloseTo(0.24538, 4);
    expect(r.combined).toBeCloseTo(0.24538, 4);
    expect(r.mode).toBe('tension');
  });

  it('web column (7.2.2: L\' = 0.8 L): 60 in web, L\'/b = 32; FcE = 0.822 Emin / 32^2 = 409.4; CP = 0.2522; Fc\' = 383.5', () => {
    const w = info({ role: 'web', length: 60 });
    const c = ctxOf(w, 1.15, WEB);
    expect(c.effectiveLength).toBeCloseTo(48, 9);
    expect(c.slenderness).toBeCloseTo(32, 9);
    expect(c.FcE).toBeCloseTo(409.3945, 3);
    expect(c.CP).toBeCloseTo(0.252176, 5);
    expect(columnStabilityFactor(c.FcE, c.vals.FcStar)).toBeCloseTo(0.252176, 5);
    // fc = 200 psi (1050 lb): fc / Fc' = 200 / 383.528 = 0.5215
    const r = checkStress(w, c, -1050, 0, 0);
    expect(r.compression).toBeCloseTo(200 / 383.52836, 4);
    expect(r.combined).toBeCloseTo(0.52148, 4);
  });

  it('bending + compression (E7.3-7), chord 48 in, K = 1, N = -2000 lb, M = 3000 in-lb', () => {
    const c = info();
    const ctx = ctxOf(c, 1.15);
    expect(ctx.FcE1).toBeCloseTo(2451.82, 1); // 0.822 x 561000 / (48/3.5)^2
    expect(ctx.CP).toBeCloseTo(0.804324, 5);
    // mid-panel: (380.95 / 1345.60)^2 + 979.59 / (1735.78 x (1 - 380.95/2451.82)) = 0.08015 + 0.66819
    const mid = checkStress(c, ctx, -2000, 3000, 0);
    expect(mid.combined).toBeCloseTo(0.74832, 4);
    expect(mid.mode).toBe('compression + bending');
    // at a panel point Fc' = Fc* and there is no amplification: (380.95 / 1672.96)^2 + 979.59 / 1735.78
    const pp = checkStress(c, ctx, -2000, 3000, 0, true);
    expect(pp.combined).toBeCloseTo(0.61620, 4);
  });

  it('Km raises Fb* and CT raises Emin\' in the check', () => {
    const c = info();
    const base = ctxOf(c, 1.15);
    const lifted = ctxOf(c, 1.15, PLAIN_GEOM, { ct: true, Km: 1.2 });
    expect(lifted.Fb).toBeCloseTo(base.Fb * 1.2, 6);
    expect(lifted.CT).toBeCloseTo(1 + (2300 * 48) / (0.59 * 1.4e6), 9);
    expect(lifted.Emin).toBeCloseTo(base.Emin * lifted.CT, 6);
  });

  it('tension + bending: E7.3-5 (and E7.3-6)', () => {
    const c = info();
    const r = checkStress(c, ctxOf(c, 1), 800, 2000, 0);
    const ft = 800 / 5.25;
    const fb = 2000 / 3.0625;
    expect(r.combined).toBeCloseTo(ft / (450 * 1.5 * 1.1) + fb / (875 * 1.5 * 1.15), 6);
  });

  it('shear: fv = 1.5 V / A against Fv\' = 135 CD (E7.3-8)', () => {
    const c = info();
    const r = checkStress(c, ctxOf(c, 1), 0, 0, 400);
    expect(r.shear).toBeCloseTo((1.5 * 400) / 5.25 / 135, 6); // 0.8466
  });

  it('picks the worst station along the member and reports where', () => {
    const c = info({ length: 48 });
    const el = {
      element: 'T:1',
      member: 'T',
      length: 48,
      axial: -500,
      axialI: -500,
      axialJ: -500,
      shearI: 100,
      shearJ: -100,
      momentI: 0,
      momentJ: 0,
      stations: [0, 12, 24, 36, 48].map((x) => ({ x, N: -500, V: 100 - (x * 200) / 48, M: 4 * x * (48 - x), dx: 0, dy: 0 })),
    } as ElementResult;
    const combo = { combo: { id: 'D+S', label: 'D + S', terms: [], CD: 1.15 } } as unknown as ComboResult;
    const r = checkMemberCombo(c, 24, combo, [{ el, s0: 0 }]);
    expect(r.at).toBe(24);
    expect(r.fb).toBeCloseTo((4 * 24 * 24) / 3.0625, 6);
    expect(r.comboLabel).toBe('D + S');
  });

  it('flags a compression web with L\'/d over 50 (7.3.6), but not the same web in tension', () => {
    const w = info({ role: 'web', length: 110 }); // L' = 88, L'/b = 58.7
    const el = { element: 'T:1', member: 'T', length: 110, axial: -10, axialI: -10, axialJ: -10, shearI: 0, shearJ: 0, momentI: 0, momentJ: 0, stations: [] } as unknown as ElementResult;
    const combo = { combo: { id: 'D', label: 'D', terms: [], CD: 0.9 } } as unknown as ComboResult;
    const r = checkMemberCombo(w, 24, combo, [{ el, s0: 0 }], WEB);
    expect(r.mode).toBe('slenderness');
    expect(r.ok).toBe(false);
    const t = checkMemberCombo(w, 24, combo, [{ el: { ...el, axialI: 10, axialJ: 10 } as ElementResult, s0: 0 }], WEB);
    expect(t.ok).toBe(true);
  });
});

describe('bearing', () => {
  it('Cb = (lb + 0.375) / lb below 6 in, 1 from 6 in', () => {
    expect(bearingAreaFactor(3.5)).toBeCloseTo(3.875 / 3.5, 9);
    expect(bearingAreaFactor(6)).toBe(1);
  });

  it('default Fink heel: R / (b lb) against Fc,perp = 425 psi (Cb = 1 at the heel, a member end)', () => {
    const out = pipeline();
    const c = runChecks(out.run, out.truss);
    const heel = c.bearing[0]!;
    const R = Math.max(...out.run.combos.map((x) => x.reactions.find((r) => r.node === heel.node)!.ry));
    expect(heel.reaction).toBeCloseTo(R, 6);
    expect(heel.stress).toBeCloseTo(R / (1.5 * 3.5), 6);
    expect(heel.allowable).toBe(425);
    expect(heel.ratio).toBeCloseTo(R / (1.5 * 3.5) / 425, 6);
    expect(heel.ok).toBe(true);
    // Bearing length is a setting: 1 in of bearing crushes the wood.
    const short = runChecks(out.run, out.truss, { bearingWidth: 1 });
    expect(short.bearing[0]!.ok).toBe(false);
    expect(short.summary.issues.some((i) => i.kind === 'bearing')).toBe(true);
  });
});

describe('deflection', () => {
  it('total ratio = L / delta with L the span between bearings; limits are settings', () => {
    const out = pipeline({ params: { topChordSection: '2x6', bottomChordSection: '2x6' } });
    const c = runChecks(out.run, out.truss);
    const worst = Math.max(...out.run.combos.map((x) => x.maxDeflection));
    expect(c.deflection.total!.where).toBe('span');
    expect(c.deflection.total!.delta).toBeCloseTo(worst, 9);
    expect(c.deflection.total!.ratio).toBeCloseTo(336 / worst, 6);
    expect(c.summary.ok).toBe(true);
    expect(c.deflection.total!.limit).toBe(180);
    expect(c.deflection.live!.limit).toBe(240);
    // Live load alone deflects less than the total.
    expect(c.deflection.live!.delta).toBeLessThan(c.deflection.total!.delta);
    expect(c.deflection.ok).toBe(true);
    const strict = runChecks(out.run, out.truss, { totalLimit: 2000, liveLimit: 3000 });
    expect(strict.deflection.ok).toBe(false);
    expect(strict.summary.issues.map((i) => i.kind)).toContain('deflection');
    expect(strict.summary.headline).toMatch(/deflection/);
  });
});

describe('MT20 plate values by hand (ESR-1988 Tables 1 and 2)', () => {
  const mt20 = getPlate('mitek-mt20');

  it('lateral resistance at the four corner cases and in between', () => {
    expect(plateLateral(mt20, 'spf', 0, 0)).toBe(203); // AA
    expect(plateLateral(mt20, 'spf', 90, 0)).toBe(168); // EA
    expect(plateLateral(mt20, 'spf', 0, 90)).toBe(140); // AE
    expect(plateLateral(mt20, 'spf', 90, 90)).toBe(135); // EE
    expect(plateLateral(mt20, 'sp', 0, 0)).toBe(266);
    // 45 degrees: 203 x 168 / (203 sin^2 + 168 cos^2) = 183.85, below the straight-line 185.5
    expect(plateLateral(mt20, 'spf', 45, 0)).toBeCloseTo(183.85, 1);
    expect(plateLateral(mt20, 'spf', 45, 0)).toBeLessThan(185.5);
    expect(plateLateral(mt20, 'spf', 180, 180)).toBe(203); // angles fold
  });

  it('steel tension and shear', () => {
    expect(plateTension(mt20, 0)).toBe(873);
    expect(plateTension(mt20, 90)).toBe(860);
    expect(plateTension(mt20, 45)).toBeCloseTo(866.5, 6);
    expect(plateShear(mt20, 30)).toBe(888);
    expect(plateShear(mt20, 15)).toBeCloseTo((637 + 888) / 2, 6);
    expect(plateShear(mt20, 165)).toBeCloseTo((596 + 637) / 2, 6); // wraps to 0 degrees at 180
    expect(plateShear(mt20, 180)).toBe(637);
  });

  it('adjusted lateral resistance and required area: P = 1000 lb along grain and plate, SPF, snow', () => {
    // VLR' = 2 x 203 x CD 1.15 x Cq 0.80 x HR 1 = 373.52 psi per pair; Ap = 1000 / 373.52 = 2.677 in2
    const vlr = 2 * plateLateral(mt20, 'spf', 0, 0) * 1.15 * getPlateFactors().Cq.default;
    expect(vlr).toBeCloseTo(373.52, 2);
    expect(1000 / vlr).toBeCloseTo(2.677, 3);
    expect(heelReductionFactor(6, true, false)).toBeCloseTo(0.65, 9);
  });

  it('polygon helpers: a 4 x 6 plate over a 3 in wide member strip', () => {
    const plate = rectangle({ x: 0, y: 0 }, 0, 3, 2);
    expect(polygonArea(plate)).toBeCloseTo(24, 9);
    const stripPoly = [
      { x: 0, y: -1.5 },
      { x: 20, y: -1.5 },
      { x: 20, y: 1.5 },
      { x: 0, y: 1.5 },
    ];
    expect(polygonArea(clipPolygon(plate, stripPoly))).toBeCloseTo(3 * 3, 9);
    // Rotating the plate 90 degrees: 4 wide along x (0..2), the strip 3 wide clips y to +-1.5
    expect(polygonArea(clipPolygon(rectangle({ x: 0, y: 0 }, Math.PI / 2, 3, 2), stripPoly))).toBeCloseTo(2 * 3, 9);
  });
});

describe('plate joints of the default Fink', () => {
  it('every plated joint is sized automatically, and utilization = required area / contact area', () => {
    const out = pipeline();
    const plates = checkPlates(out.run, out.truss);
    expect(plates.joints.length).toBe(7);
    for (const j of plates.joints) {
      expect(j.auto).toBe(true);
      expect(j.size.width).toBeLessThanOrEqual(j.size.length);
      expect(j.ok).toBe(true);
      expect(j.ratio).toBeLessThanOrEqual(1);
      const top = j.pieces[0]!;
      expect(top.ratio).toBeCloseTo(Math.max(top.tooth, top.tension, top.shear), 9);
      if (top.mode === 'tooth holding') expect(top.requiredArea / top.area).toBeCloseTo(top.tooth, 9);
    }
    const heel = plates.joints.find((j) => j.isHeel)!;
    expect(heel.HR).toBeCloseTo(0.65, 9);
    expect(heel.notes.join(' ')).toMatch(/HR = 0.65/);
    // Bottom chord at the heel carries about 2142 lb: area needed = P / (2 VLR x 1.15 x 0.8 x 0.65), VLR at the plate/force angle.
    const bc = heel.pieces.find((p) => p.members.some((m) => m === 'C2-9' || m === 'C6-8'))!;
    expect(bc.force).toBeCloseTo(2142, -1);
    const alpha = Math.abs(heel.angle - (heel.angle > 90 ? 180 : 0));
    const v = hankinson(203, 168, alpha === 0 ? 0 : alpha); // grain parallel, plate at `alpha` to the load
    expect(bc.requiredArea).toBeCloseTo(bc.force / (2 * v * 1.15 * 0.8 * 0.65), 1);
  });

  it('a plate size given for a joint is checked as given (and fails when too small)', () => {
    const out = pipeline();
    const peak = out.truss.joints.find((j) => j.node === 'peak')!;
    const small = checkPlates(out.run, out.truss, { plateSizes: { [peak.node]: { width: 1.5, length: 3 } } });
    const j = small.joints.find((x) => x.node === 'peak')!;
    expect(j.auto).toBe(false);
    expect(j.size).toEqual({ width: 1.5, length: 3 });
    expect(j.ok).toBe(false);
  });
});

describe('envelope and governing combination', () => {
  it('each member\'s envelope check is its worst combination', () => {
    const out = pipeline({ params: { topChordSection: '2x6', bottomChordSection: '2x6' } });
    const c = runChecks(out.run, out.truss);
    for (const [i, m] of c.members.envelope.entries()) {
      const all = Object.values(c.members.byCombo).map((l) => l[i]!);
      expect(m.ratio).toBeCloseTo(Math.max(...all.map((a) => a.ratio)), 12);
      expect(all.find((a) => a.combo === m.combo)!.ratio).toBeCloseTo(m.ratio, 12);
    }
  });

  it('snow decides under D + S (CD 1.15); with no snow roof live D + Lr (CD 1.25) governs', () => {
    const snowy = runChecks(pipeline({ params: { topChordSection: '2x6', bottomChordSection: '2x6' } }).run, pipeline().truss);
    expect(snowy.members.envelope.find((m) => m.role === 'topChord')!.comboLabel).toBe('D + S');
    const dry = pipeline({ params: { topChordSection: '2x6', bottomChordSection: '2x6' }, loads: withSnow(0) });
    const c = runChecks(dry.run, dry.truss);
    const top = c.members.envelope.find((m) => m.name === 'C3-4')!;
    expect(top.comboLabel).toBe('D + Lr');
    expect(top.CD).toBe(1.25);
  });
});

describe('default Fink at the default loads (30 psf snow, 24 in spacing, 28 ft span, 2x4 everything)', () => {
  it('passes: the 94 in top chord panels are the busiest members (TPI 1 K, CT and Km), hand calc of C3-4', () => {
    const out = pipeline();
    const c = runChecks(out.run, out.truss);
    const tc = c.members.envelope.find((m) => m.name === 'C3-4')!;
    expect(tc.role).toBe('topChord');
    expect(tc.comboLabel).toBe('D + S');
    // K = 0.6908 (E7.2-1, equal panels both sides), L' = 0.6908 x 93.91 = 64.87 in, L'/d = 18.53
    expect(tc.K).toBeCloseTo(0.690757, 5);
    expect(tc.effectiveLength).toBeCloseTo(0.690757 * 93.91485, 3);
    expect(tc.slenderness).toBeCloseTo(18.53, 1);
    // CT = 1 + 2300 L' / (0.59 E) = 1.181; E'min = 510000 x 1.10 x 1.181 = 662,400; FcE = 0.822 E'min / 18.53^2 = 1,585
    expect(tc.CT).toBeCloseTo(1.1806, 3);
    expect(tc.FcE).toBeCloseTo(1585, -1);
    // Fc* = 1150 x 1.15 x 1.15 x 1.10 = 1,673; CP = 0.672; Fc' = 1,124
    expect(tc.CP).toBeCloseTo(0.672, 2);
    expect(tc.Fc).toBeCloseTo(1124, -1);
    // Km = 1.3 (Table 6.4-2 row 2 capped); Fb* = 875 x 1.15 x 1.5 x 1.15 x 1.3 = 2,257
    expect(tc.Km).toBe(1.3);
    expect(tc.Fb).toBeCloseTo(2257, -1);
    // governing station 2.3 in inside the panel: fc = 417, fb = 3596/3.0625 = 1174 psi:
    // (417/1124)^2 + 1174 / (2257 (1 - 417/1585)) = 0.138 + 0.706 = 0.84 (the TCDL is on the horizontal projection)
    expect(tc.fc).toBeCloseTo(417.4, 0);
    expect(tc.fb).toBeCloseTo(1367, 0); // maximum fb, at the panel point
    expect(tc.at).toBeCloseTo(2.3, 1);
    expect(tc.csi).toBeGreaterThan(0.82);
    expect(tc.csi).toBeLessThan(0.86);
    expect(tc.mode).toBe('compression + bending');
    expect(c.summary.ok).toBe(true);
    expect(c.summary.worstMember!.role).toBe('topChord');
    expect(c.summary.worstMember!.ratio).toBeCloseTo(tc.csi, 9);
    expect(c.summary.headline).toMatch(/^Everything passes\. The most heavily used member is top chord C\d-\d at stress index 0\.8\d/);
    expect(c.summary.worstPlate!.ratio).toBeLessThanOrEqual(1);
    expect(c.summary.worstBearing!.ratio).toBeLessThan(1);
    expect(c.members.envelope.every((m) => m.ok)).toBe(true);
  });

  it('heavy snow fails, naming the governing member and load', () => {
    const out = pipeline({ loads: withSnow(45) });
    const c = runChecks(out.run, out.truss);
    expect(c.summary.ok).toBe(false);
    expect(c.summary.issues[0]!.ratio).toBeGreaterThan(1);
    expect(c.summary.headline).toMatch(/^Top chord C\d-\d is overstressed: combined stress index 1\.\d\d \(bending \+ compression\) under D\+S/);
    expect(c.members.envelope.some((m) => !m.ok)).toBe(true);
  });

  it('deeper chords (2x6) carry it with room to spare', () => {
    const out = pipeline({ params: { topChordSection: '2x6', bottomChordSection: '2x6' } });
    const c = runChecks(out.run, out.truss);
    expect(c.summary.ok).toBe(true);
    expect(c.summary.worstMember!.ratio).toBeLessThan(0.7);
    expect(c.deflection.total!.ratio).toBeGreaterThan(1000);
  });
});

describe('bolted trusses', () => {
  it('reuse the bolted joint results and report no plates', () => {
    const out = pipeline({ connection: 'bolted', params: { topChordSection: '2x6', bottomChordSection: '2x6' } });
    const c = runChecks(out.run, out.truss, { bolted: out.joints! });
    expect(c.plates).toBeNull();
    expect(c.bolted).toBe(out.joints);
    expect(c.boltedRows.length).toBe(out.joints!.envelope.length);
    expect(c.boltedRows[0]!.ratio).toBeCloseTo(out.joints!.envelope[0]!.ratio, 12);
  });
});
