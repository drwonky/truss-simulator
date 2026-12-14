import { describe, expect, it } from 'vitest';
import { designBuilding, normalizeInput, runPipeline, windPressureOf, type BuildingDesign, type BuildingDesignInput, type DesignInput } from '@/app';
import { DEFAULT_FOUNDATION_INPUT } from '@/building/foundation';
import { bayCount, endBeamCandidates, postPositions, selectEndBeam, type EndBeamContext } from '@/building/lateral';
import { DEFAULT_BOLT_SPEC } from '@/design/types';
import { beamCandidates, defaultWallInput, designWall, gableEndOf, gableEndSpacing, gableEndText, type WallInput } from '@/design/walls';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';
import { defaultLateralInput, defaultLoadInputs, type LateralInput } from '@/loads';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { buildSceneModel } from '@/render3d/sceneModel';
import { buildReport } from '@/report/data';
import { reportToObject } from '@/report/json';
import { defaultParams, getTemplate } from '@/templates';
import type { FrameAnalysis } from '@/building/lateral';

/** 115 mph, exposure C and SDS 1.0 / SD1 0.6. */
function windAndSeismic(): LateralInput {
  const l = defaultLateralInput();
  l.wind.enabled = true;
  l.wind.V = 115;
  l.wind.exposure = 'C';
  l.seismic.enabled = true;
  l.seismic.SDS = 1.0;
  l.seismic.SD1 = 0.6;
  return l;
}

type Gable = WallInput['postBeam']['gableEnd'];
function wallsOf(kind: 'steel' | 'wood' | 'sheathed', gableEnd?: Gable): WallInput {
  const w = defaultWallInput();
  w.option = 'postBeam';
  if (kind === 'steel') w.postBeam.system = 'steel';
  if (kind === 'sheathed') w.postBeam.sheathing = 'sheathed';
  if (gableEnd) w.postBeam.gableEnd = gableEnd;
  return w;
}

function design(walls: WallInput, lateral: LateralInput | null = windAndSeismic()): { b: BuildingDesign; input: BuildingDesignInput } {
  const input: BuildingDesignInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls, ...(lateral ? { lateral } : {}), foundation: { ...DEFAULT_FOUNDATION_INPUT, type: 'strip-and-spread' } };
  const out = runPipeline({ ...input });
  if (!out.ok) throw new Error(out.error);
  const wp = windPressureOf(out.truss, input);
  const wd = designWall(out.run, out.truss, walls, wp ? { windPressurePsf: wp } : {});
  const b = designBuilding(out.truss, out.run, wd, input);
  if (!b) throw new Error('no building design');
  return { b, input };
}

const gablePoints = (b: BuildingDesign) => b.lateral.baseReactions.points.filter((p) => p.y === 0 || p.y === b.resolved.geometry.length);
const interiorGable = (b: BuildingDesign) => gablePoints(b).filter((p) => p.x > 1 && p.x < b.resolved.geometry.span - 1);

describe('gable end post count rule', () => {
  it('no bay is wider than the spacing, the posts are even between the corners', () => {
    expect(bayCount(336, 96)).toBe(4);
    expect(bayCount(336, 120)).toBe(3);
    expect(bayCount(336, 112)).toBe(3); // exactly fits: no extra bay from rounding noise
    expect(bayCount(336, 336)).toBe(1);
    expect(bayCount(336, null)).toBe(1);
    expect(postPositions(336, 120)).toEqual([0, 112, 224, 336]);
    expect(postPositions(336, Infinity)).toEqual([0, 336]);
    for (const [len, sp] of [[336, 100], [480, 96], [500, 77]] as const) {
      const pos = postPositions(len, sp);
      for (let i = 1; i < pos.length; i++) expect(pos[i]! - pos[i - 1]!).toBeLessThanOrEqual(sp + 1e-9);
      expect(pos.length).toBe(bayCount(len, sp) + 1);
    }
  });
  it('the input: older designs have the long-wall spacing, none is corner posts only', () => {
    const pb = defaultWallInput().postBeam;
    delete pb.gableEnd;
    expect(gableEndOf(pb)).toEqual({ mode: 'same', spacing: 96, beam: 'same' });
    expect(gableEndSpacing(pb)).toBe(96);
    expect(gableEndSpacing({ postSpacing: 96, gableEnd: { mode: 'none', spacing: 96 } })).toBeNull();
    expect(gableEndSpacing({ postSpacing: 96, gableEnd: { mode: 'spacing', spacing: 120 } })).toBe(120);
    expect(gableEndText({ postSpacing: 96 })).toContain('same spacing');
    expect(gableEndText({ postSpacing: 96, gableEnd: { mode: 'none', spacing: 96 } })).toContain('corner posts only');
  });
});

describe('gable end beam sizing', () => {
  const ctxBase: EndBeamContext = { bay: 112, wallPlf: 24, windPsf: 0, tributaryFt: 0, trussSpacing: 24, totalLimit: 180, analysis: null, cases: [] };

  it('wood: hand check of the dead load bending moment and of the knee brace moment and axial force', () => {
    const walls = wallsOf('wood');
    const cands = endBeamCandidates(walls, false);
    const style = 'top';
    const b = beamCandidates(walls.postBeam.lumber, style, walls.postBeam.material).find((x) => x.id === cands[0]!.id.replace(/^/, ''))!;
    expect(b).toBeDefined();
    // D alone: w = beam weight + wall weight, M = w L^2 / 8, fb / (Fb CD CF) with CD 0.9.
    const w = b.weight + 24 / 12;
    const M = (w * 112 * 112) / 8;
    const expected = M / b.S / (b.Fb * 0.9 * b.sizeFactor(112 / 12));
    const items = cands[0]!.check(ctxBase);
    expect(items.find((i) => i.id === 'end-beam-bending')!.ratio).toBeCloseTo(expected, 9);
    // With a frame: adds beamMoment x F to the moment (the axial force is 0 here).
    const fa = { beamMoment: 3, beamAxial: 0, braceForce: 0 } as FrameAnalysis;
    const lat = cands[0]!.check({ ...ctxBase, analysis: fa, cases: [{ label: 'test', F: 1000, P: 1, Pline: 1 }] });
    const Ml = M + 3 * 1000;
    expect(lat.find((i) => i.id === 'end-beam-bending')!.ratio).toBeCloseTo(Math.max(expected, Ml / b.S / (b.Fb * 1.6 * b.sizeFactor(112 / 12))), 9);
  });

  it('steel: hand check of the dead load moment (M / Mc) and the axial force (H1)', () => {
    const walls = wallsOf('steel');
    const cands = endBeamCandidates(walls, true);
    const c = cands[0]!;
    const items = c.check(ctxBase);
    const w = c.weightPlf / 12 + 24 / 12;
    const Mg = (w * 112 * 112) / 8;
    // Recover Mc from the check: ratio = Mg / Mc.
    const Mc = Mg / items.find((i) => i.id === 'end-beam-bending')!.ratio;
    expect(Mc).toBeGreaterThan(0);
    const fa = { beamMoment: 0, beamAxial: 0.5, braceForce: 0 } as FrameAnalysis;
    const lat = c.check({ ...ctxBase, analysis: fa, cases: [{ label: 'test', F: 400, P: 1, Pline: 1 }] });
    // An axial force adds to the use: never less than the bending alone.
    expect(lat.find((i) => i.id === 'end-beam-bending')!.ratio).toBeGreaterThan(items.find((i) => i.id === 'end-beam-bending')!.ratio);
  });

  it('picks the lightest passing candidate, and a longer span needs a larger one', () => {
    const walls = wallsOf('wood');
    const cands = endBeamCandidates(walls, false);
    const short = selectEndBeam(cands, { ...ctxBase, bay: 84 }, null)!;
    const long = selectEndBeam(cands, { ...ctxBase, bay: 336, windPsf: 25, tributaryFt: 1.5 }, null)!;
    expect(short.ok).toBe(true);
    expect(long.beam.b * long.beam.d).toBeGreaterThanOrEqual(short.beam.b * short.beam.d);
    // Everything lighter than the choice failed.
    const idx = cands.findIndex((c) => c.id === short.beam.id);
    for (const c of cands.slice(0, idx)) expect(c.check({ ...ctxBase, bay: 84 }).every((i) => i.ratio <= 1 + 1e-9)).toBe(false);
  });
});

describe('designBuilding: gable end posts', () => {
  for (const kind of ['steel', 'wood'] as const) {
    describe(`${kind} post and beam, 28 ft x 40 ft, 115 mph C, SDS 1.0 / SD1 0.6`, () => {
      const def = design(wallsOf(kind)).b;
      const none = design(wallsOf(kind, { mode: 'none', spacing: 96 })).b;
      const ten = design(wallsOf(kind, { mode: 'spacing', spacing: 120 })).b;

      it('default: unchanged layout and loads: 18 posts, 3 posts between the corners at 7 ft, the same base shear and long wall frames', () => {
        expect(def.resolved.geometry.span).toBe(336);
        expect(def.lateral.baseReactions.points).toHaveLength(18);
        expect(gablePoints(def).map((p) => Math.round(p.x)).filter((_, i, a) => a.indexOf(_) === i).sort((a, b) => a - b)).toEqual([0, 84, 168, 252, 336]);
        expect(def.lateral.gableEnd!.mode).toBe('same');
        expect(def.lateral.gableEnd!.bays).toBe(4);
        expect(def.lateral.gableEnd!.intermediatePosts).toBe(3);
        // Base shear V unchanged; the long wall (left) brace force follows the frame post (4x4x1/4 now, it was 6x6x3/16 before the beam check used the gravity moment at the brace point).
        expect(def.lateral.forces.transverse.V).toBeCloseTo(kind === 'steel' ? 9023.279 : 21054.0, 0);
        expect(def.lateral.forces.transverse.rho).toBe(1);
        const left = def.lateral.frames.find((f) => f.line === 'left')!;
        expect(left.brace.force).toBeCloseTo(kind === 'steel' ? 2076.19 : 4452, 0);
        expect(def.lateral.framePost).toContain(kind === 'steel' ? 'HSS 4x4x3/16' : '8x8');
        expect(def.foundation.shapes).toHaveLength(18);
        expect(def.connectors.connectors.filter((c) => c.kind === (kind === 'steel' ? 'base-plate' : 'post-base'))).toHaveLength(18);
      });

      it('default: the gable wall and the end beam bear on the gable posts (a corner carried 1,199 lb of the long wall only before)', () => {
        const ge = def.lateral.gableEnd!;
        const perFt = ge.gable.weightLb * (12 / 336) + ge.beam!.weightPlf;
        const mid = interiorGable(def)[0]!;
        expect(-mid.loads.D!.fz).toBeCloseTo(perFt * 7, 1);
        const corner = gablePoints(def).find((p) => p.x === 0 && p.y === 0)!;
        expect(-corner.loads.D!.fz).toBeCloseTo(1198.6 + (perFt * 3.5), 0);
      });

      it('10 ft spacing: 2 posts between the corners, 3 bays of 9 ft 4 in', () => {
        expect(ten.lateral.baseReactions.points).toHaveLength(16);
        const xs = [...new Set(gablePoints(ten).map((p) => Math.round(p.x)))].sort((a, b) => a - b);
        expect(xs).toEqual([0, 112, 224, 336]);
        const ge = ten.lateral.gableEnd!;
        expect(ge.bays).toBe(3);
        expect(ge.intermediatePosts).toBe(2);
        expect(ge.bayWidth).toBeCloseTo(112, 9);
        expect(ge.beam!.span).toBeCloseTo(112, 9);
        expect(ge.text).toContain('3 bays of 9 ft 4 in');
        expect(ten.foundation.shapes).toHaveLength(16);
      });

      it('None: corner posts only, no end-wall post reactions, footings, connectors or 3D posts but the corners', () => {
        const pts = none.lateral.baseReactions.points;
        expect(pts).toHaveLength(12);
        expect(interiorGable(none)).toHaveLength(0);
        expect(gablePoints(none)).toHaveLength(4);
        expect(none.foundation.shapes).toHaveLength(12);
        const postIds = new Set(pts.map((p) => p.id));
        expect(new Set(none.connectors.connectors.map((c) => c.at).filter((id) => postIds.has(id))).size).toBe(12);
        const ge = none.lateral.gableEnd!;
        expect(ge.bays).toBe(1);
        expect(ge.intermediatePosts).toBe(0);
        expect(ge.posts).toBeNull();
        expect(ge.beam!.span).toBe(336);
        // One bay of perimeter framing on the gable side: rho 1.3 in SDC D.
        expect(none.lateral.forces.transverse.rho).toBe(1.3);
        const front = none.lateral.frames.find((f) => f.line === 'front')!;
        expect(front.analysis.bays).toBe(1);
        expect(front.brace.force).toBeGreaterThan(def.lateral.frames.find((f) => f.line === 'front')!.brace.force);
        // 3D: the corner posts and the designed end beam over the full width.
        const t = getTemplate('fink')!;
        const params = t.normalize({ ...defaultParams(t.paramSchema) });
        const walls = wallsOf(kind, { mode: 'none', spacing: 96 });
        const base = sceneInputFromDesign({ truss: t.build(params), params, walls, wallDesign: null });
        const m = buildSceneModel({ ...base, extras: none.extras });
        expect(m.counts.posts).toBe(12);
        const posts = m.items.find((i) => i.id === 'posts')!;
        expect(posts.instances.filter((i) => i.position[1] < 40 || i.position[1] > 440)).toHaveLength(4);
        const endBeam = m.items.find((i) => i.id === 'beams:end')!;
        expect(endBeam.size![2]).toBe(ge.beam!.d);
        expect(endBeam.size![1]).toBe(ge.beam!.b);
        expect(m.counts.connectorsSkipped).toBe(0);
      });

      it('the gable end beam is designed and reported, with its own section', () => {
        for (const b of [def, none, ten]) {
          const beam = b.lateral.gableEnd!.beam!;
          expect(beam.items.some((i) => i.id === 'end-beam-bending')).toBe(true);
          expect(beam.items.some((i) => i.id === 'end-beam-wind')).toBe(true); // wind is on
          expect(beam.items.some((i) => i.id === 'end-beam-shear')).toBe(true);
          expect(beam.ratio).toBeGreaterThan(0);
        }
        // A single 28 ft bay needs a deeper or heavier section than a 7 ft bay.
        const dBeam = def.lateral.gableEnd!.beam!;
        const nBeam = none.lateral.gableEnd!.beam!;
        expect(nBeam.weightPlf * 1).toBeGreaterThanOrEqual(dBeam.weightPlf * 0.99);
      });

      it('None fails clearly when it does, and says what to do; the choice is kept', () => {
        const ge = none.lateral.gableEnd!;
        expect(ge.mode).toBe('none');
        if (!none.lateral.frames.filter((f) => f.line === 'front')[0]!.ok) {
          expect(ge.ok).toBe(false);
          expect(ge.advice.join(' ')).toMatch(/Gable end wall posts/);
          expect(ge.advice.join(' ')).toMatch(/sheathe/);
          if (none.lateral.system?.permitted !== false) expect(none.lateral.summary).toMatch(/sheathe/);
        }
      });
    });
  }

  it('the wood gable end posts are checked independently and report the lightest section that passes the gable loads', () => {
    const ge = design(wallsOf('wood')).b.lateral.gableEnd!;
    expect(ge.posts!.minimum).toContain('4x4');
    expect(ge.posts!.items.every((i) => i.id.startsWith('gable-'))).toBe(true);
    expect(ge.posts!.loadLb).toBeGreaterThan(0);
  });

  it('a sheathed wall: the end beam and the gable posts are designed too, wind on the clad wall loads the posts', () => {
    const b = design(wallsOf('sheathed')).b;
    const ge = b.lateral.gableEnd!;
    expect(ge.beam).not.toBeNull();
    expect(ge.posts!.windPsf).toBeGreaterThan(0);
    expect(ge.posts!.items.some((i) => i.id === 'gable-post-wind')).toBe(true);
    const n = design(wallsOf('sheathed', { mode: 'none', spacing: 96 })).b;
    expect(n.lateral.baseReactions.points.filter((p) => p.kind === 'post')).toHaveLength(12);
  });

  it('stud walls have no gable end design', () => {
    const w = defaultWallInput();
    expect(design(w).b.lateral.gableEnd).toBeNull();
  });

  it('wind off: the end beam is still designed for its weight, with no wind item', () => {
    const b = design(wallsOf('wood'), null).b;
    const beam = b.lateral.gableEnd!.beam!;
    expect(beam.items.some((i) => i.id === 'end-beam-wind')).toBe(false);
    expect(b.extras.endBeam!.depth).toBe(beam.d);
  });
});

describe('saved design and report', () => {
  const designInput = (walls: WallInput): DesignInput => ({ templateId: 'fink', params: {}, loads: defaultLoadInputs(), heelFixity: 'pinned', heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS, connection: 'plate', bolt: { ...DEFAULT_BOLT_SPEC }, checks: {}, walls });

  it('an older design without the setting loads with the long-wall spacing; a chosen setting survives the round trip', () => {
    const old = JSON.parse(JSON.stringify(designInput(defaultWallInput())));
    delete old.walls.postBeam.gableEnd;
    const n = normalizeInput(old);
    expect(n.input.walls.postBeam.gableEnd).toEqual({ mode: 'same', spacing: 96, beam: 'same' });
    expect(n.notices).toEqual([]);
    expect(n.input.walls).toEqual(defaultWallInput());
    const none = normalizeInput(JSON.parse(JSON.stringify(designInput(wallsOf('wood', { mode: 'none', spacing: 96 })))));
    expect(none.input.walls.postBeam.gableEnd).toEqual({ mode: 'none', spacing: 96, beam: 'same' });
    const ten = normalizeInput(JSON.parse(JSON.stringify(designInput(wallsOf('wood', { mode: 'spacing', spacing: 120 })))));
    expect(ten.input.walls.postBeam.gableEnd).toEqual({ mode: 'spacing', spacing: 120, beam: 'same' });
  });

  it('a bad mode falls back with a notice, a spacing out of range is limited', () => {
    const raw = JSON.parse(JSON.stringify(designInput(defaultWallInput())));
    raw.walls.postBeam.gableEnd = { mode: 'banana', spacing: 5 };
    const n = normalizeInput(raw);
    expect(n.input.walls.postBeam.gableEnd!.mode).toBe('same');
    expect(n.notices.some((t) => t.includes('gableEnd.mode'))).toBe(true);
    const raw2 = JSON.parse(JSON.stringify(designInput(defaultWallInput())));
    raw2.walls.postBeam.gableEnd = { mode: 'spacing', spacing: 5000 };
    const n2 = normalizeInput(raw2);
    expect(n2.input.walls.postBeam.gableEnd).toEqual({ mode: 'spacing', spacing: 360, beam: 'same' });
    expect(n2.notices.some((t) => t.includes('gable end post spacing'))).toBe(true);
  });

  it('the report lists the setting, the gable end beam and the JSON carries the input', () => {
    const rin = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls: wallsOf('wood', { mode: 'none', spacing: 96 }), lateral: windAndSeismic(), foundation: { ...DEFAULT_FOUNDATION_INPUT }, generatedAt: new Date('2026-03-05T12:00:00') };
    const r = buildReport(rin);
    if (!r.ok) throw new Error(r.error);
    const text = JSON.stringify(r.report.sections);
    expect(text).toContain('Gable end wall posts');
    expect(text).toContain('none (corner posts only)');
    expect(text).toContain('Gable end beam');
    const obj = reportToObject(r.report, rin) as { input: { walls: { postBeam: { gableEnd: { mode: string } } } }; building: { lateral: { gableEnd: { beam: { label: string }; bays: number } } } };
    expect(obj.input.walls.postBeam.gableEnd.mode).toBe('none');
    expect(obj.building.lateral.gableEnd.bays).toBe(1);
    expect(obj.building.lateral.gableEnd.beam.label.length).toBeGreaterThan(0);
  });
});
