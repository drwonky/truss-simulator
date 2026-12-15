/**
 * Runs a CollapseModel in Matter.js. The Matter library is passed in (the app uses the copy bundled
 * with Phaser, `Phaser.Physics.Matter.Matter`), so this module has no Phaser dependency and tests can
 * run it in node.
 *
 * Members welded together (a chord running straight through joints) are one long rigid board. The
 * model's plan is played as the clock runs: a joint event removes pins (and kicks the released
 * boards, spawns the joint's bolts); a member event cuts the board holding the two pieces in two,
 * each half continuing with the velocity of its own centre.
 */
import type { Pt } from '@/viz/types';
import { BOLT_CATEGORY, GROUND_CATEGORY, type CollapseConstraint, type CollapseModel, type CollapsePlan } from './model';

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
  Composite: { add(world: unknown, item: unknown): unknown; remove(world: unknown, item: unknown): unknown };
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
  /** Stop after this long, ms (default: 3600 after the last event of the plan, at least 3600). */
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
  /** Current pose of each member body (by body id) and each bolt (by index; undefined until it shears off). */
  pose(id: string): Pose | undefined;
  bolt(i: number): Pose | undefined;
  /** Elapsed simulated time, ms. */
  readonly time: number;
  /** Fastest body speed seen so far, and right now (Matter units per 1/60 s step), before the safety limit. */
  readonly peakSpeed: number;
  readonly speed: number;
  /** How many steps of the plan have been played. */
  readonly played: number;
  /** Number of separate rigid boards right now (grows with every break). */
  readonly boards: number;
  /** True once the run time is over or everything came to rest: the pieces stay where they are. */
  readonly done: boolean;
}

interface Rigid {
  body: MBody;
  /** Member body ids carried by this board. */
  ids: string[];
}

export function createCollapseSim(M: MatterLib, model: CollapseModel, options: CollapseSimOptions = {}): CollapseSim {
  const stepMs = options.stepMs ?? 1000 / 120;
  const lastEvent = Math.max(0, ...model.plan.map((p) => p.time));
  const duration = options.durationMs ?? lastEvent + 3600;
  const engine = M.Engine.create({ positionIterations: 10, velocityIterations: 8, constraintIterations: 8, enableSleeping: false });
  engine.gravity.y = options.gravity ?? 0.8;

  const initial = new Map(model.bodies.map((b) => [b.id, b]));
  const groups = new Map<number, string[]>();
  for (const b of model.bodies) groups.set(b.group, [...(groups.get(b.group) ?? []), b.id]);

  const rigidOf = new Map<string, Rigid>();
  /** Pose of a member relative to its board: offset in the board's own axes, and the turn. */
  const rel = new Map<string, { dx: number; dy: number; da: number }>();
  const boards = new Set<Rigid>();

  /** Pose of a member now: its board's position and turn applied to its place on the board. */
  const memberPose = (id: string): Pose | undefined => {
    const r = rigidOf.get(id);
    const q = rel.get(id);
    if (!r || !q) return undefined;
    const a = r.body.angle;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return { x: r.body.position.x + q.dx * c - q.dy * s, y: r.body.position.y + q.dx * s + q.dy * c, angle: a + q.da };
  };

  /**
   * One rigid board carrying the given members, which sit at the given poses: a single rectangle
   * spanning them, with the same weight as its members.
   */
  const createBoard = (ids: string[], poseOf: (id: string) => Pose, v: Pt, w: number): Rigid => {
    const members = ids.map((id) => initial.get(id)!);
    const poses = ids.map((id) => poseOf(id));
    // the two end points farthest apart give the board's length and direction
    const pts = members.flatMap((m, i) =>
      [-1, 1].map((k) => ({ x: poses[i]!.x + (k * Math.cos(poses[i]!.angle) * m.length) / 2, y: poses[i]!.y + (k * Math.sin(poses[i]!.angle) * m.length) / 2 })),
    );
    let a = pts[0]!;
    let b = pts[1]!;
    let best = -1;
    for (const p of pts) for (const q of pts) if (Math.hypot(p.x - q.x, p.y - q.y) > best) [a, b, best] = [p, q, Math.hypot(p.x - q.x, p.y - q.y)];
    const length = Math.max(best, 1e-3);
    const thickness = Math.max(...members.map((m) => m.thickness));
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const angle = members.length === 1 ? poses[0]!.angle : Math.atan2(b.y - a.y, b.x - a.x);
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
      // pieces of one welded board (before and after it breaks) never collide with each other
      collisionFilter: { category: first.category, mask: first.mask, group: -(first.group + 1) },
    });
    M.Body.setVelocity(body, v);
    M.Body.setAngularVelocity(body, w);
    M.Composite.add(engine.world, body);
    const rigid: Rigid = { body, ids: [...ids] };
    boards.add(rigid);
    ids.forEach((id, i) => {
      const p = poses[i]!;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const ox = p.x - cx;
      const oy = p.y - cy;
      rel.set(id, { dx: ox * c + oy * s, dy: -ox * s + oy * c, da: p.angle - angle });
      rigidOf.set(id, rigid);
    });
    return rigid;
  };

  const startPose = (id: string): Pose => {
    const m = initial.get(id)!;
    return { x: m.x, y: m.y, angle: m.angle };
  };
  for (const ids of groups.values()) createBoard(ids, startPose, { x: 0, y: 0 }, 0);

  const floorH = 200;
  const ground = { category: GROUND_CATEGORY, mask: 0xffffffff, group: 0 };
  M.Composite.add(
    engine.world,
    M.Bodies.rectangle((model.floor.x0 + model.floor.x1) / 2, model.floor.top + floorH / 2, model.floor.x1 - model.floor.x0, floorH, {
      isStatic: true,
      friction: 0.8,
      collisionFilter: ground,
    }),
  );
  for (const w of model.walls) {
    const h = Math.max(1, w.bottom - w.top);
    M.Composite.add(
      engine.world,
      M.Bodies.rectangle(w.x, w.top + h / 2, w.half * 2, h, { isStatic: true, friction: 0.8, collisionFilter: ground }),
    );
  }

  /* ---- constraints ---- */
  // Constraint points are offsets (at the start orientation) from a member's centre; the anchor is
  // worked out from where the member is now, so constraints can be (re)made at any moment.
  const anchor = (id: string, p: Pt): { body: MBody; offset: Pt } => {
    const pose = memberPose(id)!;
    const turn = pose.angle - initial.get(id)!.angle;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const body = rigidOf.get(id)!.body;
    return { body, offset: { x: pose.x + p.x * c - p.y * s - body.position.x, y: pose.y + p.x * s + p.y * c - body.position.y } };
  };
  interface Live {
    spec: CollapseConstraint;
    /** The Matter constraint; null while both ends sit on the same board (nothing to hold). */
    handle: unknown;
  }
  const live = new Map<string, Live>();
  const make = (spec: CollapseConstraint): unknown => {
    const a = spec.bodyA ? rigidOf.get(spec.bodyA) : undefined;
    const b = rigidOf.get(spec.bodyB);
    if (!b || (spec.bodyA && !a) || a === b) return null;
    const pa = spec.bodyA ? anchor(spec.bodyA, spec.pointA) : null;
    const pb = anchor(spec.bodyB, spec.pointB);
    const handle = M.Constraint.create({
      ...(pa ? { bodyA: pa.body } : {}),
      pointA: pa ? pa.offset : spec.pointA,
      bodyB: pb.body,
      pointB: pb.offset,
      length: spec.length,
      stiffness: spec.stiffness,
      damping: 0.02,
    });
    M.Composite.add(engine.world, handle);
    return handle;
  };
  const unmake = (l: Live): void => {
    if (l.handle) M.Composite.remove(engine.world, l.handle);
    l.handle = null;
  };
  const addSpec = (spec: CollapseConstraint): void => {
    live.set(spec.id, { spec, handle: make(spec) });
  };
  model.constraints.forEach(addSpec);

  /* ---- bolts ---- */
  const bolts: (MBody | undefined)[] = model.bolts.map(() => undefined);
  const spawnBolts = (time: number): void => {
    model.bolts.forEach((p, i) => {
      if (bolts[i] || p.time > time) return;
      const body = M.Bodies.circle(p.x, p.y, p.radius, {
        density: 0.01,
        restitution: 0.45,
        friction: 0.4,
        collisionFilter: { category: BOLT_CATEGORY, mask: GROUND_CATEGORY, group: 0 },
      });
      M.Body.setVelocity(body, { x: p.vx, y: p.vy });
      M.Composite.add(engine.world, body);
      bolts[i] = body;
    });
  };

  /* ---- the plan ---- */
  const split = (aId: string, bId: string): void => {
    const old = rigidOf.get(aId);
    if (!old || old !== rigidOf.get(bId)) return;
    const cut = initial.get(aId)!.order;
    const sideA = old.ids.filter((id) => initial.get(id)!.order <= cut);
    const sideB = old.ids.filter((id) => initial.get(id)!.order > cut);
    if (sideA.length === 0 || sideB.length === 0) return;
    const poses = new Map(old.ids.map((id) => [id, memberPose(id)!]));
    const poseOf = (id: string): Pose => poses.get(id)!;
    const { velocity: v, angularVelocity: w, position: c0 } = old.body;
    const at = { ...c0 };
    const vOld = { ...v };
    // Every constraint touching the old board is remade on the new boards.
    const mine = new Set(old.ids);
    const touching = [...live.values()].filter((l) => mine.has(l.spec.bodyB) || (l.spec.bodyA !== null && mine.has(l.spec.bodyA)));
    for (const l of touching) unmake(l);
    M.Composite.remove(engine.world, old.body);
    boards.delete(old);
    for (const side of [sideA, sideB]) {
      // centre of the new board, to give it the velocity of that point on the old one
      const ends = side.flatMap((id) => {
        const p = poseOf(id);
        const m = initial.get(id)!;
        return [-1, 1].map((k) => ({ x: p.x + (k * Math.cos(p.angle) * m.length) / 2, y: p.y + (k * Math.sin(p.angle) * m.length) / 2 }));
      });
      const cx = ends.reduce((s, p) => s + p.x, 0) / ends.length;
      const cy = ends.reduce((s, p) => s + p.y, 0) / ends.length;
      const rx = cx - at.x;
      const ry = cy - at.y;
      createBoard(side, poseOf, { x: vOld.x - w * ry, y: vOld.y + w * rx }, w);
    }
    for (const l of touching) l.handle = make(l.spec);
    // constraints that sat dormant (both ends on one board) may now have something to hold
    for (const l of live.values()) if (!l.handle) l.handle = make(l.spec);
  };

  let played = 0;
  const play = (p: CollapsePlan): void => {
    for (const id of p.drop) {
      const l = live.get(id);
      if (l) {
        unmake(l);
        live.delete(id);
      }
    }
    p.add.forEach(addSpec);
    for (const k of p.kicks) {
      const r = rigidOf.get(k.body);
      if (r) M.Body.setVelocity(r.body, { x: r.body.velocity.x + k.kick.x, y: r.body.velocity.y + k.kick.y });
    }
    if (p.split) split(p.split.a, p.split.b);
    played++;
  };
  const fire = (time: number): void => {
    while (played < model.plan.length && model.plan[played]!.time <= time) play(model.plan[played]!);
    spawnBolts(time);
  };

  let time = 0;
  let acc = 0;
  let done = false;
  let calm = 0;
  let peak = 0;
  let now = 0;
  const pose = (b: MBody | undefined): Pose | undefined => (b ? { x: b.position.x, y: b.position.y, angle: b.angle } : undefined);
  fire(0);

  return {
    advance(dtMs) {
      if (done) return;
      acc += Math.min(dtMs, 50);
      while (acc >= stepMs && !done) {
        acc -= stepMs;
        time += stepMs;
        fire(time);
        M.Engine.update(engine, stepMs);
        // Safety net: nothing may ever move fast enough to leave the scene.
        now = 0;
        for (const { body: b } of boards) {
          peak = Math.max(peak, b.speed);
          now = Math.max(now, b.speed);
          if (b.speed > MAX_SPEED) M.Body.setVelocity(b, { x: (b.velocity.x * MAX_SPEED) / b.speed, y: (b.velocity.y * MAX_SPEED) / b.speed });
          if (b.angularSpeed > MAX_SPIN) M.Body.setAngularVelocity(b, Math.sign(b.angularVelocity) * MAX_SPIN);
        }
        // Everything at rest for a while after the main fall: stop early.
        let moving = false;
        for (const { body: b } of boards) if (b.speed > 0.05 || b.angularSpeed > 0.002) moving = true;
        calm = moving ? 0 : calm + stepMs;
        const over = played >= model.plan.length && time > Math.max(1200, lastEvent + 1200) && calm > 400;
        if (time >= duration || over) done = true;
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
    get played() {
      return played;
    },
    get boards() {
      return boards.size;
    },
    get done() {
      return done;
    },
  };
}
