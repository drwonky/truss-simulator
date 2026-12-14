import { describe, expect, it } from 'vitest';
import { designBuilding, runPipeline, windPressureOf, type BuildingDesign, type BuildingDesignInput } from '@/app';
import { BRACE_LEG_MAX, defaultLateralInput as defaultLateralWallInput, WIND_DRIFT_RATIO_DEFAULT, WIND_SERVICE_FACTOR } from '@/building/lateral';
import { gravityMomentShape } from '@/building/lateral/frameDesign';
import { defaultWallInput, designWall, steelPostCandidates, type WallInput } from '@/design/walls';
import { defaultLateralInput, defaultLoadInputs, type LateralInput } from '@/loads';

type Which = 'wind' | 'seismic' | 'both';

interface Scenario {
  span?: number;
  wallLength?: number;
  postHeight?: number;
  postSpacing?: number;
  snow?: number;
  which?: Which;
  V?: number;
  SDS?: number;
  grade?: string;
  post?: { size: string; wall: string };
  braceLeg?: number;
  windDriftRatio?: number;
}

function loadsOf(which: Which, V: number, SDS: number): LateralInput {
  const l = defaultLateralInput();
  l.wind.enabled = which !== 'seismic';
  l.wind.V = V;
  l.wind.exposure = 'C';
  l.seismic.enabled = which !== 'wind';
  l.seismic.SDS = SDS;
  l.seismic.SD1 = SDS * 0.6;
  return l;
}

/** The chain of main.ts: truss, wall design with the wind pressure, building design (the pattern of buildingDesign.test.ts). */
function design(sc: Scenario = {}): { b: BuildingDesign; wd: NonNullable<ReturnType<typeof designWall>>; walls: WallInput } {
  const walls = defaultWallInput();
  walls.option = 'postBeam';
  walls.postBeam.system = 'steel';
  if (sc.wallLength) walls.wallLength = sc.wallLength;
  if (sc.postHeight) walls.postBeam.postHeight = sc.postHeight;
  if (sc.postSpacing) walls.postBeam.postSpacing = sc.postSpacing;
  if (sc.grade) walls.postBeam.steel.grade = sc.grade;
  if (sc.post) {
    walls.postBeam.steel.postSize = sc.post.size;
    walls.postBeam.steel.postWall = sc.post.wall;
  }
  const lat = (walls.lateral ??= defaultLateralWallInput());
  lat.braceLeg = sc.braceLeg ?? lat.braceLeg;
  if (sc.windDriftRatio) lat.windDriftRatio = sc.windDriftRatio;
  const loads = defaultLoadInputs();
  if (sc.snow !== undefined) {
    const snow = loads.find((l) => l.type === 'snow');
    if (snow && 'psf' in snow) snow.psf = sc.snow;
  }
  const input: BuildingDesignInput = { templateId: 'fink', params: sc.span ? { span: sc.span } : {}, loads, walls, lateral: loadsOf(sc.which ?? 'both', sc.V ?? 115, sc.SDS ?? 1.0) };
  const out = runPipeline(input);
  if (!out.ok) throw new Error(out.error);
  const wp = windPressureOf(out.truss, input);
  const wd = designWall(out.run, out.truss, walls, wp ? { windPressurePsf: wp } : {});
  const b = designBuilding(out.truss, out.run, wd, input);
  if (!b) throw new Error('no building design');
  return { b, wd, walls };
}

const plf = (label: string, grade: string): number => steelPostCandidates(grade).find((p) => p.label === label)!.weightPlf;

describe('gravity bending of the beam at the brace point', () => {
  it('uniform load: M(x) / Mmax = 4 x (L - x) / L^2, 0.859 at x = 30 in on a 96 in span (hand check)', () => {
    // Only the beam's own weight: a uniform load. Mmax = w L^2 / 8 at midspan.
    const hand = (4 * 30 * (96 - 30)) / 96 ** 2;
    expect(hand).toBeCloseTo(0.859375, 6);
    const s = gravityMomentShape({ L: 96, spacing: 24, P: 0, w: 0.5 }, 30);
    expect(s.brace).toBeCloseTo(hand, 6);
    expect(s.mid).toBeCloseTo(1, 6);
  });

  it('trusses as point loads, free to sit anywhere: the brace point value is the worst position, never over the peak, and not far from the uniform 86%', () => {
    const s = gravityMomentShape({ L: 96, spacing: 24, P: 2000, w: 0.4 }, 30);
    expect(s.brace).toBeGreaterThan(0.8);
    expect(s.brace).toBeLessThanOrEqual(1);
    // The peak of a train of point loads is under a load, not always at midspan.
    expect(s.mid).toBeGreaterThan(0.9);
    expect(s.mid).toBeLessThanOrEqual(1);
    // One truss per span (spacing as long as the span): the peak is the load at midspan, the brace point value a truss at x = 30.
    const one = gravityMomentShape({ L: 96, spacing: 96, P: 2000, w: 0 }, 30);
    expect(one.mid).toBeCloseTo(1, 6);
    expect(one.brace).toBeCloseTo((2000 * 30 * 66) / 96 / ((2000 * 96) / 4), 3);
  });
});

describe('frame post of a small open steel building (20 x 32 ft, A36, 8 ft posts, snow 25 psf, 115 mph C, SDS 0.5)', () => {
  const repro = (postHeight: number, which: Which = 'both') => design({ span: 240, wallLength: 384, postHeight, snow: 25, which, SDS: 0.5, grade: 'a36' });

  it('144 in posts: 4x4x1/4 (12.2 plf), not 6x6x3/16 (14.5 plf); the gravity beam is kept', () => {
    const { b, wd } = repro(144);
    const l = b.lateral;
    expect(l.framePost).toBe('HSS 4x4x1/4 A36');
    expect(plf(l.framePost!, 'a36')).toBeCloseTo(12.2, 1);
    const gravity = wd.steelPostBeam!.recommended!.assembly.beam;
    expect(gravity.label).toBe('HSS 2x6x13ga A36');
    expect(l.frameBeam).toBe(gravity.label);
    expect(l.frameBeamChanged).toBe(false);
    expect(l.frameBeamPlf).toBeCloseTo(gravity.weightPlf, 6);
    expect(l.frameBeamSize).toEqual({ b: gravity.bw, d: gravity.d });
    expect(l.notes.join(' ')).not.toContain('Beams: gravity');
    const left = l.frames.find((f) => f.line === 'left')!;
    const beam = left.items.find((i) => i.id === 'beam-frame')!;
    expect(beam.ratio).toBeLessThan(1);
    expect(beam.detail).toMatch(/at (the post top|the brace point|midspan)/);
  });

  it('the beam moment ratio at the brace point is below the old sum of two peaks (frame moment + 100% of the gravity peak)', () => {
    const { b } = repro(144);
    const left = b.lateral.frames.find((f) => f.line === 'left')!;
    const fa = left.analysis;
    expect(fa.beamMomentBrace).toBeGreaterThan(fa.beamMomentMid);
    expect(fa.beamMomentBrace).toBeLessThanOrEqual(fa.beamMoment + 1e-9);
    expect(fa.beamMomentBrace).toBeCloseTo(fa.beamMoment, 6);
  });

  it('96, 120 and 144 in posts under wind, seismic and both: never heavier than the posts of the old check (sum of two peaks), lighter at 144 in', () => {
    // plf of the frame post before the gravity moment was taken at the brace point (seismic at 144 in is limited by the story drift of the gable end frame, not by the beam).
    const before: Record<number, Record<Which, number>> = { 96: { wind: 4.6, seismic: 6.5, both: 6.5 }, 120: { wind: 6.5, seismic: 9.4, both: 9.4 }, 144: { wind: 14.5, seismic: 14.5, both: 14.5 } };
    for (const h of [96, 120, 144])
      for (const which of ['wind', 'seismic', 'both'] as Which[]) {
        const { b } = repro(h, which);
        const p = b.lateral.framePost!;
        expect(plf(p, 'a36'), `${h} ${which}: ${p}`).toBeLessThanOrEqual(before[h]![which] + 0.05);
      }
    expect(repro(144, 'wind').b.lateral.framePost).toBe('HSS 4x4x3/16 A36');
  });
});

describe('beam upsized by the lateral design (steel, 28 x 40 ft, 15 ft posts, 8 ft post spacing, 115 mph C, SDS 1.0)', () => {
  const sc: Scenario = { postHeight: 180 };

  it('only the beam fails with the lightest post that passes its own checks: the next heavier beam of the gravity list is used and reported', () => {
    const { b, wd } = design(sc);
    const l = b.lateral;
    const gravity = wd.steelPostBeam!.recommended!.assembly.beam;
    expect(l.frameBeamChanged).toBe(true);
    expect(l.frameBeam).not.toBe(gravity.label);
    expect(l.frameBeamPlf!).toBeGreaterThan(gravity.weightPlf);
    // Same material and shape as the gravity beam (HSS stays HSS).
    expect(l.frameBeam!.startsWith('HSS')).toBe(gravity.kind === 'hss');
    expect(l.frameBeamSize!.b).toBeGreaterThan(0);
    expect(l.frameBeamSize!.d).toBeGreaterThan(0);
    expect(l.notes.join(' ')).toContain(`Beams: gravity ${gravity.label}; the frames need ${l.frameBeam}`);
    for (const f of l.frames.filter((x) => x.line === 'left' || x.line === 'right')) expect(f.items.find((i) => i.id === 'beam-frame')!.ratio).toBeLessThanOrEqual(1);
    // The gravity design itself is unchanged.
    expect(wd.steelPostBeam!.recommended!.assembly.beam.label).toBe(gravity.label);
  });

  it('a user-fixed post is never upsized; its failure is reported, and the beam is still upsized (and reported) so the beam checks pass', () => {
    const fixed = design({ ...sc, post: { size: '6x6', wall: '0.375' } });
    const l = fixed.b.lateral;
    expect(l.framePost).toBe('HSS 6x6x3/8 A500C');
    expect(l.fixedPost!.post).toBe('HSS 6x6x3/8 A500C');
    expect(l.fixedPost!.ok).toBe(false);
    expect(l.fixedPost!.note).toContain('story drift');
    const gravity = fixed.wd.steelPostBeam!.recommended!.assembly.beam;
    expect(l.frameBeamChanged).toBe(true);
    expect(l.frameBeam).not.toBe(gravity.label);
    expect(l.notes.join(' ')).toContain(`Beams: gravity ${gravity.label}; the frames need ${l.frameBeam}`);
    for (const f of l.frames.filter((x) => x.line === 'left' || x.line === 'right')) expect(f.items.find((i) => i.id === 'beam-frame')!.ratio).toBeLessThanOrEqual(1);
  });

  it('a fixed post that is enough keeps its size and the beam is upsized only when the beam checks need it', () => {
    const fixed = design({ ...sc, post: { size: '6x6', wall: '0.5' } });
    const l = fixed.b.lateral;
    expect(l.framePost).toBe('HSS 6x6x1/2 A500C');
    expect(l.fixedPost!.ok).toBe(true);
    const auto = design(sc).b.lateral;
    expect(l.frameBeam).toBe(auto.frameBeam);
  });
});

describe('knee brace leg', () => {
  it('the brace leg goes up to 48 in (was 36), still limited to half the bay less 1 in and half the post height', () => {
    expect(BRACE_LEG_MAX).toBe(48);
    // 8 ft bays: a = min(48, 96 / 2 - 1, h / 2) = 47 in.
    const l = design({ braceLeg: 48, postHeight: 144 }).b.lateral;
    expect(l.frames.find((f) => f.line === 'left')!.analysis.leg).toBe(47);
    // 12 ft bays: the leg of 48 in is allowed.
    const wide = design({ braceLeg: 48, postHeight: 144, postSpacing: 144 }).b.lateral;
    expect(wide.frames.find((f) => f.line === 'left')!.analysis.leg).toBe(48);
    // Default leg: 30 in.
    expect(design({ postHeight: 144 }).b.lateral.frames[0]!.analysis.leg).toBe(30);
  });
});

describe('wind drift', () => {
  it('the drift under the unfactored strength-level wind is kept; the serviceability drift is 0.42 of it, against h / 400 (default), a warning only', () => {
    const { b } = design({ which: 'wind', postHeight: 144, span: 240, wallLength: 384 });
    const l = b.lateral;
    for (const f of l.frames) {
      expect(f.windDrift).toBeGreaterThan(0);
      const sd = f.serviceDrift!;
      expect(sd.delta).toBeCloseTo(WIND_SERVICE_FACTOR * f.windDrift, 9);
      expect(WIND_SERVICE_FACTOR).toBe(0.42);
      expect(sd.limitRatio).toBe(WIND_DRIFT_RATIO_DEFAULT);
      expect(sd.allowable).toBeCloseTo(144 / 400, 9);
      expect(sd.ratio).toBeCloseTo(sd.delta / sd.allowable, 9);
      expect(sd.text).toContain('0.42 W');
      // Not an item of the check list: it never sizes anything.
      expect(f.items.some((i) => /drift/i.test(i.id) && i.id !== 'frame-drift')).toBe(false);
    }
    expect(l.notes.join(' ')).toContain('serviceability');
  });

  it('the limit is the user\'s h / N; over it only warns (the frame still passes)', () => {
    const base = design({ which: 'wind', postHeight: 144, span: 240, wallLength: 384 }).b.lateral;
    const strict = design({ which: 'wind', postHeight: 144, span: 240, wallLength: 384, windDriftRatio: 4000 }).b.lateral;
    const f = strict.frames.find((x) => x.line === 'left')!;
    expect(f.serviceDrift!.limitRatio).toBe(4000);
    expect(f.serviceDrift!.ok).toBe(false);
    expect(f.serviceDrift!.text).toContain('a warning');
    expect(f.ok).toBe(base.frames.find((x) => x.line === 'left')!.ok);
    expect(strict.framePost).toBe(base.framePost);
  });

  it('no wind: no service drift', () => {
    const l = design({ which: 'seismic', postHeight: 144 }).b.lateral;
    for (const f of l.frames) expect(f.serviceDrift).toBeNull();
  });
});

describe('the frame beam fields', () => {
  function other(option: 'postBeam' | 'stud'): { l: BuildingDesign['lateral']; wd: ReturnType<typeof designWall> } {
    const walls = defaultWallInput();
    walls.option = option;
    const input: BuildingDesignInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls, lateral: loadsOf('both', 115, 1.0) };
    const out = runPipeline(input);
    if (!out.ok) throw new Error(out.error);
    const wp = windPressureOf(out.truss, input);
    const wd = designWall(out.run, out.truss, walls, wp ? { windPressurePsf: wp } : {});
    return { l: designBuilding(out.truss, out.run, wd, input)!.lateral, wd };
  }

  it('wood post and beam: the gravity beam with its size and weight', () => {
    const { l, wd } = other('postBeam');
    const beam = wd.postBeam!.recommended!.assembly.beam;
    expect(l.frameBeam).toBe(beam.label);
    expect(l.frameBeamSize).toEqual({ b: beam.b, d: beam.d });
    expect(l.frameBeamPlf).toBeCloseTo(beam.weight * 12, 9);
    expect(l.frameBeamChanged).toBe(false);
  });

  it('stud walls (shear walls): no frame beam', () => {
    const { l } = other('stud');
    expect(l.frameBeam).toBeNull();
    expect(l.frameBeamSize).toBeNull();
    expect(l.frameBeamPlf).toBeNull();
    expect(l.frameBeamChanged).toBe(false);
  });
});
