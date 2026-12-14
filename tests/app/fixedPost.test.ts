import { describe, expect, it } from 'vitest';
import { designBuilding, normalizeInput, runPipeline, windPressureOf, type BuildingDesign, type BuildingDesignInput } from '@/app';
import { defaultWallInput, designWall, steelPostCandidates, steelPostChoice, type WallDesign, type WallInput } from '@/design/walls';
import { defaultLateralInput, defaultLoadInputs, type LateralInput } from '@/loads';
import { buildReport, type ReportInput } from '@/report/data';
import { reportToObject } from '@/report/json';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { buildSceneModel } from '@/render3d/sceneModel';

type Which = 'wind' | 'seismic' | 'both' | 'none';

/** 115 mph, exposure C (the defaults) and SDS 1.0, SD1 0.6; `which` picks wind, seismic or both. */
function loadsOf(which: Which): LateralInput {
  const l = defaultLateralInput();
  l.wind.enabled = which === 'wind' || which === 'both';
  l.wind.V = 115;
  l.wind.exposure = 'C';
  l.seismic.enabled = which === 'seismic' || which === 'both';
  l.seismic.SDS = 1.0;
  l.seismic.SD1 = 0.6;
  return l;
}

type Kind = 'steel' | 'wood';
function wallsOf(kind: Kind, post: { size?: string; wall?: string } = {}): WallInput {
  const w = defaultWallInput();
  w.option = 'postBeam';
  if (kind === 'steel') {
    w.postBeam.system = 'steel';
    if (post.size) w.postBeam.steel.postSize = post.size;
    if (post.wall) w.postBeam.steel.postWall = post.wall;
  } else if (post.size) w.postBeam.postSize = post.size;
  return w;
}

interface Full {
  b: BuildingDesign;
  wd: WallDesign;
  input: BuildingDesignInput;
  truss: Parameters<typeof sceneInputFromDesign>[0]['truss'];
}
function design(walls: WallInput, which: Which = 'none'): Full {
  const lateral = loadsOf(which);
  const input: BuildingDesignInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls, lateral };
  const out = runPipeline(input);
  if (!out.ok) throw new Error(out.error);
  const wp = windPressureOf(out.truss, input);
  const wd = designWall(out.run, out.truss, walls, wp ? { windPressurePsf: wp } : {});
  const b = designBuilding(out.truss, out.run, wd, input);
  if (!b) throw new Error('no building design');
  return { b, wd, input, truss: out.truss };
}

/** The posts the 3D scene draws: the box size (across the wall, along it, height). */
function scenePost(f: Full, walls: WallInput): number[] {
  const scene = buildSceneModel({ ...sceneInputFromDesign({ truss: f.truss, params: {}, walls, wallDesign: f.wd }), extras: f.b.extras });
  const posts = scene.items.find((i) => i.id === 'posts');
  if (!posts?.size) throw new Error('no posts in the scene');
  return [...posts.size];
}

const FIXED = { size: '2x2', wall: '0.1875' };
const postOf = (f: Full): string => (f.wd.steelPostBeam ?? f.wd.postBeam)!.recommended!.assembly.post.label;

describe('fixed steel post HSS 2x2x3/16', () => {
  it('the wall design uses exactly that post, for every beam; only that post is listed', () => {
    const f = design(wallsOf('steel', FIXED));
    const sb = f.wd.steelPostBeam!;
    expect(postOf(f)).toBe('HSS 2x2x3/16 A500C');
    expect(sb.rows.every((r) => r.assembly.post.label === 'HSS 2x2x3/16 A500C')).toBe(true);
    expect(sb.posts.map((p) => p.post.label)).toEqual(['HSS 2x2x3/16 A500C']);
    expect(sb.postChoice).toEqual({ size: '2x2', wall: '0.1875' });
    expect(sb.notes[0]).toContain('Post fixed by the user: size 2x2 and wall 3/16 in');
    expect(f.wd.summary).toContain('post fixed by you');
    expect(f.wd.ok).toBe(true);
  });

  it('the lateral design does not upsize it: with wind and seismic it reports the failure with the note', () => {
    const f = design(wallsOf('steel', FIXED), 'both');
    const l = f.b.lateral;
    expect(l.framePost).toBe('HSS 2x2x3/16 A500C');
    expect(l.fixedPost).not.toBeNull();
    expect(l.fixedPost!.ok).toBe(false);
    expect(l.fixedPost!.note).toMatch(/^Post fixed at HSS 2x2x3\/16 A500C by the user: fails .*sway column at \d+%.*; choose a larger post or Auto\.$/);
    expect(l.notes).toContain(l.fixedPost!.note);
    expect(l.ok).toBe(false);
    // The sway column of the long walls is far over its limit with a 2 in tube.
    const left = l.frames.find((fr) => fr.line === 'left')!;
    expect(left.items.find((i) => i.id === 'post-combined')!.ratio).toBeGreaterThan(2);
    expect(left.ok).toBe(false);
  });

  it('under wind alone the sway column fails and the connections of the direct weld pass; with no wind or seismic nothing fails', () => {
    const wind = design(wallsOf('steel', FIXED), 'wind').b.lateral;
    expect(wind.fixedPost!.note).toMatch(/fails sway column at 2\d\d%/);
    expect(wind.summary).toContain(wind.fixedPost!.note);
    expect(wind.frames.every((fr) => fr.items.filter((i) => i.id.startsWith('direct-')).every((i) => i.ratio <= 1))).toBe(true);
    const none = design(wallsOf('steel', FIXED), 'none').b.lateral;
    expect(none.framePost).toBe('HSS 2x2x3/16 A500C');
    expect(none.fixedPost!.ok).toBe(true);
  });

  it('the knife plate detail also reports the connection checks of the thin wall (no upsizing)', () => {
    const walls = wallsOf('steel', FIXED);
    walls.lateral!.braceDetail = 'knife';
    const l = design(walls, 'wind').b.lateral;
    expect(l.framePost).toBe('HSS 2x2x3/16 A500C');
    expect(l.fixedPost!.ok).toBe(false);
    expect(l.fixedPost!.note).toContain('wall plastification');
    expect(l.fixedPost!.note).toContain('choose a larger post or Auto');
  });

  it('the 3D scene post is 2 in square', () => {
    const walls = wallsOf('steel', FIXED);
    const size = scenePost(design(walls, 'both'), walls);
    expect(size[0]).toBe(2);
    expect(size[1]).toBe(2);
  });

  it('base plates are designed for a 2x2 post', () => {
    const f = design(wallsOf('steel', FIXED), 'both');
    expect(f.b.connectors.details.options.steelPost).toMatchObject({ H: 2, B: 2, tNom: 0.1875 });
    const plates = f.b.connectors.details.basePlates;
    expect(plates.length).toBeGreaterThan(0);
    expect(plates[0]!.design.calcs[0]).toContain('Post HSS 2 x 2 x 0.1875');
  });
});

describe('fixed size or wall, the other on Auto', () => {
  it('size fixed: the lightest passing wall of that size; wall fixed: the lightest passing size with that wall', () => {
    const s = design(wallsOf('steel', { size: '4x4' }));
    const a = s.wd.steelPostBeam!.recommended!.assembly.post;
    expect(a.H).toBe(4);
    expect(s.wd.steelPostBeam!.posts.every((p) => p.post.H === 4)).toBe(true);
    // The listed 4x4 walls are all offered; the chosen one is the lightest of them that passes.
    const offered = steelPostCandidates('a500c', steelPostChoice({ postSize: '4x4' }));
    expect(offered.length).toBeGreaterThan(3);
    const passing = s.wd.steelPostBeam!.posts.filter((p) => p.ok).sort((p, q) => p.post.weightPlf - q.post.weightPlf);
    expect(a.id).toBe(passing[0]!.post.id);
    const w = design(wallsOf('steel', { wall: '0.25' }));
    expect(w.wd.steelPostBeam!.recommended!.assembly.post.sec.tNom).toBe(0.25);
    expect(w.wd.steelPostBeam!.posts.every((p) => p.post.sec.tNom === 0.25)).toBe(true);
  });

  it('a wall the size is not made with becomes the nearest one that is; unknown values are Auto', () => {
    expect(steelPostChoice({ postSize: '2x2', postWall: '0.5' })).toEqual({ size: '2x2', wall: '0.25' });
    expect(steelPostChoice({ postSize: 'nonsense', postWall: 'nonsense' })).toEqual({ size: 'auto', wall: 'auto' });
    expect(steelPostChoice({})).toEqual({ size: 'auto', wall: 'auto' });
  });

  it('the lateral design may upsize only what is not fixed: size 2x2 and wall Auto keeps the 2 in size', () => {
    const f = design(wallsOf('steel', { size: '2x2' }), 'both');
    expect(f.b.lateral.framePostSize).toEqual({ t: 2, w: 2 });
    expect(f.b.lateral.framePost).toMatch(/^HSS 2x2x/);
    expect(f.b.lateral.fixedPost!.note).toContain('size 2x2 (any wall)');
  });
});

describe('fixed wood post', () => {
  it('6x6 is the post of the wall design, the frames, the base plates and the 3D view', () => {
    const walls = wallsOf('wood', { size: '6x6' });
    const f = design(walls, 'both');
    expect(f.wd.postBeam!.recommended!.assembly.post.id).toBe('6x6');
    expect(f.wd.postBeam!.posts.map((p) => p.post.id)).toEqual(['6x6']);
    expect(f.wd.postBeam!.postSize).toBe('6x6');
    expect(f.b.lateral.framePost).toContain('6x6');
    expect(f.b.lateral.framePostSize).toEqual({ t: 5.5, w: 5.5 });
    expect(f.b.connectors.details.options.postNominal).toBe('6x6');
    expect(scenePost(f, walls).slice(0, 2)).toEqual([5.5, 5.5]);
    expect(f.wd.postBeam!.notes[0]).toContain('Post fixed by the user: 6x6');
  });

  it('4x4 is not upsized by the lateral design; its failure is reported with the note', () => {
    const walls = wallsOf('wood', { size: '4x4' });
    const f = design(walls, 'both');
    expect(f.b.lateral.framePost).toContain('4x4');
    expect(f.b.lateral.fixedPost!.ok).toBe(false);
    expect(f.b.lateral.fixedPost!.note).toMatch(/^Post fixed at .*4x4.* by the user: fails .*; choose a larger post or Auto\.$/);
    expect(scenePost(f, walls)[0]).toBe(3.5);
  });
});

describe('Auto is unchanged', () => {
  it('steel: the gravity post and beam, the lateral upsizing and the brace force', () => {
    const none = design(wallsOf('steel'), 'none');
    const a = none.wd.steelPostBeam!.recommended!.assembly;
    expect(a.post.label).toBe('HSS 2x2x13ga A500C');
    expect(a.beam.label).toBe('HSS 2x6x12ga A500C');
    expect(a.ratio).toBeCloseTo(0.98012, 4);
    expect(a.postLoad).toBeCloseTo(6281.0, 0);
    expect(none.wd.steelPostBeam!.posts.length).toBeGreaterThan(10);
    expect(none.wd.steelPostBeam!.postChoice).toEqual({ size: 'auto', wall: 'auto' });
    expect(none.b.lateral.fixedPost).toBeNull();
    const both = design(wallsOf('steel'), 'both');
    expect(both.b.lateral.framePost).toBe('HSS 6x6x3/16 A500C');
    expect(both.b.lateral.frames[0]!.brace.force).toBeCloseTo(1986.86, 1);
    expect(both.b.lateral.notes.join(' ')).toContain('too light for racking or for the brace connections');
  });

  it('wood: the gravity post and beam, the lateral upsizing and the brace force', () => {
    const none = design(wallsOf('wood'), 'none');
    const a = none.wd.postBeam!.recommended!.assembly;
    expect(a.post.id).toBe('4x6');
    expect(a.ratio).toBeCloseTo(0.96142, 4);
    expect(a.postLoad).toBeCloseTo(6284.12, 1);
    expect(none.wd.postBeam!.postSize).toBe('auto');
    expect(none.b.lateral.fixedPost).toBeNull();
    const both = design(wallsOf('wood'), 'both');
    expect(both.b.lateral.framePost).toContain('8x8');
    expect(both.b.lateral.frames[0]!.brace.force).toBeCloseTo(5548.33, 1);
  });

  it('the 3D view draws the post the design ends up with when the lateral design upsizes it (6x6, not the 2x2 of gravity)', () => {
    const walls = wallsOf('steel');
    const f = design(walls, 'both');
    expect(postOf(f)).toBe('HSS 2x2x13ga A500C');
    expect(f.b.lateral.framePost).toBe('HSS 6x6x3/16 A500C');
    expect(scenePost(f, walls).slice(0, 2)).toEqual([6, 6]);
  });
});

describe('saved designs, the report and the JSON', () => {
  it('the post choice round-trips through the design store; an older design (no fields) is Auto; bad values fall back to Auto with a notice', () => {
    const walls = wallsOf('steel', FIXED);
    walls.postBeam.postSize = '6x8';
    const { input, notices } = normalizeInput({ templateId: 'fink', params: {}, walls });
    expect(notices).toEqual([]);
    expect(input.walls.postBeam.steel.postSize).toBe('2x2');
    expect(input.walls.postBeam.steel.postWall).toBe('0.1875');
    expect(input.walls.postBeam.postSize).toBe('6x8');

    const old = defaultWallInput();
    const { postSize: _p, steel, ...rest } = old.postBeam;
    const { postSize: _s, postWall: _w, ...oldSteel } = steel;
    const migrated = normalizeInput({ templateId: 'fink', params: {}, walls: { ...old, postBeam: { ...rest, steel: oldSteel } } });
    expect(migrated.notices).toEqual([]);
    expect(migrated.input.walls.postBeam.postSize).toBe('auto');
    expect(migrated.input.walls.postBeam.steel.postSize).toBe('auto');
    expect(migrated.input.walls.postBeam.steel.postWall).toBe('auto');

    const bad = normalizeInput({ templateId: 'fink', params: {}, walls: { ...old, postBeam: { ...old.postBeam, postSize: '9x9', steel: { ...old.postBeam.steel, postSize: '2x6', postWall: 'thick' } } } });
    expect(bad.input.walls.postBeam.postSize).toBe('auto');
    expect(bad.input.walls.postBeam.steel.postSize).toBe('auto');
    expect(bad.input.walls.postBeam.steel.postWall).toBe('auto');
    expect(bad.notices.length).toBe(3);
  });

  it('the report lists the fixed post and the JSON carries the choice', () => {
    const walls = wallsOf('steel', FIXED);
    const input: ReportInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls, lateral: loadsOf('wind') };
    const r = buildReport(input);
    if (!r.ok) throw new Error(r.error);
    const text = JSON.stringify(r.report.sections);
    expect(text).toContain('Post size and wall');
    expect(text).toContain('size 2x2 and wall 3/16 in (fixed by the user)');
    expect(text).toContain('Post fixed at HSS 2x2x3/16 A500C by the user');
    const json = reportToObject(r.report, input) as { input: { walls: WallInput } };
    expect(json.input.walls.postBeam.steel.postSize).toBe('2x2');
    expect(json.input.walls.postBeam.steel.postWall).toBe('0.1875');
  });
});
