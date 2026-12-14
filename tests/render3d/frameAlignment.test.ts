import { describe, expect, it } from 'vitest';
import { buildSceneModel, type BuildingExtras, type SceneInput, type SceneItem } from '@/render3d/sceneModel';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { chain, type ChainOptions } from '../buildingChain';

const item = (items: SceneItem[], id: string): SceneItem => {
  const i = items.find((x) => x.id === id);
  if (!i) throw new Error(`no item ${id}`);
  return i;
};

describe('post and beam corners: outside faces flush, no gap at the gable beam (4x4 post, 2x6 beam)', () => {
  const c = chain({ material: 'wood', which: 'wind' });
  const geometry = c.b.resolved.geometry;
  const { span, length } = geometry;
  const base = sceneInputFromDesign({ truss: c.truss, params: {}, walls: c.walls, wallDesign: c.wd });
  const input: SceneInput = {
    ...base,
    postBeam: { postT: 3.5, postW: 3.5, beamB: 1.5, beamD: 5.5, steel: false },
    extras: { ...c.b.extras, framePost: undefined, endBeam: { width: 1.5, depth: 5.5, steel: false } } as BuildingExtras,
  };
  const m = buildSceneModel(input);
  const posts = item(m.items, 'posts');
  const beams = item(m.items, 'beams');
  const end = item(m.items, 'beams:end');

  it('long posts and long beams have their outside faces on x = 0 and x = span (and on the far side)', () => {
    const xs = [...new Set(posts.instances.map((p) => p.position[0].toFixed(6)))].map(Number).sort((a, b) => a - b);
    expect(xs[0]!).toBeCloseTo(3.5 / 2, 6);
    expect(xs[xs.length - 1]!).toBeCloseTo(span - 3.5 / 2, 6);
    const bx = beams.instances.map((p) => p.position[0]).sort((a, b) => a - b);
    expect(bx[0]! - beams.size![0] / 2).toBeCloseTo(0, 6);
    expect(bx[1]! + beams.size![0] / 2).toBeCloseTo(span, 6);
    // the outside faces of the post and of the beam coincide at the near and the far corner
    expect(xs[0]! - posts.size![0] / 2).toBeCloseTo(bx[0]! - beams.size![0] / 2, 6);
    expect(xs[xs.length - 1]! + posts.size![0] / 2).toBeCloseTo(bx[1]! + beams.size![0] / 2, 6);
  });

  it('the gable end beam is flush with the building face and butts the long beams with no gap; the gable posts are flush too', () => {
    const ys = end.instances.map((p) => p.position[1]).sort((a, b) => a - b);
    expect(ys[0]! - end.size![1] / 2).toBeCloseTo(0, 6);
    expect(ys[1]! + end.size![1] / 2).toBeCloseTo(length, 6);
    // from the inside face of one long beam to the inside face of the other
    const cx = end.instances[0]!.position[0];
    expect(cx - end.size![0] / 2).toBeCloseTo(1.5, 6);
    expect(cx + end.size![0] / 2).toBeCloseTo(span - 1.5, 6);
    const py = posts.instances.map((p) => p.position[1]);
    expect(Math.min(...py) - posts.size![1] / 2).toBeCloseTo(0, 6);
    expect(Math.max(...py) + posts.size![1] / 2).toBeCloseTo(length, 6);
    // the post faces at the corner: outside x and outside y both on the building outline
    const corner = posts.instances.find((p) => p.position[0] < 10 && p.position[1] < 10)!;
    expect(corner.position[0] - posts.size![0] / 2).toBeCloseTo(0, 6);
    expect(corner.position[1] - posts.size![1] / 2).toBeCloseTo(0, 6);
    const far = posts.instances.find((p) => p.position[0] > span - 10 && p.position[1] > length - 10)!;
    expect(far.position[0] + posts.size![0] / 2).toBeCloseTo(span, 6);
    expect(far.position[1] + posts.size![1] / 2).toBeCloseTo(length, 6);
  });

  it('wood: sheathing sits on the outside faces', () => {
    const w = chain({ material: 'wood', which: 'wind', walls: (x) => { x.postBeam.sheathing = 'sheathed'; } });
    const sm = buildSceneModel({ ...sceneInputFromDesign({ truss: w.truss, params: {}, walls: w.walls, wallDesign: w.wd }), extras: { ...w.b.extras, bracing: [] } });
    const sl = item(sm.items, 'sheathing:long');
    const xs = sl.instances.map((p) => p.position[0]).sort((a, b) => a - b);
    expect(xs[0]! + sl.size![0] / 2).toBeCloseTo(0, 6);
    expect(xs[xs.length - 1]! - sl.size![0] / 2).toBeCloseTo(w.b.resolved.geometry.span, 6);
  });
});

describe('knee braces and gussets are centred on the beam', () => {
  for (const o of [
    { name: 'wood', opts: { material: 'wood', which: 'wind' } as ChainOptions },
    { name: 'steel direct weld', opts: { material: 'steel', which: 'wind' } as ChainOptions },
    { name: 'steel knife plate', opts: { material: 'steel', which: 'wind', walls: (w) => { (w.lateral as { braceDetail?: string }).braceDetail = 'knife'; } } as ChainOptions },
  ]) {
    it(`${o.name}: brace mid-planes and gusset mid-planes are on the beam centre plane, the ends are within the post and the beam`, () => {
      const c = chain(o.opts);
      const m = buildSceneModel({ ...sceneInputFromDesign({ truss: c.truss, params: {}, walls: c.walls, wallDesign: c.wd }), extras: c.b.extras });
      const { span, length } = c.b.resolved.geometry;
      const beams = item(m.items, 'beams');
      const end = item(m.items, 'beams:end');
      const posts = item(m.items, 'posts');
      const beamX = beams.instances.map((p) => p.position[0]).sort((a, b) => a - b);
      const endY = end.instances.map((p) => p.position[1]).sort((a, b) => a - b);
      const bracing = c.b.extras.bracing ?? [];
      expect(bracing.length).toBeGreaterThan(0);
      const plane = (e: (typeof bracing)[number]): { axis: 'x' | 'y'; v: number; centre: number } => {
        const xs = e.points.map((p) => p.x);
        const ys = e.points.map((p) => p.y);
        const onX = Math.max(...xs) - Math.min(...xs) < 1e-6;
        const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / a.length;
        if (onX) {
          const v = xs[0]!;
          return { axis: 'x', v, centre: v < span / 2 ? beamX[0]! : beamX[1]! };
        }
        const v = mean(ys);
        return { axis: 'y', v, centre: v < length / 2 ? endY[0]! : endY[1]! };
      };
      const knees = bracing.filter((e) => e.kind === 'knee-brace');
      expect(knees.length).toBeGreaterThan(0);
      for (const e of knees) {
        const p = plane(e);
        expect(p.v, e.id).toBeCloseTo(p.centre, 6);
      }
      // gussets: one plate on the centre plane (steel), or a pair symmetric about it (wood)
      const g = bracing.filter((e) => e.kind === 'gusset');
      if (o.name === 'steel direct weld') expect(g.length).toBe(0);
      else expect(g.length).toBeGreaterThan(0);
      if (o.name === 'wood') {
        const groups = new Map<string, number[]>();
        for (const e of g) {
          const key = e.id.replace(/-[ab]$/, '');
          const p = plane(e);
          groups.set(key, [...(groups.get(key) ?? []), p.v - p.centre]);
        }
        for (const [k, offs] of groups) {
          expect(offs.length, k).toBe(2);
          expect(offs[0]! + offs[1]!, k).toBeCloseTo(0, 6);
        }
      } else {
        for (const e of g) {
          const p = plane(e);
          expect(p.v, e.id).toBeCloseTo(p.centre, 6);
        }
      }
      // brace ends within the post width (across the wall) and the beam width
      const postT = posts.size![0];
      const postX = [...new Set(posts.instances.map((p) => p.position[0]))].sort((a, b) => a - b);
      for (const e of knees.filter((q) => plane(q).axis === 'x')) {
        const px = plane(e).v < span / 2 ? postX[0]! : postX[postX.length - 1]!;
        const half = e.thickness / 2;
        // within the face of the post (a brace thicker than the beam overhangs symmetrically about the beam centre plane, by half the difference at most)
        const allowance = Math.max(0, e.thickness - beams.size![0]) / 2;
        expect(Math.abs(plane(e).v - px) + half, e.id).toBeLessThanOrEqual(postT / 2 + allowance + 1e-6);
        // and within the width of the beam
        expect(Math.abs(plane(e).v - plane(e).centre) + half, e.id).toBeLessThanOrEqual(beams.size![0] / 2 + allowance + 1e-6);
      }
    });
  }

  it('the eccentricity between the post and the beam centre lines is noted when the sizes differ', () => {
    const c = chain({ material: 'wood', which: 'wind' });
    const sizes = c.b.post!;
    const beamB = c.b.extras.endBeam?.width ?? 3;
    if (Math.abs(sizes.t - beamB) > 1e-6) expect(c.b.lateral.notes.join(' ')).toMatch(/centre lines .* in apart/);
  });
});
