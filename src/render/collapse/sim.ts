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
}
interface MWorld {
  gravity: { x: number; y: number; scale: number };
  world: unknown;
}
export interface MatterLib {
  Engine: { create(options: object): MWorld; update(engine: MWorld, delta: number): unknown };
  Bodies: { rectangle(x: number, y: number, w: number, h: number, options: object): MBody; circle(x: number, y: number, r: number, options: object): MBody };
  Body: { setVelocity(body: MBody, v: Pt): void; create(options: object): MBody };
  Composite: { add(world: unknown, item: unknown): unknown };
  Constraint: { create(options: object): unknown };
}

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
  /** True once the run time is over or everything came to rest: the pieces stay where they are. */
  readonly done: boolean;
}

export function createCollapseSim(M: MatterLib, model: CollapseModel, options: CollapseSimOptions = {}): CollapseSim {
  const stepMs = options.stepMs ?? 1000 / 120;
  const duration = options.durationMs ?? 3600;
  const engine = M.Engine.create({ positionIterations: 10, velocityIterations: 8, constraintIterations: 8, enableSleeping: false });
  engine.gravity.y = options.gravity ?? 0.8;

  // One rectangle per member; members welded together (a chord running through joints) become the
  // parts of one compound body, which is what the constraints and the velocity act on.
  const initial = new Map(model.bodies.map((b) => [b.id, b]));
  const rects = new Map<string, MBody>();
  const parents = new Map<string, MBody>();
  const groups = new Map<number, string[]>();
  for (const b of model.bodies) {
    rects.set(
      b.id,
      M.Bodies.rectangle(b.x, b.y, b.length, b.thickness, {
        angle: b.angle,
        density: 0.001 * b.loadFactor,
        friction: 0.7,
        frictionStatic: 1,
        frictionAir: 0.004,
        restitution: 0.08,
        slop: 0.3,
        collisionFilter: { category: b.category, mask: b.mask, group: 0 },
      }),
    );
    groups.set(b.group, [...(groups.get(b.group) ?? []), b.id]);
  }
  for (const ids of groups.values()) {
    const parts = ids.map((id) => rects.get(id)!);
    // Matter only checks the compound's own filter (not its parts'): any bit of its members' categories, and only what all of them accept.
    const members = ids.map((id) => initial.get(id)!);
    const filter = {
      category: members.reduce((a, m) => (a | m.category) >>> 0, 0),
      mask: members.reduce((a, m) => (a & m.mask) >>> 0, 0xffffffff),
      group: 0,
    };
    const parent =
      parts.length === 1
        ? parts[0]!
        : M.Body.create({ parts, friction: 0.7, frictionStatic: 1, frictionAir: 0.004, restitution: 0.08, collisionFilter: filter });
    const first = model.bodies.find((b) => b.id === ids[0])!;
    M.Body.setVelocity(parent, { x: first.kick.x, y: first.kick.y });
    for (const id of ids) parents.set(id, parent);
    M.Composite.add(engine.world, parent);
  }
  // Pose of a member: its own part's position, the angle it started at turned by how far its body has turned.
  const turned = new Map<MBody, number>();
  for (const p of new Set(parents.values())) turned.set(p, p.angle);
  const memberPose = (id: string): Pose | undefined => {
    const part = rects.get(id);
    const parent = parents.get(id);
    const b = initial.get(id);
    if (!part || !parent || !b) return undefined;
    return { x: part.position.x, y: part.position.y, angle: b.angle + parent.angle - turned.get(parent)! };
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

  // Constraint points are offsets from a member's centre; re-express them from its body's centre.
  const offsetFrom = (id: string, p: Pt): Pt => {
    const part = rects.get(id)!;
    const parent = parents.get(id)!;
    return { x: part.position.x + p.x - parent.position.x, y: part.position.y + p.y - parent.position.y };
  };
  for (const c of model.constraints) {
    const a = c.bodyA ? parents.get(c.bodyA) : undefined;
    const b = parents.get(c.bodyB);
    if (!b || (c.bodyA && !a) || a === b) continue; // welded to itself: nothing to hold
    M.Composite.add(
      engine.world,
      M.Constraint.create({
        ...(a ? { bodyA: a } : {}),
        pointA: c.bodyA ? offsetFrom(c.bodyA, c.pointA) : c.pointA,
        bodyB: b,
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
  const all = [...new Set(parents.values())];
  const pose = (b: MBody | undefined): Pose | undefined => (b ? { x: b.position.x, y: b.position.y, angle: b.angle } : undefined);

  return {
    advance(dtMs) {
      if (done) return;
      acc += Math.min(dtMs, 50);
      while (acc >= stepMs && !done) {
        acc -= stepMs;
        time += stepMs;
        M.Engine.update(engine, stepMs);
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
    get done() {
      return done;
    },
  };
}
