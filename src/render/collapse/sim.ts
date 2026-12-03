/**
 * Runs a CollapseModel in Matter.js. The Matter library is passed in (the app uses the copy bundled
 * with Phaser, `Phaser.Physics.Matter.Matter`), so this module has no Phaser dependency and tests can
 * run it in node.
 */
import type { Pt } from '@/viz/types';
import { BOLT_CATEGORY, GROUND_CATEGORY, type CollapseModel } from './model';

/** The slice of Matter.js used here. */
interface MBody {
  position: Pt;
  velocity: Pt;
  angle: number;
  speed: number;
  angularSpeed: number;
  angularVelocity: number;
}
interface MWorld {
  gravity: { x: number; y: number; scale: number };
  world: unknown;
}
export interface MatterLib {
  Engine: { create(options: object): MWorld; update(engine: MWorld, delta: number): unknown };
  Bodies: { rectangle(x: number, y: number, w: number, h: number, options: object): MBody; circle(x: number, y: number, r: number, options: object): MBody };
  Body: { setVelocity(body: MBody, v: Pt): void; setAngularVelocity(body: MBody, w: number): void };
  Composite: { add(world: unknown, item: unknown): unknown };
  Constraint: { create(options: object): unknown };
}

/** Speed limits (Matter units per 1/60 s step): inches and radians. A fall from 100 inches reaches about 7. */
export const MAX_SPEED = 12;
export const MAX_SPIN = 0.25;

export interface CollapseSimOptions {
  /** Gravity in Matter units (1 = 1000 inches / s^2; real gravity is 0.386). Default 0.8. */
  gravity?: number;
  /** Fixed physics step, ms. Default 1000 / 120. */
  stepMs?: number;
  /** Stop after this long, ms (default 3600). */
  durationMs?: number;
}

export interface Pose {
  x: number;
  y: number;
  angle: number;
}

export interface CollapseSim {
  /** Advance by real elapsed time (fixed sub-steps inside). No-op once done. */
  advance(dtMs: number): void;
  /** Current pose of each member body (by body id) and each bolt (by index). */
  pose(id: string): Pose | undefined;
  bolt(i: number): Pose | undefined;
  /** Elapsed simulated time, ms. */
  readonly time: number;
  /** Fastest body speed seen so far, and right now (Matter units per 1/60 s step), before the safety limit. */
  readonly peakSpeed: number;
  readonly speed: number;
  /** True once the run time is over or everything came to rest: the pieces stay where they are. */
  readonly done: boolean;
}

export function createCollapseSim(M: MatterLib, model: CollapseModel, options: CollapseSimOptions = {}): CollapseSim {
  const stepMs = options.stepMs ?? 1000 / 120;
  const duration = options.durationMs ?? 3600;
  const engine = M.Engine.create({ positionIterations: 10, velocityIterations: 8, constraintIterations: 8, enableSleeping: false });
  engine.gravity.y = options.gravity ?? 0.8;

  // Members welded together (a chord running straight through joints) are one long board: a single
  // rectangle spanning the group, with the same weight as its members. The constraints and the
  // velocity act on it; each member's pose follows from it.
  const initial = new Map(model.bodies.map((b) => [b.id, b]));
  const groups = new Map<number, string[]>();
  for (const b of model.bodies) groups.set(b.group, [...(groups.get(b.group) ?? []), b.id]);
  interface Rigid {
    body: MBody;
    x0: number;
    y0: number;
    angle0: number;
  }
  const rigids = new Map<string, Rigid>();
  for (const ids of groups.values()) {
    const members = ids.map((id) => initial.get(id)!);
    // the two end points farthest apart give the board's length and direction
    const ends = members.flatMap((m) => [-1, 1].map((k) => ({ x: m.x + (k * Math.cos(m.angle) * m.length) / 2, y: m.y + (k * Math.sin(m.angle) * m.length) / 2 })));
    let a = ends[0]!;
    let b = ends[1]!;
    let best = -1;
    for (const p of ends) for (const q of ends) if (Math.hypot(p.x - q.x, p.y - q.y) > best) [a, b, best] = [p, q, Math.hypot(p.x - q.x, p.y - q.y)];
    const length = Math.max(best, 1e-3);
    const thickness = Math.max(...members.map((m) => m.thickness));
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const angle = members.length === 1 ? members[0]!.angle : Math.atan2(b.y - a.y, b.x - a.x);
    const weight = members.reduce((sum, m) => sum + m.length * m.thickness * m.loadFactor, 0);
    const first = members[0]!;
    const body = M.Bodies.rectangle(cx, cy, length, thickness, {
      angle,
      density: (0.001 * weight) / (length * thickness),
      friction: 0.7,
      frictionStatic: 1,
      frictionAir: 0.004,
      restitution: 0.08,
      slop: 0.3,
      collisionFilter: { category: first.category, mask: first.mask, group: 0 },
    });
    M.Body.setVelocity(body, { x: first.kick.x, y: first.kick.y });
    M.Composite.add(engine.world, body);
    for (const m of members) rigids.set(m.id, { body, x0: cx, y0: cy, angle0: angle });
  }
  // Pose of a member: carried along with its board's movement and turn.
  const memberPose = (id: string): Pose | undefined => {
    const r = rigids.get(id);
    const m = initial.get(id);
    if (!r || !m) return undefined;
    const turn = r.body.angle - r.angle0;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const dx = m.x - r.x0;
    const dy = m.y - r.y0;
    return { x: r.body.position.x + dx * c - dy * s, y: r.body.position.y + dx * s + dy * c, angle: m.angle + turn };
  };
  const floorH = 200;
  const floor = M.Bodies.rectangle((model.floor.x0 + model.floor.x1) / 2, model.floor.top + floorH / 2, model.floor.x1 - model.floor.x0, floorH, {
    isStatic: true,
    friction: 0.8,
    collisionFilter: { category: GROUND_CATEGORY, mask: 0xffffffff, group: 0 },
  });
  M.Composite.add(engine.world, floor);
  for (const w of model.walls) {
    const h = Math.max(1, w.bottom - w.top);
    M.Composite.add(
      engine.world,
      M.Bodies.rectangle(w.x, w.top + h / 2, w.half * 2, h, {
        isStatic: true,
        friction: 0.8,
        collisionFilter: { category: GROUND_CATEGORY, mask: 0xffffffff, group: 0 },
      }),
    );
  }

  // Constraint points are offsets from a member's centre; re-express them from its board's centre.
  const offsetFrom = (id: string, p: Pt): Pt => {
    const r = rigids.get(id)!;
    const m = initial.get(id)!;
    return { x: m.x + p.x - r.x0, y: m.y + p.y - r.y0 };
  };
  for (const c of model.constraints) {
    const a = c.bodyA ? rigids.get(c.bodyA) : undefined;
    const b = rigids.get(c.bodyB);
    if (!b || (c.bodyA && !a) || a?.body === b.body) continue; // welded to itself: nothing to hold
    M.Composite.add(
      engine.world,
      M.Constraint.create({
        ...(a ? { bodyA: a.body } : {}),
        pointA: c.bodyA ? offsetFrom(c.bodyA, c.pointA) : c.pointA,
        bodyB: b.body,
        pointB: offsetFrom(c.bodyB, c.pointB),
        length: c.length,
        stiffness: c.stiffness,
        damping: 0.02,
      }),
    );
  }

  const bolts: MBody[] = model.bolts.map((p) => {
    const body = M.Bodies.circle(p.x, p.y, p.radius, {
      density: 0.01,
      restitution: 0.45,
      friction: 0.4,
      collisionFilter: { category: BOLT_CATEGORY, mask: GROUND_CATEGORY, group: 0 },
    });
    M.Body.setVelocity(body, { x: p.vx, y: p.vy });
    M.Composite.add(engine.world, body);
    return body;
  });

  let time = 0;
  let acc = 0;
  let done = false;
  let calm = 0;
  let peak = 0;
  let now = 0;
  const all = [...new Set([...rigids.values()].map((r) => r.body))];
  const pose = (b: MBody | undefined): Pose | undefined => (b ? { x: b.position.x, y: b.position.y, angle: b.angle } : undefined);

  return {
    advance(dtMs) {
      if (done) return;
      acc += Math.min(dtMs, 50);
      while (acc >= stepMs && !done) {
        acc -= stepMs;
        time += stepMs;
        M.Engine.update(engine, stepMs);
        // Safety net: nothing may ever move fast enough to leave the scene.
        now = 0;
        for (const b of all) {
          peak = Math.max(peak, b.speed);
          now = Math.max(now, b.speed);
          if (b.speed > MAX_SPEED) M.Body.setVelocity(b, { x: (b.velocity.x * MAX_SPEED) / b.speed, y: (b.velocity.y * MAX_SPEED) / b.speed });
          if (b.angularSpeed > MAX_SPIN) M.Body.setAngularVelocity(b, Math.sign(b.angularVelocity) * MAX_SPIN);
        }
        // Everything at rest for a while after the main fall: stop early.
        const moving = all.some((b) => b.speed > 0.05 || b.angularSpeed > 0.002);
        calm = moving ? 0 : calm + stepMs;
        if (time >= duration || (time > 1200 && calm > 400)) done = true;
      }
    },
    pose: memberPose,
    bolt: (i) => pose(bolts[i]),
    get time() {
      return time;
    },
    get peakSpeed() {
      return peak;
    },
    get speed() {
      return now;
    },
    get done() {
      return done;
    },
  };
}
