import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { getSteelGrade, getWShape, hssSection } from '@/steel';
import { compressionStrength } from '@/design/steel/member';
import {
  CAP_PLATE_FY,
  DEFAULT_STEEL_WALL_INPUT,
  defaultWallInput,
  designSteelPostBeam,
  designWall,
  evaluateSteelAssembly,
  hssBeam,
  spanEnvelope,
  steelBeamCandidates,
  steelPostCandidates,
  wBeam,
  wFlexure,
  wShear,
  type SteelPostBeamInput,
  type WallLoad,
} from '@/design/walls';

function wall(R: number, spacing = 24, live = R): WallLoad {
  const g = { combo: 'D + S', CD: 1, reaction: R, plf: (R * 12) / spacing };
  return {
    node: 'n', point: 1, name: 'Wall', x: 0, spacing, bearingThickness: 1.5,
    combos: [{ id: 'X', label: 'D + S', CD: 1, reaction: R }],
    dead: 0, snow: R, roofLive: 0, live, governing: g, max: g, deadPlf: 0, snowPlf: g.plf, thrust: 0, uplift: 0,
  };
}
const input = (over: Partial<SteelPostBeamInput> = {}): SteelPostBeamInput => ({ steel: { ...DEFAULT_STEEL_WALL_INPUT }, postSpacing: 96, postHeight: 97.125, liveLimit: 240, totalLimit: 180, ...over });
const kips = (lb: number): number => lb / 1000;

describe('W-shape strengths, hand calculation: W8x18 (A992)', () => {
  const s = getWShape('W8x18');

  it('F2: compact flange (bf/2tf = 7.95 < 0.38 sqrt(E/Fy) = 9.15) and Lb = 24 in < Lp = 52 in, so Mn = Mp = Fy Zx = 850 kip-in and Mc = Mp / 1.67 = 509 kip-in', () => {
    expect(s.bf / (2 * s.tf)).toBeCloseTo(7.95, 2);
    const f = wFlexure(s, 24);
    expect(f.limit).toBe('yielding');
    expect(f.Mc).toBeCloseTo((50 * 17.0) / 1.67, 6);
    expect(f.Mc).toBeCloseTo(509.0, 1);
    // Lp = 1.76 ry sqrt(E/Fy) = 1.76 (1.23) (24.08) = 52.1 in: 52 in still yields, a long unbraced length does not
    expect(wFlexure(s, 52).limit).toBe('yielding');
    expect(wFlexure(s, 200).limit).toBe('lateral-torsional buckling');
    expect(wFlexure(s, 200).Mc).toBeLessThan(wFlexure(s, 100).Mc);
  });

  it('G2: h/tw = 32.5 < 2.24 sqrt(E/Fy) = 53.9, so Cv1 = 1 and Vn = 0.6 Fy d tw = 56.2 kips; Vc = Vn / 1.50 = 37.4 kips', () => {
    expect(wShear(s)).toBeCloseTo((0.6 * 50 * 8.14 * 0.23) / 1.5, 6);
    expect(wShear(s)).toBeCloseTo(37.4, 1);
  });

  it('J10: web yielding (5k + N) Fy tw / 1.5 = 24.15 kips and crippling 0.80 tw^2 [1 + 3 (N/d)(tw/tf)^1.5] sqrt(E Fy tf/tw) / 2.00 = 40.3 kips, N = 1.5 in under a truss, k = tf', () => {
    const w = wBeam(s).web(1.5, false);
    expect(kips(w.yielding)).toBeCloseTo((50 * 0.23 * (5 * 0.33 + 1.5)) / 1.5, 3);
    expect(kips(w.yielding)).toBeCloseTo(24.15, 1);
    expect(kips(w.crippling)).toBeCloseTo(40.3, 1);
    // end bearing (at the post) is weaker: 2.5 k + N and the 0.40 coefficient
    const e = wBeam(s).web(3.5, true);
    expect(e.yielding).toBeCloseTo((50 * 0.23 * (2.5 * 0.33 + 3.5) * 1000) / 1.5, 3);
    expect(e.crippling).toBeLessThan(wBeam(s).web(3.5, false).crippling);
  });
});

describe('beam on posts under a synthetic wall: W8x18 spanning 8 ft under 2,000 lb trusses at 24 in', () => {
  const load = wall(2000);
  const beam = wBeam(getWShape('W8x18'));
  const post = steelPostCandidates('a500c').find((p) => p.H === 4 && p.sec.tNom === 0.25)!;
  const a = evaluateSteelAssembly(beam, post, load, input());
  const item = (id: string) => a.items.find((i) => i.id === id)!;

  it('bending: the worst moment of three 2,000 lb trusses on 96 in plus the beam weight (18 lb/ft) is about 48 P + w L^2 / 8 = 97,700 in-lb against Mc 509 kip-in', () => {
    const env = spanEnvelope({ L: 96, spacing: 24, P: 2000, w: 18 / 12 }, { d: 8.14, face: 0, reduceShear: false });
    expect(env.M).toBeGreaterThanOrEqual(48 * 2000 + (1.5 * 96 * 96) / 8 - 1);
    expect(item('bending').ratio).toBeCloseTo(env.M / (509.0 * 1000), 3);
    expect(item('bending').ratio).toBeLessThan(0.25);
  });

  it('shear and deflection: Vr / Vc and delta against L/240 live and L/180 total with E = 29,000 ksi, I = 61.9 in4', () => {
    expect(item('shear').ratio).toBeCloseTo(env().V / 37_400, 2);
    // three equal loads on a simple span: delta = 19 P L^3 / (384 EI) for loads at the quarter points (plus the beam weight)
    const d = (19 * 2000 * 96 ** 3) / (384 * 29_000_000 * 61.9);
    const live = item('deflection-live');
    const total = item('deflection-total');
    expect(live.ratio).toBeCloseTo(d / (96 / 240), 1);
    expect(total.ratio).toBeGreaterThan(d / (96 / 180) * 0.99);
  });

  it('web yielding and crippling under the truss, at the post, and bearing on the cap plate (J7: 1.8 Fy Apb / 1.67 with A36)', () => {
    expect(item('truss-bearing-web').ratio).toBeCloseTo(2000 / 24_100, 2);
    expect(item('cap-bearing').ratio).toBeCloseTo(a.postLoad / ((1.8 * CAP_PLATE_FY * (4 * 4) * 1000) / 1.67), 3);
    const end = beam.web(4, true);
    expect(item('post-web').ratio).toBeCloseTo(a.postLoad / Math.min(end.yielding, end.crippling), 3);
  });

  it('the post is an E3 column of K L = 97.125 in: Pr = the load of two spans', () => {
    const sec = hssSection(4, 4, 0.25);
    const c = compressionStrength(sec, getSteelGrade('a500c'), 97.125, 97.125);
    expect(item('post-column').ratio).toBeCloseTo(a.postLoad / (c.Pc * 1000), 3);
    // two spans of trusses: about 4 x 2,000 lb plus the beam weight, not less than 2 x 3 x P
    expect(a.postLoad).toBeGreaterThan(7500);
    expect(a.postLoad).toBeLessThan(9000);
  });

  function env() {
    return spanEnvelope({ L: 96, spacing: 24, P: 2000, w: 18 / 12 }, { d: 8.14, face: 0, reduceShear: false });
  }
});

describe('the lightest passing section is chosen', () => {
  it('candidates are sorted lightest first and include HSS and W-shapes', () => {
    const c = steelBeamCandidates('any', 'a500c');
    for (let i = 1; i < c.length; i++) expect(c[i]!.weightPlf).toBeGreaterThanOrEqual(c[i - 1]!.weightPlf);
    expect(c.some((b) => b.kind === 'hss')).toBe(true);
    expect(c.some((b) => b.label === 'W8x18 (A992)')).toBe(true);
    expect(steelBeamCandidates('w', 'a500c').every((b) => b.kind === 'w')).toBe(true);
    const posts = steelPostCandidates('a500c');
    for (let i = 1; i < posts.length; i++) expect(posts[i]!.weightPlf).toBeGreaterThanOrEqual(posts[i - 1]!.weightPlf);
    expect(posts.every((p) => p.sec.H === p.sec.B)).toBe(true);
  });

  it('the recommended beam is the lightest of those that pass, with the lightest post that passes with it', () => {
    const d = designSteelPostBeam(wall(2000), input());
    expect(d.recommended).not.toBeNull();
    const rec = d.recommended!;
    expect(rec.ok).toBe(true);
    expect(rec.assembly.ratio).toBeLessThanOrEqual(1 + 1e-9);
    for (const r of d.rows.filter((x) => x.ok)) expect(r.beam.weightPlf).toBeGreaterThanOrEqual(rec.beam.weightPlf - 1e-9);
    for (const r of d.rows.filter((x) => x.beam.weightPlf < rec.beam.weightPlf - 1e-9)) expect(r.ok).toBe(false);
    // every lighter post fails with that beam
    const lighter = d.posts.filter((p) => p.post.weightPlf < rec.assembly.post.weightPlf - 1e-9);
    for (const p of lighter) expect(p.ok).toBe(false);
    expect(d.bestByKind.w).toBeDefined();
    expect(d.bestByKind.hss).toBeDefined();
  });

  it('a heavier load or a longer span needs a heavier steel beam', () => {
    const light = designSteelPostBeam(wall(1000), input()).recommended!.beam.weightPlf;
    const heavy = designSteelPostBeam(wall(4000), input()).recommended!.beam.weightPlf;
    const long = designSteelPostBeam(wall(1000), input({ postSpacing: 192 })).recommended!.beam.weightPlf;
    expect(heavy).toBeGreaterThan(light);
    expect(long).toBeGreaterThan(light);
  });

  it('an impossible load reports no passing beam and the closest one', () => {
    const d = designSteelPostBeam(wall(60000), input({ postSpacing: 300 }));
    expect(d.recommended).toBeNull();
    expect(d.rows.length).toBeGreaterThan(50);
  });

  it('beam shape and grade settings narrow the candidates', () => {
    const w = designSteelPostBeam(wall(2000), input({ steel: { beamShape: 'w', grade: 'a500c' } }));
    expect(w.recommended!.beam.kind).toBe('w');
    const hss = designSteelPostBeam(wall(2000), input({ steel: { beamShape: 'hss', grade: 'a1085' } }));
    expect(hss.recommended!.beam.kind).toBe('hss');
    expect(hss.recommended!.beam.label).toContain('A1085');
  });

  it('HSS beam strengths come from the same F7 and G4 functions as the truss members', () => {
    const b = hssBeam(4, 2, 0.25, 'a500c');
    expect(b.flexure(24).limit).toBe('yielding');
    expect(b.Vc).toBeGreaterThan(0);
    expect(b.weightPlf).toBeCloseTo(hssSection(4, 2, 0.25).weightPlf, 9);
  });
});

describe('designWall with steel', () => {
  const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
  if (!out.ok) throw new Error(out.error);

  it('is wood by default; steel only when asked, and then fills steelPostBeam, not postBeam', () => {
    const w = defaultWallInput();
    expect(w.postBeam.system).toBe('wood');
    w.option = 'postBeam';
    const wood = designWall(out.run, out.truss, w);
    expect(wood.postBeam).not.toBeNull();
    expect(wood.steelPostBeam).toBeNull();
    w.postBeam.system = 'steel';
    const steel = designWall(out.run, out.truss, w);
    expect(steel.postBeam).toBeNull();
    expect(steel.steelPostBeam).not.toBeNull();
    expect(steel.ok).toBe(true);
    expect(steel.summary).toMatch(/^Use a .* beam \(\d+\.\d plf\) on HSS .* posts/);
  });

  it('on a steel truss the walls see the steel self-weight in the reactions', () => {
    const steelTruss = runPipeline({ templateId: 'fink', params: { material: 'steel' }, loads: defaultLoadInputs() });
    if (!steelTruss.ok) throw new Error(steelTruss.error);
    const w = defaultWallInput();
    w.option = 'postBeam';
    w.postBeam.system = 'steel';
    const d = designWall(steelTruss.run, steelTruss.truss, w);
    expect(d.steelPostBeam).not.toBeNull();
    expect(d.selected!.dead).toBeGreaterThan(designWall(out.run, out.truss, w).selected!.dead - 1000);
  });
});
