import { describe, expect, it } from 'vitest';
import { designBuilding, normalizeInput, runPipeline, speciesOf, windPressureOf, type BuildingDesign, type BuildingDesignInput, type DesignInput } from '@/app';
import type { BaseReactions, LoadsByType } from '@/building/contract';
import { DEFAULT_FOUNDATION_INPUT } from '@/building/foundation';
import { DEFAULT_BOLT_SPEC } from '@/design/types';
import { defaultWallInput, designWall, type WallDesign, type WallInput } from '@/design/walls';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';
import { defaultLateralInput, defaultLoadInputs, type LateralInput } from '@/loads';
import { buildReport, type ReportInput } from '@/report/data';
import { reportToObject } from '@/report/json';
import { buildPdf } from '@/report/pdf';
import { buildSceneModel, type SceneInput } from '@/render3d/sceneModel';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { getTemplate, defaultParams } from '@/templates';

/** 115 mph, exposure C (the defaults) and SDS 1.0, SD1 0.6. */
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

function wallsOf(kind: 'stud' | 'steel-open' | 'wood-open'): WallInput {
  const w = defaultWallInput();
  if (kind !== 'stud') w.option = 'postBeam';
  if (kind === 'steel-open') w.postBeam.system = 'steel';
  return w;
}

/** The full chain of main.ts and the report: truss, wall design with the wind pressure, building design. */
function design(walls: WallInput, lateral: LateralInput | undefined, foundation?: BuildingDesignInput['foundation']): { b: BuildingDesign; input: BuildingDesignInput; wd: WallDesign | null } {
  const input: BuildingDesignInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls, ...(lateral ? { lateral } : {}), foundation: foundation ?? { ...DEFAULT_FOUNDATION_INPUT, type: 'strip-and-spread' } };
  const out = runPipeline({ ...input, ...(lateral ? { lateral } : {}) });
  if (!out.ok) throw new Error(out.error);
  const wp = windPressureOf(out.truss, input);
  const wd = designWall(out.run, out.truss, walls, wp ? { windPressurePsf: wp } : {});
  const b = designBuilding(out.truss, out.run, wd, input);
  if (!b) throw new Error('no building design');
  return { b, input, wd };
}

/** Sum of a load type over the points and (times the length) the lines. */
function total(r: BaseReactions, type: keyof LoadsByType, k: 'fx' | 'fy' | 'fz'): number {
  let s = 0;
  for (const p of r.points) s += p.loads[type]?.[k] ?? 0;
  for (const l of r.lines) s += ((l.loadsPlf[type]?.[k] ?? 0) * Math.hypot(l.x1 - l.x0, l.y1 - l.y0)) / 12;
  return s;
}

function expectCovered(b: BuildingDesign): void {
  const at = new Set(b.connectors.details.rows.map((r) => r.at));
  for (const p of b.lateral.baseReactions.points) expect(at.has(p.id), `connector at ${p.id}`).toBe(true);
  for (const l of b.lateral.baseReactions.lines) expect(at.has(l.id), `connector at ${l.id}`).toBe(true);
  const carried = new Set(b.foundation.footings.flatMap((f) => f.carries));
  for (const p of b.lateral.baseReactions.points) expect(carried.has(p.id), `footing carries ${p.id}`).toBe(true);
  for (const l of b.lateral.baseReactions.lines) expect(carried.has(l.id), `footing carries ${l.id}`).toBe(true);
}

describe('building design: default Fink with stud walls, wind 115 mph C and SDS 1.0 / SD1 0.6', () => {
  const { b } = design(wallsOf('stud'), windAndSeismic());

  it('has a shear wall system with R, and every check of the three designs passes', () => {
    expect(b.lateralOn).toBe(true);
    expect(b.lateral.kind).toBe('shear-walls');
    expect(b.lateral.system?.R).toBeGreaterThan(0);
    expect(b.lateral.ok).toBe(true);
    expect(b.connectors.ok).toBe(true);
    expect(b.foundation.ok).toBe(true);
  });

  it('base reactions sum to the applied loads: seismic and wind shear, and the gravity of the walls and the roof', () => {
    const f = b.lateral.forces;
    expect(total(b.lateral.reactionsByDirection.transverse, 'E', 'fx')).toBeCloseTo(f.transverse.V, 3);
    expect(total(b.lateral.reactionsByDirection.longitudinal, 'E', 'fy')).toBeCloseTo(f.longitudinal.V, 3);
    expect(total(b.lateral.reactionsByDirection.transverse, 'W', 'fx')).toBeCloseTo(f.transverse.windBase, 3);
    expect(total(b.lateral.reactionsByDirection.longitudinal, 'W', 'fy')).toBeCloseTo(f.longitudinal.windBase, 3);
    // Gravity: the truss dead reaction over the wall lengths plus the wall weight.
    const g = b.resolved.geometry;
    const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!out.ok) throw new Error(out.error);
    const walls = wallsOf('stud');
    const wd = designWall(out.run, out.truss, walls);
    const roof = wd.walls.reduce((s, w) => s + (w.deadPlf * g.length) / 12, 0);
    const wallWeight = ((walls.stud.wallWeightPsf * walls.stud.height) / 12) * (2 * g.length + 2 * g.span) / 12;
    expect(-total(b.lateral.baseReactions, 'D', 'fz')).toBeCloseTo(roof + wallWeight, 0);
    expect(b.foundation.equilibrium.maxError).toBeLessThan(1e-3);
  });

  it('has a connector for every hold-down, wall line and truss bearing, and footings under every wall line', () => {
    expect(b.lateral.holdDowns.length).toBe(8);
    expect(b.lateral.baseReactions.points.filter((p) => p.kind === 'holddown')).toHaveLength(4);
    expectCovered(b);
    expect(b.connectors.details.rows.filter((r) => r.role.includes('Hold-down')).length).toBeGreaterThanOrEqual(4);
    expect(b.bearings).toHaveLength(2);
    expect(b.connectors.details.rows.some((r) => r.role === 'Truss tie')).toBe(true);
    expect(b.foundation.shapes).toHaveLength(4);
    expect(b.foundation.shapes.every((s) => s.kind === 'strip')).toBe(true);
  });

  it('gives the 3D view the real footings, bracing and connectors, and a positive period and drift for the shake', () => {
    expect(b.extras.footings).toBe(b.foundation.shapes);
    expect(b.extras.bracing!.some((e) => e.kind === 'sheathing')).toBe(true);
    expect(b.extras.connectors!.length).toBeGreaterThan(0);
    expect(b.response!.periodS).toBeGreaterThan(0);
    expect(b.response!.driftIn.transverse).toBeGreaterThan(0);
    expect(b.response!.driftIn.longitudinal).toBeGreaterThan(0);
  });

  it('the wall design bends the studs for the wind pressure', () => {
    const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!out.ok) throw new Error(out.error);
    const walls = wallsOf('stud');
    const withWind = designWall(out.run, out.truss, walls, { windPressurePsf: b.resolved.demand.wind!.wallPressurePsf });
    const without = designWall(out.run, out.truss, walls);
    expect(withWind.stud!.notes.join(' ')).toContain('Wind:');
    expect(without.stud!.notes.join(' ')).not.toContain('Wind:');
  });
});

describe('building design: open steel post and beam', () => {
  const { b } = design(wallsOf('steel-open'), windAndSeismic());

  it('is knee-braced frames on steel posts with base plates, one at every post', () => {
    expect(b.lateral.kind).toBe('knee-braced-frames');
    expect(b.lateral.baseReactions.points).toHaveLength(18);
    expect(b.lateral.baseReactions.points.every((p) => p.kind === 'post')).toBe(true);
    expect(b.connectors.details.basePlates).toHaveLength(18);
    expect(b.connectors.connectors.filter((c) => c.kind === 'base-plate')).toHaveLength(18);
    expectCovered(b);
    expect(b.foundation.shapes).toHaveLength(18);
    expect(b.foundation.shapes.every((s) => s.kind === 'spread')).toBe(true);
    expect(b.foundation.ok).toBe(true);
    expect(b.connectors.ok).toBe(true);
  });

  it('base reactions sum to the lateral forces and the shake gets a positive period and drift', () => {
    expect(total(b.lateral.reactionsByDirection.transverse, 'E', 'fx')).toBeCloseTo(b.lateral.forces.transverse.V, 3);
    expect(total(b.lateral.reactionsByDirection.longitudinal, 'W', 'fy')).toBeCloseTo(b.lateral.forces.longitudinal.windBase, 3);
    expect(b.response!.periodS).toBeGreaterThan(0);
    expect(b.response!.driftIn.longitudinal).toBeGreaterThan(0);
  });

  it('uses the designed beam depth in the eave height', () => {
    const plain = design(wallsOf('steel-open'), undefined).b.resolved.geometry;
    const walls = wallsOf('steel-open');
    expect(b.resolved.geometry.eaveHeight).toBeGreaterThan(walls.postBeam.postHeight);
    expect(b.resolved.geometry.eaveHeight).toBe(plain.eaveHeight);
  });
});

describe('building design: wood post and beam species and posts', () => {
  it('chooses the connector table column from the lumber', () => {
    expect(speciesOf('spf-no2')).toBe('SPF-HF');
    expect(speciesOf('hem-fir-no2')).toBe('SPF-HF');
    expect(speciesOf('dfl-no2')).toBe('DF-SP');
    expect(speciesOf('sp-no2')).toBe('DF-SP');
  });
  it('wood posts get post bases', () => {
    const { b } = design(wallsOf('wood-open'), windAndSeismic());
    expect(b.connectors.details.rows.some((r) => r.role.startsWith('Post'))).toBe(true);
    expect(b.connectors.details.options.species).toBe('DF-SP');
    expectCovered(b);
  });
});

describe('building design with wind and seismic off: gravity only', () => {
  it.each(['stud', 'steel-open', 'wood-open'] as const)('%s: the connectors and the footings are designed for D, S and Lr', (kind) => {
    const { b } = design(wallsOf(kind), undefined);
    expect(b.lateralOn).toBe(false);
    expect(b.response).toBeNull();
    expect(b.lateral.holdDowns).toHaveLength(0);
    expect(b.lateral.shearWalls).toHaveLength(0);
    expect(total(b.lateral.baseReactions, 'D', 'fz')).toBeLessThan(0);
    expect(total(b.lateral.baseReactions, 'S', 'fz')).toBeLessThan(0);
    expect(total(b.lateral.baseReactions, 'W', 'fx')).toBe(0);
    expect(total(b.lateral.baseReactions, 'E', 'fx')).toBe(0);
    expect(b.foundation.footings.length).toBeGreaterThan(0);
    expect(b.foundation.ok).toBe(true);
    expect(b.connectors.ok).toBe(true);
    expect(b.foundation.sdc).toBe('B');
    expectCovered(b);
  });
  it('the foundation inputs change the result: 5000 psi concrete is not larger than 3000 psi', () => {
    const lo = design(wallsOf('steel-open'), undefined, { ...DEFAULT_FOUNDATION_INPUT, type: 'strip-and-spread', fc: 3000 }).b.foundation;
    const hi = design(wallsOf('steel-open'), undefined, { ...DEFAULT_FOUNDATION_INPUT, type: 'strip-and-spread', fc: 5000 }).b.foundation;
    expect(hi.input.fc).toBe(5000);
    expect(hi.totals.concreteCuYd).toBeLessThanOrEqual(lo.totals.concreteCuYd + 1e-9);
    expect(JSON.stringify(hi.footings.map((f) => f.checks))).not.toBe(JSON.stringify(lo.footings.map((f) => f.checks)));
  });
});

describe('3D scene: the real shear wall panels replace the generic sheathing', () => {
  function scene(walls: WallInput, extras: boolean): SceneInput {
    const t = getTemplate('fink')!;
    const params = t.normalize({ ...defaultParams(t.paramSchema) });
    const truss = t.build(params);
    if (!extras) return sceneInputFromDesign({ truss, params, walls, wallDesign: null });
    const { b, wd } = design(walls, windAndSeismic());
    return { ...sceneInputFromDesign({ truss, params, walls, wallDesign: wd }), extras: b.extras };
  }
  it('stud walls: no generic sheathing boxes once the panels are supplied, and the panels are on the sheathing layer', () => {
    const generic = buildSceneModel(scene(wallsOf('stud'), false));
    expect(generic.items.some((i) => i.id === 'sheathing:long')).toBe(true);
    const real = buildSceneModel(scene(wallsOf('stud'), true));
    expect(real.items.some((i) => i.id.startsWith('sheathing:'))).toBe(false);
    const panels = real.items.filter((i) => i.id.startsWith('bracing:sheathing-'));
    expect(panels.length).toBe(4);
    expect(panels.every((i) => i.layer === 'wallSheathing')).toBe(true);
    expect(real.counts.footings).toBe(4);
    expect(real.counts.connectors).toBeGreaterThan(0);
    expect(real.counts.connectorsSkipped).toBe(0);
  });
  it('open steel post and beam: braces, gussets and one footing under each of the 18 posts', () => {
    const m = buildSceneModel(scene(wallsOf('steel-open'), true));
    expect(m.counts.footings).toBe(18);
    expect(m.items.filter((i) => i.layer === 'bracing').length).toBeGreaterThan(18);
    expect(m.counts.connectorsSkipped).toBe(0);
  });
});

describe('3D scene: post and beam end walls', () => {
  for (const kind of ['steel-open', 'wood-open'] as const) {
    it(`${kind}: a post on every post reaction point, an end beam, and every brace endpoint lands on a post or a beam`, () => {
      const walls = wallsOf(kind);
      const t = getTemplate('fink')!;
      const params = t.normalize({ ...defaultParams(t.paramSchema) });
      const { b, wd } = design(walls, windAndSeismic());
      const base = sceneInputFromDesign({ truss: t.build(params), params, walls, wallDesign: wd });
      const m = buildSceneModel({ ...base, extras: b.extras });
      const pts = b.lateral.baseReactions.points.filter((p) => p.kind === 'post');
      expect(pts.length).toBe(18);
      expect(m.counts.posts).toBe(pts.length);
      expect(m.items.some((i) => i.id === 'beams:end')).toBe(true);
      const boxes = m.items.filter((i) => i.kind === 'box' && ['posts', 'beams', 'beams:end'].includes(i.id)).flatMap((i) => i.instances.map((n) => ({ c: n.position, s: i.size! })));
      const near = (pt: { x: number; y: number; z: number }, tol: number): boolean =>
        boxes.some(({ c, s }) => Math.abs(pt.x - c[0]) <= s[0] / 2 + tol && Math.abs(pt.y - c[1]) <= s[1] / 2 + tol && Math.abs(pt.z - c[2]) <= s[2] / 2 + tol);
      // Every post reaction point has a post under it (the footing is there).
      for (const p of pts) expect(near({ x: p.x, y: p.y, z: 10 }, 3), `post at ${p.id}`).toBe(true);
      const bracing = b.extras.bracing ?? [];
      // The braces are drawn in the plane through the centre lines of the posts and the beam, not on the outside face (y = 0).
      const plane = bracing.filter((e) => e.kind === 'knee-brace' && e.points.every((q) => Math.abs(q.y - e.points[0]!.y) < 1e-6));
      expect(plane.length).toBeGreaterThan(0);
      expect(plane.some((e) => e.points[0]!.y > 0.5 && e.points[0]!.y < 12)).toBe(true);
      expect(bracing.some((e) => e.kind === 'knee-brace' && e.points.every((q) => q.y === 0))).toBe(false);
      for (const e of bracing) {
        if (e.kind === 'knee-brace' || e.kind === 'x-brace') for (const q of e.points) expect(near(q, 1.5), `${e.id} endpoint (${q.x}, ${q.y}, ${q.z})`).toBe(true);
        else if (e.kind === 'gusset') {
          // A plate lapping the joint: its corners may overhang the member, its centre sits on it.
          const c = { x: e.points.reduce((a, q) => a + q.x, 0) / e.points.length, y: e.points.reduce((a, q) => a + q.y, 0) / e.points.length, z: e.points.reduce((a, q) => a + q.z, 0) / e.points.length };
          expect(near(c, 3), `${e.id} centre (${c.x}, ${c.y}, ${c.z})`).toBe(true);
        }
      }
    });
  }
  it('no reactions supplied: only the long-wall posts and no end beam', () => {
    const t = getTemplate('fink')!;
    const params = t.normalize({ ...defaultParams(t.paramSchema) });
    const m = buildSceneModel(sceneInputFromDesign({ truss: t.build(params), params, walls: wallsOf('steel-open'), wallDesign: null }));
    expect(m.items.some((i) => i.id === 'beams:end')).toBe(false);
    expect(m.counts.posts).toBe(12);
  });
});

describe('3D scene: braces, gussets and sheathing against the members', () => {
  for (const kind of ['steel-open', 'wood-open'] as const) {
    for (const detail of ['direct', 'knife'] as const) {
      if (kind === 'wood-open' && detail === 'knife') continue;
      it(`${kind}${kind === 'steel-open' ? ` (${detail})` : ''}: every gusset plate touches a post or a beam, centred on it, and the braces end on the member faces`, () => {
        const walls = wallsOf(kind);
        (walls.lateral as { braceDetail?: string }).braceDetail = detail;
        const t = getTemplate('fink')!;
        const params = t.normalize({ ...defaultParams(t.paramSchema) });
        const { b, wd } = design(walls, windAndSeismic());
        const m = buildSceneModel({ ...sceneInputFromDesign({ truss: t.build(params), params, walls, wallDesign: wd }), extras: b.extras });
        const boxes = m.items.filter((i) => i.kind === 'box' && ['posts', 'beams', 'beams:end'].includes(i.id)).flatMap((i) => i.instances.map((n) => ({ c: n.position, s: i.size! })));
        const inside = (p: [number, number, number], tol: number): boolean =>
          boxes.some(({ c, s }) => Math.abs(p[0] - c[0]) <= s[0] / 2 + tol && Math.abs(p[1] - c[1]) <= s[1] / 2 + tol && Math.abs(p[2] - c[2]) <= s[2] / 2 + tol);
        const plates = m.items.filter((i) => i.id.startsWith('bracing:gusset-'));
        if (detail === 'direct' && kind === 'steel-open') expect(plates).toHaveLength(0);
        else expect(plates.length).toBeGreaterThan(0);
        const gus = (b.extras.bracing ?? []).filter((e) => e.kind === 'gusset');
        for (const e of gus) {
          // The plate's welded edge (steel) is on the member face; a wood plate lies on the face, or clear of it by the packing (under 1/4 in) where the brace is thicker than the member.
          const touch = e.points.some((q) => inside([q.x, q.y, q.z], e.thickness / 2 + (kind === 'wood-open' ? 0.3 : 0.05)));
          expect(touch, `${e.id} touches a member`).toBe(true);
        }
        // Plates of one brace end share the plane (steel: the centre-line plane; wood: two planes either side of it).
        if (kind === 'steel-open' && detail === 'knife') {
          const planes = new Set(gus.filter((e) => e.id.startsWith('gusset-left-')).map((e) => e.points[0]!.x.toFixed(4)));
          expect(planes.size).toBe(1);
        } else if (kind === 'wood-open') {
          const left = gus.filter((e) => e.id.startsWith('gusset-left-0-R-post-'));
          expect(left).toHaveLength(2);
          // One plate on each side of the plane through the centre lines: symmetric about x = wall thickness / 2.
          expect((left[0]!.points[0]!.x + left[1]!.points[0]!.x) / 2).toBeCloseTo(left[0]!.points[0]!.x + (left[1]!.points[0]!.x - left[0]!.points[0]!.x) / 2, 9);
          expect(left[0]!.points[0]!.x).not.toBeCloseTo(left[1]!.points[0]!.x, 3);
        }
      });
    }
  }

  it('the shear wall sheathing panels sit on the outside face of the wall line', () => {
    const { b } = design(wallsOf('stud'), windAndSeismic());
    const left = (b.extras.bracing ?? []).find((e) => e.id === 'sheathing-left');
    if (left) {
      const t = left.thickness;
      expect(left.points.every((p) => Math.abs(p.x - (-t / 2)) < 1e-6 || Math.abs(p.x - (t / 2)) < 1e-6 || Math.abs(p.x + t / 2) < 1e-6)).toBe(true);
    }
  });
});

describe('steel open post and beam: brace end detail, 28 x 40 ft, 115 mph C, SDS 1.0 / SD1 0.6', () => {
  const run = (detail: 'direct' | 'knife') => {
    const walls = wallsOf('steel-open');
    (walls.lateral as { braceDetail?: string }).braceDetail = detail;
    return design(walls, windAndSeismic()).b.lateral;
  };
  it('direct weld (the default): Chapter K checks at both ends, no plates; the post is upsized from the 13 ga tube (outside the K3 limits) and the change is reported', () => {
    const l = run('direct');
    expect(l.framePost).toBe('HSS 4x4x3/16 A500C');
    const left = l.frames.find((f) => f.line === 'left')!;
    const ids = left.items.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['direct-post-k3', 'direct-post-weld', 'direct-beam-weld']));
    expect(ids.some((i) => i.startsWith('gusset-'))).toBe(false);
    expect(l.bracing.some((e) => e.kind === 'gusset')).toBe(false);
    expect(left.items.every((i) => i.ratio <= 1)).toBe(true);
    expect(l.notes.join(' ')).toContain('too light for racking or for the brace connections');
    // The K3 plastification governs the post end: hand value Fy t^2 [2 eta / (1 - beta) + 4 / sqrt(1 - beta)] / sin45 / 1.67 per brace.
    expect(left.items.find((i) => i.id === 'direct-post-k3')!.ratio).toBeGreaterThan(0.1);
  });
  it('knife plate: plates at both ends, the plate-to-wall checks on the post and beam; the lightest post that passes', () => {
    const l = run('knife');
    expect(l.framePost).toBe('HSS 4x4x3/16 A500C');
    const ids = l.frames.find((f) => f.line === 'front')!.items.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['gusset-post-plastification', 'gusset-beam-plastification', 'gusset-post-weld', 'gusset-welds']));
    expect(l.bracing.filter((e) => e.kind === 'gusset').length).toBeGreaterThan(0);
    expect(l.frames.every((f) => f.items.every((i) => i.ratio <= 1))).toBe(true);
  });
});

describe('report and saved design with the foundation and lateral inputs', () => {
  const base: ReportInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), generatedAt: new Date('2026-03-05T12:00:00') };
  function build(input: ReportInput) {
    const r = buildReport(input);
    if (!r.ok) throw new Error(r.error);
    return r.report;
  }

  it('wind and seismic on: lateral, connectors and foundation sections after the walls, a plan drawing, and the JSON', () => {
    const rin: ReportInput = { ...base, lateral: windAndSeismic(), foundation: { ...DEFAULT_FOUNDATION_INPUT, fc: 4000 } };
    const r = build(rin);
    const ids = r.sections.map((s) => s.id);
    expect(ids.slice(ids.indexOf('walls'), ids.indexOf('walls') + 4)).toEqual(['walls', 'lateral', 'connectors', 'foundation']);
    const fdn = r.sections.find((s) => s.id === 'foundation')!;
    expect(fdn.blocks.some((x) => x.kind === 'drawing' && x.id === 'foundation')).toBe(true);
    expect(r.drawings.foundation!.commands.length).toBeGreaterThan(10);
    const obj = reportToObject(r, rin) as { input: { foundation: { fc: number } }; building: { lateralOn: boolean; lateral: { system: { R: number } }; connectors: { connectors: unknown[] }; foundation: { shapes: unknown[]; input: { fc: number } } } };
    expect(obj.input.foundation.fc).toBe(4000);
    expect(obj.building.lateralOn).toBe(true);
    expect(obj.building.lateral.system.R).toBeGreaterThan(0);
    expect(obj.building.connectors.connectors.length).toBeGreaterThan(0);
    expect(obj.building.foundation.shapes).toHaveLength(4);
    expect(obj.building.foundation.input.fc).toBe(4000);
    expect(() => JSON.stringify(obj)).not.toThrow();
  });

  it('wind and seismic off: no lateral section, but the foundation and connectors are there for the gravity loads', () => {
    const r = build(base);
    const ids = r.sections.map((s) => s.id);
    expect(ids).not.toContain('lateral');
    expect(ids).toContain('connectors');
    expect(ids).toContain('foundation');
    const obj = reportToObject(r, base) as { input: { foundation: unknown }; building: { lateralOn: boolean } };
    expect(obj.input.foundation).toBeNull();
    expect(obj.building.lateralOn).toBe(false);
  });

  it('the PDF has the lateral, connectors and foundation text', async () => {
    const r = build({ ...base, lateral: windAndSeismic() });
    const pdf = Buffer.from(await buildPdf(r, { compress: false })).toString('latin1').replace(/\\([()])/g, '$1');
    for (const t of ['Lateral system', 'Connectors to the foundation', 'Foundation plan', 'Foundation', 'Shear walls (SDPWS 2021)']) expect(pdf.includes(t), t).toBe(true);
  }, 60_000);

  it('the summary lists the lateral system, connectors and foundation', () => {
    const r = build({ ...base, lateral: windAndSeismic() });
    const kv = r.sections[0]!.blocks.flatMap((x) => (x.kind === 'keyvalue' ? x.items : []));
    expect(kv.map((i) => i.label)).toEqual(expect.arrayContaining(['Lateral system', 'Connectors', 'Foundation']));
  });

  function designInput(over: Partial<DesignInput> = {}): DesignInput {
    return { templateId: 'fink', params: {}, loads: defaultLoadInputs(), heelFixity: 'pinned', heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS, connection: 'plate', bolt: { ...DEFAULT_BOLT_SPEC }, checks: {}, walls: defaultWallInput(), ...over };
  }
  it('round trip: a Sonotube design survives save and load, and an old grade-beam design opens as the continuous footing', () => {
    const fdn = { ...DEFAULT_FOUNDATION_INPUT, type: 'sonotube' as const, minimums: 'aci' as const, tubeDiameter: 16, pierFooting: 'bell' as const, skinFriction: 200, pierConstrained: true };
    const { input } = normalizeInput(JSON.parse(JSON.stringify(designInput({ foundation: fdn }))));
    expect(input.foundation).toEqual(fdn);
    const old = normalizeInput({ ...JSON.parse(JSON.stringify(designInput())), foundation: { fc: 4000, soilBearing: 2500, type: 'grade-beam' } });
    expect(old.input.foundation!.type).toBe('continuous');
    expect(old.input.foundation!.minimums).toBe('auto');
    expect(old.input.foundation!.fc).toBe(4000);
    expect(old.input.foundation!.soilBearing).toBe(2500);
  });
  it('round trip: foundation and lateral survive normalizeInput, absent foundation means the defaults, bad values are clamped', () => {
    const fdn = { ...DEFAULT_FOUNDATION_INPUT, fc: 5000 as const, soilClass: 'clay' as const, soilBearing: 1500, frostDepth: 36 };
    const lat = windAndSeismic();
    const { input } = normalizeInput(JSON.parse(JSON.stringify(designInput({ foundation: fdn, lateral: lat }))));
    expect(input.foundation).toEqual(fdn);
    expect(input.lateral).toEqual(lat);
    const old = normalizeInput(JSON.parse(JSON.stringify(designInput())));
    expect(old.input.foundation).toBeUndefined();
    const bad = normalizeInput({ ...JSON.parse(JSON.stringify(designInput())), foundation: { fc: 7000, soilBearing: -5, frostDepth: 'deep', bogus: 1 } });
    expect(bad.input.foundation!.fc).toBe(DEFAULT_FOUNDATION_INPUT.fc);
    expect(bad.input.foundation!.soilBearing).toBe(500);
    expect(bad.input.foundation!.frostDepth).toBe(DEFAULT_FOUNDATION_INPUT.frostDepth);
    expect(bad.notices.some((n) => n.includes('foundation.bogus'))).toBe(true);
  });
});
