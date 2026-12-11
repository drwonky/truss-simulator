/**
 * Shared core types for the truss simulator.
 *
 * Units (internal, everywhere): inches, pounds (lbf), radians, psi.
 * Coordinates: x to the right, y up. Origin at the left bearing, top of bottom chord line
 * is not special — geometry decides where nodes are.
 *
 * Two levels of model:
 *  - TrussModel: what the user describes (nodes, members with lumber/section names, supports,
 *    joints/connections). Produced by geometry + templates.
 *  - AnalysisModel: what the solver consumes (numeric E, A, I per element, releases, springs).
 *    Produced from a TrussModel plus lumber data. The solver never imports lumber data.
 */

export type NodeId = string;
export type MemberId = string;
export type ElementId = string;

export interface Point {
  x: number;
  y: number;
}

/* ------------------------------------------------------------------ */
/* User-level truss model                                             */
/* ------------------------------------------------------------------ */

export type MemberRole = 'topChord' | 'bottomChord' | 'web';

/** Nominal lumber section names, e.g. '2x4'. Actual dressed sizes live in data. */
export type SectionId = '2x3' | '2x4' | '2x6' | '2x8' | '2x10' | '2x12';

/**
 * A member's section: a lumber section id, or for a steel truss an HSS id 'HSS{H}x{B}x{t}' (inches; H the
 * depth in the truss plane, B the width, t the nominal wall), see src/steel. The member's `lumber` field
 * then holds the steel grade id ('a500c').
 */
export type MemberSection = SectionId | (string & {});

export interface TrussNode extends Point {
  id: NodeId;
  /** Panel point number: 1 at the left end, then clockwise around the outside (see numbering.ts). */
  point?: number;
}

export interface TrussMember {
  id: MemberId;
  role: MemberRole;
  /** Display name from the panel point numbers: chord segments "C6-7", webs "W1-7". */
  name?: string;
  /** Start and end node. Chords are split at every node they pass through. */
  start: NodeId;
  end: NodeId;
  section: MemberSection;
  /** Lumber record id from the lumber registry, e.g. 'spf-no2'; for a steel section, the steel grade id. */
  lumber: string;
  /** Moment release (pin) at each end. Webs: both true. Chords: false (continuous). */
  releaseStart: boolean;
  releaseEnd: boolean;
  /**
   * The short piece of bottom chord between a heel joint (where the chord centre lines meet) and the
   * bearing node inside it (see geometry/envelope.ts). It carries the heel reaction between the two,
   * through the heel plate and the top chord end bearing on it, so it is part of the heel joint: it
   * stays in the analysis (stiffness, forces) but is not checked as a member.
   */
  heelStub?: boolean;
}

export type SupportType = 'pin' | 'roller';

export interface TrussSupport {
  node: NodeId;
  type: SupportType;
  /** Bearing length along the member, inches (for bearing checks). */
  bearingWidth: number;
}

export type ConnectionType = 'plate' | 'bolted' | 'welded';

export interface TrussJoint {
  node: NodeId;
  connection: ConnectionType;
  /** Plate product id (e.g. 'mitek-mt20') when connection === 'plate'. ('welded' joints are the steel truss's welded HSS joints.) */
  plate?: string;
  /** True for heel joints (top chord bearing on bottom chord at a support). */
  isHeel?: boolean;
  /**
   * How the bottom chord is connected to the top chord at a heel joint (heel joints only):
   * 'pinned' (default; moment release), 'semiRigid' (rotational spring, see rotationalStiffness)
   * or 'rigid' (fully continuous).
   */
  heelFixity?: HeelFixity;
  /** Rotational stiffness for a semi-rigid heel, in-lb/rad. */
  rotationalStiffness?: number;
}

export type HeelFixity = 'pinned' | 'semiRigid' | 'rigid';

/** Out-of-plane bracing of a steel truss: the spacing of the lateral braces (purlins, ceiling) of each chord, inches. */
export interface SteelSettings {
  braceTop: number;
  braceBottom: number;
}

export interface TrussModel {
  schemaVersion: 1;
  name: string;
  nodes: TrussNode[];
  members: TrussMember[];
  supports: TrussSupport[];
  joints: TrussJoint[];
  /** Truss spacing on center, inches (converts psf to plf). */
  spacing: number;
  /** Steel trusses only: the out-of-plane bracing of the chords (see SteelSettings). */
  steel?: SteelSettings;
}

/* ------------------------------------------------------------------ */
/* Analysis model (solver input)                                      */
/* ------------------------------------------------------------------ */

export interface AnalysisNode extends Point {
  id: NodeId;
}

export interface AnalysisElement {
  id: ElementId;
  /** The user-level member this element belongs to (chords may be subdivided). */
  member: MemberId;
  i: NodeId;
  j: NodeId;
  /** Modulus of elasticity, psi. */
  E: number;
  /** Area, in^2. */
  A: number;
  /** Moment of inertia about the bending axis, in^4. */
  I: number;
  /** Moment release at end i / end j. Both true = axial-only (truss bar). */
  releaseI: boolean;
  releaseJ: boolean;
}

export interface AnalysisSupport {
  node: NodeId;
  /** Restrained DOFs. pin: ux, uy. roller: uy. */
  ux: boolean;
  uy: boolean;
  rz: boolean;
  /** Prescribed settlement, inches (optional; positive = +y). */
  settlementY?: number;
}

/** Linear spring between two nodes (e.g. bolt slip) or to ground (node only). */
export interface AnalysisSpring {
  id: string;
  i: NodeId;
  j?: NodeId;
  /**
   * Axial stiffness along i->j, lb/in (requires j). kx/ky may join two nodes only if they are
   * coincident (a semi-rigid joint); otherwise they act to ground.
   */
  k?: number;
  kx?: number;
  ky?: number;
  /** Rotational stiffness, in-lb/rad (semi-rigid joint between element ends is modelled by element release + this). */
  kr?: number;
}

export interface AnalysisModel {
  nodes: AnalysisNode[];
  elements: AnalysisElement[];
  supports: AnalysisSupport[];
  springs?: AnalysisSpring[];
}

/* ------------------------------------------------------------------ */
/* Loads                                                              */
/* ------------------------------------------------------------------ */

export type LoadCaseId = 'D' | 'L' | 'Lr' | 'S' | 'W' | 'T' | 'E';

/** Point load / moment at a node, global axes. lb, in-lb. */
export interface NodalLoad {
  kind: 'nodal';
  node: NodeId;
  fx: number;
  fy: number;
  mz?: number;
}

/**
 * Linearly varying distributed load on an element, lb/in.
 * - 'global': w acts in global -y (gravity) per unit length ALONG the member.
 * - 'projected': w acts in global -y per unit HORIZONTAL projection (snow, roof live).
 * - 'local': w acts perpendicular to the member (positive = toward local +y), per unit length.
 * Sign: for 'global' and 'projected', positive w points DOWN (-y); for 'local', positive w points
 * toward local +y.
 * a and b are distances from end i along the member, inches; defaults cover the full length.
 */
export interface DistributedLoad {
  kind: 'distributed';
  element: ElementId;
  direction: 'global' | 'projected' | 'local';
  wStart: number;
  wEnd: number;
  a?: number;
  b?: number;
}

/** Point load on an element at distance `at` from end i, global axes. */
export interface ElementPointLoad {
  kind: 'elementPoint';
  element: ElementId;
  at: number;
  fx: number;
  fy: number;
}

/** Uniform initial axial strain (thermal/moisture), dimensionless. */
export interface InitialStrainLoad {
  kind: 'initialStrain';
  element: ElementId;
  strain: number;
}

export type AnalysisLoad = NodalLoad | DistributedLoad | ElementPointLoad | InitialStrainLoad;

export interface LoadCase {
  id: string;
  type: LoadCaseId;
  label: string;
  loads: AnalysisLoad[];
}

/* ------------------------------------------------------------------ */
/* Solver results                                                     */
/* ------------------------------------------------------------------ */

export interface NodeDisplacement {
  node: NodeId;
  ux: number;
  uy: number;
  rz: number;
}

/** Forces from supports (and ground springs) on the structure. */
export interface Reaction {
  node: NodeId;
  rx: number;
  ry: number;
  mz: number;
}

/**
 * Element end forces in LOCAL axes (x along i->j).
 * Sign convention: axial N positive = tension. Shear V and moment M follow the usual
 * beam convention (M positive = sagging, i.e. compression on the local +y face).
 */
export interface ElementResult {
  element: ElementId;
  member: MemberId;
  length: number;
  /** Mean axial force over the element (average of the end values), lb. */
  axial: number;
  /** Axial force just inside end i / end j, lb (+ tension). Differs from `axial` under loads along the member. */
  axialI: number;
  axialJ: number;
  shearI: number;
  shearJ: number;
  momentI: number;
  momentJ: number;
  /** Sampled internal forces along the element (x from end i), for diagrams and stress colors. */
  stations: { x: number; N: number; V: number; M: number; dx: number; dy: number }[];
}

export interface SolveResult {
  ok: true;
  displacements: NodeDisplacement[];
  reactions: Reaction[];
  elements: ElementResult[];
  /** Sum of reactions plus sum of applied loads, moments about the origin (should be ~0). */
  equilibriumError: { fx: number; fy: number; mz: number };
}

export interface SolveFailure {
  ok: false;
  reason: 'mechanism' | 'invalid-model';
  message: string;
  /** Nodes involved in the instability, when they can be identified. */
  nodes?: NodeId[];
}

export type SolveOutcome = SolveResult | SolveFailure;
