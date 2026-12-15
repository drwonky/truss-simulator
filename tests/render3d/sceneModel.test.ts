import { describe, expect, it } from 'vitest';
import { defaultWallInput, type WallInput } from '@/design/walls';
import { builtInTemplates, defaultParams, getTemplate } from '@/templates';
import type { TemplateParams } from '@/templates';
import { sceneInputFromDesign } from '@/render3d/adapter';
import {
  buildSceneModel,
  evenPositions,
  placeholderFootings,
  quatFromBasis,
  rotate,
  type SceneInput,
  type SceneItem,
  type Vec3,
} from '@/render3d/sceneModel';
import { DEFAULT_EXAGGERATION, shakeAmplitude, shakeOffset, swayFactor } from '@/render3d/shake';

function designInput(templateId = 'fink', walls: WallInput = defaultWallInput(), extra: TemplateParams = {}): SceneInput {
  const t = getTemplate(templateId)!;
  const params = t.normalize({ ...defaultParams(t.paramSchema), ...extra });
  const truss = t.build(params);
  return sceneInputFromDesign({ truss, params, walls, wallDesign: null });
}

const byId = (items: SceneItem[], id: string): SceneItem => {
  const it = items.find((i) => i.id === id);
  if (!it) throw new Error(`no item ${id}`);
  return it;
};

describe('scene model: layout helpers', () => {
  it('spreads floor(length / spacing) + 1 members from margin to margin', () => {
    const p = evenPositions(480, 24, 0.75);
    expect(p).toHaveLength(21);
    expect(p[0]).toBeCloseTo(0.75);
    expect(p.at(-1)).toBeCloseTo(479.25);
    expect(evenPositions(100, 24, 0.75)).toHaveLength(5); // not a multiple: still first and last at the ends
    expect(evenPositions(10, 24, 0.75)).toEqual([5]);
  });

  it('quaternion from a basis rotates the local axes onto it', () => {
    const q = quatFromBasis([0, 1, 0], [0, 0, 1], [1, 0, 0]);
    const v = rotate(q, [1, 0, 0]);
    expect(v[0]).toBeCloseTo(0);
    expect(v[1]).toBeCloseTo(1);
    expect(v[2]).toBeCloseTo(0);
    const w = rotate(q, [0, 0, 1]);
    expect(w[0]).toBeCloseTo(1);
  });
});

describe('scene model: stud wall building', () => {
  const input = designInput();
  const m = buildSceneModel(input);
  const b = input.building;

  it('has floor(length / spacing) + 1 trusses with the first and last at the gable ends', () => {
    expect(m.counts.trusses).toBe(Math.floor(b.length / b.trussSpacing) + 1);
    const items = m.items.filter((i) => i.layer === 'trusses');
    expect(items.length).toBeGreaterThan(3);
    for (const it of items) expect(it.instances).toHaveLength(m.counts.trusses);
    const ys = items[0]!.instances.map((i) => i.position[1]);
    expect(ys[0]!).toBeLessThan(2);
    expect(b.length - ys.at(-1)!).toBeLessThan(2);
  });

  it('spans the building: the truss bearings are the span apart, overhangs reach past the walls', () => {
    const xs = m.items.filter((i) => i.layer === 'trusses').flatMap((i) => i.profile!.map((p) => p.x));
    const bottom = m.items.filter((i) => i.id.startsWith('truss:') && i.color === 'chord').length;
    expect(bottom).toBeGreaterThan(0);
    expect(Math.min(...xs)).toBeCloseTo(-b.overhangLeft, 0);
    expect(Math.max(...xs)).toBeCloseTo(b.span + b.overhangRight, 0);
    expect(b.span).toBeGreaterThan(100);
  });

  it('puts z = 0 at the top of the foundation: walls start at 0, trusses at the eave, footings below', () => {
    const studs = byId(m.items, 'studs:long');
    const [, , sz] = studs.size!;
    const z0 = studs.instances[0]!.position[2] - sz / 2;
    expect(z0).toBeCloseTo(1.5); // sits on the bottom plate, which sits at z = 0
    const plates = byId(m.items, 'plates:long');
    expect(Math.min(...plates.instances.map((i) => i.position[2])) - 0.75).toBeCloseTo(0);
    expect(Math.max(...plates.instances.map((i) => i.position[2])) + 0.75).toBeCloseTo(b.eaveHeight);
    const lowest = Math.min(...m.items.filter((i) => i.layer === 'trusses').flatMap((i) => i.profile!.map((p) => p.y)));
    // The trimmed overhang tails dip below the bearing line; the bottom chord sits on the eave height.
    expect(lowest).toBeLessThan(b.eaveHeight);
    // The flat bottom chord sits on the eave height: its underside is the truss bearing line.
    const flat = m.items.filter((i) => i.layer === 'trusses' && i.profile!.every((p) => Math.abs(p.y - b.eaveHeight - 1.75) < 2));
    expect(flat.length).toBeGreaterThan(0);
    // ... and it runs from wall face to wall face: the extents equal the span.
    const fx = flat.flatMap((i) => i.profile!.map((p) => p.x));
    expect(Math.abs(Math.min(...fx))).toBeLessThan(2);
    expect(Math.abs(Math.max(...fx) - b.span)).toBeLessThan(2);
    for (const f of m.items.filter((i) => i.layer === 'foundation')) {
      const depth = f.size![2];
      expect(f.instances[0]!.position[2] + depth / 2).toBeCloseTo(0);
    }
    expect(m.bounds.min[2]).toBeCloseTo(-8);
    expect(m.bounds.max[2]).toBeGreaterThan(b.eaveHeight);
    expect(m.bounds.max[2]).toBeLessThanOrEqual(b.ridgeHeight + 3); // the ridge cap of the roof covering stands a little above the chords
  });

  it('counts the studs: both long walls, and the end walls between their corner studs', () => {
    const nLong = Math.floor(b.length / 16) + 1;
    const nEnd = Math.floor(b.span / 16) + 1;
    expect(m.counts.studs).toBe(2 * nLong + 2 * (nEnd - 2));
    expect(byId(m.items, 'studs:long').instances).toHaveLength(2 * nLong);
    expect(m.counts.posts).toBe(0);
  });

  it('uses the stud spacing of the wall input', () => {
    const w = defaultWallInput();
    w.stud.spacing = 24;
    const mm = buildSceneModel(designInput('fink', w));
    expect(mm.counts.studs).toBeLessThan(m.counts.studs);
  });

  it('places a 16 in x 8 in strip footing under each of the four walls', () => {
    const f = placeholderFootings(input);
    expect(f).toHaveLength(4);
    expect(m.counts.footings).toBe(4);
    for (const s of f) {
      expect(s.kind).toBe('strip');
      expect(s.width).toBe(16);
      expect(s.depth).toBe(8);
    }
    const left = f.find((s) => s.id === 'footing-left')!;
    const right = f.find((s) => s.id === 'footing-right')!;
    const half = byId(m.items, 'plates:long').size![0] / 2; // the wall's centre line
    expect(left.x0).toBeCloseTo(half);
    expect(left.y1 - left.y0).toBeCloseTo(b.length);
    expect(right.x0).toBeCloseTo(b.span - half);
    const front = f.find((s) => s.id === 'footing-front')!;
    expect(front.y0).toBeCloseTo(half);
    expect(front.x1).toBeGreaterThan(front.x0);
  });

  it('shows the wall sheathing (a stud wall is always sheathed) and roof strips on every top chord', () => {
    expect(m.items.some((i) => i.layer === 'wallSheathing')).toBe(true);
    expect(m.items.filter((i) => i.layer === 'roofSheathing').length).toBeGreaterThanOrEqual(2);
    for (const i of m.items.filter((x) => x.layer === 'roofSheathing')) expect(i.depth).toBeCloseTo(b.length);
  });

  it('draws a grade plane at z = 0 that stays out of the bounds', () => {
    const g = byId(m.items, 'ground');
    expect(g.instances[0]!.position[2]).toBeLessThanOrEqual(0);
    expect(m.bounds.max[0]).toBeLessThan(b.span + 100);
  });
});

describe('scene model: post and beam building', () => {
  const walls = defaultWallInput();
  walls.option = 'postBeam';
  const input = designInput('fink', walls);
  const m = buildSceneModel(input);
  const b = input.building;

  it('counts the posts along both long walls, corner posts included', () => {
    expect(b.postSpacing).toBe(96);
    expect(m.counts.posts).toBe(2 * (Math.floor(b.length / 96) + 1));
    const posts = byId(m.items, 'posts');
    const ys = posts.instances.map((i) => i.position[1]);
    expect(Math.min(...ys)).toBeLessThan(5);
    expect(b.length - Math.max(...ys)).toBeLessThan(5);
    expect(m.counts.studs).toBe(0);
  });

  it('puts a beam on each long wall at the eave height', () => {
    const beams = byId(m.items, 'beams');
    expect(beams.instances).toHaveLength(2);
    const [, , d] = beams.size!;
    expect(beams.instances[0]!.position[2] + d / 2).toBeCloseTo(b.eaveHeight);
  });

  it('puts a 24 x 24 x 12 in pad footing under each post', () => {
    const f = placeholderFootings(input);
    expect(f).toHaveLength(m.counts.posts);
    for (const p of f) {
      expect(p.kind).toBe('spread');
      expect([p.width, p.length, p.depth]).toEqual([24, 24, 12]);
    }
    const posts = byId(m.items, 'posts').instances.map((i) => `${i.position[0].toFixed(1)},${i.position[1].toFixed(1)}`).sort();
    expect(f.map((p) => `${p.x0.toFixed(1)},${p.y0.toFixed(1)}`).sort()).toEqual(posts);
  });

  it('open post and beam has no wall sheathing; the sheathed variant fills the bays', () => {
    expect(b.wallSystem).toBe('post-beam-open');
    expect(m.items.some((i) => i.layer === 'wallSheathing')).toBe(false);
    const w2 = defaultWallInput();
    w2.option = 'postBeam';
    w2.postBeam.sheathing = 'sheathed';
    const m2 = buildSceneModel(designInput('fink', w2));
    expect(m2.items.some((i) => i.layer === 'wallSheathing')).toBe(true);
  });

  it('uses steel colours for a steel post and beam', () => {
    const w = defaultWallInput();
    w.option = 'postBeam';
    w.postBeam.system = 'steel';
    const mm = buildSceneModel(designInput('fink', w));
    expect(byId(mm.items, 'posts').color).toBe('steel');
    expect(byId(mm.items, 'beams').color).toBe('steel');
  });
});

describe('scene model: extras from the building design', () => {
  const base = designInput();

  it('draws supplied footings instead of the placeholders', () => {
    const m = buildSceneModel({
      ...base,
      extras: { footings: [{ id: 'f1', kind: 'spread', x0: 100, y0: 50, x1: 100, y1: 50, width: 30, length: 40, depth: 14 }] },
    });
    expect(m.counts.footings).toBe(1);
    const f = byId(m.items, 'footing:f1');
    expect(f.size).toEqual([30, 40, 14]);
    expect(f.instances[0]!.position).toEqual([100, 50, -7]);
  });

  it('orients a strip footing along its centre line', () => {
    const m = buildSceneModel({ ...base, extras: { footings: [{ id: 's', kind: 'strip', x0: 0, y0: 0, x1: 0, y1: 100, width: 16, length: 100, depth: 8 }] } });
    const f = byId(m.items, 'footing:s');
    expect(f.size![0]).toBeCloseTo(100);
    const dir = rotate(f.instances[0]!.quaternion, [1, 0, 0]);
    expect(Math.abs(dir[1])).toBeCloseTo(1);
  });

  it('places connectors at their base reaction and counts the ones it cannot place', () => {
    const m = buildSceneModel({
      ...base,
      extras: {
        reactions: { points: [{ id: 'p1', x: 10, y: 20, kind: 'holddown', loads: {} }], lines: [] },
        connectors: [
          { id: 'c1', at: 'p1', kind: 'holddown', label: 'HDU4', embedment: 8, footprint: { width: 3, length: 4 }, ratio: 0.5 },
          { id: 'c2', at: 'nowhere', kind: 'anchor-bolt', label: 'AB', embedment: 7, footprint: { width: 1, length: 1 }, ratio: 0.2 },
        ],
      },
    });
    expect(m.counts.connectors).toBe(1);
    expect(m.counts.connectorsSkipped).toBe(1);
    const c = byId(m.items, 'connector:c1');
    // A hold-down is a plate on the side face of the post at the reaction, not a box centred in it.
    expect(c.instances[0]!.position[1]).toBe(20);
    expect(Math.abs(c.instances[0]!.position[0] - 10)).toBeGreaterThan(1);
    expect(c.color).toBe('galvanized');
  });

  it('draws knee braces as members, gussets and sheathing as plates', () => {
    const m = buildSceneModel({
      ...base,
      extras: {
        bracing: [
          { id: 'k', kind: 'knee-brace', points: [{ x: 0, y: 100, z: 90 }, { x: 0, y: 130, z: 120 }], thickness: 3, width: 3.5, material: 'wood' },
          { id: 'g', kind: 'gusset', points: [{ x: 0, y: 100, z: 90 }, { x: 0, y: 112, z: 90 }, { x: 0, y: 100, z: 102 }], thickness: 0.25, width: 12, material: 'steel' },
          { id: 's', kind: 'sheathing', points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 48, z: 0 }, { x: 0, y: 48, z: 96 }, { x: 0, y: 0, z: 96 }], thickness: 0.4375, width: 48, material: 'wood' },
        ],
      },
    });
    const k = byId(m.items, 'bracing:k');
    expect(k.kind).toBe('box');
    expect(k.size![0]).toBeCloseTo(Math.hypot(30, 30));
    const g = byId(m.items, 'bracing:g');
    expect(g.kind).toBe('extrude');
    expect(g.color).toBe('plate');
    const s = byId(m.items, 'bracing:s');
    expect(s.translucent).toBe(true);
    // The plate's profile keeps its real size in its own plane.
    const xs = s.profile!.map((p) => p.x);
    const ys = s.profile!.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs) + (Math.max(...ys) - Math.min(...ys))).toBeCloseTo(48 + 96);
  });
});

describe('scene model: every template', () => {
  it.each(builtInTemplates.map((t) => t.id))('%s builds a scene with all its boards', (id) => {
    const input = designInput(id);
    const m = buildSceneModel(input);
    const truss = m.items.filter((i) => i.layer === 'trusses');
    expect(truss.length).toBeGreaterThanOrEqual(2);
    expect(m.counts.trusses).toBe(Math.floor(input.building.length / input.building.trussSpacing) + 1);
    for (const i of truss) expect(i.profile!.length).toBeGreaterThanOrEqual(3);
    expect(m.bounds.max[2]).toBeGreaterThan(input.building.eaveHeight);
  });
});

describe('shake', () => {
  const resp = { periodS: 0.5, driftIn: { transverse: 0.4, longitudinal: 0.2 } };

  it('amplitude is the drift times the exaggeration (20x by default)', () => {
    expect(DEFAULT_EXAGGERATION).toBe(20);
    expect(shakeAmplitude(resp, 'transverse', 20)).toBeCloseTo(8);
    expect(shakeAmplitude(resp, 'longitudinal', 10)).toBeCloseTo(2);
  });

  it('is a sinusoid of the fundamental period', () => {
    expect(shakeOffset(resp, 'transverse', 20, 0)).toBeCloseTo(0);
    expect(shakeOffset(resp, 'transverse', 20, 0.125)).toBeCloseTo(8);
    expect(shakeOffset(resp, 'transverse', 20, 0.25)).toBeCloseTo(0);
    expect(shakeOffset(resp, 'transverse', 20, 0.375)).toBeCloseTo(-8);
    expect(shakeOffset(resp, 'transverse', 20, 0.5)).toBeCloseTo(shakeOffset(resp, 'transverse', 20, 0));
  });

  it('racks the walls linearly and moves everything above the eave rigidly', () => {
    expect(swayFactor(-10, 96)).toBe(0);
    expect(swayFactor(0, 96)).toBe(0);
    expect(swayFactor(48, 96)).toBeCloseTo(0.5);
    expect(swayFactor(96, 96)).toBe(1);
    expect(swayFactor(150, 96)).toBe(1);
  });

  it('a negative drift or exaggeration never inverts the motion', () => {
    expect(shakeAmplitude({ ...resp, driftIn: { transverse: -1, longitudinal: 0 } }, 'transverse', 20)).toBe(0);
  });
});

describe('scene model: positions are finite', () => {
  it('no NaN anywhere', () => {
    const m = buildSceneModel(designInput());
    const all: Vec3[] = m.items.flatMap((i) => i.instances.map((x) => x.position));
    for (const p of all) for (const v of p) expect(Number.isFinite(v)).toBe(true);
    for (const v of [...m.bounds.min, ...m.bounds.max]) expect(Number.isFinite(v)).toBe(true);
  });
});
