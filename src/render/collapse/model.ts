/**
 * Structural collapse model: a VizFrame (+ the failing joint) -> plain data describing rigid bodies,
 * joint constraints, a floor and flying bolts. Pure (no Phaser / Matter), so it can be unit tested;
 * `sim.ts` turns it into a physics simulation and `animation.ts` draws it.
 *
 * Coordinates are world coordinates: inches, y DOWN (a model point (x, y) becomes (x, -y)), the same
 * as the draw commands, so the bodies line up with the drawn truss.
 */
import type { MemberId, MemberRole, NodeId } from '@/model/types';
import type { Pt, VizFrame, VizMember } from '@/viz/types';
import { createRng } from '@/render/sketch/rng';

/** Which joint lets go, and which of its members are released (VizFrame.failure). */
export interface CollapseFailure {
  node: NodeId;
  members: MemberId[];
  atLoadFactor: number;
}

export interface CollapseBody {
  /** Unique id, `m:<member>`. */
  id: string;
  member: MemberId;
  role: MemberRole;
  /** Centre of the chord (world), and the chord's angle (radians, y-down world). */
  x: number;
  y: number;
  angle: number;
  /** Chord length and lumber depth (thickness of the box), inches. */
  length: number;
  thickness: number;
  /** Density multiplier relative to plain lumber: roof-loaded members carry the shown loads. */
  loadFactor: number;
  /** Members welded into one rigid piece (a chord running straight through joints) share a group id. */
  group: number;
  /** Collision filter bits (a member never collides with the members it touches at a joint). */
  category: number;
  mask: number;
  /** Starting velocity (inches per 1/60 s): a small kick for the members that let go. */
  kick: Pt;
  /** True when this member is released at the failed joint. */
  released: boolean;
}

export interface CollapseConstraint {
  id: string;
  kind: 'joint' | 'pin' | 'roller';
  node: string;
  /** `null` = fixed world point (the support). */
  bodyA: string | null;
  /** Offset from body A's centre, in world orientation at the start (or the world point if bodyA is null). */
  pointA: Pt;
  bodyB: string;
  pointB: Pt;
  /** Rest length: 0 for a pin; long for a roller's vertical rod (lets the end slide sideways). */
  length: number;
  stiffness: number;
}

export interface CollapseBolt {
  x: number;
  y: number;
  radius: number;
  /** Starting velocity, inches per 1/60 s. */
  vx: number;
  vy: number;
}

export interface CollapseModel {
  bodies: CollapseBody[];
  constraints: CollapseConstraint[];
  bolts: CollapseBolt[];
  /** Top of the floor (world y) and its horizontal extent. */
  floor: { top: number; x0: number; x1: number };
  /** Where the failing joint is (world). */
  failurePoint: Pt;
  /** Wall posts under the supports: static, so falling pieces land against them. */
  walls: { x: number; top: number; bottom: number; half: number }[];
  /** Every joint with members meeting at it: its centre (world), members, and the body that carries its plate. */
  nodes: { node: string; at: Pt; members: MemberId[]; hub: string; failed: boolean }[];
  /** Support points (world) with the support type. */
  supports: { node: string; at: Pt; type: 'pin' | 'roller' }[];
}

export interface CollapseOptions {
  /** Distance from the underside of the supports down to the floor, inches. */
  floorDrop?: number;
  /** Extra weight of the most heavily loaded member, as a multiple of its own (default 2); others in proportion. */
  loadWeight?: number;
  /** Seed for the flying bolts. */
  seed?: number;
}

export const GROUND_CATEGORY = 0x0001;
export const BOLT_CATEGORY = 0x0002;
const FIRST_MEMBER_BIT = 2;
const MEMBER_BITS = 29;
/** Length of a roller's vertical rod: long enough to act as a straight horizontal slide. */
export const ROLLER_ROD = 2000;
const JOINT_STIFFNESS = 0.5;
/** Wall post under a support: starts this far below the support node, is this wide either side. */
export const WALL_TOP_OFFSET = 14;
export const WALL_HALF_WIDTH = 11;

const toWorld = (p: Pt): Pt => ({ x: p.x, y: -p.y });

interface End {
  body: number;
  point: Pt;
  node: string;
}

/**
 * Members to release at a node when the caller does not say: all of those meeting there except one
 * (a chord if there is one), which keeps the joint's other members and any support together. Used by
 * the test hook; real failures come from the bolt checks.
 */
export function defaultFailureMembers(frame: VizFrame, node: NodeId): MemberId[] {
  const nodes = nodePoints(frame);
  const at = nodes.get(node);
  if (!at) return [];
  const near = frame.members.filter((m) => endsOf(m).some((p) => closeTo(p, at, m)));
  const keep = near.find((m) => m.role !== 'web') ?? near[0];
  return near.filter((m) => m !== keep).map((m) => m.member);
}

function endsOf(m: VizMember): Pt[] {
  const a = m.centerline[0];
  const b = m.centerline[m.centerline.length - 1];
  return a && b ? [toWorld(a), toWorld(b)] : [];
}

function closeTo(p: Pt, nodeAt: Pt, m: VizMember): boolean {
  return Math.hypot(p.x - nodeAt.x, p.y - nodeAt.y) <= tolFor(m);
}

const tolFor = (m: VizMember): number => Math.max(3, m.depth * 1.2);

/** World position of every named node (joints and supports). */
function nodePoints(frame: VizFrame): Map<string, Pt> {
  const nodes = new Map<string, Pt>();
  for (const s of frame.supports) nodes.set(s.node, toWorld(s.at));
  for (const j of frame.joints) nodes.set(j.node, toWorld(j.at));
  return nodes;
}

function corners(b: { x: number; y: number; angle: number; length: number; thickness: number }): Pt[] {
  const c = Math.cos(b.angle);
  const s = Math.sin(b.angle);
  const hl = b.length / 2;
  const ht = b.thickness / 2;
  return [
    [-hl, -ht],
    [hl, -ht],
    [hl, ht],
    [-hl, ht],
  ].map(([lx, ly]) => ({ x: b.x + lx! * c - ly! * s, y: b.y + lx! * s + ly! * c }));
}

/** Penetration depth of two convex polygons (separating axis theorem); <= 0 when apart. */
function penetration(a: Pt[], b: Pt[]): number {
  let least = Infinity;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      const nx = q.y - p.y;
      const ny = p.x - q.x;
      const len = Math.hypot(nx, ny) || 1;
      const proj = (pts: Pt[]): [number, number] => {
        let lo = Infinity;
        let hi = -Infinity;
        for (const v of pts) {
          const d = (v.x * nx + v.y * ny) / len;
          lo = Math.min(lo, d);
          hi = Math.max(hi, d);
        }
        return [lo, hi];
      };
      const [a0, a1] = proj(a);
      const [b0, b1] = proj(b);
      least = Math.min(least, Math.min(a1, b1) - Math.max(a0, b0));
      if (least <= 0) return least;
    }
  }
  return least;
}

/**
 * Build the collapse model from the frame as drawn at the moment of failure. Throws nothing: members
 * without a usable centreline are skipped, an unknown failed node simply releases nothing.
 */
export function buildCollapseModel(frame: VizFrame, failure: CollapseFailure, options: CollapseOptions = {}): CollapseModel {
  const loadWeight = options.loadWeight ?? 2;
  const nodes = nodePoints(frame);
  const released = new Set(failure.members);
  // Share of the shown load each member carries (its load band height relative to the largest).
  const share = new Map<MemberId, number>();
  for (const b of frame.loadBands) if (b.member) share.set(b.member, (share.get(b.member) ?? 0) + Math.abs(b.height));
  const maxShare = Math.max(1e-9, ...share.values());

  /* ---- bodies ---- */
  const bodies: CollapseBody[] = [];
  const bodyIndex = new Map<MemberId, number>();
  const ends: End[][] = [];
  const syntheticNodes: { id: string; at: Pt }[] = [];
  const assign = (p: Pt, m: VizMember): string => {
    let best: string | null = null;
    let bestD = tolFor(m);
    for (const [id, at] of nodes) {
      const d = Math.hypot(p.x - at.x, p.y - at.y);
      if (d <= bestD) {
        bestD = d;
        best = id;
      }
    }
    if (best) return best;
    for (const s of syntheticNodes) if (Math.hypot(p.x - s.at.x, p.y - s.at.y) <= tolFor(m)) return s.id;
    const id = `~${syntheticNodes.length}`;
    syntheticNodes.push({ id, at: p });
    return id;
  };
  for (const m of frame.members) {
    const [a, b] = endsOf(m);
    if (!a || !b) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(length > 1e-3)) continue;
    const idx = bodies.length;
    bodyIndex.set(m.member, idx);
    bodies.push({
      id: `m:${m.member}`,
      member: m.member,
      role: m.role,
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      length,
      thickness: Math.max(m.depth, 0.5),
      loadFactor: 1 + loadWeight * ((share.get(m.member) ?? 0) / maxShare),
      group: idx,
      category: 0,
      mask: 0,
      kick: { x: 0, y: 0 },
      released: false,
    });
    ends.push([
      { body: idx, point: a, node: assign(a, m) },
      { body: idx, point: b, node: assign(b, m) },
    ]);
  }

  /* ---- joints and supports ---- */
  const byNode = new Map<string, End[]>();
  for (const list of ends) {
    for (const e of list) {
      const arr = byNode.get(e.node) ?? [];
      arr.push(e);
      byNode.set(e.node, arr);
    }
  }
  const constraints: CollapseConstraint[] = [];
  const offset = (e: End): Pt => ({ x: e.point.x - bodies[e.body]!.x, y: e.point.y - bodies[e.body]!.y });
  /** Unit vector along the member, from this end into the member. */
  const outward = (e: End): Pt => {
    const b = bodies[e.body]!;
    const sx = Math.cos(b.angle);
    const sy = Math.sin(b.angle);
    // End 0 is the start of the chord (towards +angle), end 1 its far end.
    const atStart = Math.hypot(e.point.x - (b.x - sx * b.length / 2), e.point.y - (b.y - sy * b.length / 2)) < b.length / 2;
    return atStart ? { x: sx, y: sy } : { x: -sx, y: -sy };
  };
  const parent = bodies.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const union = (a: number, b: number): void => {
    parent[find(a)] = find(b);
  };
  const nodeInfo: CollapseModel['nodes'] = [];
  for (const [node, list] of byNode) {
    const failed = node === failure.node;
    const kept = failed ? list.filter((e) => !released.has(bodies[e.body]!.member)) : list;
    const carrier = kept[0] ?? list[0];
    if (carrier && !node.startsWith('~')) {
      nodeInfo.push({
        node,
        at: nodes.get(node) ?? carrier.point,
        members: list.map((e) => bodies[e.body]!.member),
        hub: bodies[carrier.body]!.id,
        failed,
      });
    }
    const hub = kept[0];
    if (!hub) continue;
    // A chord that runs straight through a joint is one board: its members move as one rigid body.
    for (let i = 0; i < kept.length; i++) {
      for (let k = i + 1; k < kept.length; k++) {
        const a = kept[i]!;
        const b = kept[k]!;
        if (bodies[a.body]!.role === 'web' || bodies[b.body]!.role === 'web') continue;
        const da = outward(a);
        const db = outward(b);
        if (da.x * db.x + da.y * db.y <= -0.985) union(a.body, b.body);
      }
    }
    for (const e of kept.slice(1)) {
      constraints.push({
        id: `j:${node}:${bodies[hub.body]!.member}:${bodies[e.body]!.member}`,
        kind: 'joint',
        node,
        bodyA: bodies[hub.body]!.id,
        pointA: offset(hub),
        bodyB: bodies[e.body]!.id,
        pointB: offset(e),
        length: 0,
        stiffness: JOINT_STIFFNESS,
      });
    }
  }
  const supports: CollapseModel['supports'] = [];
  for (const s of frame.supports) {
    const at = toWorld(s.at);
    supports.push({ node: s.node, at, type: s.type });
    const failed = s.node === failure.node;
    const list = (byNode.get(s.node) ?? []).filter((e) => !(failed && released.has(bodies[e.body]!.member)));
    // The support holds one member; the rest of the joint hangs off it through the joint constraints.
    const hold = list[0];
    if (!hold) continue;
    const roller = s.type === 'roller';
    constraints.push({
      id: `s:${s.node}`,
      kind: roller ? 'roller' : 'pin',
      node: s.node,
      bodyA: null,
      pointA: roller ? { x: hold.point.x, y: hold.point.y - ROLLER_ROD } : { ...hold.point },
      bodyB: bodies[hold.body]!.id,
      pointB: offset(hold),
      length: roller ? ROLLER_ROD : 0,
      stiffness: 1,
    });
  }

  bodies.forEach((b, i) => {
    b.group = find(i);
  });

  /* ---- collision filters ---- */
  // Members that touch (share a joint) or overlap at the start must not collide with each other, or
  // the joint would blow apart. Matter filters whole (compound) bodies, so this works on rigid
  // groups: colour the groups with a distance-2 colouring of the "conflict" graph; each colour is one
  // filter bit, and a group's mask leaves out the colours of the groups it conflicts with.
  const n = bodies.length;
  const conflict = new Map<number, Set<number>>();
  for (const b of bodies) conflict.set(b.group, new Set<number>());
  const link = (a: number, b: number): void => {
    const ga = bodies[a]!.group;
    const gb = bodies[b]!.group;
    if (ga === gb) return;
    conflict.get(ga)!.add(gb);
    conflict.get(gb)!.add(ga);
  };
  for (const list of byNode.values()) for (const a of list) for (const b of list) link(a.body, b.body);
  const polys = bodies.map((b) => corners(b));
  for (let i = 0; i < n; i++) for (let k = i + 1; k < n; k++) if (penetration(polys[i]!, polys[k]!) > 0.05) link(i, k);
  const colour = new Map<number, number>();
  for (const [g, near] of conflict) {
    const used = new Set<number>();
    for (const a of near) {
      if (colour.has(a)) used.add(colour.get(a)!);
      for (const b of conflict.get(a)!) if (b !== g && colour.has(b)) used.add(colour.get(b)!);
    }
    let c = 0;
    while (used.has(c)) c++;
    colour.set(g, c % MEMBER_BITS);
  }
  const bit = (c: number): number => (1 << (FIRST_MEMBER_BIT + c)) >>> 0;
  for (const b of bodies) {
    let mask = (GROUND_CATEGORY | (((1 << MEMBER_BITS) - 1) << FIRST_MEMBER_BIT)) >>> 0;
    for (const a of conflict.get(b.group)!) if (colour.get(a) !== colour.get(b.group)) mask = (mask & ~bit(colour.get(a)!)) >>> 0;
    b.category = bit(colour.get(b.group)!);
    b.mask = mask;
  }

  /* ---- the failing joint ---- */
  const failurePoint = nodes.get(failure.node) ?? { x: 0, y: 0 };
  for (const m of released) {
    const i = bodyIndex.get(m);
    const body = i === undefined ? undefined : bodies[i];
    if (!body) continue;
    body.released = true;
    // A small downward kick, a little away from the joint, as the bolts shear.
    const away = Math.sign(body.x - failurePoint.x) || 1;
    body.kick = { x: away * 0.25, y: 0.6 };
  }
  const rng = createRng(options.seed ?? 11);
  const joint = frame.joints.find((j) => j.node === failure.node);
  const boltPts: Pt[] = joint?.bolts?.length
    ? joint.bolts.map(toWorld)
    : [-1, 1].flatMap((sx) => [-1, 1].map((sy) => ({ x: failurePoint.x + sx * 2.5, y: failurePoint.y + sy * 2.5 })));
  const bolts: CollapseBolt[] = boltPts.map((p) => ({
    x: p.x,
    y: p.y,
    radius: Math.max(0.9, (joint?.boltDiameter ?? 0.5) * 0.9),
    vx: p.x === failurePoint.x ? rng.range(-1.5, 1.5) : Math.sign(p.x - failurePoint.x) * rng.range(0.5, 2.2),
    vy: -rng.range(1.5, 4),
  }));

  /* ---- floor ---- */
  let bottom = -Infinity;
  let x0 = Infinity;
  let x1 = -Infinity;
  for (const poly of polys) {
    for (const p of poly) {
      bottom = Math.max(bottom, p.y);
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
    }
  }
  for (const s of supports) {
    bottom = Math.max(bottom, s.at.y + WALL_TOP_OFFSET);
    x0 = Math.min(x0, s.at.x);
    x1 = Math.max(x1, s.at.x);
  }
  if (!Number.isFinite(bottom)) {
    bottom = 0;
    x0 = -100;
    x1 = 100;
  }
  const span = Math.max(x1 - x0, 48);
  const drop = options.floorDrop ?? Math.max(36, span * 0.15);
  const floor = { top: bottom + drop, x0: x0 - span * 0.25, x1: x1 + span * 0.25 };
  const walls = supports.map((s) => ({ x: s.at.x, top: s.at.y + WALL_TOP_OFFSET, bottom: floor.top, half: WALL_HALF_WIDTH }));
  return { bodies, constraints, bolts, walls, nodes: nodeInfo, floor, failurePoint, supports };
}
