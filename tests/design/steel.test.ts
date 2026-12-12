import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { builtInTemplates } from '@/templates';
import { getSteelGrade, hssSection } from '@/steel';
import {
  amplifier,
  compressionStrength,
  flexureStrength,
  interaction,
  shearStrength,
  tensionStrength,
} from '@/design/steel/member';
import { DEFAULT_STEEL_JOINT_SPEC, plastificationKGap, plastificationTY, type SteelJointSpec } from '@/design/steel/joints';
import { runChecks } from '@/design';

const a500c = getSteelGrade('a500c');

function steel(templateId = 'fink', params: Record<string, unknown> = {}, steelJoint: SteelJointSpec = DEFAULT_STEEL_JOINT_SPEC) {
  const out = runPipeline({ templateId, params: { material: 'steel', ...params }, loads: defaultLoadInputs(), steelJoint });
  if (!out.ok) throw new Error(out.error);
  return out;
}

describe('AISC 360-22 member strengths, hand calculation: HSS2x2x1/8 A500 Gr. C column, 60 in, pinned both ends', () => {
  const s = hssSection(2, 2, 0.125);
  const c = compressionStrength(s, a500c, 60, 60);

  it('E3: KL/r = 60 / 0.761 = 78.9, Fe = 46.0 ksi, Fcr = 0.658^(Fy/Fe) Fy = 31.7 ksi', () => {
    expect(c.KLr).toBeCloseTo(60 / s.rx, 6);
    expect(c.KLr).toBeCloseTo(78.9, 1);
    expect(c.Fe).toBeCloseTo((Math.PI ** 2 * 29000) / (78.87 ** 2), 0);
    expect(c.Fe).toBeCloseTo(46.0, 1);
    expect(c.Fcr).toBeCloseTo(0.658 ** (50 / c.Fe) * 50, 3);
    expect(c.Fcr).toBeCloseTo(31.73, 1);
  });

  it('the walls are not slender (b/t 14.2 < 1.40 sqrt(E/Fy) = 33.7), so Pn = Fcr A = 26.7 kips and Pn / 1.67 = 15.98 kips', () => {
    expect(c.slender).toBe(false);
    expect(c.lambdaR).toBeCloseTo(1.4 * Math.sqrt(29000 / 50), 6);
    expect(c.flangeLambda).toBeCloseTo((2 - 3 * s.t) / s.t, 6);
    expect(c.flangeLambda).toBeCloseTo(14.2, 1);
    expect(c.Pn).toBeCloseTo(c.Fcr * s.A, 6);
    expect(c.Pn).toBeCloseTo(26.69, 1);
    expect(c.Pc).toBeCloseTo(c.Pn / 1.67, 9);
    expect(c.Pc).toBeCloseTo(15.98, 1);
  });

  it('D2: tension Pn = Fy Ag = 42.1 kips / 1.67 = 25.2 kips (yield governs: rupture Fu Ag / 2.00 = 26.1 kips)', () => {
    const t = tensionStrength(s, a500c);
    expect(t.Pny).toBeCloseTo(50 * s.A, 6);
    expect(t.Pc).toBeCloseTo(42.06 / 1.67, 1);
    expect(t.governs).toBe('yielding');
  });

  it('F7 and G4: Mp = Fy Zx, compact walls so yielding governs; Vn = 0.6 Fy (2 h t) Cv2 / 1.67', () => {
    const f = flexureStrength(s, a500c, 60);
    expect(f.Mp).toBeCloseTo(50 * s.Zx, 6);
    expect(f.limit).toBe('yielding');
    expect(f.Mc).toBeCloseTo((50 * s.Zx) / 1.67, 6);
    const v = shearStrength(s, a500c);
    expect(v.Aw).toBeCloseTo(2 * s.h * s.t, 9);
    expect(v.Cv2).toBe(1);
    expect(v.Vc).toBeCloseTo((0.6 * 50 * v.Aw) / 1.67, 6);
  });

  it('H1-1a for Pr/Pc >= 0.2: Pr/Pc + 8/9 Mr/Mc; H1-1b below: Pr/(2 Pc) + Mr/Mc', () => {
    const a = interaction(10, 15.98, 5, 17.5);
    expect(a.equation).toBe('H1-1a');
    expect(a.value).toBeCloseTo(10 / 15.98 + (8 / 9) * (5 / 17.5), 9);
    expect(a.value).toBeCloseTo(0.8796, 3);
    const b = interaction(2, 15.98, 5, 17.5);
    expect(b.equation).toBe('H1-1b');
    expect(b.value).toBeCloseTo(2 / (2 * 15.98) + 5 / 17.5, 9);
  });

  it('B1 amplifier: 1 / (1 - alpha Pr / Pe1) with alpha = 1.6 (ASD), at least 1', () => {
    expect(amplifier(5, 50)).toBeCloseTo(1 / (1 - (1.6 * 5) / 50), 9);
    expect(amplifier(0, 50)).toBe(1);
  });

  it('a slender-wall tube is reduced by the E7 effective width', () => {
    const slender = hssSection(6, 6, 0.065);
    const cs = compressionStrength(slender, a500c, 20, 20);
    expect(cs.slender).toBe(true);
    expect(cs.Ae).toBeLessThan(cs.Ag);
  });
});

describe('Chapter K connections, hand calculation (Table K3.2A)', () => {
  const chord = { Fy: 50, t: 0.233, B: 4 }; // HSS4x4x1/4 design wall

  it('T/Y chord wall plastification: Pn sin(theta) = Fy t^2 [2 eta/(1 - beta) + 4/sqrt(1 - beta)] Qf, beta = 0.5, eta = 0.5', () => {
    // 50 x 0.233^2 = 2.7145; [2(0.5)/0.5 + 4/sqrt(0.5)] = 2 + 5.6569 = 7.6569; Pn = 20.78 kips at 90 degrees
    expect(plastificationTY(chord, 2, 2, 1)).toBeCloseTo(2.7145 * 7.6569, 1);
    expect(plastificationTY(chord, 2, 2, 1)).toBeCloseTo(20.78, 1);
    // Omega = 1.67
    expect(plastificationTY(chord, 2, 2, 1) / 1.67).toBeCloseTo(12.45, 1);
    // along the branch at 45 degrees
    expect(plastificationTY(chord, 2, 2, Math.SQRT1_2)).toBeCloseTo(20.78 / Math.SQRT1_2, 1);
    // Qf < 1 reduces it
    expect(plastificationTY(chord, 2, 2, 1, 0.8)).toBeCloseTo(20.78 * 0.8, 1);
  });

  it('gapped K: Pn sin(theta) = Fy t^2 (9.8 beta_eff sqrt(gamma)) Qf, two 2x2 branches on a 4x4 chord: beta_eff = 0.5, gamma = 8.58', () => {
    // 2.7145 x 9.8 x 0.5 x 2.930 = 38.98 kips
    expect(plastificationKGap(chord, 0.5, 1)).toBeCloseTo(38.98, 1);
    expect(plastificationKGap(chord, 0.5, Math.SQRT1_2)).toBeCloseTo(38.98 / Math.SQRT1_2, 1);
  });

  it('a thicker chord wall raises the capacity with the square of the thickness', () => {
    const thin = plastificationTY({ Fy: 50, t: 0.1, B: 4 }, 2, 2, 1);
    const thick = plastificationTY({ Fy: 50, t: 0.2, B: 4 }, 2, 2, 1);
    expect(thick / thin).toBeCloseTo(4, 9);
  });
});

describe('default steel Fink: HSS 2x3x11ga chords, HSS 1x2x14ga webs', () => {
  const out = steel();
  const checks = runChecks(out.run, out.truss, { steelJoints: out.steelJoints! });

  it('builds with steel sections, A500C and welded joints', () => {
    const chords = out.truss.members.filter((m) => m.role !== 'web');
    expect(new Set(chords.map((m) => m.section))).toEqual(new Set(['HSS3x2x0.12']));
    expect(new Set(out.truss.members.filter((m) => m.role === 'web').map((m) => m.section))).toEqual(new Set(['HSS2x1x0.083']));
    expect(out.truss.members.every((m) => m.lumber === 'a500c')).toBe(true);
    expect(out.truss.joints.every((j) => j.connection === 'welded')).toBe(true);
  });

  it('the weight of the steel is added to the dead load', () => {
    const d = out.run.cases.find((c) => c.id === 'D')!;
    const distributed = d.loads.filter((l) => l.kind === 'distributed');
    expect(distributed.length).toBeGreaterThan(0);
    const wood = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!wood.ok) throw new Error(wood.error);
    expect(d.loads.length).toBeGreaterThan(wood.run.cases.find((c) => c.id === 'D')!.loads.length);
  });

  it('every member passes with room to spare and the verdict names the AISC section', () => {
    expect(checks.summary.ok).toBe(true);
    const worst = checks.summary.worstMember!;
    expect(worst.ratio).toBeGreaterThan(0.1);
    expect(worst.ratio).toBeLessThan(0.5);
    for (const m of checks.members.envelope) {
      expect(m.steel).toBeDefined();
      expect(m.steel!.section).toMatch(/^(D2|E3|E7|F7|G4|H1)/);
    }
  });

  it('bearing on the supports is checked for the steel chord', () => {
    expect(checks.bearing.length).toBeGreaterThan(0);
    expect(checks.bearing.every((b) => b.ok)).toBe(true);
  });

  it('the Fink panel point joints with one web are T/Y checks; K joints with overlapping webs are not given a number', () => {
    const j = out.steelJoints!.envelope;
    const ty = j.filter((x) => x.kind === 'T/Y');
    expect(ty.length).toBeGreaterThan(0);
    for (const x of ty) {
      expect(x.status).toBe('ok');
      expect(x.limitStates.length).toBeGreaterThan(0);
      expect(x.ratio).toBeGreaterThan(0);
      expect(x.ratio).toBeLessThan(1);
    }
    const outside = j.filter((x) => x.status === 'outside');
    for (const x of outside) {
      expect(x.limitStates).toHaveLength(0);
      expect(x.outside.length).toBeGreaterThan(0);
    }
    expect(checks.summary.notices.some((n) => /outside the limits of applicability/.test(n))).toBe(outside.length > 0);
  });

  it('heels and the peak are reported as not a Chapter K connection, not as failures', () => {
    const na = out.steelJoints!.envelope.filter((x) => x.status === 'na');
    expect(na.length).toBeGreaterThan(0);
    for (const x of na) expect(x.ratio).toBe(0);
  });
});

describe('every template builds, solves and checks in steel', () => {
  for (const t of builtInTemplates) {
    it(t.id, () => {
      const out = steel(t.id);
      for (const c of out.run.combos) expect(c.outcome.ok, `${t.id} ${c.combo.id}`).toBe(true);
      const checks = runChecks(out.run, out.truss, { steelJoints: out.steelJoints! });
      expect(checks.members.envelope.length).toBeGreaterThan(3);
      for (const m of checks.members.envelope) expect(Number.isFinite(m.ratio), `${t.id} ${m.name}`).toBe(true);
      expect(out.progressive).toBeDefined();
    });
  }
});

describe('A36 grade (assume A36 for unmarked stock)', () => {
  const a36 = getSteelGrade('a36');
  it('has Fy 36 / Fu 58 and the ERW design wall', () => {
    expect(a36.Fy).toBe(36);
    expect(a36.Fu).toBe(58);
    expect(a36.tdesFactor).toBe(0.93);
  });
  it('D2 tension yield capacity is 36 Ag / 1.67', () => {
    const s = hssSection(2, 2, 0.125);
    const t = tensionStrength(s, a36);
    expect(t.Pny).toBeCloseTo(36 * s.A, 9);
    expect(t.Pc).toBeCloseTo((36 * s.A) / 1.67, 9);
    expect(t.governs).toBe('yielding');
  });
  it('gives higher member ratios than A500 Gr. C for the same truss', () => {
    const max = (o: ReturnType<typeof steel>): number => Math.max(...runChecks(o.run, o.truss, {}).members.envelope.map((m) => m.ratio));
    const grades = { topChordSteelGrade: 'a36', bottomChordSteelGrade: 'a36', webSteelGrade: 'a36' };
    const c = max(steel('fink'));
    const a = max(steel('fink', grades));
    expect(a).toBeGreaterThan(c);
  });
});

describe('wall thickness and size change the answer', () => {
  it('a thinner web wall raises the web ratio; a bigger chord lowers the chord ratio', () => {
    const base = steel('fink', { webSteelSize: '1x2', webSteelWall: '0.083' });
    const thinner = steel('fink', { webSteelSize: '1x2', webSteelWall: '0.065' });
    const ratioOf = (o: ReturnType<typeof steel>, role: string): number =>
      Math.max(...runChecks(o.run, o.truss, {}).members.envelope.filter((m) => m.role === role).map((m) => m.ratio));
    expect(ratioOf(thinner, 'web')).toBeGreaterThan(ratioOf(base, 'web'));
    const big = steel('fink', { topChordSteelSize: '4x4', topChordSteelWall: '0.25' });
    expect(ratioOf(big, 'topChord')).toBeLessThan(ratioOf(base, 'topChord'));
  });

  it('an undersized steel truss fails with a message that names the AISC check', () => {
    const o = steel('fink', { topChordSteelSize: '1x1', topChordSteelWall: '0.065', bottomChordSteelSize: '1x1', bottomChordSteelWall: '0.065', webSteelSize: '1x1', webSteelWall: '0.065' });
    const c = runChecks(o.run, o.truss, { steelJoints: o.steelJoints! });
    expect(c.summary.ok).toBe(false);
    expect(c.summary.issues[0]!.text).toMatch(/AISC 360/);
  });
});

describe('doubler (chord face reinforcing plate)', () => {
  const none = steel();
  const withPlate = steel('fink', {}, { doubler: { mode: 'all', thickness: 0.25, grade: 'a36' } });

  const find = (o: ReturnType<typeof steel>, node: string) => o.steelJoints!.envelope.find((j) => j.node === node)!;
  const tyNode = none.steelJoints!.envelope.find((j) => j.kind === 'T/Y')!.node;

  it('none: no joint has a doubler', () => {
    expect(none.steelJoints!.envelope.every((j) => j.doubler === undefined)).toBe(true);
  });

  it('all: every joint with webs on a continuous chord gets one, sized by the CIDECT rule, with weight and weld', () => {
    const j = find(withPlate, tyNode);
    expect(j.doubler).toBeDefined();
    const d = j.doubler!;
    expect(d.thickness).toBe(0.25);
    expect(d.width).toBeCloseTo(2, 6); // chord width
    expect(d.length).toBeGreaterThanOrEqual(2 * 2); // at least twice the chord width
    expect(d.weightLb).toBeCloseTo((0.25 * d.length * d.width * 490) / 1728, 6);
    expect(d.weldLeg).toBeGreaterThan(0);
  });

  it('raises the chord wall plastification capacity of a T/Y joint by Fyp tp^2 / (Fy t^2) (plate alone credited) and lowers the use', () => {
    const bare = find(none, tyNode).limitStates.find((l) => l.name === 'chord wall plastification');
    const plated = find(withPlate, tyNode).limitStates.find((l) => l.name === 'chord wall plastification');
    expect(bare).toBeDefined();
    expect(plated).toBeDefined();
    const chordT = hssSection(3, 2, 0.12).t;
    const expected = (36 * 0.25 ** 2) / (50 * chordT ** 2);
    expect(plated!.capacity / bare!.capacity).toBeCloseTo(expected, 3);
    expect(plated!.ratio).toBeLessThan(bare!.ratio);
    // plate-to-chord weld is checked too
    expect(find(withPlate, tyNode).limitStates.some((l) => /plate-to-chord weld/.test(l.name))).toBe(true);
  });

  it('is never worse than the bare chord: a thin plate of low grade does not lower the capacity', () => {
    const thin = steel('fink', {}, { doubler: { mode: 'all', thickness: 0.125, grade: 'a36' } });
    const bare = find(none, tyNode).limitStates.find((l) => l.name === 'chord wall plastification')!;
    const plated = find(thin, tyNode).limitStates.find((l) => l.name === 'chord wall plastification')!;
    expect(plated.capacity).toBeGreaterThanOrEqual(bare.capacity - 1e-9);
  });

  it('auto: adds plates only where the bare chord fails or is outside the gap range', () => {
    const auto = steel('fink', {}, { doubler: { mode: 'auto', thickness: 0.25, grade: 'a36' } });
    const all = auto.steelJoints!.envelope;
    for (const j of all) {
      if (j.doubler) expect(j.doubler.auto).toBe(true);
    }
    expect(all.filter((j) => j.doubler).length).toBeLessThanOrEqual(withPlate.steelJoints!.envelope.filter((j) => j.doubler).length);
  });

  it('the plates add weight to the steel total and the doubler weight is exposed', () => {
    const total = (o: ReturnType<typeof steel>): number => o.steelJoints!.envelope.reduce((s, j) => s + (j.doubler?.weightLb ?? 0), 0);
    expect(total(none)).toBe(0);
    expect(total(withPlate)).toBeGreaterThan(0);
  });
});
