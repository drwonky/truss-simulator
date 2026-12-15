// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { designBuilding, runPipeline, windPressureOf, type BuildingDesign, type BuildingDesignInput } from '@/app';
import { BRACE_LEG_MAX, defaultLateralInput as defaultLateralWallInput, WIND_DRIFT_RATIO_DEFAULT, WIND_SERVICE_FACTOR } from '@/building/lateral';
import { gravityMomentShape } from '@/building/lateral/frameDesign';
import { defaultWallInput, designWall, steelPostCandidates, type WallInput } from '@/design/walls';
import { defaultLateralInput, defaultLoadInputs, type LateralInput } from '@/loads';
import type { TrussModel } from '@/model/types';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { buildSceneModel } from '@/render3d/sceneModel';
import { createWallsPanel, renderLateralDesign } from '@/ui';
import { buildReport, type ReportInput } from '@/report/data';
import { withBuiltAssembly } from '@/design/walls';

type Which = 'wind' | 'seismic' | 'both' | 'none';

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
  l.wind.enabled = which === 'wind' || which === 'both';
  l.wind.V = V;
  l.wind.exposure = 'C';
  l.seismic.enabled = which === 'seismic' || which === 'both';
  l.seismic.SDS = SDS;
  l.seismic.SD1 = SDS * 0.6;
  return l;
}

/** The chain of main.ts: truss, wall design with the wind pressure, building design (the pattern of buildingDesign.test.ts). */
function design(sc: Scenario = {}): { b: BuildingDesign; wd: NonNullable<ReturnType<typeof designWall>>; walls: WallInput; input: BuildingDesignInput; truss: TrussModel } {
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
  const loads = defaultLoadInputs();
  if (sc.snow !== undefined) {
    const snow = loads.find((l) => l.type === 'snow');
    if (snow && 'psf' in snow) snow.psf = sc.snow;
  }
  const input: BuildingDesignInput = { templateId: 'fink', params: sc.span ? { span: sc.span } : {}, loads, walls, lateral: { ...loadsOf(sc.which ?? 'both', sc.V ?? 115, sc.SDS ?? 1.0), ...(sc.windDriftRatio ? { windDriftRatio: sc.windDriftRatio } : {}) } };
  const out = runPipeline(input);
  if (!out.ok) throw new Error(out.error);
  const wp = windPressureOf(out.truss, input);
  const wd = designWall(out.run, out.truss, walls, wp ? { windPressurePsf: wp } : {});
  const b = designBuilding(out.truss, out.run, wd, input);
  if (!b) throw new Error('no building design');
  return { b, wd, walls, input, truss: out.truss };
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
    const before: Record<number, Record<'wind' | 'seismic' | 'both', number>> = { 96: { wind: 4.6, seismic: 6.5, both: 6.5 }, 120: { wind: 6.5, seismic: 9.4, both: 9.4 }, 144: { wind: 14.5, seismic: 14.5, both: 14.5 } };
    for (const h of [96, 120, 144])
      for (const which of ['wind', 'seismic', 'both'] as const) {
        const { b } = repro(h, which);
        const p = b.lateral.framePost!;
        expect(plf(p, 'a36'), `${h} ${which}: ${p}`).toBeLessThanOrEqual(before[h]![which] + 0.05);
      }
    expect(repro(144, 'wind').b.lateral.framePost).toBe('HSS 4x4x3/16 A36');
  }, 120_000); // ten full designs: about 20 s alone, longer under coverage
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
    const fixed = design({ ...sc, postHeight: 192, post: { size: '6x6', wall: '0.375' } });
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

describe('one built beam: the Walls headline, the report and the 3D view show the beam the frames use (28 x 40 ft steel, 15 ft posts, SDS 1.0)', () => {
  const sc: Scenario = { postHeight: 180 };

  function scene(c: ReturnType<typeof design>): { beam: [number, number, number]; eave: number } {
    const m = buildSceneModel({ ...sceneInputFromDesign({ truss: c.truss, params: {}, walls: c.walls, wallDesign: c.wd }), extras: c.b.extras });
    const beams = m.items.find((i) => i.id === 'beams');
    if (!beams?.size) throw new Error('no beams');
    return { beam: [...beams.size] as [number, number, number], eave: m.eaveHeight };
  }

  it('the helper: the built beam is the lateral design beam, with the text and the size', () => {
    const c = design(sc);
    const bb = c.b.beam!;
    const gravity = c.wd.steelPostBeam!.recommended!.assembly.beam;
    expect(bb.upsized).toBe(true);
    expect(bb.label).toBe(c.b.lateral.frameBeam);
    expect(bb.gravityLabel).toBe(gravity.label);
    expect({ b: bb.b, d: bb.d }).toEqual(c.b.lateral.frameBeamSize);
    expect(bb.text).toContain(`gravity alone needs ${gravity.label}`);
    expect(bb.text).toContain('see Lateral');
    expect(c.b.assembly!.upsized).toBe(true);
  });

  it('the Walls headline, the checks and the cap plate are those of the built beam and post', () => {
    const c = design(sc);
    const bb = c.b.beam!;
    const shown = withBuiltAssembly(c.wd, c.walls, c.b.assembly!.spec, windPressureOf(c.truss, c.input));
    const rec = shown.steelPostBeam!.recommended!.assembly;
    const grav = c.wd.steelPostBeam!.recommended!.assembly;
    expect(rec.beam.label).toBe(bb.label);
    expect(rec.beam.label).not.toBe(grav.beam.label);
    expect(shown.summary).toContain(bb.label);
    expect(shown.summary).toContain(`the beam is set by the knee-braced frames (see Lateral): gravity alone would need ${grav.beam.label}`.replace('the beam', 'beam'));
    expect(shown.summary).toContain('knee-braced frames');
    expect(rec.weightPlf).toBeGreaterThan(grav.weightPlf);
    expect(rec.items.length).toBe(grav.items.length);
    expect(rec.ratio).toBeCloseTo(Math.max(...rec.items.map((i) => i.ratio)), 9);
    expect(rec.governing.id).toBe(rec.items.reduce((m, i) => (i.ratio > m.ratio ? i : m)).id);
    // the posts listed under the beam are evaluated on it
    expect(shown.steelPostBeam!.posts.every((p) => p.beam.id === rec.beam.id)).toBe(true);
    expect(shown.steelPostBeam!.rows.find((r) => r.beam.id === rec.beam.id)!.assembly).toBe(rec);
    // the same design with no change: the wall design itself
    expect(withBuiltAssembly(c.wd, c.walls, { section: 'nothing', gravityLabel: 'x' })).toBe(c.wd);
  });

  it('the Walls tab shows it and goes back to the gravity design with null', () => {
    const c = design(sc);
    const out = runPipeline(c.input);
    if (!out.ok) throw new Error(out.error);
    const host = document.createElement('div');
    document.body.append(host);
    const panel = createWallsPanel(host, { input: c.walls });
    panel.update(out.run, out.truss);
    const headline = (): string => host.querySelector('.ui-checks-headline')!.textContent!;
    const gravity = c.wd.steelPostBeam!.recommended!.assembly.beam.label;
    expect(headline()).toContain(gravity);
    panel.setBuiltPost(c.b.assembly!.spec);
    expect(headline()).toContain(c.b.beam!.label);
    expect(headline()).toContain('beam is set by the knee-braced frames (see Lateral)');
    panel.setBuiltPost(null);
    expect(headline()).toContain(gravity);
    expect(headline()).not.toContain('set by the knee-braced frames');
    panel.destroy();
  });

  it('the 3D long beams are the built beam in width and depth; the posts keep their height under the deeper beam', () => {
    const c = design(sc);
    const bb = c.b.beam!;
    const s = scene(c);
    expect(s.beam[0]).toBe(bb.b);
    expect(s.beam[2]).toBe(bb.d);
    const g = c.wd.steelPostBeam!.recommended!.assembly.beam;
    const grav = scene({ ...c, b: { ...c.b, extras: { ...c.b.extras, frameBeam: undefined } } });
    expect(grav.beam[0]).toBe(g.bw);
    expect(grav.beam[2]).toBe(g.d);
    // eave = post height + beam depth in both
    expect(s.eave - bb.d).toBeCloseTo(grav.eave - g.d, 9);
  });

  it('the braces and gussets are centred on the built beam (the lateral design used its width)', () => {
    const c = design(sc);
    const bb = c.b.beam!;
    const g = c.wd.steelPostBeam!.recommended!.assembly.beam;
    expect(bb.label).not.toBe(g.label);
    const post = c.b.post!;
    const braces = c.b.lateral.bracing.filter((x) => x.kind === 'knee-brace' && x.id.startsWith('knee-left'));
    expect(braces.length).toBeGreaterThan(0);
    // a long wall brace lies in the plane through the centre of the beam: x from the outside face is the beam width / 2 (held within the post)
    const t = braces[0]!.thickness;
    const expected = post.t >= t ? Math.min(bb.b / 2, post.t - t / 2) : bb.b / 2;
    for (const br of braces) for (const q of br.points) expect(q.x).toBeCloseTo(expected, 6);
    // the gravity beam width would have put them elsewhere
  });

  it('the report headline row, the beam row and the walls section use the built beam; so does the JSON', () => {
    const c = design(sc);
    const bb = c.b.beam!;
    const grav = c.wd.steelPostBeam!.recommended!.assembly.beam.label;
    const r = buildReport({ ...c.input, templateId: 'fink', params: {} } as ReportInput);
    if (!r.ok) throw new Error(r.error);
    const json = JSON.stringify(r.report.sections);
    const row = json.match(/Walls & Beams","value":"([^"]*)"/)![1]!;
    expect(row).toContain(bb.label);
    expect(row).toContain(`gravity alone would need ${grav}`);
    expect(json).toContain(bb.text);
    const walls = JSON.stringify(r.report.sections.find((s) => s.id === 'walls'));
    expect(walls).toContain(bb.label);
    expect(walls).toContain('set by the knee-braced frames');
    expect(JSON.stringify(r.report.data.walls!.steelPostBeam!.recommended!.assembly.beam.label)).toContain(bb.label);
  });

  it('wind and seismic off: the gravity beam is the built beam everywhere', () => {
    const c = design({ ...sc, which: 'none' as Which });
    const g = c.wd.steelPostBeam!.recommended!.assembly.beam;
    expect(c.b.beam!.upsized).toBe(false);
    expect(c.b.beam!.label).toBe(g.label);
    expect(c.b.assembly!.upsized).toBe(false);
    expect(c.b.extras.frameBeam).toBeUndefined();
    const s = scene(c);
    expect([s.beam[0], s.beam[2]]).toEqual([g.bw, g.d]);
    const r = buildReport({ ...c.input, templateId: 'fink', params: {} } as ReportInput);
    if (!r.ok) throw new Error(r.error);
    expect(JSON.stringify(r.report.sections)).not.toContain('beam is set by the knee-braced frames');
  });
});

describe('the wind drift limit input', () => {
  it('default 400, kept in the design input and the saved design', () => {
    expect(defaultLateralInput().windDriftRatio).toBe(400);
  });

  it('the service drift warning appears in the Lateral view and the report when the limit is exceeded (h / 400 here), and not under a loose limit (h / 50)', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const ok = design({ which: 'wind', postHeight: 144, span: 240, wallLength: 384, windDriftRatio: 50 });
    renderLateralDesign(host, ok.b.lateral);
    expect(host.querySelector('[data-service-drift="left"]')!.textContent).toContain('Service wind drift (0.42 W)');
    expect(host.querySelector('[data-service-drift="left"].over-limit')).toBeNull();
    expect(host.textContent).toContain('under strength-level wind (reference)');
    const strict = design({ which: 'wind', postHeight: 144, span: 240, wallLength: 384 });
    renderLateralDesign(host, strict.b.lateral);
    expect(host.querySelector('[data-service-drift="left"].over-limit')!.textContent).toContain('over the limit: a warning');
    const r = buildReport({ ...strict.input, templateId: 'fink', params: { span: 240 } } as ReportInput);
    if (!r.ok) throw new Error(r.error);
    expect(JSON.stringify(r.report.sections)).toContain('over the limit: a warning');
    expect(JSON.stringify(r.report.sections)).toContain('under strength-level wind (reference)');
  });
});
