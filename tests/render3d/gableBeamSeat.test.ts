// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { normalizeInput, type DesignInput } from '@/app';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';
import { DEFAULT_BOLT_SPEC } from '@/design/types';
import { defaultLoadInputs } from '@/loads';
import { defaultWallInput, gableEndOf, type WallInput } from '@/design/walls';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { buildSceneModel, type BuildingExtras, type SceneItem, type SceneModel } from '@/render3d/sceneModel';
import { buildReport } from '@/report/data';
import { chain, type Chain, type ChainOptions, type Which } from '../buildingChain';

/** The 20 x 32 ft building of the report: fink, span 240 in, wall length 384 in, snow 30 psf. */
const base = (material: 'wood' | 'steel', which: Which, rule?: 'same' | 'lightest', extra: Partial<ChainOptions> = {}): ChainOptions => ({
  material,
  which,
  span: 240,
  wallLength: 384,
  snowPsf: 30,
  ...extra,
  walls: (w) => {
    if (rule) w.postBeam.gableEnd = { ...gableEndOf(w.postBeam), beam: rule };
    extra.walls?.(w);
  },
});

const sceneOf = (c: Chain, extras: BuildingExtras = c.b.extras): SceneModel => buildSceneModel({ ...sceneInputFromDesign({ truss: c.truss, params: c.input.params, walls: c.walls, wallDesign: c.wd }), extras });
const find = (m: SceneModel, id: string): SceneItem | undefined => m.items.find((i) => i.id === id);
const top = (i: SceneItem, k: number): number => i.instances[k]!.position[2] + i.size![2] / 2;
/** The underside of the bottom chord of the trusses, in the scene's z (the lowest point of the bottom chord pieces: the top chord tails reach lower, past the bearing). */
const trussSeat = (m: SceneModel, c: Chain): number => {
  const bottom = new Set(c.truss.members.filter((x) => x.role === 'bottomChord').map((x) => x.id));
  return Math.min(...m.items.filter((i) => i.id.startsWith('truss:') && (i.memberIds ?? []).some((id) => bottom.has(id))).flatMap((i) => i.profile!.map((p) => p.y)));
};

/**
 * Every beam top is the truss seat and the bottom chord bears on it; every post ends at the underside of the beam it carries (a corner post: the deeper of the two).
 * Returns the heights for the report of the numbers.
 */
function checkSeat(m: SceneModel, c: Chain): { eave: number; beamD: number; endD: number; postTops: number[] } {
  const eave = m.eaveHeight;
  const { span, length } = c.b.resolved.geometry;
  expect(Math.abs(trussSeat(m, c) - eave)).toBeLessThan(1e-6);
  const beams = find(m, 'beams')!;
  const end = find(m, 'beams:end');
  for (const k of beams.instances.keys()) expect(Math.abs(top(beams, k) - eave)).toBeLessThan(1e-6);
  const beamD = beams.size![2];
  let endD = beamD;
  if (end) {
    endD = end.size![2];
    for (const k of end.instances.keys()) expect(Math.abs(top(end, k) - eave)).toBeLessThan(1e-6);
  }
  const packing = find(m, 'packing');
  const postTops: number[] = [];
  for (const item of m.items.filter((i) => i.id === 'posts' || i.id.startsWith('posts:'))) {
    const [pt, pw] = [item.size![0], item.size![1]];
    item.instances.forEach((inst, k) => {
      const [x, y] = inst.position;
      const cornerX = x < pt + 1e-6 || x > span - pt - 1e-6;
      const cornerY = y < pw + 1e-6 || y > length - pw - 1e-6;
      const expected = cornerX && cornerY ? eave - Math.max(beamD, endD) : cornerY ? eave - endD : eave - beamD;
      expect(Math.abs(top(item, k) - expected)).toBeLessThan(1e-6);
      postTops.push(top(item, k));
    });
  }
  // The long beam on a corner post packed down to a deeper gable end beam: the packing fills the gap, flush with the underside of the long beam.
  if (endD > beamD + 1e-9) {
    expect(packing).toBeDefined();
    for (const k of packing!.instances.keys()) expect(Math.abs(top(packing!, k) - (eave - beamD))).toBeLessThan(1e-6);
  } else expect(packing).toBeUndefined();
  return { eave, beamD, endD, postTops };
}

const CASES: { material: 'wood' | 'steel'; which: Which }[] = [
  { material: 'steel', which: 'none' },
  { material: 'steel', which: 'wind' },
  { material: 'steel', which: 'both' },
  { material: 'wood', which: 'none' },
  { material: 'wood', which: 'wind' },
  { material: 'wood', which: 'both' },
];

describe('gable end beam: the eave beam section by default (20 x 32 ft, snow 30 psf)', () => {
  for (const o of CASES) {
    it(`${o.material}, ${o.which}: same family, grade and section as the eave beams, passing; the seat is one level on every wall`, () => {
      const c = chain(base(o.material, o.which));
      const ge = c.b.lateral.gableEnd!;
      const eave = c.b.beam!;
      expect(ge.beam!.eave!.same).toBe(true);
      expect(ge.beam!.eave!.rule).toBe('same');
      expect(ge.beam!.kind).toBe(o.material);
      expect(ge.beam!.b).toBeCloseTo(eave.b, 9);
      expect(ge.beam!.d).toBeCloseTo(eave.d, 9);
      expect(ge.beam!.weightPlf).toBeCloseTo(eave.plf, 6);
      expect(ge.beam!.label).toBe(eave.label);
      expect(ge.beam!.ok).toBe(true);
      expect(ge.text).toContain('the same section as the eave beams');
      expect(c.b.extras.endBeam).toEqual({ width: eave.b, depth: eave.d, steel: o.material === 'steel' });
      const seat = checkSeat(sceneOf(c), c);
      // The user's post height is the column length under the eave beam; the seat is that plus the beam depth (the geometry contract says the same).
      expect(seat.eave).toBeCloseTo(c.walls.postBeam.postHeight + eave.d, 6);
      expect(c.b.resolved.geometry.eaveHeight).toBeCloseTo(seat.eave, 6);
      expect(seat.postTops.every((t) => Math.abs(t - c.walls.postBeam.postHeight) < 1e-6)).toBe(true);
    });
  }

  it('the gable end beam family: wood stays glulam when the eave beam is glulam, steel stays the same shape and grade', () => {
    const w = chain(base('wood', 'wind'));
    expect(w.b.beam!.label).toContain('glulam');
    expect(w.b.lateral.gableEnd!.beam!.label).toContain('glulam');
    const s = chain(base('steel', 'wind'));
    expect(s.b.beam!.label).toMatch(/^HSS .* A500C$/);
    expect(s.b.lateral.gableEnd!.beam!.label).toBe(s.b.beam!.label);
  });
});

describe('gable end beam: lightest that passes, in the family of the eave beam', () => {
  for (const o of CASES) {
    it(`${o.material}, ${o.which}: the same material and grade, not heavier than the eave beam, passing; no gap at the gable end`, () => {
      const c = chain(base(o.material, o.which, 'lightest'));
      const ge = c.b.lateral.gableEnd!.beam!;
      const eave = c.b.beam!;
      expect(ge.kind).toBe(o.material);
      expect(ge.eave!.rule).toBe('lightest');
      expect(ge.weightPlf).toBeLessThanOrEqual(eave.plf + 1e-9);
      expect(ge.ok).toBe(true);
      if (o.material === 'steel') expect(ge.label).toMatch(/^HSS .* A500C$/);
      else expect(ge.label).toContain('glulam');
      const seat = checkSeat(sceneOf(c), c);
      expect(seat.endD).toBeCloseTo(ge.d, 9);
      // A shallower gable end beam: its posts are taller by the difference.
      if (ge.d < eave.d - 1e-9) {
        const gablePosts = sceneOf(c).items.filter((i) => i.id.startsWith('posts')).flatMap((i) => i.instances.map((p) => ({ top: p.position[2] + i.size![2] / 2, y: p.position[1], x: p.position[0] })));
        expect(gablePosts.some((p) => Math.abs(p.top - (seat.eave - ge.d)) < 1e-6)).toBe(true);
      }
    });
  }

  it('steel, no lateral load: the lightest gable end beam is lighter and shallower than the eave beam, and its posts are taller', () => {
    const c = chain(base('steel', 'none', 'lightest'));
    const ge = c.b.lateral.gableEnd!.beam!;
    expect(ge.weightPlf).toBeLessThan(c.b.beam!.plf);
    expect(ge.d).toBeLessThan(c.b.beam!.d);
    const m = sceneOf(c);
    const seat = checkSeat(m, c);
    expect(seat.endD).toBeLessThan(seat.beamD);
    // The intermediate gable posts stand to the underside of the shallower beam; the corner posts keep the eave beam underside.
    const tops = new Set(seat.postTops.map((t) => Math.round(t * 1e6)));
    expect(tops.size).toBe(2);
    expect(Math.max(...seat.postTops)).toBeCloseTo(seat.eave - ge.d, 6);
    expect(Math.min(...seat.postTops)).toBeCloseTo(c.walls.postBeam.postHeight, 6);
  });

  it('the rule is applied to the same building: the lightest never uses a different shape family (W stays W, HSS stays HSS)', () => {
    const c = chain(base('steel', 'wind', 'lightest', { walls: (w) => { w.postBeam.steel.beamShape = 'any'; } }));
    expect(c.b.lateral.gableEnd!.beam!.label.startsWith(c.b.beam!.label.startsWith('HSS') ? 'HSS' : 'W')).toBe(true);
  });
});

describe('a gable end beam deeper than the eave beams (the eave beam does not pass the gable end checks)', () => {
  it('corner posts only, wind and seismic: the eave beam fails the 20 ft gable end span, a heavier one of its family (HSS stays HSS, grade kept) is used and said so, and the seat holds', () => {
    const c = chain(base('steel', 'both', undefined, { walls: (w) => { w.postBeam.gableEnd = { mode: 'none', spacing: 96, beam: 'same' }; } }));
    const g = c.b.lateral.gableEnd!;
    const ge = g.beam!;
    const eave = c.b.beam!;
    expect(ge.eave!.same).toBe(false);
    expect(ge.label).toMatch(/^HSS .* A500C$/);
    expect(ge.weightPlf).toBeGreaterThan(eave.plf);
    expect(ge.d).toBeGreaterThan(eave.d);
    expect(ge.ok).toBe(true);
    expect(g.text).toContain(`heavier than the eave beams (${eave.label})`);
    const m = sceneOf(c);
    const seat = checkSeat(m, c);
    expect(seat.endD).toBeCloseTo(ge.d, 9);
    // The corner posts end at the underside of the deeper gable end beam, the long beams are packed down on them.
    expect(find(m, 'packing')!.size![2]).toBeCloseTo(ge.d - eave.d, 9);
    expect(Math.min(...seat.postTops)).toBeCloseTo(c.walls.postBeam.postHeight - (ge.d - eave.d), 6);
  });

  it('scene: corner posts end at the underside of the deeper gable end beam and the long beams are packed down on them; no gap at the long walls or the gable ends', () => {
    const c = chain(base('wood', 'wind'));
    const deeper = (c.b.beam!.d) + 2;
    const m = sceneOf(c, { ...c.b.extras, endBeam: { width: c.b.beam!.b, depth: deeper, steel: false } });
    const seat = checkSeat(m, c);
    expect(seat.endD).toBeCloseTo(deeper, 9);
    expect(find(m, 'packing')!.size![2]).toBeCloseTo(2, 9);
    // The gable posts and the corner posts are shorter than the long wall posts by the difference.
    expect(Math.min(...seat.postTops)).toBeCloseTo(c.walls.postBeam.postHeight - 2, 6);
  });
});

describe('the frames upsize the beam depth: the seat keeps the post height and rises with the beam', () => {
  it('steel 28 x 40 ft, 15 ft posts: the eave is the post height plus the built beam depth; trusses and every beam top meet there', () => {
    const c = chain({ material: 'steel', which: 'both', walls: (w) => { w.postBeam.postHeight = 180; } });
    const built = c.b.beam!;
    expect(built.upsized).toBe(true);
    const m = sceneOf(c);
    const g = c.b.resolved.geometry;
    const seat = checkSeat(m, c);
    expect(seat.beamD).toBeCloseTo(built.d, 9);
    expect(seat.eave).toBeCloseTo(180 + built.d, 6);
    expect(g.eaveHeight).toBeCloseTo(180 + built.d, 6);
    expect(g.ridgeHeight - g.eaveHeight).toBeGreaterThan(0);
    // The gable end beam is matched to the beam the frames built, not to the gravity beam.
    const ge = c.b.lateral.gableEnd!.beam!;
    expect(ge.eave!.label).toBe(built.label);
    expect(ge.eave!.same || ge.weightPlf > built.plf).toBe(true);
    expect(seat.postTops.every((t) => t <= 180 + 1e-6 + Math.max(0, built.d - seat.endD))).toBe(true);
  });
});

describe('saved design, report and reset', () => {
  const designInput = (walls: WallInput): DesignInput => ({ templateId: 'fink', params: {}, loads: defaultLoadInputs(), heelFixity: 'pinned', heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS, connection: 'plate', bolt: { ...DEFAULT_BOLT_SPEC }, checks: {}, walls });

  it('the default is the same section; an older design without the field loads that way; the choice survives the round trip; a bad value falls back with a notice', () => {
    expect(defaultWallInput().postBeam.gableEnd!.beam).toBe('same');
    const old = JSON.parse(JSON.stringify(designInput(defaultWallInput())));
    delete old.walls.postBeam.gableEnd.beam;
    expect(normalizeInput(old).input.walls.postBeam.gableEnd!.beam).toBe('same');
    expect(normalizeInput(old).notices).toEqual([]);
    const w = defaultWallInput();
    w.postBeam.gableEnd = { mode: 'same', spacing: 96, beam: 'lightest' };
    const back = normalizeInput(JSON.parse(JSON.stringify(designInput(w))));
    expect(back.input.walls.postBeam.gableEnd).toEqual({ mode: 'same', spacing: 96, beam: 'lightest' });
    const bad = JSON.parse(JSON.stringify(designInput(defaultWallInput())));
    bad.walls.postBeam.gableEnd.beam = 'banana';
    const n = normalizeInput(bad);
    expect(n.input.walls.postBeam.gableEnd!.beam).toBe('same');
    expect(n.notices.some((t) => t.includes('gableEnd.beam'))).toBe(true);
  });

  it('the report lists the rule and the beam text; the lightest rule is named', () => {
    for (const rule of ['same', 'lightest'] as const) {
      const w = defaultWallInput();
      w.option = 'postBeam';
      w.postBeam.gableEnd = { mode: 'same', spacing: 96, beam: rule };
      const r = buildReport({ templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls: w, generatedAt: new Date('2026-03-05T12:00:00') });
      if (!r.ok) throw new Error(r.error);
      const text = JSON.stringify(r.report.sections);
      expect(text).toContain('Gable end beam');
      expect(text).toContain(rule === 'same' ? 'same section as the eave beams' : 'lightest section of the eave beams');
    }
  });
});
