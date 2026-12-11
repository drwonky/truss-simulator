import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import { defaultLoadInputs } from '@/loads';
import { buildVizFrame, registerVizModes, type VizFrame } from '@/viz';
import { DEFAULT_SKETCH_STYLE } from '@/render/sketch';
import { builtInTemplates } from '@/templates';
import {
  EVENT_SPACING_MS,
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

  it('connects the members at every joint, except those released at the failed node once the event has played', () => {
    const released = new Set(tcL.members.map((m) => `m:${m}`));
    const step = model.plan[0]!;
    expect(step).toMatchObject({ kind: 'joint', node: 'tcL', time: 0 });
    expect(new Set(step.released)).toEqual(released);
    // before the event every joint is pinned; the event removes the pins of the released members
    const dropped = new Set(step.drop);
    const after = model.constraints.filter((c) => !dropped.has(c.id)).concat(step.add);
    for (const c of after.filter((k) => k.kind === 'joint' && k.id.startsWith('j:'))) {
      if (c.node === tcL.node) {
        expect(released.has(c.bodyA!)).toBe(false);
        expect(released.has(c.bodyB)).toBe(false);
      }
    }
    for (const n of model.nodes) {
      const joined = new Set<string>();
      for (const c of after) if (c.id.startsWith('j:') && c.node === n.node) [c.bodyA!, c.bodyB].forEach((b) => joined.add(b));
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
    expect(group('TCL.2')).toBe(group('TCL.3')); // a joint that lets go leaves the board whole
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
    expect(m.plan[0]!.drop).toContain('s:heelL');
    expect(m.plan[0]!.add.some((c) => c.id.startsWith('s:heelL'))).toBe(false);
    expect(m.plan[0]!.drop).not.toContain('s:heelR');
    expect(m.constraints.some((c) => c.id === 's:heelR')).toBe(true);
  });

  it('moves the support to the member that stays when the one holding it lets go', () => {
    // the heel joint holds the top chord (first) and the bottom chord; the top chord lets go
    const m = buildCollapseModel(frame, { node: 'heelL', members: ['TCL.1', 'TCL.2'], atLoadFactor: 0.5 });
    const hold = m.constraints.find((c) => c.id === 's:heelL')!;
    const step = m.plan[0]!;
    expect(step.drop).toContain('s:heelL');
    const again = step.add.find((c) => c.id.startsWith('s:heelL'))!;
    expect(again).toMatchObject({ kind: 'pin', bodyA: null });
    expect(again.bodyB).not.toBe(hold.bodyB);
    expect(again.bodyB).toBe('m:BC.1');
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

      const xs = [...f.joints.map((j) => j.at.x), ...f.supports.map((sp) => sp.at.x)]; // supports too: A-frame heels have no joint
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
        // pieces are (nearly) at rest; the A-frame's rafters stay wedged against each other and keep jittering
        if (template.id !== 'a-frame') expect(sim.speed, where).toBeLessThan(1);
      }
    });
  }
});

describe('collapse of a failure sequence (progressive analysis)', () => {
  const bolt = { diameter: 0.5, perPiece: 1, plateThickness: 0.25 };
  let seqFrame: VizFrame;
  let events: NonNullable<VizFrame['failures']>['events'];
  beforeAll(() => {
    const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs(), connection: 'bolted', bolt });
    if (!out.ok || !out.joints) throw new Error('pipeline failed');
    seqFrame = buildVizFrame(
      out.run,
      out.truss,
      {
        mode: 'tensionCompression',
        view: 'envelope',
        exaggeration: 'auto',
        showDeflected: false,
        showUndeformedGhost: false,
        showLoads: true,
        showReactions: true,
        showForceLabels: false,
        loadFactor: 0.2,
        selected: null,
      },
      out.joints,
      out.progressive,
    );
    events = seqFrame.failures!.events;
  });

  const lengthOf = (m: VizFrame['members'][number]): number => {
    let l = 0;
    for (let i = 1; i < m.centerline.length; i++) l += Math.hypot(m.centerline[i]!.x - m.centerline[i - 1]!.x, m.centerline[i]!.y - m.centerline[i - 1]!.y);
    return l;
  };

  it('the frame carries the whole sequence and ends in a collapse', () => {
    expect(events.length).toBeGreaterThan(3);
    expect(events[0]!.kind).toBe('joint');
    expect(events.some((e) => e.kind === 'member')).toBe(true);
    expect(seqFrame.failures!.status).toBe('collapse');
    expect(seqFrame.failure).toMatchObject({ node: events[0]!.node, atLoadFactor: events[0]!.atLoadFactor });
  });

  it('plays the events 0.35 s apart, in order', () => {
    const model = buildCollapseModel(seqFrame, { events });
    expect(model.plan).toHaveLength(events.length);
    model.plan.forEach((p, k) => {
      expect(p.index).toBe(k);
      expect(p.time).toBeCloseTo(k * EVENT_SPACING_MS, 6);
      expect(p.kind).toBe(events[k]!.kind);
    });
  });

  it('cuts a member that breaks into two bodies at the break point, welded until it breaks', () => {
    const brk = events.findIndex((e) => e.kind === 'member');
    const e = events[brk]!;
    const member = seqFrame.members.find((m) => m.member === e.members[0])!;
    const model = buildCollapseModel(seqFrame, { events });
    const step = model.plan[brk]!;
    expect(step.split).toBeDefined();
    const a = model.bodies.find((b) => b.id === step.split!.a)!;
    const b = model.bodies.find((x) => x.id === step.split!.b)!;
    expect(a.parent).toBe(member.member);
    expect(b.parent).toBe(member.member);
    expect(b.member).toBe(`${member.member}@1`);
    // one more body than members, the pieces together are as long as the member, and they are one board at first
    expect(model.bodies).toHaveLength(seqFrame.members.length + new Set(events.filter((x) => x.kind === 'member').map((x) => x.members[0])).size);
    expect(a.length + b.length).toBeCloseTo(lengthOf(member), 3);
    expect(a.group).toBe(b.group);
    expect(a.order).toBeLessThan(b.order);
    // the break point is the shared end of the two pieces (world: y down)
    const end = { x: a.x + (Math.cos(a.angle) * a.length) / 2, y: a.y + (Math.sin(a.angle) * a.length) / 2 };
    const start = { x: b.x - (Math.cos(b.angle) * b.length) / 2, y: b.y - (Math.sin(b.angle) * b.length) / 2 };
    expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeLessThan(0.01);
    expect(Math.hypot(step.at.x - end.x, step.at.y - end.y)).toBeLessThan(0.01);
    // the cut is not a joint: no pin between the pieces
    expect(model.constraints.some((c) => c.bodyA === a.id && c.bodyB === b.id)).toBe(false);
    // pieces are drawn separately
    const pieces = pieceCommands(seqFrame, model, DEFAULT_SKETCH_STYLE);
    expect(pieces.get(a.id)!.length).toBeGreaterThan(0);
    expect(pieces.get(b.id)!.length).toBeGreaterThan(0);
  });

  it('breaks the board in the simulation when its event plays, and everything ends up down on the floor and walls', () => {
    const model = buildCollapseModel(seqFrame, { events, status: 'collapse' });
    const sim = createCollapseSim(Matter, model);
    const boardsAtStart = sim.boards;
    const brk = model.plan.find((p) => p.split)!;
    const a = model.bodies.find((b) => b.id === brk.split!.a)!;
    const b = model.bodies.find((x) => x.id === brk.split!.b)!;
    const gap = (): number => {
      const pa = sim.pose(a.id)!;
      const pb = sim.pose(b.id)!;
      const ea = { x: pa.x + (Math.cos(pa.angle) * a.length) / 2, y: pa.y + (Math.sin(pa.angle) * a.length) / 2 };
      const sb = { x: pb.x - (Math.cos(pb.angle) * b.length) / 2, y: pb.y - (Math.sin(pb.angle) * b.length) / 2 };
      return Math.hypot(ea.x - sb.x, ea.y - sb.y);
    };
    expect(gap()).toBeLessThan(0.5); // intact
    const xs = model.bodies.map((q) => q.x);
    const span = Math.max(...xs) - Math.min(...xs);
    const top = Math.min(...model.bodies.map((q) => q.y - q.length / 2));
    let peak = 0;
    for (let t = 0; t < 9000 && !sim.done; t += 16) {
      sim.advance(16);
      if (sim.time < brk.time - 40) expect(gap()).toBeLessThan(1.5);
      for (const q of model.bodies) {
        const p = sim.pose(q.id)!;
        expect(p.x).toBeGreaterThan(Math.min(...xs) - span);
        expect(p.x).toBeLessThan(Math.max(...xs) + span);
        expect(p.y).toBeGreaterThan(top - 0.25 * span);
        expect(p.y).toBeLessThan(model.floor.top + 2);
      }
      peak = Math.max(peak, sim.peakSpeed);
    }
    expect(sim.played).toBe(model.plan.length);
    expect(sim.boards).toBeGreaterThan(boardsAtStart); // the break made more boards
    expect(gap()).toBeGreaterThan(1);
    expect(sim.done).toBe(true);
    expect(sim.speed).toBeLessThan(1);
    expect(peak).toBeLessThan(MAX_SPEED);
    // collapsed: the pieces are, on the whole, much lower than they started (y is down), near the floor
    const lower = model.bodies.map((q) => sim.pose(q.id)!.y - q.y);
    const mean = lower.reduce((s, v) => s + v, 0) / lower.length;
    const rise = Math.max(...model.bodies.map((q) => q.y)) - top; // truss height incl. chords
    expect(mean).toBeGreaterThan(0.3 * rise);
    // ...and nothing stands up any more: the highest point is back down near the level of the supports
    const reach = (q: (typeof model.bodies)[number], y: number, angle: number): number =>
      y - Math.abs(Math.sin(angle)) * (q.length / 2) - Math.abs(Math.cos(angle)) * (q.thickness / 2);
    const finalTop = Math.min(...model.bodies.map((q) => reach(q, sim.pose(q.id)!.y, sim.pose(q.id)!.angle)));
    const supportY = model.supports[0]!.at.y;
    expect(finalTop).toBeGreaterThan(top + 0.6 * (supportY - top));
  });

  it('is deterministic: the same sequence gives the same final poses', () => {
    const fin = (): string => {
      const model = buildCollapseModel(seqFrame, { events });
      const sim = createCollapseSim(Matter, model);
      for (let t = 0; t < 9000 && !sim.done; t += 16) sim.advance(16);
      return model.bodies.map((b) => `${sim.pose(b.id)!.x.toFixed(4)},${sim.pose(b.id)!.y.toFixed(4)}`).join(';');
    };
    expect(fin()).toBe(fin());
  });
});
