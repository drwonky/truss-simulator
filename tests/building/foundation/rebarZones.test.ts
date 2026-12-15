import { describe, expect, it } from 'vitest';
import type { BaseReactionPoint } from '@/building/contract';
import { DEFAULT_FOUNDATION_INPUT, designFoundation, sideView, layoutRebar, stirrupsBetween } from '@/building/foundation';

import type { FoundationInput } from '@/building/foundation';
import { buildSceneModel } from '@/render3d/sceneModel';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { foundationSideDrawing } from '@/report/foundationDrawing';
import { chain } from '../../buildingChain';
import { geometry, postConnectors } from './fixture';

const input = (patch: Partial<FoundationInput> = {}): FoundationInput => ({ ...DEFAULT_FOUNDATION_INPUT, type: 'continuous', minimums: 'irc', soilBearing: 3000, ...patch });
const woodGeometry = { ...geometry, wallMaterial: 'wood' as const };
/** The heavy case of footingSteel.test.ts: three posts 20 ft apart, 60,000 lb each. */
const heavyLine = (P: number): BaseReactionPoint[] => [0, 1, 2].map((i) => ({ id: `p${i}`, x: 0, y: i * 240, kind: 'post' as const, loads: { D: { fx: 0, fy: 0, fz: -P * 0.4 }, S: { fx: 0, fy: 0, fz: -P * 0.6 } } }));

describe('stirrup zones of the schedule', () => {
  const pts = heavyLine(60000);
  const reactions = { points: pts, lines: [] };
  const r = designFoundation(input(), reactions, postConnectors(pts), woodGeometry);
  const f = r.footings[0]!;
  const s1 = f.bars.find((g) => g.mark === 'S1')!;
  const zones = s1.zones!.map((z) => ({ fromIn: z.from, toIn: z.to, spacing: z.spacing }));
  const layout = layoutRebar(r.footings, { reactions });
  const rf = layout.footings[0]!;

  it('the design has stirrups in zones, not along the whole line', () => {
    expect(s1).toBeDefined();
    expect(zones.length).toBeGreaterThanOrEqual(1);
    const covered = zones.reduce((a, z) => a + (z.toIn - z.fromIn), 0);
    expect(covered).toBeLessThan(f.dims.length - 24); // the ends of the line (the overhang past the end posts) have none
    expect(s1.count).toBeLessThan(Math.floor(f.dims.length / s1.spacing) + 1);
  });

  it('the design gives the zones as data (inches along the line), consistent with its count and with the text of the schedule', () => {
    expect(s1.zones!.length).toBeGreaterThan(0);
    for (const z of s1.zones!) {
      expect(z.to).toBeGreaterThan(z.from);
      expect(z.from).toBeGreaterThanOrEqual(0);
      expect(z.to).toBeLessThanOrEqual(f.dims.length + 1e-6);
      expect(s1.why).toContain(`${(z.from / 12).toFixed(1)} to ${(z.to / 12).toFixed(1)} ft at ${z.spacing} in`);
    }
    expect(Math.min(...s1.zones!.map((z) => z.spacing))).toBe(s1.spacing);
    // a group without the field is not drawn from its wording: the text is not read
    const noData = { ...f, bars: f.bars.map((g) => (g.mark === 'S1' ? { ...g, zones: undefined } : g)) };
    const l2 = layoutRebar([noData], { reactions });
    expect(l2.footings[0]!.bars.filter((b) => b.role === 'stirrup').length).toBe(s1.count);
  });

  it('draws as many stirrups as the schedule counts, all inside the zones', () => {
    const us = rf.bars.filter((b) => b.role === 'stirrup').map((b) => b.local[0]![0]);
    expect(us.length).toBe(s1.count);
    for (const u of us) expect(zones.some((z) => u >= z.fromIn - 0.01 && u <= z.toIn + 0.01)).toBe(true);
    expect(rf.stirrupZones.length).toBe(zones.length);
    expect(layout.notes.join(' ')).not.toMatch(/clusters/);
  });

  it('draws the one #4 top and one #4 bottom bar the schedule has, and nothing the schedule lacks', () => {
    for (const g of f.bars.filter((x) => x.mark.startsWith('B'))) expect(new Set(rf.bars.filter((b) => b.mark === g.mark).map((b) => b.index)).size).toBe(g.count);
    expect(layout.unplaced).toEqual([]);
  });

  it('the side view shows the stirrups only within the zones, dimensioned with their spacing', () => {
    const v = sideView(rf)!;
    const inside = (u: number): boolean => zones.some((z) => u >= z.fromIn - 0.01 && u <= z.toIn + 0.01);
    expect(v.stirrups.length).toBeGreaterThan(0);
    for (const st of v.stirrups) expect(inside(st.u)).toBe(true);
    // everything the layout has inside the windows drawn is drawn
    const wins = v.windows;
    const expected = rf.bars.filter((b) => b.role === 'stirrup' && wins.some((w) => b.local[0]![0] >= w.u0 && b.local[0]![0] <= w.u1)).length;
    expect(v.stirrups.length).toBe(expected);
    const text = v.texts.map((t) => t.text).join('|');
    for (const z of zones) expect(text).toContain(`#3 at ${z.spacing} in`);
    if (v.bay) expect(v.bay.stirrups).toBe(stirrupsBetween(rf, v.bay.u0, v.bay.u1));
  });

  it('the report drawing is made from the same layout', () => {
    const d = foundationSideDrawing(r, { reactions })!;
    expect(d).toBeDefined();
    const strokes = d.commands.filter((c) => c.kind === 'stroke' && c.color === '#8a5a2b');
    const v = sideView(rf)!;
    expect(strokes.length).toBe(v.stirrups.length);
  });

  it('the 3D scene has the stirrups in the same zones', () => {
    const c = chain();
    const input3 = sceneInputFromDesign({ truss: c.truss, params: {}, walls: c.walls, wallDesign: c.wd });
    const m = buildSceneModel({ ...input3, extras: { ...c.b.extras, footings: r.shapes, footingDesigns: r.footings, reactions, connectors: [] } });
    const paths = m.items.filter((i) => i.kind === 'rebar').flatMap((i) => i.rebar!.paths).filter((p) => p.mark === 'S1');
    expect(paths.length).toBe(s1.count);
    const s = r.shapes[0]!;
    for (const p of paths) {
      const u = p.points[0]![1] - s.y0; // the line runs along y from y0
      expect(zones.some((z) => u >= z.fromIn - 0.01 && u <= z.toIn + 0.01)).toBe(true);
    }
    expect(m.counts.rebar!.bars).toBeGreaterThan(s1.count);
  });
});

describe('the default 20 x 32 ft case: one #4 top, one #4 bottom, no stirrups', () => {
  const c = chain({ material: 'wood', which: 'none', span: 240, wallLength: 384, snowPsf: 30 });
  const layout = layoutRebar(c.b.foundation.footings, { connectors: c.b.connectors.connectors, reactions: c.b.lateral.baseReactions });
  it('draws 1 #4 top and 1 #4 bottom and no stirrups; the side view and the scene agree', () => {
    for (const f of layout.footings.filter((x) => x.kind === 'grade-beam')) {
      const bars = f.bars.filter((b) => b.role !== 'anchor');
      expect(new Set(bars.filter((b) => b.role === 'longTop').map((b) => b.index)).size).toBe(1);
      expect(new Set(bars.filter((b) => b.role === 'longBottom').map((b) => b.index)).size).toBe(1);
      expect(bars.some((b) => b.role === 'stirrup')).toBe(false);
      const v = sideView(f)!;
      expect(v.stirrups.length).toBe(0);
      expect(v.lines.some((l) => l.style === 'stirrup')).toBe(false);
    }
    const input3 = sceneInputFromDesign({ truss: c.truss, params: {}, walls: c.walls, wallDesign: c.wd });
    const m = buildSceneModel({ ...input3, extras: c.b.extras });
    const marks = new Set(m.items.filter((i) => i.kind === 'rebar').flatMap((i) => i.rebar!.paths.map((p) => p.mark)));
    expect(marks.has('S1')).toBe(false);
    expect(marks.has('B1') && marks.has('B2')).toBe(true);
  });
});

describe('dowels and pilasters from the schedule', () => {
  it('draws the IRC dowels at 48 in with their hooks when the stem is poured on the footing (SDC D)', () => {
    const c = chain({ which: 'seismic', sds: 1.0, sd1: 0.6, foundation: { stemJoint: true, minimums: 'irc' } });
    const f = c.b.foundation.footings.find((x) => x.kind === 'grade-beam')!;
    const g = f.bars.find((b) => b.mark === 'V1');
    expect(g).toBeDefined();
    const l = layoutRebar([f]);
    const rf = l.footings[0]!;
    const dow = rf.bars.filter((b) => b.role === 'dowel');
    expect(dow.length).toBe(g!.count);
    for (const b of dow) expect(b.local.length).toBe(3);
    const us = dow.map((b) => b.local[1]![0]).sort((a, e) => a - e);
    expect(Math.abs(us[1]! - us[0]! - 48)).toBeLessThan(5);
  });
});

describe('reinforced pilasters from the schedule', () => {
  const stem = { width: 6, height: 30 };
  const pil = (x: number, s: number) => ({ x: 0, y: x, sx: s, sy: s, height: 30 });
  const shape = { id: 'beam-pil', kind: 'grade-beam' as const, x0: 0, y0: 0, x1: 0, y1: 400, width: 16, length: 400, depth: 8, stem, pilasters: [pil(100, 12), pil(300, 8)] };
  const d = {
    id: 'beam-pil', label: 'pilaster beam', kind: 'grade-beam', carries: [], shape, plain: true, concreteCuYd: 0, rebarLb: 0, reinforcement: '', checks: [], loads: {}, embedment: 7, footprint: { width: 6, length: 6 }, ratio: 0, ok: true, notes: [],
    dims: { width: 16, length: 400, thickness: 8, bottomBelowGrade: 12, stemHeight: 30, stemWidth: 6, totalDepth: 38 },
    bars: [
      { mark: 'B1', role: 'Longitudinal, bottom (in the footing)', size: 4, count: 1, lengthIn: 394, weightLb: 0, spacing: 0 },
      { mark: 'P1', role: 'Pilaster vertical bars (hooked into the footing)', size: 4, count: 4, lengthIn: 60, weightLb: 0, spacing: 0 },
      { mark: 'P2', role: 'Pilaster ties', size: 3, count: 6, lengthIn: 30, weightLb: 0, spacing: 6 },
    ],
  } as unknown as Parameters<typeof layoutRebar>[0][number];
  const l = layoutRebar([d]);
  const f = l.footings[0]!;

  it('puts the vertical bars and the ties in the tall pilaster only, the plain one has none', () => {
    expect(l.unplaced).toEqual([]);
    const v = f.bars.filter((b) => b.role === 'pilasterVertical');
    const t = f.bars.filter((b) => b.role === 'pilasterTie');
    expect(v.length).toBe(4);
    expect(t.length).toBe(6);
    // the 8 in pilaster is at y = 300; the plain 12 in one at y = 100 has no bars
    for (const b of [...v, ...t]) for (const p of b.local) expect(Math.abs(p[0] - 300)).toBeLessThan(5);
    for (const b of t) expect(b.closed).toBe(true);
    // the bars stand inside the ties, which are inside the 1.5 in cover
    for (const b of v) expect(Math.abs(b.local[0]![1])).toBeLessThan(4 - 1.5);
    const spacing = t.map((b) => b.local[0]![2]).sort((a, e) => e - a);
    expect(spacing[0]! - spacing[1]!).toBeCloseTo(6, 6);
  });
});
