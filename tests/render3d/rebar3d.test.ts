import { describe, expect, it } from 'vitest';
import { layoutRebar } from '@/building/foundation';
import { buildTubes, tubeTriangles, type TubePath } from '@/render3d/tubes';
import { rebarItems } from '@/render3d/rebar';
import { buildSceneModel } from '@/render3d/sceneModel';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { chain } from '../buildingChain';

describe('tubes along polylines', () => {
  const straight: TubePath = { points: [[0, 0, 0], [10, 0, 0]], closed: false };
  const hook: TubePath = { points: [[0, 0, 0], [0, 0, 10], [4, 0, 10]], closed: false };
  const loop: TubePath = { points: [[0, 0, 0], [4, 0, 0], [4, 0, 8], [0, 0, 8]], closed: true };

  it('triangle count: 2 per side per segment, plus the end caps of an open path', () => {
    expect(tubeTriangles([straight], 6)).toBe(12 + 8);
    expect(tubeTriangles([hook], 6)).toBe(24 + 8);
    expect(tubeTriangles([loop], 6)).toBe(48);
    expect(tubeTriangles([straight, hook, loop], 6)).toBe(20 + 32 + 48);
  });

  it('builds exactly the counted triangles, with every index inside the vertex array and the bar at its radius', () => {
    for (const p of [straight, hook, loop]) {
      const m = buildTubes([p], 0.25);
      expect(m.triangles).toBe(tubeTriangles([p]));
      expect(m.indices.length).toBe(m.triangles * 3);
      expect(m.positions.length).toBe(m.normals.length);
      const nv = m.positions.length / 3;
      for (const i of m.indices) expect(i).toBeLessThan(nv);
    }
    // the straight bar: every vertex is 0.25 from the axis (y,z) except the caps, which are on it too
    const m = buildTubes([straight], 0.25);
    for (let i = 0; i < m.positions.length; i += 3) expect(Math.hypot(m.positions[i + 1]!, m.positions[i + 2]!)).toBeCloseTo(0.25, 5);
  });

  it('an empty list and a one-point path build nothing', () => {
    expect(buildTubes([], 0.25).triangles).toBe(0);
    expect(tubeTriangles([{ points: [[0, 0, 0]], closed: false }])).toBe(0);
  });
});

describe('rebar scene items of the default building', () => {
  const c = chain();
  const input = sceneInputFromDesign({ truss: c.truss, params: {}, walls: c.walls, wallDesign: c.wd });
  const m = buildSceneModel({ ...input, extras: c.b.extras });
  const layout = layoutRebar(c.b.foundation.footings, { connectors: c.b.connectors.connectors, reactions: c.b.lateral.baseReactions });

  it('is a few merged items on the Rebar layer, one per bar diameter, holding every bar of the layout', () => {
    const items = m.items.filter((i) => i.kind === 'rebar');
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(8);
    for (const i of items) {
      expect(i.layer).toBe('rebar');
      expect(i.rebar!.paths.length).toBeGreaterThan(0);
    }
    expect(items.reduce((a, i) => a + i.rebar!.paths.length, 0)).toBe(layout.bars.length);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
  });

  it('counts the bars the schedule has and lists nothing unplaced', () => {
    expect(m.counts.rebar!.unplaced).toBe(0);
    expect(m.counts.rebar!.bars).toBeGreaterThan(0);
    expect(m.counts.rebar!.anchors).toBeGreaterThan(0);
  });

  it('draws the whole layer in a modest number of triangles', () => {
    const paths = m.items.filter((i) => i.kind === 'rebar').flatMap((i) => i.rebar!.paths);
    const tris = tubeTriangles(paths.map((p) => ({ points: p.points, closed: p.closed })));
    expect(tris).toBeGreaterThan(0);
    expect(tris).toBeLessThan(400_000);
  });

  it('is empty without footing designs', () => {
    expect(rebarItems(layoutRebar([]))).toEqual([]);
    const without = buildSceneModel({ ...input, extras: { ...c.b.extras, footingDesigns: undefined } });
    expect(without.items.some((i) => i.kind === 'rebar')).toBe(false);
  });
});
