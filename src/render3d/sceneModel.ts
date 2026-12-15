/**
 * The 3D scene as plain data: what to draw (boxes and extruded outlines), where, and in which colour
 * and toggle layer. Pure: no Three.js, no DOM, so it is unit-tested without WebGL. The Three.js side
 * (view3d.ts) only turns this description into meshes.
 *
 * Coordinates are the building contract's plan coordinates (src/building/contract.ts): x across the
 * span (0 at the outside face of the left wall), y along the length (0 at the front gable end), z up
 * with z = 0 at the top of the foundation. Inches.
 *
 * Shapes:
 *  - 'box': a centred box of `size` (local x, y, z), placed by each instance's position and quaternion.
 *  - 'extrude': a polygon `profile` in the local x-y plane, extruded `depth` along local z (centred),
 *    placed the same way. A truss member is one profile, repeated along y by its instances.
 */
import { DEFAULT_POST_BEAM_STEEL, DEFAULT_POST_BEAM_WOOD, wallThickness } from '@/building/wallPlane';
import { layoutRebar } from '@/building/foundation/rebarLayout';
import type { FootingDesign } from '@/building/foundation/types';
import { rebarItems } from './rebar';
import { solarItems, type SolarScene } from './solar';
import { DEFAULT_ROOF_COVERING, RIBBED, CORRUGATED, roofColorHex, type RoofCoveringInput } from './roofCovering';
import type { BracingElement, BuildingGeometry, FoundationConnector, FootingShape, BaseReactions } from '@/building/contract';

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export interface Vec2 {
  x: number;
  y: number;
}

/** Toggle groups of the view. */
export type LayerKey = 'trusses' | 'walls' | 'wallSheathing' | 'roofSheathing' | 'roofCovering' | 'foundation' | 'rebar' | 'bracing' | 'connectors' | 'ground' | 'solar';
/** Colour families: warm wood tones for lumber, grey-blue for steel, grey for concrete. */
export type ColorKey = 'chord' | 'web' | 'wall' | 'post' | 'beam' | 'steel' | 'sheathing' | 'roof' | 'concrete' | 'connector' | 'galvanized' | 'brace' | 'plate' | 'ground' | 'solarGlass' | 'solarFrame' | 'rebar';

export interface SceneInstance {
  position: Vec3;
  quaternion: Quat;
}

export interface SceneItem {
  id: string;
  kind: 'box' | 'extrude' | 'cylinder' | 'panel' | 'rebar';
  layer: LayerKey;
  color: ColorKey;
  /** Box: local size (x, y, z). */
  size?: Vec3;
  /** Cylinder (a round pier, a bell footing as a frustum): axis along local z, top radius, bottom radius (default the same) and height. */
  radius?: number;
  radiusBottom?: number;
  height?: number;
  /** Extrude: outline in the local x-y plane and the thickness along local z. */
  profile?: Vec2[];
  depth?: number;
  instances: SceneInstance[];
  /** Truss member ids this item draws (for selecting a member in the tables). */
  memberIds?: string[];
  /** Whether the item is a see-through panel. */
  translucent?: boolean;
  /** Draw outline edges (default true). */
  edges?: boolean;
  /** Solar glass: the cell grid drawn on the top face, cells along local x and local y. */
  cells?: { x: number; y: number };
  /** Rebar (kind 'rebar'): tubes of `radius` along polylines in building coordinates (the instance is the identity); mark and footing id for a label. */
  rebar?: { paths: { points: Vec3[]; closed: boolean; mark: string; footing: string }[] };
  /** Panel (a roof covering sheet laid over a whole roof plane): local x runs up the slope, y along the building, z is the outward normal; the sheet starts at the instance position. */
  panel?: { shape: 'flat' | 'corrugated' | 'ribbed'; length: number; width: number };
  /** What the roof covering looks like (it overrides `color`): a material key and an sRGB hex. */
  material?: { key: RoofMaterialKey; color: number };
}

export type RoofMaterialKey = 'shingles' | 'corrugated' | 'ribbed' | 'deck' | 'capShingles' | 'capSteel';

export interface SceneCounts {
  trusses: number;
  /** Studs of all four stud walls (the corner studs belong to the long walls). */
  studs: number;
  /** Posts of a post and beam building, the corner posts included. */
  posts: number;
  footings: number;
  connectors: number;
  /** Connectors that could not be placed (no matching base reaction). */
  connectorsSkipped: number;
  /** Solar panels drawn (only with a solar array). */
  panels?: number;
  /** Reinforcing bars drawn (a lapped bar counts once), anchor rods drawn, and bar groups of the schedule that could not be placed (only with the footing designs). */
  rebar?: { bars: number; anchors: number; unplaced: number };
}

export interface SceneModel {
  items: SceneItem[];
  /** Axis-aligned bounds of everything drawn. */
  bounds: { min: Vec3; max: Vec3 };
  counts: SceneCounts;
  /** Eave height, in (the height the sway ramps up to). */
  eaveHeight: number;
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

/** One truss board: a trimmed outline in truss model coordinates (CutPiece.outline), extruded to `thickness`. */
export interface TrussPiece {
  id: string;
  memberIds: string[];
  role: 'topChord' | 'bottomChord' | 'web';
  steel: boolean;
  /** Thickness across the truss, in (lumber 1.5 in, steel tube width). */
  thickness: number;
  outline: Vec2[];
}

/** The top face of one top chord, for the roof sheathing: centre line and board depth (truss model coordinates). */
export interface RoofStrip {
  a: Vec2;
  b: Vec2;
  depth: number;
}

export interface StudWallSpec {
  /** Dimension across the wall (3.5 for a 2x4), in. */
  depth: number;
  /** Stud thickness along the wall (1.5), in. */
  thickness: number;
  spacing: number;
}

export interface PostBeamSpec {
  /** Post across the wall and along the wall, in. */
  postT: number;
  postW: number;
  /** Beam width across the wall and depth, in. */
  beamB: number;
  beamD: number;
  steel: boolean;
}

export interface TrussSpec {
  pieces: TrussPiece[];
  roofStrips: RoofStrip[];
  /** Truss model coordinates of the plan origin: x of the outside face of the left wall, y of the underside of the bottom chord at the bearing. */
  origin: Vec2;
}

/** The designed gable end beam (the lateral design): width across the wall, depth, material. */
export interface EndBeamSpec {
  width: number;
  depth: number;
  steel: boolean;
}

export interface BuildingExtras {
  /** The post the design ends up with (the lateral design may upsize the gravity post, or the user fixed one): across the wall and along it, in. Absent: the post of the wall design. */
  framePost?: { t: number; w: number };
  /** The gable end beam (post and beam); absent: the long-wall beam section is used, and the beam is drawn only when the gable walls have posts. */
  endBeam?: EndBeamSpec;
  /** The long wall beam the design ends up with when it is not the beam of the wall design (the knee-braced frames upsized it): width across the wall and depth, in. Absent: the beam of the wall design. */
  frameBeam?: { b: number; d: number };
  footings?: FootingShape[];
  /** The designed footings (bar groups, pilasters, pier): the rebar layer is drawn from them. Absent: no rebar. */
  footingDesigns?: FootingDesign[];
  /** Top of the concrete above the finished grade, in (the foundation setting): the grade plane is drawn this far below z = 0. */
  reveal?: number;
  bracing?: BracingElement[];
  connectors?: FoundationConnector[];
  /** Where the connectors sit: the base reactions their `at` ids refer to. */
  reactions?: BaseReactions;
}

export interface SceneInput {
  building: BuildingGeometry;
  truss: TrussSpec;
  /** Stud wall (used when the building's wall system is a stud wall); defaults to 2x4 at 16 in. */
  stud?: StudWallSpec;
  /** Post and beam (used otherwise); defaults to wood 6x6 posts under a 3 x 9.25 in beam. */
  postBeam?: PostBeamSpec;
  /** Foundation, bracing and connectors; the footings default to placeholders under the walls and posts. */
  extras?: BuildingExtras;
  /** The solar array on the roof (Solar tab); absent: none. */
  solar?: SolarScene;
  /** The roof covering to draw over the top chords (default: ribbed steel panels, galvalume). */
  roofCovering?: RoofCoveringInput;
}

/* ------------------------------------------------------------------ */
/* Small vector maths                                                  */
/* ------------------------------------------------------------------ */

const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit3 = (a: Vec3): Vec3 => {
  const l = len3(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export const IDENTITY: Quat = [0, 0, 0, 1];

/** Quaternion of the rotation whose columns are the local axes ex, ey, ez (a right-handed orthonormal basis). */
export function quatFromBasis(ex: Vec3, ey: Vec3, ez: Vec3): Quat {
  const m00 = ex[0], m10 = ex[1], m20 = ex[2];
  const m01 = ey[0], m11 = ey[1], m21 = ey[2];
  const m02 = ez[0], m12 = ez[1], m22 = ez[2];
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return q;
}

/** Rotate a vector by a quaternion. */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  // t = 2 * cross(q.xyz, v); v' = v + w * t + cross(q.xyz, t)
  const t: Vec3 = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [
    v[0] + w * t[0] + (y * t[2] - z * t[1]),
    v[1] + w * t[1] + (z * t[0] - x * t[2]),
    v[2] + w * t[2] + (x * t[1] - y * t[0]),
  ];
}

/** The truss plane: local x = plan x, local y = up (z), local z = -y (so the basis is right handed). */
const TRUSS_FRAME: Quat = quatFromBasis([1, 0, 0], [0, 0, 1], [0, -1, 0]);

/** Rotation about z (yaw). */
function yaw(angle: number): Quat {
  return [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
}

/** Positions of `n = floor(length / spacing) + 1` members spread evenly from `margin` to `length - margin` (one member: the middle). */
export function evenPositions(length: number, spacing: number, margin: number): number[] {
  const n = Math.max(1, Math.floor(length / Math.max(spacing, 1e-6) + 1e-9) + 1);
  if (n === 1) return [length / 2];
  const span = length - 2 * margin;
  return Array.from({ length: n }, (_, i) => margin + (span * i) / (n - 1));
}

/* ------------------------------------------------------------------ */
/* Defaults and constants                                              */
/* ------------------------------------------------------------------ */

export const DEFAULT_STUD: StudWallSpec = { depth: 3.5, thickness: 1.5, spacing: 16 };
export { DEFAULT_POST_BEAM_WOOD, DEFAULT_POST_BEAM_STEEL };
const PLATE = 1.5;
const SHEATHING_THICKNESS = 0.4375;
/** Placeholder foundation sizes (until the foundation design supplies real footings), in. */
export const PLACEHOLDER_STRIP = { width: 16, depth: 8 };
export const PLACEHOLDER_PAD = { size: 24, depth: 12 };

interface Layout {
  /** Wall thickness (across the wall), in. */
  wt: number;
  stud: StudWallSpec | null;
  pb: PostBeamSpec | null;
  /** How much deeper the built beam is than the beam the building geometry was made with, in: the eave and everything above it rise by it (the posts keep their height). */
  beamExtra: number;
  /** Post / stud centre positions along y for the long walls. */
  longYs: number[];
  /** Post / stud centre positions along x for the end walls (corner ones included). */
  endXs: number[];
}

function layoutOf(input: SceneInput): Layout {
  const b = input.building;
  if (b.wallSystem === 'stud-sheathed') {
    const stud = input.stud ?? DEFAULT_STUD;
    return { wt: stud.depth, stud, pb: null, beamExtra: 0, longYs: evenPositions(b.length, stud.spacing, stud.thickness / 2), endXs: evenPositions(b.span, stud.spacing, stud.thickness / 2) };
  }
  const base = input.postBeam ?? (b.wallMaterial === 'steel' ? DEFAULT_POST_BEAM_STEEL : DEFAULT_POST_BEAM_WOOD);
  const fp = input.extras?.framePost;
  const fb = input.extras?.frameBeam;
  const pb = { ...base, ...(fp ? { postT: fp.t, postW: fp.w } : {}), ...(fb ? { beamB: fb.b, beamD: fb.d } : {}) };
  const ps = b.postSpacing && b.postSpacing > 0 ? b.postSpacing : 96;
  return { wt: wallThickness(pb), stud: null, pb, beamExtra: fb ? fb.d - base.beamD : 0, longYs: evenPositions(b.length, ps, pb.postW / 2), endXs: [] };
}

/* ------------------------------------------------------------------ */
/* Placeholder foundation                                              */
/* ------------------------------------------------------------------ */

/** A strip footing under each wall line (stud wall) or a spread footing under each post (post and beam), top at z = 0. */
export function placeholderFootings(input: SceneInput): FootingShape[] {
  const b = input.building;
  const lay = layoutOf(input);
  const cx = lay.pb ? [lay.pb.postT / 2, b.span - lay.pb.postT / 2] : [lay.wt / 2, b.span - lay.wt / 2];
  const out: FootingShape[] = [];
  if (lay.stud) {
    const { width, depth } = PLACEHOLDER_STRIP;
    const sides: [string, number][] = [['left', cx[0]!], ['right', cx[1]!]];
    for (const [name, x] of sides) out.push({ id: `footing-${name}`, kind: 'strip', x0: x, y0: 0, x1: x, y1: b.length, width, length: b.length, depth });
    const inner = b.span - lay.wt;
    const ends: [string, number][] = [['front', lay.wt / 2], ['back', b.length - lay.wt / 2]];
    for (const [name, y] of ends) out.push({ id: `footing-${name}`, kind: 'strip', x0: lay.wt / 2, y0: y, x1: lay.wt / 2 + inner, y1: y, width, length: inner, depth });
    return out;
  }
  const { size, depth } = PLACEHOLDER_PAD;
  for (const [si, x] of cx.entries()) {
    for (const [i, y] of lay.longYs.entries()) out.push({ id: `pad-${si === 0 ? 'left' : 'right'}-${i + 1}`, kind: 'spread', x0: x, y0: y, x1: x, y1: y, width: size, length: size, depth });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Builders                                                            */
/* ------------------------------------------------------------------ */

function box(id: string, layer: LayerKey, color: ColorKey, size: Vec3, instances: SceneInstance[], extra: Partial<SceneItem> = {}): SceneItem {
  return { id, kind: 'box', layer, color, size, instances, ...extra };
}

/** A round column or a frustum (a pier, a bell footing): axis along z, top radius `rTop`, bottom radius `rBottom`, `height` tall, centred on `instance`. */
function cylinder(id: string, layer: LayerKey, color: ColorKey, rTop: number, rBottom: number, height: number, instance: SceneInstance): SceneItem {
  return { id, kind: 'cylinder', layer, color, radius: rTop, radiusBottom: rBottom, height, instances: [instance] };
}

const at = (x: number, y: number, z: number, q: Quat = IDENTITY): SceneInstance => ({ position: [x, y, z], quaternion: q });

/** A plate or panel through three or more points (a gusset or a sheathing panel): the outline in its own plane. */
function plateItem(id: string, layer: LayerKey, color: ColorKey, pts: Vec3[], thickness: number, extra: Partial<SceneItem> = {}): SceneItem | null {
  if (pts.length < 3) return null;
  const p0 = pts[0]!;
  const u = unit3(sub3(pts[1]!, p0));
  let n: Vec3 = [0, 0, 0];
  for (let i = 2; i < pts.length && len3(n) < 1e-9; i++) n = cross3(u, sub3(pts[i]!, p0));
  if (len3(n) < 1e-9) return null;
  n = unit3(n);
  const v = cross3(n, u);
  const profile = pts.map((p) => ({ x: dot3(sub3(p, p0), u), y: dot3(sub3(p, p0), v) }));
  return { id, kind: 'extrude', layer, color, profile, depth: thickness, instances: [at(p0[0], p0[1], p0[2], quatFromBasis(u, v, n))], ...extra };
}

/** A square-section member from point a to point b: `thickness` horizontal across, `width` in the vertical plane. */
function memberItem(id: string, layer: LayerKey, color: ColorKey, a: Vec3, b: Vec3, thickness: number, width: number): SceneItem | null {
  const d = sub3(b, a);
  const length = len3(d);
  if (length < 1e-6) return null;
  const ex = unit3(d);
  let ey = cross3([0, 0, 1], ex);
  if (len3(ey) < 1e-6) ey = [1, 0, 0];
  ey = unit3(ey);
  const ez = cross3(ex, ey);
  const mid: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  return box(id, layer, color, [length, thickness, width], [at(mid[0], mid[1], mid[2], quatFromBasis(ex, ey, ez))]);
}

/* ------------------------------------------------------------------ */
/* The scene                                                           */
/* ------------------------------------------------------------------ */

export function buildSceneModel(input: SceneInput): SceneModel {
  const b = input.building;
  const lay = layoutOf(input);
  const wt = lay.wt;
  const eave = b.eaveHeight + lay.beamExtra;
  const items: SceneItem[] = [];
  const counts: SceneCounts = { trusses: 0, studs: 0, posts: 0, footings: 0, connectors: 0, connectorsSkipped: 0 };

  /* Trusses: one item per board shape, instanced along y. */
  const { pieces, roofStrips, origin } = input.truss;
  const maxT = pieces.reduce((m, p) => Math.max(m, p.thickness), PLATE);
  const trussYs = evenPositions(b.length, b.trussSpacing, maxT / 2);
  counts.trusses = trussYs.length;
  const toLocal = (p: Vec2): Vec2 => ({ x: p.x - origin.x, y: eave + (p.y - origin.y) });
  for (const p of pieces) {
    items.push({
      id: `truss:${p.id}`,
      kind: 'extrude',
      layer: 'trusses',
      color: p.steel ? 'steel' : p.role === 'web' ? 'web' : 'chord',
      profile: p.outline.map(toLocal),
      depth: p.thickness,
      instances: trussYs.map((y) => at(0, y, 0, TRUSS_FRAME)),
      memberIds: p.memberIds,
    });
  }
  // Roof sheathing: a strip on the upper face of each top chord, the full building length.
  roofStrips.forEach((s, i) => {
    const a = toLocal(s.a);
    const c = toLocal(s.b);
    const dx = c.x - a.x;
    const dy = c.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    let nx = -dy / l;
    let ny = dx / l;
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const o0 = s.depth / 2;
    const o1 = o0 + SHEATHING_THICKNESS;
    const profile = [
      { x: a.x + nx * o0, y: a.y + ny * o0 },
      { x: c.x + nx * o0, y: c.y + ny * o0 },
      { x: c.x + nx * o1, y: c.y + ny * o1 },
      { x: a.x + nx * o1, y: a.y + ny * o1 },
    ];
    items.push({ id: `roof:${i}`, kind: 'extrude', layer: 'roofSheathing', color: 'roof', profile, depth: b.length, instances: [at(0, b.length / 2, 0, TRUSS_FRAME)], translucent: true, edges: false });
  });

  items.push(...roofCoveringItems(input.roofCovering ?? DEFAULT_ROOF_COVERING, roofStrips.map((s) => ({ a: toLocal(s.a), b: toLocal(s.b), depth: s.depth })), b.length));

  // Solar panels on the chosen roof plane (render3d/solar.ts).
  if (input.solar) {
    const sol = solarItems(input.solar, toLocal, quatFromBasis, (depth) => roofCoveringTop(input.roofCovering ?? DEFAULT_ROOF_COVERING, depth));
    items.push(...sol.items);
    counts.panels = sol.count;
  }

  /* Walls. */
  const ex = input.extras ?? {};
  // The lateral design supplies the real shear wall panels (only the full-height segments, with the openings left out): the generic sheathing would draw them twice.
  const realPanels = (ex.bracing ?? []).some((e) => e.kind === 'sheathing');
  const xs = [wt / 2, b.span - wt / 2];
  if (lay.stud) {
    const { thickness: t, depth: w } = lay.stud;
    const studH = Math.max(1, eave - 3 * PLATE);
    const zStud = PLATE + studH / 2;
    const longStuds = [...xs.map((x) => lay.longYs.map((y) => at(x, y, zStud)))].flat();
    items.push(box('studs:long', 'walls', 'wall', [w, t, studH], longStuds));
    // End walls: the corner studs are the long walls' end studs, so only the ones between.
    const inner = lay.endXs.slice(1, -1);
    const endStuds = [wt / 2, b.length - wt / 2].flatMap((y) => inner.map((x) => at(x, y, zStud)));
    if (endStuds.length) items.push(box('studs:end', 'walls', 'wall', [t, w, studH], endStuds));
    counts.studs = longStuds.length + endStuds.length;
    // Plates: one bottom plate and a double top plate on each wall.
    const plateZs = [PLATE / 2, eave - 1.5 * PLATE, eave - PLATE / 2];
    items.push(box('plates:long', 'walls', 'wall', [w, b.length, PLATE], xs.flatMap((x) => plateZs.map((z) => at(x, b.length / 2, z)))));
    const innerLen = b.span - 2 * wt;
    if (innerLen > 0) items.push(box('plates:end', 'walls', 'wall', [innerLen, w, PLATE], [wt / 2, b.length - wt / 2].flatMap((y) => plateZs.map((z) => at(b.span / 2, y, z)))));
    // Sheathing on the outside faces.
    if (!realPanels) items.push(
      box('sheathing:long', 'wallSheathing', 'sheathing', [SHEATHING_THICKNESS, b.length, eave], [at(-SHEATHING_THICKNESS / 2, b.length / 2, eave / 2), at(b.span + SHEATHING_THICKNESS / 2, b.length / 2, eave / 2)], { translucent: true, edges: false }),
      box('sheathing:end', 'wallSheathing', 'sheathing', [b.span, SHEATHING_THICKNESS, eave], [at(b.span / 2, -SHEATHING_THICKNESS / 2, eave / 2), at(b.span / 2, b.length + SHEATHING_THICKNESS / 2, eave / 2)], { translucent: true, edges: false }),
    );
  } else if (lay.pb) {
    const pb = lay.pb;
    // One truss seat: the top of every beam (the long ones and the gable end ones) is at the eave. A post ends at the underside of the beam it carries, so the posts
    // under a gable end beam shallower than the long beams are taller by the difference; a corner post carries both and ends at the underside of the deeper one
    // (the shallower beam is packed down to it).
    const eb = ex.endBeam;
    const ebD = eb?.depth ?? pb.beamD;
    const ebB = eb?.width ?? pb.beamB;
    const postH = Math.max(1, eave - pb.beamD);
    const endPostH = Math.max(1, eave - ebD);
    const cornerPostH = Math.max(1, eave - Math.max(pb.beamD, ebD));
    // Outside faces flush at the corners (the plan origin is the outside face of the left wall and of the front wall): the posts and the beams are
    // each placed from the outside face, so when a post is wider than its beam their centre lines differ by half the difference.
    const xsPost = [pb.postT / 2, b.span - pb.postT / 2];
    const xsBeam = [pb.beamB / 2, b.span - pb.beamB / 2];
    // The long wall posts stand at the base reaction points of the lateral design (the knee braces frame into them); without a design, evenly spaced.
    const reactionYs = [...new Set((ex.reactions?.points ?? []).filter((r) => r.kind === 'post' && (r.x <= 1e-6 || r.x >= b.span - 1e-6)).map((r) => Math.round(Math.min(Math.max(r.y, pb.postW / 2), b.length - pb.postW / 2) * 1000) / 1000))].sort((p, q) => p - q);
    const longPostYs = reactionYs.length > 0 ? reactionYs : lay.longYs;
    // A steel post stands on its base plate: the post starts at the top of the plate.
    const plateT = Math.max(0, ...(ex.connectors ?? []).filter((c) => c.kind === 'base-plate').map((c) => c.plateThickness ?? 0.75));
    // Posts by the height they stand to (the top is the underside of the beam above): long wall posts, corner posts and gable end posts.
    const postTops: { top: number; at: Vec2 }[] = [];
    const isCorner = (y: number): boolean => y <= pb.postW / 2 + 1e-6 || y >= b.length - pb.postW / 2 - 1e-6;
    for (const x of xsPost) for (const y of longPostYs) postTops.push({ top: isCorner(y) ? cornerPostH : postH, at: { x, y } });
    // Posts the foundation design has (the base reactions) that the long walls do not already have: the gable end wall posts, outside face at y = 0 / length.
    const placed: Vec2[] = xsPost.flatMap((x) => longPostYs.map((y) => ({ x, y })));
    const endPosts: Vec2[] = [];
    for (const r of ex.reactions?.points ?? []) {
      if (r.kind !== 'post') continue;
      const front = r.y <= 1e-6;
      const back = r.y >= b.length - 1e-6;
      const gable = (front || back) && r.x > pb.postT && r.x < b.span - pb.postT;
      const q = gable
        ? { x: r.x, y: front ? pb.postW / 2 : b.length - pb.postW / 2 }
        : { x: Math.min(Math.max(r.x, pb.postT / 2), b.span - pb.postT / 2), y: Math.min(Math.max(r.y, pb.postW / 2), b.length - pb.postW / 2) };
      if (placed.some((p) => Math.hypot(p.x - q.x, p.y - q.y) < pb.postW)) continue;
      placed.push(q);
      postTops.push({ top: gable ? endPostH : isCorner(q.y) ? cornerPostH : postH, at: q });
      if (gable) endPosts.push(q);
    }
    const postColor: ColorKey = pb.steel ? 'steel' : 'post';
    const byTop = new Map<number, Vec2[]>();
    for (const p of postTops) byTop.set(Math.round(p.top * 1e6) / 1e6, [...(byTop.get(Math.round(p.top * 1e6) / 1e6) ?? []), p.at]);
    [...byTop.entries()].forEach(([top, ats], i) => {
      const post0 = Math.min(plateT, top - 1);
      const len = top - post0;
      items.push(box(i === 0 ? 'posts' : `posts:${i + 1}`, 'walls', postColor, [pb.postT, pb.postW, len], ats.map((q) => at(q.x, q.y, post0 + len / 2))));
    });
    counts.posts = postTops.length;
    const beamColor: ColorKey = pb.steel ? 'steel' : 'beam';
    items.push(box('beams', 'walls', beamColor, [pb.beamB, b.length, pb.beamD], xsBeam.map((x) => at(x, b.length / 2, eave - pb.beamD / 2))));
    // A beam along each gable end between the long beams: the designed end beam (its underside on the post tops), drawn even with corner posts only; without a design, the long-wall section when the gable walls have posts.
    // Its outside face is flush with the outside face of the building and its ends butt against the inside faces of the long beams.
    const endBeamLen = b.span - 2 * pb.beamB;
    if ((eb || endPosts.length) && endBeamLen > 0) {
      // The top of the end beam is the truss seat, like the long beams.
      items.push(box('beams:end', 'walls', eb ? (eb.steel ? 'steel' : 'beam') : beamColor, [endBeamLen, ebB, ebD], [ebB / 2, b.length - ebB / 2].map((y) => at(b.span / 2, y, eave - ebD / 2))));
    }
    // A gable end beam deeper than the long beams: the corner posts end at its underside and the long beams are packed down to it on the corner posts.
    if (ebD > pb.beamD + 1e-9) {
      const corners = postTops.filter((p) => p.top === cornerPostH && isCorner(p.at.y)).map((p) => at(p.at.x, p.at.y, cornerPostH + (ebD - pb.beamD) / 2));
      if (corners.length) items.push(box('packing', 'walls', beamColor, [pb.postT, pb.postW, ebD - pb.beamD], corners));
    }
    if (b.wallSystem === 'post-beam-sheathed' && !realPanels) {
      // Sheathing between the posts, bay by bay, on the outside faces of the long walls and across each gable end wall.
      const long: SceneInstance[] = [];
      const bays: { len: number; y: number }[] = [];
      for (let i = 0; i + 1 < lay.longYs.length; i++) {
        const y0 = lay.longYs[i]! + pb.postW / 2;
        const y1 = lay.longYs[i + 1]! - pb.postW / 2;
        if (y1 > y0) bays.push({ len: y1 - y0, y: (y0 + y1) / 2 });
      }
      // Bays differ in length by nothing (even spacing), so one box size serves them all.
      const bay = bays[0];
      if (bay) {
        for (const x of [-SHEATHING_THICKNESS / 2, b.span + SHEATHING_THICKNESS / 2]) for (const bb of bays) long.push(at(x, bb.y, postH / 2));
        items.push(box('sheathing:long', 'wallSheathing', 'sheathing', [SHEATHING_THICKNESS, bay.len, postH], long, { translucent: true, edges: false }));
      }
      const endLen = b.span - 2 * pb.postT;
      if (endLen > 0) {
        items.push(box('sheathing:end', 'wallSheathing', 'sheathing', [endLen, SHEATHING_THICKNESS, endPostH], [at(b.span / 2, -SHEATHING_THICKNESS / 2, endPostH / 2), at(b.span / 2, b.length + SHEATHING_THICKNESS / 2, endPostH / 2)], { translucent: true, edges: false }));
      }
    }
  }

  /* Foundation: supplied footings, else the placeholders. The foundation design centres each footing on the wall line (the outside face of the wall); the posts stand
     half their size inside it, so a post and beam building draws the footings centred under the posts. Top of the concrete at z = 0. */
  const snapX = (x: number): number => (!lay.pb ? x : Math.abs(x) < 1e-6 ? lay.pb.postT / 2 : Math.abs(x - b.span) < 1e-6 ? b.span - lay.pb.postT / 2 : x);
  const snapY = (y: number): number => (!lay.pb ? y : Math.abs(y) < 1e-6 ? lay.pb.postW / 2 : Math.abs(y - b.length) < 1e-6 ? b.length - lay.pb.postW / 2 : y);
  const footings = ex.footings ?? placeholderFootings(input);
  counts.footings = footings.length;
  for (const f of footings) {
    const x0 = snapX(f.x0);
    const y0 = snapY(f.y0);
    const id = `footing:${f.id}`;
    if (f.kind === 'pier' && f.diameter !== undefined && f.height !== undefined) {
      // A round (Sonotube) pier: the shaft down from the top of the concrete, on a square pad, a bell (a frustum) or nothing.
      const r = f.diameter / 2;
      items.push(cylinder(id, 'foundation', 'concrete', r, r, f.height, at(x0, y0, -f.height / 2)));
      const base = f.base;
      if (base && base.shape === 'square' && base.depth > 0) items.push(box(`${id}:base`, 'foundation', 'concrete', [base.width, base.width, base.depth], [at(x0, y0, -f.height - base.depth / 2)]));
      if (base && base.shape === 'bell' && base.depth > 0) items.push(cylinder(`${id}:base`, 'foundation', 'concrete', r, base.width / 2, base.depth, at(x0, y0, -f.height - base.depth / 2)));
    } else if (f.kind === 'spread' || f.kind === 'pier') {
      items.push(box(id, 'foundation', 'concrete', [f.width, f.length, f.depth], [at(x0, y0, -f.depth / 2)]));
    } else {
      const x1 = snapX(f.x1);
      const y1 = snapY(f.y1);
      const dx = x1 - x0;
      const dy = y1 - y0;
      const l = Math.hypot(dx, dy) || f.length;
      const q = yaw(Math.atan2(dy, dx));
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      if (f.stem && f.stem.height > 0) {
        // A continuous footing: the slab at the bottom of the total depth, the stem wall on it up to the top of the concrete.
        items.push(box(id, 'foundation', 'concrete', [l, f.width, f.depth], [at(mx, my, -f.stem.height - f.depth / 2, q)]));
        items.push(box(`${id}:stem`, 'foundation', 'concrete', [l, f.stem.width, f.stem.height], [at(mx, my, -f.stem.height / 2, q)]));
        (f.pilasters ?? []).forEach((p, i) => items.push(box(`${id}:pilaster-${i + 1}`, 'foundation', 'concrete', [p.sx, p.sy, p.height], [at(snapX(p.x), snapY(p.y), -p.height / 2)])));
      } else {
        items.push(box(id, 'foundation', 'concrete', [l, f.width, f.depth], [at(mx, my, -f.depth / 2, q)]));
      }
    }
  }

  /* Rebar: the bars of the footing designs (the same layout the Foundation tab and the report draw), anchor rods included. */
  if (ex.footingDesigns?.length) {
    const rebar = layoutRebar(ex.footingDesigns, { snapX, snapY, ...(ex.connectors ? { connectors: ex.connectors } : {}), ...(ex.reactions ? { reactions: ex.reactions } : {}) });
    items.push(...rebarItems(rebar));
    const anchors = new Set(rebar.bars.filter((b) => b.role === 'anchor').map((b) => `${b.footingId}:${b.mark}:${b.index}`)).size;
    const bars = new Set(rebar.bars.filter((b) => b.role !== 'anchor').map((b) => `${b.footingId}:${b.mark}:${b.index}`)).size;
    counts.rebar = { bars, anchors, unplaced: rebar.unplaced.length };
  }

  /* Bracing. */
  for (const e of ex.bracing ?? []) {
    const color: ColorKey = e.material === 'steel' ? 'steel' : 'brace';
    let it: SceneItem | null = null;
    if (e.kind === 'knee-brace' || e.kind === 'x-brace') {
      const [p, q] = e.points;
      // Four or more points: the outline of the brace in its plane (ends cut on the member faces), extruded the thickness across the wall; two points: the axis of a square-section member.
      if (e.points.length >= 4) it = plateItem(`bracing:${e.id}`, 'bracing', color, e.points.map((r): Vec3 => [r.x, r.y, r.z]), e.thickness);
      else if (p && q) it = memberItem(`bracing:${e.id}`, 'bracing', color, [p.x, p.y, p.z], [q.x, q.y, q.z], e.thickness, e.width);
    } else {
      const pts = e.points.map((p): Vec3 => [p.x, p.y, p.z]);
      it = e.kind === 'sheathing'
        ? plateItem(`bracing:${e.id}`, 'wallSheathing', 'sheathing', pts, e.thickness, { translucent: true, edges: false })
        : plateItem(`bracing:${e.id}`, 'bracing', 'plate', pts, e.thickness);
    }
    if (it) items.push(it);
  }

  /* Connectors, drawn as what they are, in contact with the members they join (never inside them). The truss ties are at every truss bearing on both
     walls (the design has one representative tie for the typical truss; its product is the one drawn everywhere); the others at their base reaction. */
  const where = new Map<string, Vec2>();
  for (const p of ex.reactions?.points ?? []) where.set(p.id, { x: p.x, y: p.y });
  for (const l of ex.reactions?.lines ?? []) where.set(l.id, { x: (l.x0 + l.x1) / 2, y: (l.y0 + l.y1) / 2 });
  // Half the size of the wall member across the wall and along it (the post, the stud), for the faces the hardware sits on.
  const halfAcross = lay.pb ? lay.pb.postT / 2 : (lay.stud?.depth ?? wt) / 2;
  const halfAlong = lay.pb ? lay.pb.postW / 2 : (lay.stud?.thickness ?? PLATE) / 2;
  let tieDone = false;
  for (const c of ex.connectors ?? []) {
    if (c.id.startsWith('tie-') && (c.kind === 'truss-tie' || c.kind === 'strap' || c.kind === 'weld' || c.kind === 'clip-angle')) {
      // One representative connection for the typical truss: it is drawn at every bearing, once.
      if (!tieDone) {
        tieDone = true;
        counts.connectors += trussTieItems(c, items, { pieces, trussYs, toLocal, eave, span: b.span, length: b.length, lay });
      }
      continue;
    }
    const at0 = where.get(c.at);
    const pos = at0 ? { x: snapX(at0.x), y: snapY(at0.y) } : undefined;
    if (!pos) {
      counts.connectorsSkipped++;
      continue;
    }
    const id = `connector:${c.id}`;
    if (c.kind === 'holddown' || c.kind === 'strap') {
      // A plate on the inward side face of the post or stud, standing on the concrete.
      const hd = c.kind === 'holddown';
      const tt = hd ? 0.25 : 0.1;
      const hh = 12;
      const w = Math.min(Math.max(c.footprint.width, 0.5), hd ? 3 : 1.5);
      const atGable = (pos.y < halfAlong * 2 + 1 || pos.y > b.length - halfAlong * 2 - 1) && pos.x > 2 * wt && pos.x < b.span - 2 * wt;
      if (atGable) {
        const s = pos.y < b.length / 2 ? 1 : -1;
        items.push(box(id, 'connectors', 'galvanized', [w, tt, hh], [at(pos.x, pos.y + s * (halfAlong + tt / 2), hh / 2)]));
      } else {
        const s = pos.x < b.span / 2 ? 1 : -1;
        items.push(box(id, 'connectors', 'galvanized', [tt, w, hh], [at(pos.x + s * (halfAcross + tt / 2), pos.y, hh / 2)]));
      }
    } else if (c.kind === 'post-base') {
      // The two side plates of the stirrup, up the sides of the post from the concrete.
      const tt = 0.1;
      const hh = 4;
      const l = Math.max(c.footprint.length, 0.5);
      items.push(box(id, 'connectors', 'galvanized', [tt, Math.min(l, 2 * halfAlong), hh], [-1, 1].map((s) => at(pos.x + s * (halfAcross + tt / 2), pos.y, hh / 2))));
    } else if (c.kind === 'base-plate') {
      const th = c.plateThickness ?? 0.75;
      items.push(box(id, 'connectors', 'plate', [Math.max(c.footprint.width, 0.5), Math.max(c.footprint.length, 0.5), th], [at(pos.x, pos.y, th / 2)]));
    } else {
      // An anchor bolt: the washer and nut on top of the bottom plate (the bolt itself is inside the plate and the concrete).
      const wb = Math.min(Math.max(Math.min(c.footprint.width, c.footprint.length), 0.5), 2);
      items.push(box(id, 'connectors', 'galvanized', [wb, wb, 0.6], [at(pos.x, pos.y, (lay.stud ? PLATE : 0) + 0.3)]));
    }
    counts.connectors++;
  }

  /* Grade: a translucent plane the reveal below the top of the concrete (z = 0), drawn just under it so it never fights the footing tops. */
  const pad = 120;
  items.push(box('ground', 'ground', 'ground', [b.span + 2 * pad, b.length + 2 * pad, 0.05], [at(b.span / 2, b.length / 2, -(ex.reveal ?? 0) - 0.03)], { translucent: true, edges: false }));

  return { items, bounds: boundsOf(items), counts, eaveHeight: eave };
}

/* ------------------------------------------------------------------ */
/* Truss ties                                                          */
/* ------------------------------------------------------------------ */

/** Plate thickness of a bent galvanized hurricane tie (18 gauge, about 0.05 in; drawn 0.06), in. */
const TIE_T = 0.06;
/** Width of the tie strap and the legs on the truss and on the wall member, in (the connector data has no drawing dimensions: nominal values of an H2.5A / H10 style tie). */
const TIE_W = 1.25;
const TIE_LEG_TRUSS = 3;
const TIE_LEG_WALL = 4;
/** Clip angle L2x2x1/4 x 2 in long. */
const ANGLE_LEG = 2;
const ANGLE_T = 0.25;
const ANGLE_LEN = 2;
/** Weld bead drawn along each side of the chord at the bearing: leg size (thickness) and length, in. */
const WELD_LEG = 0.1875;

/** The vertical extent of a polygon at x as [lowest, highest]; null when the vertical line misses it. */
function verticalExtent(poly: Vec2[], x: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    if ((p.x - x) * (q.x - x) > 0 || p.x === q.x) continue;
    const y = p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x);
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  return hi >= lo ? [lo, hi] : null;
}

interface TieContext {
  pieces: TrussPiece[];
  trussYs: number[];
  toLocal: (p: Vec2) => Vec2;
  eave: number;
  span: number;
  length: number;
  lay: Layout;
}

/**
 * The truss connection at every bearing (every truss on both walls), on the inward side face of the truss and of the wall top member, so nothing is inside
 * the chord or the beam. By the connector kind of the design (and the materials when it is a plain tie):
 *  - 'weld' (a steel truss on a steel beam): a fillet bead along each side of the bottom chord on the beam top and a bent steel tie plate on each side of the heel (steel colour);
 *  - 'clip-angle' (a mixed pair): a galvanized clip angle L2x2x1/4 x 2 on one side of the chord;
 *  - otherwise a bent galvanized hurricane tie: a leg up the truss face from its underside and a leg down the inner face of the top member.
 * Returns the number of bearings connected (trusses x 2).
 */
function trussTieItems(c: FoundationConnector, items: SceneItem[], k: TieContext): number {
  const { lay, eave } = k;
  const chords = k.pieces.filter((p) => p.role === 'bottomChord');
  if (k.trussYs.length === 0 || chords.length === 0) return 0;
  const face = Math.max(...chords.map((p) => p.thickness)) / 2;
  const steelTruss = k.pieces.some((p) => p.steel);
  const steelBeam = lay.pb?.steel ?? false;
  const wallW = lay.pb ? lay.pb.beamB : lay.stud?.depth ?? lay.wt;
  const inner = [wallW, k.span - wallW];
  const centre = [wallW / 2, k.span - wallW / 2];
  const memberD = lay.pb ? lay.pb.beamD : 2 * PLATE;
  const polys = chords.map((p) => p.outline.map(k.toLocal));
  /** Smallest height of the bottom chord over an x range, in. */
  const chordH = (x0: number, x1: number): number => {
    let h = Infinity;
    for (let i = 0; i <= 4; i++) {
      const x = x0 + ((x1 - x0) * i) / 4;
      const e = polys.map((pl) => verticalExtent(pl, x)).filter((v): v is [number, number] => v !== null).sort((a, b) => a[0] - b[0])[0];
      h = Math.min(h, e ? e[1] - Math.max(e[0], eave) : 0);
    }
    return Number.isFinite(h) ? Math.max(0, h) : 0;
  };
  const sideOf = (y: number): number => (y < k.length / 2 ? 1 : -1);
  const id = `connector:${c.id}`;
  const bothSteel = steelTruss && steelBeam;
  const kind = c.kind === 'weld' || c.kind === 'clip-angle' ? c.kind : bothSteel ? 'weld' : steelTruss || steelBeam ? 'clip-angle' : 'tie';
  const n = k.trussYs.length * 2;

  if (kind === 'clip-angle') {
    // A vertical leg against the chord face and a horizontal leg on the top of the beam or plate (lagged or bolted), on the inward side of the truss.
    const hv = Math.max(0.25, Math.min(ANGLE_LEG, chordH(centre[0]! - ANGLE_LEN / 2, centre[0]! + ANGLE_LEN / 2) || ANGLE_LEG) - ANGLE_T);
    const hz: SceneInstance[] = [];
    const vt: SceneInstance[] = [];
    for (const y of k.trussYs) for (const x of centre) {
      const s = sideOf(y);
      hz.push(at(x, y + s * (face + ANGLE_LEG / 2), eave + ANGLE_T / 2));
      vt.push(at(x, y + s * (face + ANGLE_T / 2), eave + ANGLE_T + hv / 2));
    }
    items.push(box(id, 'connectors', 'galvanized', [ANGLE_LEN, ANGLE_LEG, ANGLE_T], hz));
    items.push(box(`${id}:leg`, 'connectors', 'galvanized', [ANGLE_LEN, ANGLE_T, hv], vt));
    return n;
  }
  // The bent tie: a leg up the truss face from its underside and a leg down the inner face of the top member (a galvanized hurricane tie; welded steel plates, one on each
  // side of the chord, with weld beads along the chord on the beam top for a welded connection).
  const steelTie = kind === 'weld';
  const tt = steelTie ? Math.max(c.plateThickness ?? 0.1875, 0.0625) : TIE_T;
  const tw = steelTie ? Math.max(c.footprint.width, 1) : TIE_W;
  const hA = Math.max(0.5, Math.min(TIE_LEG_TRUSS, chordH(inner[0]!, inner[0]! + TIE_LEG_TRUSS) || TIE_LEG_TRUSS));
  const hB = Math.min(TIE_LEG_WALL, memberD);
  const a: SceneInstance[] = [];
  const b: SceneInstance[] = [];
  for (const y of k.trussYs) {
    for (const s of steelTie ? [1, -1] : [sideOf(y)]) {
      for (const [i, xi] of inner.entries()) {
        const d = i === 0 ? 1 : -1;
        a.push(at(xi + d * (TIE_LEG_TRUSS / 2), y + s * (face + tt / 2), eave + hA / 2));
        b.push(at(xi + d * (tt / 2), y + s * (face + tw / 2), eave - hB / 2));
      }
    }
  }
  const color: ColorKey = steelTie ? 'steel' : 'galvanized';
  items.push(box(id, 'connectors', color, [TIE_LEG_TRUSS, tt, hA], a));
  items.push(box(`${id}:leg`, 'connectors', color, [tt, tw, hB], b));
  if (steelTie) {
    // A fillet bead on each side of the chord, along the chord on the beam top, beside the tie plate (inside the beam top width).
    const len = Math.max(Math.min(c.footprint.length, wallW - 0.5), 1);
    const beads: SceneInstance[] = [];
    for (const y of k.trussYs) for (const x of centre) for (const s of [1, -1]) beads.push(at(x, y + s * (face + WELD_LEG / 2), eave + WELD_LEG / 2));
    items.push(box(`${id}:weld`, 'connectors', 'steel', [len, WELD_LEG, WELD_LEG], beads));
  }
  return n;
}

/* ------------------------------------------------------------------ */
/* Roof covering                                                       */
/* ------------------------------------------------------------------ */

interface RoofSeg {
  /** Lower-x end and higher-x end, building x and height above the wall top. */
  a: Vec2;
  b: Vec2;
  depth: number;
}

/** Overhang of the covering past the gable ends and the drip at the eave, in. */
const ROOF_END_OVERHANG = 1;
/** Clearance of a steel sheet above the top chord, in (it lies on the chords; no purlins are modelled). */
const STEEL_CLEARANCE = 0.1;
const SHINGLE_THICKNESS = 0.25;

function orient(s: RoofSeg): RoofSeg {
  return s.a.x <= s.b.x ? s : { ...s, a: s.b, b: s.a };
}

/** A line of the offset surface of a segment: point, unit direction (up the slope) and unit outward normal. */
function offsetLine(s: RoofSeg, o: number): { p: Vec2; d: Vec2; n: Vec2 } {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const l = Math.hypot(dx, dy) || 1;
  const d = { x: dx / l, y: dy / l };
  const n = { x: -d.y, y: d.x };
  return { p: { x: s.a.x + n.x * o, y: s.a.y + n.y * o }, d, n };
}

/** Where the offset lines of two segments meet, as the distance along the first one from its point; null when they are parallel. */
function meetAlong(a: { p: Vec2; d: Vec2 }, b: { p: Vec2; d: Vec2 }): number | null {
  const den = a.d.x * b.d.y - a.d.y * b.d.x;
  if (Math.abs(den) < 1e-6) return null;
  return ((b.p.x - a.p.x) * b.d.y - (b.p.y - a.p.y) * b.d.x) / den;
}

const near = (p: Vec2, q: Vec2): boolean => Math.hypot(p.x - q.x, p.y - q.y) < 0.05;

/** The ends of each segment's offset line, mitred with the neighbour that shares the node (so a bend of the roof leaves no gap). */
function mitredEnds(segs: RoofSeg[], off: (s: RoofSeg) => number): { p0: Vec2; p1: Vec2 }[] {
  const lines = segs.map((s) => offsetLine(s, off(s)));
  const len = segs.map((s) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y));
  return segs.map((s, i) => {
    const li = lines[i]!;
    const ends = [0, len[i]!];
    ([s.a, s.b] as Vec2[]).forEach((node, k) => {
      for (let j = 0; j < segs.length; j++) {
        if (j === i) continue;
        const t = near(node, segs[j]!.a) || near(node, segs[j]!.b);
        if (!t) continue;
        const m = meetAlong(li, lines[j]!);
        if (m !== null && Math.abs(m - ends[k]!) < 30) ends[k] = m;
        break;
      }
    });
    const at = (t: number): Vec2 => ({ x: li.p.x + li.d.x * t, y: li.p.y + li.d.y * t });
    return { p0: at(ends[0]!), p1: at(ends[1]!) };
  });
}

/**
 * How far the top of the roof covering stands above the centre line of a top chord of `chordDepth` (in): the deck and shingles, or the tops of the ribs
 * and corrugations of a steel panel. Things that sit on the roof (the solar panels) are placed from this surface.
 */
export function roofCoveringTop(cov: RoofCoveringInput, chordDepth: number): number {
  const shingles = cov.type === 'shingles';
  const height = shingles ? SHINGLE_THICKNESS : cov.type === 'corrugated' ? CORRUGATED.depth : RIBBED.ribHeight;
  return chordDepth / 2 + (shingles ? SHEATHING_THICKNESS + 0.08 : STEEL_CLEARANCE) + height;
}

/** The covering over every top chord of the truss profile (whatever the template: gable, dual pitch, gambrel, mono ...). */
export function roofCoveringItems(cov: RoofCoveringInput, strips: RoofSeg[], length: number): SceneItem[] {
  const segs = strips.map(orient).filter((s) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) > 1e-6 && s.b.x - s.a.x > 1e-6);
  if (!segs.length) return [];
  const items: SceneItem[] = [];
  const color = roofColorHex(cov);
  const width = length + 2 * ROOF_END_OVERHANG;
  const frameAt = (x: number, z: number): SceneInstance => at(x, length / 2, z, TRUSS_FRAME);
  const upper = (s: RoofSeg): number => s.depth / 2;
  const shingles = cov.type === 'shingles';
  // The sheet sits on the OSB deck (shingles) or just above the chords (steel).
  const base = (s: RoofSeg): number => upper(s) + (shingles ? SHEATHING_THICKNESS + 0.08 : STEEL_CLEARANCE);
  const height = shingles ? SHINGLE_THICKNESS : cov.type === 'corrugated' ? CORRUGATED.depth : RIBBED.ribHeight;

  if (shingles) {
    const mid = mitredEnds(segs, (s) => upper(s) + SHEATHING_THICKNESS / 2);
    segs.forEach((_s, i) => {
      const { p0, p1 } = mid[i]!;
      const l = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const d = { x: (p1.x - p0.x) / l, y: (p1.y - p0.y) / l };
      items.push({
        id: `roofcover:deck:${i}`,
        kind: 'box',
        layer: 'roofCovering',
        color: 'sheathing',
        size: [l, width, SHEATHING_THICKNESS],
        instances: [at((p0.x + p1.x) / 2, length / 2, (p0.y + p1.y) / 2, quatFromBasis([d.x, 0, d.y], [0, 1, 0], [-d.y, 0, d.x]))],
        material: { key: 'deck', color: 0xc9a56a },
        edges: false,
      });
    });
  }
  const ends = mitredEnds(segs, base);
  segs.forEach((_s, i) => {
    const { p0, p1 } = ends[i]!;
    const l = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const d = { x: (p1.x - p0.x) / l, y: (p1.y - p0.y) / l };
    items.push({
      id: `roofcover:${cov.type}:${i}`,
      kind: 'panel',
      layer: 'roofCovering',
      color: 'roof',
      panel: { shape: shingles ? 'flat' : (cov.type as 'corrugated' | 'ribbed'), length: l, width },
      instances: [at(p0.x, -ROOF_END_OVERHANG, p0.y, quatFromBasis([d.x, 0, d.y], [0, 1, 0], [-d.y, 0, d.x]))],
      material: { key: cov.type, color },
      edges: false,
    });
  });

  // Ridge cap: where a rising chord meets a falling one at the highest node.
  let best: { i: number; j: number; z: number } | null = null;
  segs.forEach((l, i) => {
    segs.forEach((r, j) => {
      if (i === j || !near(l.b, r.a) || !(l.b.y > l.a.y) || !(r.b.y < r.a.y)) return;
      if (!best || l.b.y > best.z) best = { i, j, z: l.b.y };
    });
  });
  if (best) {
    const { i, j } = best as { i: number; j: number; z: number };
    const L = segs[i]!;
    const R = segs[j]!;
    const th = shingles ? 0.5 : 0.4;
    const oTop = (s: RoofSeg): number => base(s) + height;
    const lines = [offsetLine(L, oTop(L)), offsetLine(R, oTop(R))] as const;
    const m = meetAlong(lines[0], lines[1]);
    const lines2 = [offsetLine(L, oTop(L) + th), offsetLine(R, oTop(R) + th)] as const;
    const m2 = meetAlong(lines2[0], lines2[1]);
    if (m !== null && m2 !== null) {
      const V = { x: lines[0].p.x + lines[0].d.x * m, y: lines[0].p.y + lines[0].d.y * m };
      const V2 = { x: lines2[0].p.x + lines2[0].d.x * m2, y: lines2[0].p.y + lines2[0].d.y * m2 };
      const w = 8;
      const P1 = { x: V.x - lines[0].d.x * w, y: V.y - lines[0].d.y * w };
      const P3 = { x: V.x + lines[1].d.x * w, y: V.y + lines[1].d.y * w };
      const P1t = { x: P1.x + lines[0].n.x * th, y: P1.y + lines[0].n.y * th };
      const P3t = { x: P3.x + lines[1].n.x * th, y: P3.y + lines[1].n.y * th };
      items.push({
        id: 'roofcover:ridge',
        kind: 'extrude',
        layer: 'roofCovering',
        color: 'roof',
        profile: [P1, V, P3, P3t, V2, P1t],
        depth: width,
        instances: [frameAt(0, 0)],
        material: { key: shingles ? 'capShingles' : 'capSteel', color },
        edges: false,
      });
    }
  }
  return items;
}

/** Bounds of every item's instances (the ground plane is left out so it does not set the view). */
export function boundsOf(items: SceneItem[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const take = (p: Vec3): void => {
    for (let i = 0; i < 3; i++) {
      if (p[i]! < min[i]!) min[i] = p[i]!;
      if (p[i]! > max[i]!) max[i] = p[i]!;
    }
  };
  for (const it of items) {
    if (it.layer === 'ground') continue;
    const corners: Vec3[] = [];
    if (it.kind === 'box' && it.size) {
      const [sx, sy, sz] = it.size;
      for (const a of [-1, 1]) for (const bb of [-1, 1]) for (const c of [-1, 1]) corners.push([(a * sx) / 2, (bb * sy) / 2, (c * sz) / 2]);
    } else if (it.kind === 'cylinder' && it.radius !== undefined && it.height !== undefined) {
      const rr = Math.max(it.radius, it.radiusBottom ?? it.radius);
      for (const a of [-1, 1]) for (const bb of [-1, 1]) for (const c of [-1, 1]) corners.push([a * rr, bb * rr, (c * it.height) / 2]);
    } else if (it.profile && it.depth !== undefined) {
      for (const p of it.profile) for (const s of [-1, 1]) corners.push([p.x, p.y, (s * it.depth) / 2]);
    }
    for (const inst of it.instances) {
      for (const c of corners) {
        const r = rotate(inst.quaternion, c);
        take([r[0] + inst.position[0], r[1] + inst.position[1], r[2] + inst.position[2]]);
      }
    }
  }
  if (!Number.isFinite(min[0])) return { min: [0, 0, 0], max: [1, 1, 1] };
  return { min, max };
}
