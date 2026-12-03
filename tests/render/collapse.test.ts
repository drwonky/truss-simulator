import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { buildVizFrame, registerVizModes, type VizFrame } from '@/viz';
import { DEFAULT_SKETCH_STYLE } from '@/render/sketch';
import { builtInTemplates } from '@/templates';
import {
  MAX_SPEED,
  ROLLER_ROD,
  buildCollapseModel,
  createCollapseSim,
  defaultFailureMembers,
  pieceCommands,
  sceneCommands,
  translateCommands,
  type CollapseFailure,
  type CollapseModel,
  type MatterLib,
} from '@/render/collapse';

const require = createRequire(import.meta.url);
const Matter = require('phaser/src/physics/matter-js/CustomMain') as MatterLib;

let frame: VizFrame;
beforeAll(() => {
  registerVizModes();
  const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
  if (!out.ok) throw new Error(out.error);
  frame = buildVizFrame(out.run, out.truss, {
    mode: 'tensionCompression',
    view: 'envelope',
    exaggeration: 'auto',
    showDeflected: false,
    showUndeformedGhost: false,
    showLoads: true,
    showReactions: true,
    showForceLabels: false,
    loadFactor: 1,
    selected: null,
  });
});

const tcL: CollapseFailure = { node: 'tcL', members: ['TCL.2', 'TCL.3', 'W1'], atLoadFactor: 0.5 };

describe('collapse model', () => {
  let model: CollapseModel;
  beforeAll(() => {
    model = buildCollapseModel(frame, tcL);
  });

  it('has one body per member with the right centre, angle and length (world, y down)', () => {
    expect(model.bodies).toHaveLength(frame.members.length);
    for (const m of frame.members) {
      const b = model.bodies.find((x) => x.member === m.member)!;
      const a = m.centerline[0]!;
      const e = m.centerline[m.centerline.length - 1]!;
      expect(b.x).toBeCloseTo((a.x + e.x) / 2, 6);
      expect(b.y).toBeCloseTo(-(a.y + e.y) / 2, 6);
      expect(b.length).toBeCloseTo(Math.hypot(e.x - a.x, e.y - a.y), 6);
      expect(Math.cos(b.angle)).toBeCloseTo((e.x - a.x) / b.length, 6);
      expect(Math.sin(b.angle)).toBeCloseTo(-(e.y - a.y) / b.length, 6);
      expect(b.thickness).toBe(m.depth);
    }
  });

  it('loaded members are heavier than unloaded ones', () => {
    const top = model.bodies.find((b) => b.member === 'TCL.2')!;
    const web = model.bodies.find((b) => b.member === 'W1')!;
    expect(top.loadFactor).toBeGreaterThan(web.loadFactor);
    expect(web.loadFactor).toBe(1);
  });

  it('connects the members at every joint, except those released at the failed node', () => {
    const released = new Set(tcL.members.map((m) => `m:${m}`));
    for (const c of model.constraints.filter((k) => k.kind === 'joint' && k.id.startsWith('j:'))) {
      if (c.node === tcL.node) {
        expect(released.has(c.bodyA!)).toBe(false);
        expect(released.has(c.bodyB)).toBe(false);
      }
    }
    for (const n of model.nodes) {
      const joined = new Set<string>();
      for (const c of model.constraints) if (c.id.startsWith('j:') && c.node === n.node) [c.bodyA!, c.bodyB].forEach((b) => joined.add(b));
      const expected = n.failed ? n.members.filter((m) => !tcL.members.includes(m)) : n.members;
      if (expected.length > 1) for (const m of expected) expect(joined.has(`m:${m}`)).toBe(true);
      else expect(joined.size).toBe(0);
    }
    // the unfailed joints each connect all their members with (members - 1) pins
    const peak = model.nodes.find((n) => n.node === 'peak')!;
    expect(model.constraints.filter((c) => c.id.startsWith('j:peak'))).toHaveLength(peak.members.length - 1);
  });

  it('welds chords that run straight through a joint into one rigid piece', () => {
    const group = (m: string): number => model.bodies.find((b) => b.member === m)!.group;
    expect(group('TCL.1')).toBe(group('TCL.2')); // straight through the heel
    expect(group('TCR.1')).not.toBe(group('TCL.3')); // the peak is a real bend
    expect(group('TCL.2')).not.toBe(group('TCL.3')); // released at the failed joint
    expect(group('BC.1')).toBe(group('BC.2'));
    expect(group('W1')).not.toBe(group('BC.1')); // webs are pinned, never welded
  });

  it('fixes the supports: a pin to the world, a roller on a long vertical rod', () => {
    const pin = model.constraints.find((c) => c.id === 's:heelL')!;
    expect(pin).toMatchObject({ kind: 'pin', bodyA: null, length: 0 });
    expect(pin.pointA.x).toBeCloseTo(0, 6);
    expect(pin.pointA.y).toBeCloseTo(-3.5, 6);
    const roller = model.constraints.find((c) => c.id === 's:heelR')!;
    expect(roller).toMatchObject({ kind: 'roller', bodyA: null, length: ROLLER_ROD });
    expect(roller.pointA.x).toBeCloseTo(336, 6);
  });

  it('does not hold released members at a failed support', () => {
    const m = buildCollapseModel(frame, { node: 'heelL', members: ['BC.1', 'TCL.1', 'TCL.2'], atLoadFactor: 0.5 });
    expect(m.constraints.some((c) => c.id === 's:heelL')).toBe(false);
    expect(m.constraints.some((c) => c.id === 's:heelR')).toBe(true);
  });

  it('puts the floor below the lowest point of the truss and the supports', () => {
    for (const b of model.bodies) {
      const reach = Math.abs(Math.sin(b.angle)) * (b.length / 2) + Math.abs(Math.cos(b.angle)) * (b.thickness / 2);
      expect(model.floor.top).toBeGreaterThan(b.y + reach);
    }
    for (const s of model.supports) expect(model.floor.top).toBeGreaterThan(s.at.y);
    expect(model.walls).toHaveLength(2);
    expect(model.floor.x0).toBeLessThan(0);
    expect(model.floor.x1).toBeGreaterThan(336);
  });

  it('never makes members collide with the ones they touch', () => {
    const w1 = model.bodies.find((b) => b.member === 'W1')!;
    const bc2 = model.bodies.find((b) => b.member === 'BC.2')!;
    expect(w1.mask & bc2.category).toBe(0);
    expect(bc2.mask & w1.category).toBe(0);
    for (const b of model.bodies) expect(b.mask & 1).toBe(1); // everything hits the ground
  });

  it('flies the failed joint\'s bolts and kicks the released members', () => {
    expect(model.bolts.length).toBeGreaterThan(0);
    for (const b of model.bolts) expect(b.vy).toBeLessThan(0);
    expect(model.bodies.filter((b) => b.released).map((b) => b.member).sort()).toEqual([...tcL.members].sort());
    expect(model.bodies.find((b) => b.member === 'W1')!.kick.y).toBeGreaterThan(0);
  });

  it('defaultFailureMembers releases all but one chord at a joint', () => {
    const rel = defaultFailureMembers(frame, 'bcL');
    expect(rel.length).toBe(3);
    expect(rel).not.toContain('BC.1');
    expect(defaultFailureMembers(frame, 'nowhere')).toEqual([]);
  });
});

describe('collapse drawing', () => {
  it('draws each member in its own coordinates around its centre, and the scene without the truss', () => {
    const model = buildCollapseModel(frame, tcL);
    const pieces = pieceCommands(frame, model, DEFAULT_SKETCH_STYLE);
    expect(pieces.size).toBe(model.bodies.length);
    for (const b of model.bodies) {
      const cmds = pieces.get(b.id)!;
      expect(cmds.length).toBeGreaterThan(0);
      for (const c of cmds) {
        expect(c.kind).not.toBe('text');
        const pts = c.kind === 'stroke' ? c.points : c.kind === 'fill' ? c.polygon : [];
        for (const p of pts) expect(Math.hypot(p.x, p.y)).toBeLessThan(b.length / 2 + 30);
      }
    }
    const scene = sceneCommands(frame, model, DEFAULT_SKETCH_STYLE);
    expect(scene.length).toBeGreaterThan(20);
    expect(scene.every((c) => c.kind !== 'text')).toBe(true);
    expect(translateCommands([{ kind: 'fill', polygon: [{ x: 1, y: 2 }], color: '#000000', alpha: 1, layer: 1 }], 3, 4)[0]).toMatchObject({ polygon: [{ x: 4, y: 6 }] });
  });
});

describe('collapse simulation', () => {
  const run = (model: CollapseModel): ReturnType<typeof createCollapseSim> => {
    const sim = createCollapseSim(Matter, model);
    for (let t = 0; t < 4500; t += 16) sim.advance(16);
    return sim;
  };

  it('a failed joint lets the pieces fall onto the floor and then the simulation stops', () => {
    const model = buildCollapseModel(frame, tcL);
    const sim = run(model);
    expect(sim.done).toBe(true);
    expect(sim.time).toBeLessThanOrEqual(3700);
    const w1 = model.bodies.find((b) => b.member === 'W1')!;
    const moved = sim.pose(w1.id)!;
    expect(Math.hypot(moved.x - w1.x, moved.y - w1.y) + Math.abs(moved.angle - w1.angle)).toBeGreaterThan(20);
    for (const b of model.bodies) {
      const p = sim.pose(b.id)!;
      expect(Number.isFinite(p.x + p.y + p.angle)).toBe(true);
      expect(p.y).toBeLessThan(model.floor.top + 2); // nothing sinks into the floor
    }
    // the pinned heel stays where it was
    const heel = model.constraints.find((c) => c.id === 's:heelL')!;
    const holder = model.bodies.find((b) => b.id === heel.bodyB)!;
    const hp = sim.pose(holder.id)!;
    const c = Math.cos(hp.angle - holder.angle);
    const s = Math.sin(hp.angle - holder.angle);
    const px = hp.x + heel.pointB.x * c - heel.pointB.y * s;
    const py = hp.y + heel.pointB.x * s + heel.pointB.y * c;
    expect(Math.hypot(px - heel.pointA.x, py - heel.pointA.y)).toBeLessThan(2);
  });

  it('an intact truss on its supports stays put', () => {
    const model = buildCollapseModel(frame, { node: 'nowhere', members: [], atLoadFactor: 0.5 });
    const sim = createCollapseSim(Matter, model);
    for (let t = 0; t < 1500; t += 16) sim.advance(16);
    for (const b of model.bodies) {
      const p = sim.pose(b.id)!;
      expect(Math.hypot(p.x - b.x, p.y - b.y)).toBeLessThan(4);
    }
  });
});

describe('collapse with real bolted failures', () => {
  const settings = {
    mode: 'tensionCompression',
    view: 'envelope',
    exaggeration: 'auto',
    showDeflected: false,
    showUndeformedGhost: false,
    showLoads: true,
    showReactions: true,
    showForceLabels: false,
    loadFactor: 0.6,
    selected: null,
  } as const;

  for (const template of builtInTemplates) {
    it(`${template.id}: both heels and the peak fail without anything leaving the scene`, () => {
      const out = runPipeline({
        templateId: template.id,
        params: {},
        loads: defaultLoadInputs(),
        connection: 'bolted',
        bolt: { diameter: 0.5, perPiece: 1, plateThickness: 0.25 },
      });
      if (!out.ok || !out.joints) throw new Error('pipeline failed');
      const f = buildVizFrame(out.run, out.truss, settings, out.joints);
      const supports = f.supports.slice().sort((a, b) => a.at.x - b.at.x);
      const peak = f.joints.slice().sort((a, b) => b.at.y - a.at.y)[0]!;
      const targets = [supports[0]!.node, supports[supports.length - 1]!.node, peak.node];
      const cases: CollapseFailure[] = targets.flatMap((node) => {
        const check = out.joints!.envelope.find((c) => c.node === node);
        const worst = check?.pieces.slice().sort((a, b) => b.ratio - a.ratio)[0];
        return worst ? [{ node, members: [...worst.members], atLoadFactor: 0.5 }] : [];
      });
      if (f.failure) cases.push(f.failure); // the one the app would animate
      expect(cases.length).toBeGreaterThan(0);

      const xs = f.joints.map((j) => j.at.x);
      const span = Math.max(...xs) - Math.min(...xs);
      for (const failure of cases) {
        const model = buildCollapseModel(f, failure);
        const sim = createCollapseSim(Matter, model);
        const top = Math.min(...model.bodies.map((b) => b.y - b.length / 2));
        for (let t = 0; t < 4500 && !sim.done; t += 16) {
          sim.advance(16);
          for (const b of model.bodies) {
            const p = sim.pose(b.id)!;
            const where = `${template.id} ${failure.node}/${failure.members.join('+')} ${b.member}`;
            expect(p.x, where).toBeGreaterThan(Math.min(...xs) - span);
            expect(p.x, where).toBeLessThan(Math.max(...xs) + span);
            expect(p.y, where).toBeGreaterThan(top - 0.25 * span);
            expect(p.y, where).toBeLessThan(model.floor.top + 2);
          }
        }
        const where = `${template.id} ${failure.node}`;
        expect(sim.peakSpeed, where).toBeLessThan(MAX_SPEED); // never needed the safety limit
        expect(sim.done, where).toBe(true);
        expect(sim.speed, where).toBeLessThan(1); // pieces are (nearly) at rest
      }
    });
  }
});
