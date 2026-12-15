/**
 * Structural collapse model: a VizFrame (+ the failing joint) -> plain data describing rigid bodies,
 * joint constraints, a floor and flying bolts. Pure (no Phaser / Matter), so it can be unit tested;
 * `sim.ts` turns it into a physics simulation and `animation.ts` draws it.
 *
 * Coordinates are world coordinates: inches, y DOWN (a model point (x, y) becomes (x, -y)), the same
 * as the draw commands, so the bodies line up with the drawn truss.
 */
import type { MemberId, MemberRole, NodeId } from '@/model/types';
import type { ProgressiveEvent, ProgressiveStatus } from '@/design/progressive';
import type { Pt, VizFrame, VizMember } from '@/viz/types';
import { createRng } from '@/render/sketch/rng';

/** One joint lets go, and which of its members are released (VizFrame.failure). */
export interface CollapseFailure {
  node: NodeId;
  members: MemberId[];
  atLoadFactor: number;
}

/** A whole failure sequence (VizFrame.failures): joints let go and members break, one after the other. */
export interface CollapseSequence {
  events: ProgressiveEvent[];
  status?: ProgressiveStatus;
}

export type CollapseInput = CollapseFailure | CollapseSequence;

/** Time between one event of the sequence and the next, ms. */
export const EVENT_SPACING_MS = 350;

export interface CollapseBody {
  /** Unique id, `m:<member>`. */
  id: string;
  /** The piece's own id: the member's, or `<member>@<k>` for the k-th piece of a member that breaks. */
  member: MemberId;
  /** The member this piece belongs to. */
  parent: MemberId;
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
  /** Position of this piece along its welded group (0 = first), to tell the sides of a break apart. */
  order: number;
  /** Collision filter bits (a member never collides with the members it touches at a joint). */
  category: number;
  mask: number;
  /** Velocity kick (inches per 1/60 s) given when the piece is first released at a joint. */
  kick: Pt;
  /** True when this piece is released at a failed joint. */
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
  /** When the bolt shears off (sim ms), and the body whose plate holds it until then. */
  time: number;
  hub: string;
  /** Starting velocity, inches per 1/60 s. */
  vx: number;
  vy: number;
}

/** One step of the sequence, played at `time`. */
export interface CollapsePlan {
  index: number;
  kind: 'joint' | 'member';
  /** Sim time, ms. */
  time: number;
  /** Where it happens (world), for the burst. */
  at: Pt;
  node?: string;
  /** Joint: bodies released from the joint. */
  released: string[];
  /** Joint: constraints removed, and the ones that join what is left of the joint. */
  drop: string[];
  add: CollapseConstraint[];
  kicks: { body: string; kick: Pt }[];
  /** Member break: the two pieces (body ids) that part, the first being on the member's start side. */
  split?: { a: string; b: string };
}

export interface CollapseModel {
  /** The frame the bodies were made from: the input frame with the members that break cut into pieces. */
  frame: VizFrame;
  bodies: CollapseBody[];
  constraints: CollapseConstraint[];
  /** The sequence, in order. */
  plan: CollapsePlan[];
  /** Bolts that shear off at their joint's event (flying from `time`). */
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
  /** Time between the steps of a failure sequence, ms (default EVENT_SPACING_MS). */
  eventSpacingMs?: number;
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

const sequenceOf = (input: CollapseInput): ProgressiveEvent[] =>
  'events' in input
    ? input.events
    : [{ kind: 'joint', node: input.node, members: input.members, atLoadFactor: input.atLoadFactor, reason: '', cause: 'bolts' }];

/** Polyline length. */
function arcLength(pts: Pt[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  return l;
}

/** Cut a polyline (with `n - 1` per-segment values) at arc length `d`: the two parts and the cut point. */
function cutPolyline<T>(pts: Pt[], per: T[], d: number): { a: Pt[]; b: Pt[]; perA: T[]; perB: T[]; at: Pt } {
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1]!;
    const q = pts[i]!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (run + len >= d || i === pts.length - 1) {
      const u = len > 0 ? Math.min(1, Math.max(0, (d - run) / len)) : 0;
      const at = { x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u };
      return {
        a: [...pts.slice(0, i), at],
        b: [at, ...pts.slice(i)],
        perA: per.slice(0, i),
        perB: per.slice(i - 1),
        at,
      };
    }
    run += len;
  }
  return { a: pts, b: pts, perA: per, perB: per, at: pts[0]! };
}

interface Cut {
  /** Piece ids before and after the break (frame member ids). */
  a: string;
  b: string;
  /** World point of the break. */
  at: Pt;
}

/**
 * The frame with every member that breaks cut into pieces at the break points. The first piece keeps
 * the member's id, later ones are `<member>@<k>`. Breaks stay clear of the member ends so no piece is
 * a stub, and of each other.
 */
function cutFrame(frame: VizFrame, events: ProgressiveEvent[]): { frame: VizFrame; cuts: Map<number, Cut> } {
  const byMember = new Map<MemberId, number[]>();
  events.forEach((e, k) => {
    if (e.kind !== 'member') return;
    const m = e.members[0];
    if (m === undefined || !frame.members.some((x) => x.member === m)) return;
    byMember.set(m, [...(byMember.get(m) ?? []), k]);
  });
  if (byMember.size === 0) return { frame, cuts: new Map() };
  const cuts = new Map<number, Cut>();
  const members: VizMember[] = [];
  for (const m of frame.members) {
    const list = byMember.get(m.member);
    const total = arcLength(m.centerline);
    if (!list || !(total > 0)) {
      members.push(m);
      continue;
    }
    const margin = Math.min(total / 3, Math.max(8, 2 * m.depth));
    const where = list
      .map((k) => {
        const e = events[k]!;
        const d = e.s !== undefined ? e.s : total / 2;
        return { k, d: Math.min(total - margin, Math.max(margin, d)) };
      })
      .sort((p, q) => p.d - q.d);
    // keep breaks of one member apart
    for (let i = 1; i < where.length; i++) where[i]!.d = Math.min(total - margin, Math.max(where[i]!.d, where[i - 1]!.d + margin));
    let rest: VizMember = m;
    let offset = 0;
    let piece = 0;
    const id = (n: number): string => (n === 0 ? m.member : `${m.member}@${n}`);
    for (const w of where) {
      const cut = cutPolyline(rest.centerline, rest.segmentColors, w.d - offset);
      const undeformedCut = rest.undeformed.length === rest.centerline.length ? cutPolyline(rest.undeformed, rest.segmentColors, w.d - offset) : null;
      const first: VizMember = {
        ...rest,
        member: id(piece),
        centerline: cut.a,
        segmentColors: cut.perA,
        undeformed: undeformedCut ? undeformedCut.a : [],
      };
      members.push(first);
      cuts.set(w.k, { a: id(piece), b: id(piece + 1), at: toWorld(cut.at) });
      rest = { ...rest, member: id(piece + 1), centerline: cut.b, segmentColors: cut.perB, undeformed: undeformedCut ? undeformedCut.b : [] };
      offset = w.d;
      piece++;
    }
    members.push(rest);
  }
  return { frame: { ...frame, members }, cuts };
}

/**
 * Build the collapse model from the frame as drawn at the moment of failure: the bodies, the joint
 * constraints, and the `plan`: what lets go and breaks when. Throws nothing: members without a usable
 * centreline are skipped, an unknown failed node simply releases nothing.
 *
 * A joint event removes the pins between its released members and the joint (the boards stay whole,
 * even a chord running through); a member event cuts a body in two at the break point (members that
 * break are cut into pieces here, welded together until then).
 */
export function buildCollapseModel(inputFrame: VizFrame, input: CollapseInput, options: CollapseOptions = {}): CollapseModel {
  const events = sequenceOf(input);
  const spacing = options.eventSpacingMs ?? EVENT_SPACING_MS;
  const { frame, cuts } = cutFrame(inputFrame, events);
  const loadWeight = options.loadWeight ?? 2;
  const nodes = nodePoints(frame);
  // Share of the shown load each member carries (its load band height relative to the largest).
  const share = new Map<MemberId, number>();
  for (const b of frame.loadBands) if (b.member) share.set(b.member, (share.get(b.member) ?? 0) + Math.abs(b.height));
  const maxShare = Math.max(1e-9, ...share.values());
  const parentOf = (id: string): MemberId => id.replace(/@\d+$/, '');

  /* ---- bodies ---- */
  const bodies: CollapseBody[] = [];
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
  // Ends that are a break point (not a joint): a piece's start when it is not the member's first piece, etc.
  const breakEnds = new Set<string>();
  for (const c of cuts.values()) {
    breakEnds.add(`${c.a}:1`);
    breakEnds.add(`${c.b}:0`);
  }
  for (const m of frame.members) {
    const [a, b] = endsOf(m);
    if (!a || !b) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(length > 1e-3)) continue;
    const idx = bodies.length;
    const parent = parentOf(m.member);
    bodies.push({
      id: `m:${m.member}`,
      member: m.member,
      parent,
      role: m.role,
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      length,
      thickness: Math.max(m.depth, 0.5),
      loadFactor: 1 + loadWeight * ((share.get(parent) ?? 0) / maxShare),
      group: idx,
      order: 0,
      category: 0,
      mask: 0,
      kick: { x: 0, y: 0 },
      released: false,
    });
    const list: End[] = [];
    if (!breakEnds.has(`${m.member}:0`)) list.push({ body: idx, point: a, node: assign(a, m) });
    if (!breakEnds.has(`${m.member}:1`)) list.push({ body: idx, point: b, node: assign(b, m) });
    ends.push(list);
  }
  const bodyOf = new Map(bodies.map((b, i) => [b.member, i]));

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
  // The pieces of one member are one board until it breaks.
  for (const c of cuts.values()) {
    const a = bodyOf.get(c.a);
    const b = bodyOf.get(c.b);
    if (a !== undefined && b !== undefined) union(a, b);
  }
  const jointPin = (node: string, hub: End, e: End, suffix = ''): CollapseConstraint => ({
    id: `j:${node}:${bodies[hub.body]!.member}:${bodies[e.body]!.member}${suffix}`,
    kind: 'joint',
    node,
    bodyA: bodies[hub.body]!.id,
    pointA: offset(hub),
    bodyB: bodies[e.body]!.id,
    pointB: offset(e),
    length: 0,
    stiffness: JOINT_STIFFNESS,
  });
  const supportAt = new Map(frame.supports.map((s) => [s.node, s]));
  const supportPin = (node: string, hold: End, suffix = ''): CollapseConstraint => {
    const roller = supportAt.get(node)!.type === 'roller';
    return {
      id: `s:${node}${suffix}`,
      kind: roller ? 'roller' : 'pin',
      node,
      bodyA: null,
      pointA: roller ? { x: hold.point.x, y: hold.point.y - ROLLER_ROD } : { ...hold.point },
      bodyB: bodies[hold.body]!.id,
      pointB: offset(hold),
      length: roller ? ROLLER_ROD : 0,
      stiffness: 1,
    };
  };
  /** What is attached at each node, its hub (first member; the support is held by it), and its constraint ids. */
  const attached = new Map<string, End[]>();
  const nodeConstraints = new Map<string, string[]>();
  for (const [node, list] of byNode) {
    attached.set(node, [...list]);
    // A chord that runs straight through a joint is one board: its members move as one rigid body.
    for (let i = 0; i < list.length; i++) {
      for (let k = i + 1; k < list.length; k++) {
        const a = list[i]!;
        const b = list[k]!;
        if (bodies[a.body]!.role === 'web' || bodies[b.body]!.role === 'web') continue;
        const da = outward(a);
        const db = outward(b);
        if (da.x * db.x + da.y * db.y <= -0.985) union(a.body, b.body);
      }
    }
    const hub = list[0];
    const ids: string[] = [];
    if (hub) {
      for (const e of list.slice(1)) {
        const c = jointPin(node, hub, e);
        constraints.push(c);
        ids.push(c.id);
      }
    }
    nodeConstraints.set(node, ids);
  }
  const supports: CollapseModel['supports'] = [];
  for (const s of frame.supports) {
    const at = toWorld(s.at);
    supports.push({ node: s.node, at, type: s.type });
    // The support holds one member; the rest of the joint hangs off it through the joint constraints.
    const hold = (byNode.get(s.node) ?? [])[0];
    if (!hold) continue;
    const c = supportPin(s.node, hold);
    constraints.push(c);
    nodeConstraints.get(s.node)?.push(c.id);
  }

  bodies.forEach((b, i) => {
    b.group = find(i);
  });
  // Position along the welded board: projection of the centre on the board's axis (farthest ends).
  const groupAxis = new Map<number, Pt>();
  for (const g of new Set(bodies.map((b) => b.group))) {
    const mine = bodies.filter((b) => b.group === g);
    const pts = mine.flatMap((b) => [-1, 1].map((k) => ({ x: b.x + (k * Math.cos(b.angle) * b.length) / 2, y: b.y + (k * Math.sin(b.angle) * b.length) / 2 })));
    let best = -1;
    let axis = { x: Math.cos(mine[0]!.angle), y: Math.sin(mine[0]!.angle) };
    for (const p of pts) for (const q of pts) {
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d > best) [best, axis] = [d, { x: (q.x - p.x) / (d || 1), y: (q.y - p.y) / (d || 1) }];
    }
    // orient the axis along the first member so pieces of a member keep their start-to-end order
    const first = mine[0]!;
    if (Math.cos(first.angle) * axis.x + Math.sin(first.angle) * axis.y < 0) axis = { x: -axis.x, y: -axis.y };
    groupAxis.set(g, axis);
  }
  for (const g of groupAxis.keys()) {
    const axis = groupAxis.get(g)!;
    const mine = bodies.filter((b) => b.group === g).sort((p, q) => p.x * axis.x + p.y * axis.y - (q.x * axis.x + q.y * axis.y));
    mine.forEach((b, k) => {
      b.order = k;
    });
  }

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

  /* ---- the plan ---- */
  const plan: CollapsePlan[] = [];
  const bolts: CollapseBolt[] = [];
  const rng = createRng(options.seed ?? 11);
  const boltNodes = new Set<string>();
  const failedNodes = new Set<string>();
  let failurePoint: Pt | null = null;
  const plateCarrier = new Map<string, string>();
  events.forEach((ev, k) => {
    const time = k * spacing;
    if (ev.kind === 'member') {
      const cut = cuts.get(k);
      const a = cut ? bodyOf.get(cut.a) : undefined;
      const b = cut ? bodyOf.get(cut.b) : undefined;
      const at = cut?.at ?? failurePoint ?? { x: 0, y: 0 };
      failurePoint ??= at;
      plan.push({
        index: k,
        kind: 'member',
        time,
        at,
        released: [],
        drop: [],
        add: [],
        kicks: [],
        ...(a !== undefined && b !== undefined ? { split: { a: bodies[a]!.id, b: bodies[b]!.id } } : {}),
      });
      return;
    }
    const node = ev.node ?? '';
    const point = nodes.get(node) ?? { x: 0, y: 0 };
    if (nodes.has(node)) failurePoint ??= point;
    const here = attached.get(node) ?? [];
    const asked = new Set(ev.members);
    const out = here.filter((e) => asked.has(bodies[e.body]!.parent));
    const rest = here.filter((e) => !out.includes(e));
    const drop: string[] = [];
    const add: CollapseConstraint[] = [];
    if (out.length > 0) {
      const ids = nodeConstraints.get(node) ?? [];
      const hubGone = out.includes(here[0]!);
      const outBodies = new Set(out.map((e) => bodies[e.body]!.id));
      const keep: string[] = [];
      const all = new Map(constraints.concat(plan.flatMap((p) => p.add)).map((c) => [c.id, c]));
      for (const id of ids) {
        const c = all.get(id)!;
        if (hubGone || outBodies.has(c.bodyB) || (c.bodyA !== null && outBodies.has(c.bodyA))) drop.push(id);
        else keep.push(id);
      }
      const hub = rest[0];
      if (hub && hubGone) {
        const suffix = `@${k}`;
        for (const e of rest.slice(1)) add.push(jointPin(node, hub, e, suffix));
        if (supportAt.has(node)) add.push(supportPin(node, hub, suffix));
      }
      nodeConstraints.set(node, [...keep, ...add.map((c) => c.id)]);
      attached.set(node, rest);
      if (!plateCarrier.has(node)) plateCarrier.set(node, bodies[(rest[0] ?? here[0]!).body]!.id);
    }
    failedNodes.add(node);
    const kicks: CollapsePlan['kicks'] = [];
    for (const e of out) {
      const body = bodies[e.body]!;
      if (!body.released) {
        body.released = true;
        // A small downward kick, a little away from the joint, as the bolts shear.
        const away = Math.sign(body.x - point.x) || 1;
        body.kick = { x: away * 0.25, y: 0.6 };
      }
      kicks.push({ body: body.id, kick: { x: Math.sign(body.x - point.x || 1) * 0.25, y: 0.6 } });
    }
    plan.push({ index: k, kind: 'joint', time, at: point, node, released: out.map((e) => bodies[e.body]!.id), drop, add, kicks });
    if (!boltNodes.has(node) && nodes.has(node)) {
      boltNodes.add(node);
      const joint = frame.joints.find((j) => j.node === node);
      const hubId = plateCarrier.get(node) ?? bodies[(here[0] ?? out[0])?.body ?? 0]?.id ?? '';
      const boltPts: Pt[] = joint?.bolts?.length
        ? joint.bolts.map(toWorld)
        : [-1, 1].flatMap((sx) => [-1, 1].map((sy) => ({ x: point.x + sx * 2.5, y: point.y + sy * 2.5 })));
      for (const p of boltPts) {
        bolts.push({
          x: p.x,
          y: p.y,
          radius: Math.max(0.9, (joint?.boltDiameter ?? 0.5) * 0.9),
          vx: p.x === point.x ? rng.range(-1.5, 1.5) : Math.sign(p.x - point.x) * rng.range(0.5, 2.2),
          vy: -rng.range(1.5, 4),
          time,
          hub: hubId,
        });
      }
    }
  });
  const nodeInfo: CollapseModel['nodes'] = [];
  for (const [node, list] of byNode) {
    if (node.startsWith('~') || !list[0]) continue;
    nodeInfo.push({
      node,
      at: nodes.get(node) ?? list[0].point,
      members: list.map((e) => bodies[e.body]!.member),
      hub: plateCarrier.get(node) ?? bodies[list[0].body]!.id,
      failed: failedNodes.has(node),
    });
  }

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
  const floorDrop = options.floorDrop ?? Math.max(36, span * 0.15);
  const floor = { top: bottom + floorDrop, x0: x0 - span * 0.25, x1: x1 + span * 0.25 };
  const walls = supports.map((s) => ({ x: s.at.x, top: s.at.y + WALL_TOP_OFFSET, bottom: floor.top, half: WALL_HALF_WIDTH }));
  return { frame, bodies, constraints, plan, bolts, walls, nodes: nodeInfo, floor, failurePoint: failurePoint ?? { x: 0, y: 0 }, supports };
}
