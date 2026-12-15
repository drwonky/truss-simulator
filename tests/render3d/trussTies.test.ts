import { describe, expect, it } from 'vitest';
import { defaultWallInput } from '@/design/walls';
import { defaultParams, getTemplate } from '@/templates';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { buildSceneModel, type SceneInput, type SceneItem } from '@/render3d/sceneModel';
import type { FoundationConnector } from '@/building/contract';

type Box = { min: [number, number, number]; max: [number, number, number] };

function input(steelTruss: boolean, steelBeam: boolean, kind: FoundationConnector['kind'] = 'truss-tie'): SceneInput {
  const t = getTemplate('fink')!;
  const params = t.normalize({ ...defaultParams(t.paramSchema) });
  const truss = t.build(params);
  const walls = defaultWallInput();
  walls.option = 'postBeam';
  const base = sceneInputFromDesign({ truss, params, walls, wallDesign: null });
  const pieces = steelTruss ? base.truss.pieces.map((p) => ({ ...p, steel: true })) : base.truss.pieces;
  const connector: FoundationConnector = { id: 'tie-truss-left', at: 'truss-left', kind, label: 'tie', embedment: 0, footprint: { width: kind === 'weld' ? 2 : 3.5, length: 4 }, ratio: 0.3, ...(kind === 'weld' ? { plateThickness: 0.1875 } : {}) };
  return {
    ...base,
    building: { ...base.building, wallSystem: 'post-beam' as never },
    truss: { ...base.truss, pieces },
    postBeam: { postT: 4, postW: 4, beamB: 4, beamD: 8, steel: steelBeam },
    extras: { connectors: [connector], reactions: { points: [{ id: 'truss-left', x: 1.75, y: 1, kind: 'post', loads: {} }], lines: [] } },
  };
}

const boxesOf = (it: SceneItem): Box[] => it.instances.map((i) => ({ min: [i.position[0] - it.size![0] / 2, i.position[1] - it.size![1] / 2, i.position[2] - it.size![2] / 2], max: [i.position[0] + it.size![0] / 2, i.position[1] + it.size![1] / 2, i.position[2] + it.size![2] / 2] }));
const overlap = (a: Box, b: Box, tol = 0.001): boolean => [0, 1, 2].every((k) => a.min[k]! < b.max[k]! - tol && b.min[k]! < a.max[k]! - tol);

function inside(poly: { x: number; y: number }[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const p = poly[i]!;
    const q = poly[j]!;
    if (p.y > y !== q.y > y && x < ((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x) c = !c;
  }
  return c;
}

/** True when the box cuts into an extruded truss piece (the footprint of the box in the truss plane against the outline, over the thickness). */
function cutsTruss(m: ReturnType<typeof buildSceneModel>, b: Box): boolean {
  for (const it of m.items.filter((i) => i.layer === 'trusses')) {
    for (const inst of it.instances) {
      const y0 = inst.position[1] - it.depth! / 2;
      const y1 = inst.position[1] + it.depth! / 2;
      if (!(b.min[1] < y1 - 0.001 && y0 < b.max[1] - 0.001)) continue;
      for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
        const x = b.min[0] + 0.002 + ((b.max[0] - b.min[0] - 0.004) * i) / 6;
        const z = b.min[2] + 0.002 + ((b.max[2] - b.min[2] - 0.004) * j) / 6;
        if (inside(it.profile!, x, z)) return true;
      }
    }
  }
  return false;
}

function check(kind: FoundationConnector['kind'], steelTruss: boolean, steelBeam: boolean): { m: ReturnType<typeof buildSceneModel>; ties: SceneItem[] } {
  const m = buildSceneModel(input(steelTruss, steelBeam, kind));
  const ties = m.items.filter((i) => i.id.startsWith('connector:tie-truss-left'));
  return { m, ties };
}

describe('truss ties in the scene', () => {
  it('a wood hurricane tie at every truss bearing on both walls, galvanized, on the faces and in nothing', () => {
    const { m, ties } = check('truss-tie', false, false);
    expect(m.counts.connectors).toBe(m.counts.trusses * 2);
    expect(ties.length).toBe(2);
    for (const it of ties) {
      expect(it.color).toBe('galvanized');
      expect(it.instances.length).toBe(m.counts.trusses * 2);
    }
    const beams = m.items.filter((i) => i.id === 'beams').flatMap(boxesOf);
    expect(beams.length).toBe(2);
    const chordFaces = new Set(m.items.filter((i) => i.layer === 'trusses').flatMap((i) => i.instances.flatMap((x) => [x.position[1] - i.depth! / 2, x.position[1] + i.depth! / 2])));
    for (const it of ties) {
      for (const b of boxesOf(it)) {
        expect(cutsTruss(m, b)).toBe(false);
        for (const beam of beams) expect(overlap(b, beam)).toBe(false);
      }
    }
    // The truss leg lies on a chord face within 0.1 in
    for (const b of boxesOf(ties[0]!)) {
      const nearFace = [...chordFaces].some((f) => Math.abs(b.min[1] - f) < 0.1 || Math.abs(b.max[1] - f) < 0.1);
      expect(nearFace).toBe(true);
    }
  });

  it('a steel truss on a steel beam: welded tie plates on both sides of every bearing and weld beads, in the steel colour', () => {
    const { m, ties } = check('weld', true, true);
    expect(ties.map((t) => t.id).sort()).toEqual(['connector:tie-truss-left', 'connector:tie-truss-left:leg', 'connector:tie-truss-left:weld']);
    for (const it of ties) expect(it.color).toBe('steel');
    // Two plates per bearing, two bearings per truss.
    expect(ties[0]!.instances.length).toBe(m.counts.trusses * 2 * 2);
    expect(ties[1]!.instances.length).toBe(m.counts.trusses * 2 * 2);
    expect(m.counts.connectors).toBe(m.counts.trusses * 2);
    const beams = m.items.filter((i) => i.id === 'beams').flatMap(boxesOf);
    for (const it of ties) for (const b of boxesOf(it)) {
      expect(cutsTruss(m, b)).toBe(false);
      for (const beam of beams) expect(overlap(b, beam)).toBe(false);
    }
    // No box of a tie sits inside another tie box.
    const all = ties.flatMap(boxesOf);
    const plates = [...boxesOf(ties[0]!), ...boxesOf(ties[1]!)];
    for (const [i, a] of plates.entries()) for (const b of plates.slice(i + 1)) expect(overlap(a, b)).toBe(false);
    expect(all.length).toBeGreaterThan(0);
  });

  it('a steel truss on a wood wall: a galvanized clip angle at every bearing', () => {
    const { m, ties } = check('clip-angle', true, false);
    expect(ties.length).toBe(2);
    for (const it of ties) {
      expect(it.color).toBe('galvanized');
      expect(it.instances.length).toBe(m.counts.trusses * 2);
      for (const b of boxesOf(it)) expect(cutsTruss(m, b)).toBe(false);
    }
  });

  it('other connectors: hold-down and post base are on the faces of the post, not inside it', () => {
    const base = input(false, false);
    const m = buildSceneModel({
      ...base,
      extras: {
        reactions: { points: [{ id: 'p1', x: 0, y: 0, kind: 'holddown', loads: {} }], lines: [] },
        connectors: [
          { id: 'hd', at: 'p1', kind: 'holddown', label: 'HDU4', embedment: 8, footprint: { width: 3, length: 4 }, ratio: 0.5 },
          { id: 'pb', at: 'p1', kind: 'post-base', label: 'ABU44', embedment: 0, footprint: { width: 4, length: 4 }, ratio: 0.5 },
        ],
      },
    });
    const posts = m.items.filter((i) => i.id.startsWith('posts')).flatMap(boxesOf);
    for (const id of ['connector:hd', 'connector:pb']) {
      const it = m.items.find((i) => i.id === id)!;
      expect(it.color).toBe('galvanized');
      for (const b of boxesOf(it)) for (const p of posts) expect(overlap(b, p)).toBe(false);
    }
  });
});
