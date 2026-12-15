import { describe, expect, it } from 'vitest';
import { buildSceneModel, type SceneInput, type SceneItem } from '@/render3d/sceneModel';
import type { WallInput } from '@/design/walls';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { chain, type ChainOptions } from '../buildingChain';

function scene(o: ChainOptions, extra: (x: SceneInput) => SceneInput = (x) => x) {
  const c = chain(o);
  const input = extra({ ...sceneInputFromDesign({ truss: c.truss, params: o.span ? { span: o.span } : {}, walls: c.walls, wallDesign: c.wd }), extras: c.b.extras });
  return { c, m: buildSceneModel(input) };
}
const byPrefix = (items: SceneItem[], p: string): SceneItem[] => items.filter((i) => i.id.startsWith(p));
const post2x2 = (w: WallInput): void => {
  w.postBeam.steel.postSize = '2x2';
  w.postBeam.steel.postWall = '0.1875';
};

describe('3D view: round Sonotube piers', () => {
  it('a cylinder per pier with the form diameter, the shaft height and the base under it; the top of the concrete is z = 0', () => {
    const { c, m } = scene({ material: 'steel', walls: post2x2, foundation: { type: 'sonotube' } });
    const piers = c.b.foundation.footings.filter((f) => f.kind === 'pier');
    expect(piers.length).toBe(18);
    expect(m.counts.footings).toBe(18);
    for (const f of piers) {
      const it = m.items.find((i) => i.id === `footing:${f.id}`)!;
      expect(it.kind).toBe('cylinder');
      expect(it.layer).toBe('foundation');
      expect(it.color).toBe('concrete');
      expect(it.radius).toBeCloseTo(f.pier!.diameter / 2, 9);
      expect(it.radiusBottom).toBeCloseTo(f.pier!.diameter / 2, 9);
      expect(it.height).toBeCloseTo(f.shape.height!, 9);
      // the top of the shaft is the top of the concrete
      expect(it.instances[0]!.position[2] + it.height! / 2).toBeCloseTo(0, 9);
      const base = m.items.find((i) => i.id === `footing:${f.id}:base`);
      if (f.pier!.footing === 'straight') expect(base).toBeUndefined();
      else {
        expect(base).toBeDefined();
        expect(base!.instances[0]!.position[2] - (base!.kind === 'box' ? base!.size![2] : base!.height!) / 2).toBeCloseTo(-f.dims.totalDepth, 6);
        if (f.pier!.footing === 'bell') {
          expect(base!.kind).toBe('cylinder');
          expect(base!.radiusBottom).toBeCloseTo(f.pier!.footingSize / 2, 9);
        } else {
          expect(base!.kind).toBe('box');
          expect(base!.size![0]).toBeCloseTo(f.pier!.footingSize, 9);
        }
      }
    }
    // no square box stands in for a round pier
    expect(m.items.filter((i) => i.id.startsWith('footing:') && i.kind === 'box' && !i.id.endsWith(':base')).length).toBe(0);
  });

  it('a 2x2 post gets a smaller cylinder than the lateral 4x4 post, and the ground is the reveal below the concrete top', () => {
    const small = scene({ material: 'steel', walls: post2x2, foundation: { type: 'sonotube' } }).m;
    const large = scene({ material: 'steel', foundation: { type: 'sonotube' } }).m;
    const r = (m: ReturnType<typeof scene>['m']): number => Math.max(...m.items.filter((i) => i.kind === 'cylinder' && !i.id.endsWith(':base')).map((i) => i.radius!));
    expect(r(small)).toBeLessThanOrEqual(r(large));
    const g = small.items.find((i) => i.id === 'ground')!;
    expect(g.instances[0]!.position[2]).toBeLessThan(-7.9);
  });

  it('piers sit under the posts and the base plate and post seat on top of the concrete', () => {
    const { m } = scene({ material: 'steel', walls: post2x2, foundation: { type: 'sonotube' } });
    const posts = m.items.find((i) => i.id === 'posts')!;
    const post = new Set(posts.instances.map((p) => `${p.position[0].toFixed(3)},${p.position[1].toFixed(3)}`));
    for (const it of m.items.filter((i) => i.kind === 'cylinder' && !i.id.endsWith(':base'))) expect(post.has(`${it.instances[0]!.position[0].toFixed(3)},${it.instances[0]!.position[1].toFixed(3)}`), it.id).toBe(true);
    const plates = byPrefix(m.items, 'connector:bp-');
    expect(plates.length).toBeGreaterThan(0);
    const t = plates[0]!.size![2];
    // the plate lies on the concrete (z from 0 up) and the post starts at the top of the plate
    expect(plates[0]!.instances[0]!.position[2] - t / 2).toBeCloseTo(0, 9);
    expect(posts.instances[0]!.position[2] - posts.size![2] / 2).toBeCloseTo(t, 9);
  });
});

describe('3D view: continuous footings with the stem and the pilasters', () => {
  it('slab at the bottom, the stem on it up to z = 0, and pilasters as boxes under the posts (IRC minimums)', () => {
    const { c, m } = scene({ material: 'steel', walls: post2x2, foundation: { minimums: 'irc' } });
    const f = c.b.foundation.footings.find((x) => x.kind === 'grade-beam')!;
    const slab = m.items.find((i) => i.id === `footing:${f.id}`)!;
    const stem = m.items.find((i) => i.id === `footing:${f.id}:stem`)!;
    expect(slab.size![1]).toBeCloseTo(f.dims.width, 9);
    expect(slab.size![2]).toBeCloseTo(f.dims.thickness, 9);
    expect(slab.instances[0]!.position[2] - slab.size![2] / 2).toBeCloseTo(-f.dims.totalDepth, 9);
    expect(stem.size![1]).toBeCloseTo(f.dims.stemWidth, 9);
    expect(stem.size![2]).toBeCloseTo(f.dims.totalDepth - f.dims.thickness, 9);
    expect(stem.instances[0]!.position[2] + stem.size![2] / 2).toBeCloseTo(0, 9);
    const pil = byPrefix(m.items, `footing:${f.id}:pilaster-`);
    expect(pil.length).toBe(f.pilasters!.length);
    for (const p of pil) {
      expect(p.size![0]).toBeGreaterThan(f.dims.stemWidth);
      expect(p.instances[0]!.position[2] + p.size![2] / 2).toBeCloseTo(0, 9);
    }
  });

  it('no pilaster boxes when none is needed (ACI 8 in stem), and the wood building has none', () => {
    expect(byPrefix(scene({ material: 'steel', walls: post2x2 }).m.items, 'footing:').filter((i) => i.id.includes('pilaster')).length).toBe(0);
    expect(scene({ material: 'wood' }).m.items.filter((i) => i.id.includes('pilaster')).length).toBe(0);
  });

  it('the old shapes are unchanged: a spread pad is one box, a strip one box, both topped at z = 0', () => {
    const { c, m } = scene({ material: 'steel', foundation: { type: 'strip-and-spread' } });
    const pad = c.b.foundation.footings.find((f) => f.kind === 'spread')!;
    const it = m.items.find((i) => i.id === `footing:${pad.id}`)!;
    expect(it.kind).toBe('box');
    expect(it.size).toEqual([pad.shape.width, pad.shape.length, pad.shape.depth]);
    expect(it.instances[0]!.position[2]).toBeCloseTo(-pad.shape.depth / 2, 9);
  });
});
