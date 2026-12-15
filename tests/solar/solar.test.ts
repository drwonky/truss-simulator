import { describe, expect, it } from 'vitest';
import type { LoadInput } from '@/analysis/types';
import { designBuilding, normalizeInput, resolveLateral, runPipeline, type PipelineInput } from '@/app';
import { checkMembers } from '@/design';
import { defaultWallInput } from '@/design/walls';
import { designWall, wallLoads } from '@/design/walls';
import { defaultLateralInput } from '@/loads';
import { buildReport } from '@/report/data';
import { buildSceneModel, roofCoveringTop } from '@/render3d/sceneModel';
import { SOLAR_STANDOFF } from '@/render3d/solar';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { DEFAULT_SOLAR_INPUT, normalizeSolar, resolveSolar, roofPlanAreaFt2, roofPlanes, solarLayout, solarPreset, type SolarInput } from '@/solar';
import { defaultParams, getTemplate } from '@/templates';
import { riseToAngle } from '@/units';

/** The user's case: 20 ft span, 32 ft long, dual pitch 8.5/12 over 4/12, 30 psf snow, trusses 24 in on center. */
const params = { span: 240, upperPitch: riseToAngle(8.5), lowerPitch: riseToAngle(4), spacing: 24 };
const walls = { ...defaultWallInput(), wallLength: 384 };
const loads: LoadInput[] = [
  { id: 'tcdl', type: 'tcdl', psf: 10 },
  { id: 'bcdl', type: 'bcdl', psf: 10 },
  { id: 'snow', type: 'snow', psf: 30 },
  { id: 'roofLive', type: 'roofLive', psf: 20 },
];
const truss = getTemplate('dual-pitch')!.build(params);
const planes = roofPlanes(truss);
const solar = (patch: Partial<SolarInput>): SolarInput => ({ ...DEFAULT_SOLAR_INPUT, enabled: true, ...patch });
const layoutOf = (patch: Partial<SolarInput>) => solarLayout(planes, solar(patch), 384, 24, roofPlanAreaFt2(truss, 384))!;

describe('roof planes', () => {
  it('a dual-pitch truss has a lower and an upper plane on each side, from the actual top chord', () => {
    expect(planes.map((p) => p.id)).toEqual(['left:0', 'left:1', 'right:1', 'right:0']);
    const [ll, lu, ru, rl] = planes;
    expect(ll!.pitch).toBeCloseTo(4, 6);
    expect(lu!.pitch).toBeCloseTo(8.5, 6);
    expect(ru!.pitch).toBeCloseTo(8.5, 6);
    expect(rl!.pitch).toBeCloseTo(4, 6);
    // Slope length = run * sqrt(1 + (pitch / 12)^2); the upper plane runs from the break (x = 42.8 in) to the peak (x = 120 in).
    expect(lu!.length).toBeCloseTo((120 - lu!.a.x) * Math.sqrt(1 + (8.5 / 12) ** 2), 6);
    expect(lu!.length).toBeCloseTo(94.605, 2);
    expect(ll!.length).toBeCloseTo((ll!.b.x - ll!.a.x) * Math.sqrt(1 + (4 / 12) ** 2), 6);
    expect(ll!.length).toBeCloseTo(70.413, 2);
    expect(ll!.eaveEnd && !ll!.ridgeEnd).toBe(true);
    expect(!lu!.eaveEnd && lu!.ridgeEnd).toBe(true);
  });

  it('merges chord pieces of the same slope (Fink: one plane per side) and lists only planes that exist', () => {
    const fink = roofPlanes(getTemplate('fink')!.build({}));
    expect(fink.map((p) => p.id)).toEqual(['left:0', 'right:0']);
    expect(fink[0]!.eaveEnd && fink[0]!.ridgeEnd).toBe(true);
    expect(roofPlanes(getTemplate('mono')!.build({})).map((p) => p.id)).toEqual(['left:0']);
    expect(roofPlanes(getTemplate('gambrel')!.build({})).map((p) => `${p.id} ${p.label}`)).toEqual(['left:0 Lower 21/12, 9.9 ft', 'left:1 Upper 7/12, 10.4 ft', 'right:1 Upper 7/12, 10.4 ft', 'right:0 Lower 21/12, 9.9 ft']);
  });
});

describe('solar layout: centred on the plane', () => {
  it('landscape 72-cell on the upper plane, hand computed: 1 row of 4 between the setbacks', () => {
    // Upper plane 94.605 in; setbacks: ridge 18 in, pitch break 6 in -> room 70.605 in up the slope. Landscape: 39 in up the slope.
    // 1 row (2 rows need 39 + 1 + 39 = 79 in); along the building 384 - 2 * 18 = 348 in of room: 4 columns of 77 in with 1 in gaps = 311 in.
    const l = layoutOf({ side: 'left', segment: 1, orientation: 'landscape', count: 4 });
    expect(l.availAlong).toBeCloseTo(94.605 - 18 - 6, 2);
    expect(l.availAcross).toBe(348);
    expect([l.rows, l.columns]).toEqual([1, 4]);
    expect(l.extentAlong).toBe(39);
    expect(l.extentAcross).toBe(4 * 77 + 3);
    // Centred up the slope between the setbacks: 6 + (70.605 - 39) / 2 = 21.80 in from the break; and along the building: (384 - 311) / 2 = 36.5 in.
    expect(l.s0).toBeCloseTo(6 + (94.605 - 24 - 39) / 2, 2);
    expect(l.s1 - l.s0).toBe(39);
    expect(l.y0).toBe(36.5);
    expect(l.y1).toBe(347.5);
    expect(l.panels.map((p) => p.y)).toEqual([36.5 + 38.5, 36.5 + 38.5 + 78, 36.5 + 38.5 + 156, 36.5 + 38.5 + 234]);
    expect(l.panels.every((p) => Math.abs(p.s - (l.s0 + 19.5)) < 1e-9)).toBe(true);
    expect(l.fits).toBe(true);
    expect(l.warnings).toEqual([]);
    expect(l.maxFit).toBe(4);
  });

  it('10 panels of 72-cell, portrait and landscape, on the lower and the upper plane: centred even when they do not fit', () => {
    for (const segment of [0, 1]) {
      for (const orientation of ['portrait', 'landscape'] as const) {
        const l = layoutOf({ side: 'left', segment, orientation, count: 10 });
        const plane = planes.find((p) => p.id === `left:${segment}`)!;
        const low = segment === 0 ? 18 : 6; // the eave setback of the lower plane, the break clearance of the upper plane
        const high = segment === 0 ? 6 : 18;
        expect(l.plane.id).toBe(plane.id);
        expect(l.availAlong).toBeCloseTo(plane.length - low - high, 6);
        expect(l.count).toBe(10);
        expect(l.panels).toHaveLength(10);
        // The array is centred up the slope between the setbacks and along the building.
        expect((l.s0 + l.s1) / 2).toBeCloseTo(low + (plane.length - low - high) / 2, 6);
        expect((l.y0 + l.y1) / 2).toBeCloseTo(192, 6);
        const ys = l.panels.map((p) => p.y);
        expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(192, 6);
        // 10 panels do not fit a 20 x 32 ft building with 18 in setbacks: a warning with the most that fit.
        expect(l.fits).toBe(false);
        expect(l.warnings[0]).toMatch(/do not fit/);
        expect(l.warnings[0]).toContain(`At most ${l.maxFit} fit`);
      }
    }
    // Portrait: 77 in up the slope does not fit the 46 in of the lower plane (no row at all); landscape fits 1 row of 4 on the upper plane.
    expect(layoutOf({ segment: 0, orientation: 'portrait' }).maxFit).toBe(0);
    expect(layoutOf({ segment: 1, orientation: 'landscape' }).maxFit).toBe(4);
  });

  it('10 portrait panels fit when the setbacks are small enough for the array to be 1 row of 9 plus 1: 2 rows of 5 landscape on a long enough building', () => {
    // Landscape, 2 rows of 5 (39 + 1 + 39 = 79 in up the slope, 5 x 77 + 4 = 389 in along): fits a 40 ft building with 12 in rake setbacks.
    const long = solarLayout(planes, solar({ segment: 1, orientation: 'landscape', count: 10, setbackRidge: 6, setbackBreak: 6, setbackRake: 12 }), 480, 24, 100)!;
    expect([long.rows, long.columns]).toEqual([2, 5]);
    expect(long.fits).toBe(true);
    expect(long.maxFit).toBeGreaterThanOrEqual(10);
    expect((long.y0 + long.y1) / 2).toBe(240);
  });

  it('manual rows and columns, partial last row centred', () => {
    const m = layoutOf({ segment: 1, orientation: 'landscape', layout: 'manual', rows: 1, columns: 3, count: 3 });
    expect([m.rows, m.columns, m.count]).toEqual([1, 3, 3]);
    const partial = layoutOf({ segment: 1, orientation: 'landscape', setbackBreak: 0, setbackRidge: 0, count: 3, layout: 'manual', rows: 2, columns: 2 });
    expect(partial.count).toBe(4);
    const odd = solarLayout(planes, solar({ segment: 1, orientation: 'landscape', setbackBreak: 0, setbackRidge: 0, count: 3 }), 384, 24, 100)!;
    expect(odd.panels).toHaveLength(3);
    const lastRow = odd.panels.filter((p) => p.row === odd.rows - 1).map((p) => p.y);
    expect((Math.min(...lastRow) + Math.max(...lastRow)) / 2).toBeCloseTo(192, 6);
  });

  it('weights and psf: panels plus racking over the footprint', () => {
    const l = layoutOf({ segment: 1, orientation: 'landscape', count: 4, rackingPsf: 1 });
    expect(l.panelsLb).toBe(200);
    expect(l.panelAreaFt2).toBeCloseTo((4 * 77 * 39) / 144, 9);
    expect(l.rackingLb).toBeCloseTo(l.panelAreaFt2, 9);
    expect(l.totalLb).toBeCloseTo(200 + (4 * 77 * 39) / 144, 9);
    expect(l.areaFt2).toBeCloseTo((39 * 311) / 144, 9);
    expect(l.psfArray).toBeCloseTo(l.totalLb / l.areaFt2, 9);
    expect(l.lbPerTruss).toBeCloseTo((l.totalLb * 24) / 311, 9);
  });

  it('a plane that does not exist falls back to the larger plane; flat and single plane templates work', () => {
    const l = layoutOf({ side: 'left', segment: 7 });
    expect(l.plane.id).toBe('left:1');
    const fink = roofPlanes(getTemplate('fink')!.build({}));
    expect(solarLayout(fink, solar({ side: 'right' }), 384, 24, 100)!.plane.id).toBe('right:0');
    expect(solarLayout([], solar({}), 384, 24, 100)).toBeNull();
  });

  it('presets', () => {
    expect(solarPreset('p72')).toMatchObject({ length: 77, width: 39, weight: 50 });
    expect(solarPreset('p60')).toMatchObject({ length: 65, width: 39, weight: 40 });
    expect(solarPreset('p108').weight).toBe(47);
    expect(solarPreset('p144').weight).toBe(60);
  });
});

const base: PipelineInput = { templateId: 'dual-pitch', params, loads, walls };

/** Sum of the distributed load of one case in lb: w times the loaded length of each element. */
function caseTotal(out: ReturnType<typeof runPipeline>, id: string): number {
  if (!out.ok) throw new Error(out.error);
  const nodes = new Map(out.run.ctx.analysis.nodes.map((n) => [n.id, n]));
  const c = out.run.cases.find((x) => x.id === id)!;
  let sum = 0;
  for (const l of c.loads) {
    if (l.kind !== 'distributed') continue;
    const e = out.run.ctx.analysis.elements.find((x) => x.id === l.element)!;
    const a = nodes.get(e.i)!;
    const b = nodes.get(e.j)!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const cover = (l.b ?? len) - (l.a ?? 0);
    const horizontal = l.direction === 'projected' ? Math.abs(b.x - a.x) / len : 1;
    sum += l.wStart * cover * horizontal;
  }
  return sum;
}

describe('solar load on the truss', () => {
  it('adds the panel and racking weight per truss spacing over the array only, as dead load', () => {
    const s = solar({ segment: 1, orientation: 'landscape', count: 4 });
    const l = resolveSolar(truss, s, walls)!.layout;
    const before = runPipeline(base);
    const after = runPipeline({ ...base, solar: s });
    expect(before.ok && after.ok).toBe(true);
    if (!before.ok || !after.ok) return;
    const added = caseTotal(after, 'D') - caseTotal(before, 'D');
    // Total added = array weight x truss spacing / array length along the building.
    expect(added).toBeCloseTo((l.totalLb * 24) / l.extentAcross, 6);
    expect(added).toBeCloseTo(l.lbPerTruss, 6);
    // The extra load is a partial load on the upper left top chord only.
    const dBefore = before.run.cases.find((c) => c.id === 'D')!.loads.length;
    const dAfter = after.run.cases.find((c) => c.id === 'D')!.loads;
    expect(dAfter.length).toBeGreaterThan(dBefore);
    const extra = dAfter.filter((x) => x.kind === 'distributed' && x.direction === 'global');
    expect(extra.length).toBeGreaterThan(0);
    // Only dead load changes (snow and roof live are the same).
    expect(caseTotal(after, 'S')).toBeCloseTo(caseTotal(before, 'S'), 9);
    expect(caseTotal(after, 'Lr')).toBeCloseTo(caseTotal(before, 'Lr'), 9);
    // The reactions carry it: the dead-load reactions grow by the added load.
    const dRy = (o: typeof before): number => o.ok ? o.run.combos.find((c) => c.combo.label === 'D')!.reactions.reduce((a, r) => a + r.ry, 0) : 0;
    expect(dRy(after) - dRy(before)).toBeCloseTo(added, 3);
  });

  it('the load is unbalanced: the loaded side reacts more than the other, and the member ratios go up', () => {
    const s = solar({ segment: 1, side: 'left', orientation: 'landscape', count: 4 });
    const before = runPipeline(base);
    const after = runPipeline({ ...base, solar: s });
    if (!before.ok || !after.ok) throw new Error('analysis');
    const reaction = (o: typeof before, node: string): number => (o.ok ? o.run.combos.find((c) => c.combo.label === 'D')!.reactions.find((r) => r.node === node)!.ry : 0);
    const dl = reaction(after, 'bearingL') - reaction(before, 'bearingL');
    const dr = reaction(after, 'bearingR') - reaction(before, 'bearingR');
    expect(dl).toBeGreaterThan(dr);
    expect(dr).toBeGreaterThan(0);
    // The member forces change in the right direction: the governing top chord ratio goes up (0.836 to 0.891 for 4 landscape panels on the upper plane).
    const worst = (o: typeof before): number => (o.ok ? Math.max(...checkMembers(o.run, o.truss).envelope.map((m) => m.ratio)) : 0);
    expect(worst(after)).toBeGreaterThan(worst(before));
  });

  it('the array on the right plane loads the right side', () => {
    const s = solar({ segment: 1, side: 'right', orientation: 'landscape', count: 4 });
    const before = runPipeline(base);
    const after = runPipeline({ ...base, solar: s });
    if (!before.ok || !after.ok) throw new Error('analysis');
    const reaction = (o: typeof before, node: string): number => (o.ok ? o.run.combos.find((c) => c.combo.label === 'D')!.reactions.find((r) => r.node === node)!.ry : 0);
    expect(reaction(after, 'bearingR') - reaction(before, 'bearingR')).toBeGreaterThan(reaction(after, 'bearingL') - reaction(before, 'bearingL'));
  });

  it('an array that runs off the plane keeps all its weight in the load', () => {
    const s = solar({ segment: 0, orientation: 'portrait', count: 10 });
    const l = resolveSolar(truss, s, walls)!.layout;
    expect(l.fits).toBe(false);
    const before = runPipeline(base);
    const after = runPipeline({ ...base, solar: s });
    expect(caseTotal(after, 'D') - caseTotal(before, 'D')).toBeCloseTo((l.totalLb * 24) / l.extentAcross, 6);
  });

  it('solar off or absent changes nothing', () => {
    const before = runPipeline(base);
    const off = runPipeline({ ...base, solar: { ...DEFAULT_SOLAR_INPUT } });
    expect(caseTotal(off, 'D')).toBe(caseTotal(before, 'D'));
  });
});

describe('solar in the building design', () => {
  const seismic = { ...defaultLateralInput(), seismic: { ...defaultLateralInput().seismic, enabled: true } };
  const s = solar({ segment: 1, orientation: 'landscape', count: 4 });

  it('the array weight is added to the seismic weight', () => {
    const l = resolveSolar(truss, s, walls)!.layout;
    const a = resolveLateral(truss, { templateId: 'dual-pitch', params, loads, walls, lateral: seismic })!;
    const b = resolveLateral(truss, { templateId: 'dual-pitch', params, loads, walls, lateral: seismic, solar: s })!;
    expect(b.demand.seismic!.weight - a.demand.seismic!.weight).toBeCloseTo(l.totalLb, 6);
    expect(b.demand.seismic!.breakdown.solarLb).toBeCloseTo(l.totalLb, 6);
    expect(a.demand.seismic!.breakdown.solarLb).toBe(0);
  });

  it('the wall line load grows by the dead load of the loaded truss and the design still runs', () => {
    const before = runPipeline(base);
    const after = runPipeline({ ...base, solar: s });
    if (!before.ok || !after.ok) throw new Error('analysis');
    const wd0 = designWall(before.run, before.truss, walls);
    const wd1 = designWall(after.run, after.truss, walls);
    const dead = (o: typeof before): number => (o.ok ? Math.max(...wallLoads(o.run, o.truss).map((x) => x.dead)) : 0);
    expect(dead(after)).toBeGreaterThan(dead(before));
    expect(wd0).toBeDefined();
    const b = designBuilding(after.truss, after.run, wd1, { templateId: 'dual-pitch', params, loads, walls, solar: s });
    expect(b).not.toBeNull();
  });
});

describe('solar in the saved design and the report', () => {
  it('an older design without solar opens with solar off; bad values are replaced', () => {
    const { input } = normalizeInput({ templateId: 'fink', params: {} });
    expect(input.solar).toBeUndefined();
    const notices: string[] = [];
    const s = normalizeSolar({ enabled: true, panel: 'nope', count: -3, orientation: 'sideways', gap: 'wide', setbackEave: 12, side: 'right', segment: 1 }, notices);
    expect(s).toMatchObject({ enabled: true, panel: 'p72', count: 10, orientation: 'portrait', gap: 1, setbackEave: 12, side: 'right', segment: 1 });
    expect(notices.length).toBe(1);
    const round = normalizeInput({ templateId: 'fink', params: {}, solar: { ...DEFAULT_SOLAR_INPUT, enabled: true, panel: 'p144', count: 6 } }).input.solar!;
    expect(round).toMatchObject({ enabled: true, panel: 'p144', length: 89.7, width: 44.6, weight: 60, count: 6 });
    // A custom panel keeps its numbers; a manual layout makes the count rows x columns.
    const custom = normalizeSolar({ enabled: true, panel: 'custom', length: 70, width: 40, weight: 42, layout: 'manual', rows: 2, columns: 3, count: 99 });
    expect(custom).toMatchObject({ length: 70, width: 40, weight: 42, count: 6 });
  });

  it('the report shows the array, the added load and the code notes', () => {
    const s = solar({ segment: 1, orientation: 'landscape', count: 4 });
    const r = buildReport({ templateId: 'dual-pitch', params, loads, walls, solar: s });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = JSON.stringify(r.report.sections);
    expect(text).toContain('Solar panels (the Solar tab)');
    expect(text).toContain('ASCE 7-22 section 4.17');
    expect(text).toContain('Upper 8.5/12');
    const off = buildReport({ templateId: 'dual-pitch', params, loads, walls });
    if (off.ok) expect(JSON.stringify(off.report.sections)).not.toContain('Solar panels (the Solar tab)');
  });
});

describe('solar panels in 3D', () => {
  it('draws one item per panel size with an instance per panel, centred on the plane and above the roof', () => {
    const t = getTemplate('dual-pitch')!;
    const p = t.normalize({ ...defaultParams(t.paramSchema), ...params });
    const model = t.build(p);
    const s = solar({ segment: 1, orientation: 'landscape', count: 4 });
    const r = resolveSolar(model, s, walls)!;
    const scene = buildSceneModel(sceneInputFromDesign({ truss: model, params: p, walls, wallDesign: null, solar: r.layout }));
    expect(scene.counts.panels).toBe(4);
    const frame = scene.items.find((i) => i.id === 'solar:frame')!;
    const glass = scene.items.find((i) => i.id === 'solar:glass')!;
    expect(frame.instances).toHaveLength(4);
    expect(glass.instances).toHaveLength(4);
    expect(glass.cells).toEqual({ x: 6, y: 12 });
    expect(frame.layer).toBe('solar');
    // Centred along the building: the instances' y values are symmetric about the middle.
    const ys = frame.instances.map((i) => i.position[1]);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(192, 6);
    // Seated on the roof covering: the underside of the frame is the standoff above the covering surface (the rib tops of a steel panel, the shingles), for every covering.
    const input = sceneInputFromDesign({ truss: model, params: p, walls, wallDesign: null, solar: r.layout });
    const plane = r.layout.plane;
    const A = { x: plane.a.x - input.truss.origin.x, y: scene.eaveHeight + plane.a.y - input.truss.origin.y };
    const B = { x: plane.b.x - input.truss.origin.x, y: scene.eaveHeight + plane.b.y - input.truss.origin.y };
    const len = Math.hypot(B.x - A.x, B.y - A.y);
    const u = { x: (B.x - A.x) / len, y: (B.y - A.y) / len };
    const nrm = { x: -u.y, y: u.x };
    for (const type of ['ribbed', 'corrugated', 'shingles'] as const) {
      const cov = { type, color: type === 'shingles' ? 'charcoal' : 'galvalume' };
      const sc = buildSceneModel({ ...input, roofCovering: cov });
      const fr = sc.items.find((i) => i.id === 'solar:frame')!;
      const panel = r.layout.panels[0]!;
      const pos = fr.instances[0]!.position;
      const rel = { x: pos[0] - A.x - u.x * panel.s, y: pos[2] - A.y - u.y * panel.s };
      const centre = rel.x * nrm.x + rel.y * nrm.y;
      expect(centre - 0.75).toBeCloseTo(roofCoveringTop(cov, plane.chordDepth) + SOLAR_STANDOFF, 6);
      // The rib tops of the steel panel are 1.25 in (R-panel) above the chords: higher than the 0.5 in of shingles over sheathing.
      expect(roofCoveringTop(cov, plane.chordDepth)).toBeGreaterThan(plane.chordDepth / 2);
    }
    expect(roofCoveringTop({ type: 'ribbed', color: 'galvalume' }, 3.5)).toBeCloseTo(1.75 + 0.1 + 1.25, 9);
    // No solar: no items.
    const none = buildSceneModel(sceneInputFromDesign({ truss: model, params: p, walls, wallDesign: null }));
    expect(none.counts.panels).toBeUndefined();
    expect(none.items.some((i) => i.layer === 'solar')).toBe(false);
  });
});
