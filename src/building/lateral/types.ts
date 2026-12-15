/**
 * Types of the lateral force-resisting system design (src/building/lateral): the wall inputs it adds to
 * WallInput, and what it produces (system factors, forces per wall line, shear walls or knee-braced frames,
 * hold-downs, drift, the roof diaphragm, base reactions, bracing for the 3D view and the response summary).
 *
 * Units: inches, pounds, psi; plf and psf only where the name says so; feet only where the name says so.
 */
import type { BaseReactions, BracingElement, LateralDirection, SeismicDesignCategory, WallMaterial, WallSystem } from '@/building/contract';
import type { CheckItem } from '@/design/walls/types';

/* ------------------------------------------------------------------ */
/* Inputs (persisted in WallInput.lateral)                             */
/* ------------------------------------------------------------------ */

/** Wood structural panel sheathing of the shear walls (SDPWS 2021 Table 4.3A rows). */
export type SheathingId = 'osb-7/16' | 'ply-15/32' | 'ply-19/32';
/** Panel edge nail spacing, in, or 'auto' (the widest spacing that passes). */
export type NailSpacingChoice = 'auto' | '6' | '4' | '3' | '2';
export type DiaphragmChoice = 'unblocked' | 'blocked';

/** End detail of the steel knee braces. */
export type BraceDetail = 'direct' | 'knife';

export interface LateralWallInput {
  /** Shear wall sheathing (stud walls and sheathed post and beam). */
  sheathing: SheathingId;
  /** Panel edge nail spacing of the shear walls. */
  nailSpacing: NailSpacingChoice;
  /** Share of each wall line taken by openings (doors, windows), percent; the rest is full-height shear wall. */
  openingPercent: number;
  /** Roof diaphragm: 7/16 in OSB, 8d common nails, blocked or unblocked. */
  diaphragm: DiaphragmChoice;
  /** Knee brace leg (horizontal and vertical, 45 degrees), in, centre line to centre line. */
  braceLeg: number;
  /** Knee brace section id, or 'auto' for the lightest that passes. */
  braceSize: string;
  /** Steel frames: the brace tube welded directly to the face of the post and the beam ('direct', the default), or slotted over a knife plate ('knife'). Absent in older saved designs: 'direct'. */
  braceDetail?: BraceDetail;
  /** Serviceability wind drift limit of the knee-braced frames: the drift under the service wind (WIND_SERVICE_FACTOR x W) over the post height h must stay under h / this number (a warning only, never sizing). Absent: WIND_DRIFT_RATIO_DEFAULT. */
  windDriftRatio?: number;
  /** Vertical elongation of the hold-down at its design load (SDPWS Eq. 4.3-1 term Delta_a), in. */
  holddownSlip: number;
}

export const BRACE_LEG_MIN = 24;
export const BRACE_LEG_MAX = 48;
/**
 * Serviceability wind: 0.42 x the strength-level wind W (ASCE 7-22 Chapter 26 and 27 pressures, about the 700 year MRI for Risk Category II).
 * The IBC permits 0.42 x the C&C wind load for deflection limits (Table 1604.3 footnote f); for Risk Category II it is about the 10 year MRI wind
 * of the ASCE 7 Appendix C Commentary maps (Commentary CC.1.2 allows 10 to 100 year winds for drift; AISC Design Guide 3 recommends 10 or 25 years).
 * Secondary sources, the standard text was not available.
 */
export const WIND_SERVICE_FACTOR = 0.42;
/** Drift limit h / 400 (ASCE 7 Commentary CC.1.2 gives h / 600 to h / 400 as the range of past practice for frames; a choice, not a code limit). */
export const WIND_DRIFT_RATIO_DEFAULT = 400;

export function defaultLateralInput(): LateralWallInput {
  return {
    sheathing: 'osb-7/16',
    nailSpacing: 'auto',
    openingPercent: 0,
    diaphragm: 'unblocked',
    braceLeg: 30,
    braceSize: 'auto',
    braceDetail: 'direct',
    // Not a code value: a typical published hold-down deflection at its allowable load (replace with the product's value).
    holddownSlip: 0.125,
  };
}

/* ------------------------------------------------------------------ */
/* Seismic system                                                      */
/* ------------------------------------------------------------------ */

export interface SeismicSystem {
  /** ASCE 7-22 Table 12.2-1 row, e.g. 'A.15'. */
  row: string;
  /** Row name, as the table words it. */
  name: string;
  /** Structural category of the table ('Bearing wall systems', ...). */
  category: string;
  R: number;
  Omega0: number;
  Cd: number;
  /** Structural height limits per SDC, ft (null = not limited, 0 = not permitted). */
  heightLimitFt: Record<Exclude<SeismicDesignCategory, 'A'>, number | null>;
  /** The system type for the approximate period Ta (Table 12.8-2). */
  periodSystem: 'wood' | 'steel-moment' | 'other';
  /** Detailing reference of the row. */
  detailing: string;
  /** Why this row was chosen, and what it implies (plain language). */
  rationale: string[];
  /** Is it permitted at this SDC and height? */
  permitted: boolean;
  /** Reason when not permitted, or the special condition that permits it. */
  permission: string;
  /** Moment frames only (Table 12.12-1 footnote, 12.12.1.1): the drift limit is divided by rho in SDC D to F. */
  momentFrame: boolean;
  /** True when the row is not a listed match for the construction (the closest and conservative row is used). */
  notListed: boolean;
}

/* ------------------------------------------------------------------ */
/* Forces                                                              */
/* ------------------------------------------------------------------ */

/** A wall line: one of the four walls of the rectangular plan. */
export type WallLineId = 'left' | 'right' | 'front' | 'back';

export interface WallLineGeometry {
  id: WallLineId;
  /** 'Left wall (x = 0)', ... */
  name: string;
  /** The lateral direction this line resists (in its own plane). */
  direction: LateralDirection;
  /** Plan end points, in. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Length of the line, in. */
  length: number;
}

export interface DirectionForces {
  direction: LateralDirection;
  /** Seismic: nominal base shear V = Cs W (strength level, no rho), lb; 0 when there is no seismic demand. */
  V: number;
  Cs: number;
  /** Period used for Cs, s. */
  T: number;
  rho: number;
  rhoReason: string;
  /** Nominal wind on the roof diaphragm and the whole building (base shear), lb; 0 without wind. */
  windDiaphragm: number;
  windBase: number;
  /** Nominal seismic force on the roof diaphragm for the diaphragm check, Fpx (12.10.1.1), lb. */
  Fpx: number;
}

/** The load on one wall line (tributary half of the diaphragm force: flexible diaphragm). */
export interface LineDemand {
  line: WallLineId;
  direction: LateralDirection;
  /** Strength-level seismic shear rho QE, lb, and the ASD shear 0.7 rho QE. */
  E: number;
  seismicAsd: number;
  /** Nominal wind shear at the top of the line, lb, and the ASD shear 0.6 W. */
  W: number;
  windAsd: number;
  /** Which load governs the line's design (by utilization). */
  governs: 'wind' | 'seismic' | 'none';
}

/* ------------------------------------------------------------------ */
/* Shear walls                                                         */
/* ------------------------------------------------------------------ */

export interface ShearWallSegment {
  /** Start and end along the line from (x0, y0), in. */
  s0: number;
  s1: number;
  /** Full-height length bs, in. */
  length: number;
  /** h / bs. */
  aspect: number;
  /** Aspect ratio factor applied to the nominal capacity (2 bs / h above 2:1, SDPWS 2021 4.3.5.5.1 Exception 1). */
  aspectFactor: number;
}

export interface HoldDown {
  id: string;
  line: WallLineId;
  /** Plan position, in. */
  x: number;
  y: number;
  /** ASD uplift (tension) the hold-down must resist, lb, governing of wind and seismic (0 when the dead load holds it down). */
  T: number;
  /** Combination that governs, e.g. '0.6D + 0.6W' or '(0.6 - 0.14 SDS) D + 0.7 rho QE'. */
  combo: string;
  /** Overturning tension before the dead load, lb (ASD), and the dead load credited, lb. */
  overturning: number;
  deadCredit: number;
}

export interface ShearWallLine {
  line: WallLineId;
  name: string;
  segments: ShearWallSegment[];
  /** Sum of full-height segment lengths (with the aspect factor), in. */
  effectiveLength: number;
  /** Panel edge nail spacing used, in, and the widest spacing that passes (null if none). */
  nailSpacing: number;
  minimumNailSpacing: number | null;
  /** SDPWS 2021 Table 4.3A nominal unit shear v (plf) of the sheathing and nailing, after the footnote factors. */
  vNominal: number;
  /** Allowable unit shear, plf: seismic v / 2.8, wind v / 2.0. */
  allowableSeismic: number;
  allowableWind: number;
  /** ASD unit shear on the line, plf. */
  vSeismic: number;
  vWind: number;
  holdDowns: HoldDown[];
  /** Sill anchorage: ASD unit shear the anchor bolts must transfer, plf (governing), and the prescriptive maximum spacing, in. */
  sill: { shearPlf: number; combo: string; maxSpacingIn: number; boltForceAtMax: number };
  /** Deflection (SDPWS Eq. 4.3-1) under the strength-level seismic shear, in: elastic and amplified Cd / Ie. */
  drift: { deltaXe: number; deltaX: number; allowable: number; terms: { bending: number; shear: number; anchorage: number } } | null;
  /** Deflection under the nominal wind shear, in (information). */
  windDrift: number;
  items: CheckItem[];
  ok: boolean;
}

/* ------------------------------------------------------------------ */
/* Knee-braced frames                                                  */
/* ------------------------------------------------------------------ */

export interface FrameAnalysis {
  /** Unit results for a line force of 1 lb (scale by the line force). */
  method: 'fem' | 'portal';
  bays: number;
  bayWidth: number;
  height: number;
  leg: number;
  /** Largest brace axial force, + tension, per lb of line force (both signs are checked). */
  braceForce: number;
  /** Largest post moment (at the knee) and shear, per lb. */
  postMoment: number;
  postShear: number;
  /** Largest post axial force from overturning, per lb (+ tension). */
  postAxial: number;
  /** Largest beam moment anywhere (post top, brace point, midspan), per lb. */
  beamMoment: number;
  /**
   * Beam frame moments per lb at the three sections where the frame moment meets the gravity bending: at the post top (gravity moment 0),
   * at the brace points (the beam's end of each knee brace, a from the post centre) and at midspan between the two brace points of a bay
   * (the beam is unloaded between the brace points, so the moment is linear there: the mean of the two brace point moments, signed).
   */
  beamMomentPost: number;
  beamMomentBrace: number;
  beamMomentMid: number;
  /** Largest beam axial force (the line force carried along the beam to the braces), per lb. */
  beamAxial: number;
  /** Top displacement per lb, in / lb. */
  driftPerLb: number;
  /** Base reactions per lb of line force at each post: horizontal (along the line) and vertical (up on the footing). */
  base: { s: number; h: number; v: number }[];
}

export interface FrameLine {
  line: WallLineId;
  name: string;
  analysis: FrameAnalysis;
  /** Hand (portal method) brace force per lb for comparison. */
  portalBraceForce: number;
  /** ASD design forces, lb and in-lb. */
  brace: { label: string; force: number; combo: string };
  items: CheckItem[];
  /** Bolted (wood) or welded (steel) gusset at each brace end, in plain words. */
  gusset: string[];
  drift: { deltaXe: number; deltaX: number; allowable: number } | null;
  /**
   * Top displacement under the strength-level wind W of the line (no factor, in). It is NOT a serviceability drift: ASCE 7 does not compare
   * it to a limit. See `serviceDrift` for the one to compare with h / N.
   */
  windDrift: number;
  /** Serviceability wind drift (a warning, never sizing): WIND_SERVICE_FACTOR x W through the frame; null without wind. */
  serviceDrift: ServiceDrift | null;
  ok: boolean;
}

export interface ServiceDrift {
  /** Top displacement under the service wind, in, and the limit h / N, in. */
  delta: number;
  allowable: number;
  /** The N of h / N and the post height h, in. */
  limitRatio: number;
  height: number;
  /** delta / allowable. */
  ratio: number;
  ok: boolean;
  /** One sentence, e.g. 'Service wind drift (0.42 W): 0.31 in against h / 400 = 0.36 in.' */
  text: string;
}

/* ------------------------------------------------------------------ */
/* Gable end wall (post and beam)                                      */
/* ------------------------------------------------------------------ */

export interface GableEndBeam {
  /** 'single 2x10 ...', 'HSS 6x4x1/4 A500C'. */
  label: string;
  kind: 'wood' | 'steel';
  /** Width across the wall and depth, in (for the 3D view). */
  b: number;
  d: number;
  weightPlf: number;
  /** Span between posts, in (the full building width with corner posts only). */
  span: number;
  items: CheckItem[];
  /** Highest utilization of its items. */
  ratio: number;
  governing: CheckItem;
  ok: boolean;
  /** Candidates of the long-wall beam list that were checked, and how many of them were lighter than the chosen one. */
  tried: number;
  /** The eave beam the end beam is matched to (same family, grade and shape): its label, id and depth, whether the end beam is that same section, and the rule of the walls input. */
  eave?: { label: string; id: string; d: number; same: boolean; rule: 'same' | 'lightest' };
}

export interface GablePosts {
  /** Posts between the corner posts of one gable wall. */
  count: number;
  /** The post section used (the frame post, or the wall design's post for a sheathed wall) and the lightest section that passes the gable loads alone ('' when none passes). */
  installed: string;
  minimum: string;
  /** Load on an intermediate post, lb (dead: the gable wall and the end beam over its bay), and the wind pressure used, psf (0: none, or no cladding). */
  loadLb: number;
  windPsf: number;
  items: CheckItem[];
  ok: boolean;
}

export interface GableEnd {
  /** The Walls & Beams choice: the long-wall spacing, a spacing of its own, or corner posts only. */
  mode: 'same' | 'spacing' | 'none';
  /** The largest bay allowed, in (null: corner posts only). */
  spacing: number | null;
  /** Bays between the corner posts of a gable wall, their width, in, and the posts between the corner posts. */
  bays: number;
  bayWidth: number;
  intermediatePosts: number;
  /** Gable wall over the end beam: rise of the roof above the eave, in; triangle area, sq ft; wall weight, psf; weight, lb. */
  gable: { rise: number; areaSqFt: number; wallPsf: number; weightLb: number };
  /** Nominal C&C wall pressure used on the gable wall, psf (0 without wind), and the wall height above and below the end beam the beam takes it from, ft. */
  wind: { pressurePsf: number; tributaryFt: number };
  beam: GableEndBeam | null;
  posts: GablePosts | null;
  /** Whether the gable end knee-braced frames (or shear walls) pass. */
  framesOk: boolean;
  ok: boolean;
  /** What to do when something fails; empty when everything passes. */
  advice: string[];
  /** One-line plain description: 'Gable end walls: 2 posts between the corner posts, 3 bays of 9 ft 4 in; end beam ...'. */
  text: string;
}

/* ------------------------------------------------------------------ */
/* Diaphragm                                                           */
/* ------------------------------------------------------------------ */

export interface DiaphragmCheck {
  direction: LateralDirection;
  /** Diaphragm span between the resisting lines and its depth, in. */
  span: number;
  depth: number;
  /** ASD unit shear at the supports, plf: seismic 0.7 Fpx / 2 / depth, wind 0.6 W / 2 / depth. */
  vSeismic: number;
  vWind: number;
  /** Load case of SDPWS Table 4.2A / 4.2C (1 for transverse, 3 for longitudinal). */
  loadCase: number;
  nailing: string;
  vNominal: number;
  allowableSeismic: number;
  allowableWind: number;
  aspect: number;
  aspectLimit: number;
  items: CheckItem[];
  ok: boolean;
}

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

export interface ResponseSummary {
  /** Period used for the seismic base shear (Ta, s). */
  periodS: number;
  /** Period from the computed lateral stiffness and the seismic weight per direction, s (for the animation). */
  computedPeriodS: Record<LateralDirection, number>;
  /** Roof drift per direction, in: the amplified seismic drift (Cd delta_xe / Ie) when there is seismic demand, else the drift under the nominal wind. */
  driftIn: Record<LateralDirection, number>;
  source: 'seismic' | 'wind' | 'none';
}

/** The checks of a post the user fixed: the frame keeps to the choice and reports pass or fail. */
export interface FixedPostReport {
  /** The post the frames were checked with, e.g. 'HSS 2x2x3/16 A500C'. */
  post: string;
  /** What was fixed, in words ('size 2x2 and wall 3/16 in'). */
  choice: string;
  ok: boolean;
  /** Highest use of the post checks (sway column, brace connections, gable end posts). */
  ratio: number;
  /** One sentence for the notes and the summary, e.g. 'Post fixed at HSS 2x2x3/16 A500C by the user: fails sway column at 130%; choose a larger post or Auto.' */
  note: string;
}

export interface LateralDesign {
  wallSystem: WallSystem;
  material: WallMaterial;
  /** 'shear-walls' (sheathed wood) or 'knee-braced-frames' (open, or steel). */
  kind: 'shear-walls' | 'knee-braced-frames';
  system: SeismicSystem | null;
  forces: Record<LateralDirection, DirectionForces>;
  lines: WallLineGeometry[];
  demand: LineDemand[];
  shearWalls: ShearWallLine[];
  frames: FrameLine[];
  /** The gable end walls of a post and beam building (posts, the end beam); null for stud walls. */
  gableEnd: GableEnd | null;
  diaphragm: DiaphragmCheck[];
  /** Knee-braced frames: the post used (the gravity post, or a larger one when racking needs it). */
  framePost: string | null;
  /** Outside size of the frame post across the wall and along it, in (the post the 3D view draws); null when the frames are not designed. */
  framePostSize: { t: number; w: number } | null;
  /**
   * Knee-braced frames: the beam of the long wall lines (left, right) the frames use, the label of the Walls & Beams beam, or a heavier one of
   * the same material and shape (same grade) when the knee brace moment plus the gravity bending overstress the gravity beam (the lateral
   * design tries the next heavier beam that passes the gravity checks before moving to heavier posts; see frameBeamChanged). The gable end beams are
   * separate (gableEnd.beam). Null when the frames are not designed.
   */
  frameBeam: string | null;
  /** Width across the wall (b) and depth (d) of that beam, in, and its weight, plf. Null when the frames are not designed. */
  frameBeamSize: { b: number; d: number } | null;
  frameBeamPlf: number | null;
  /** True when the frame beam is heavier than the beam of the Walls & Beams design (the cut list, the 3D view and the Walls panel still show the gravity beam until they are wired to frameBeam). */
  frameBeamChanged: boolean;
  /** What the design found for a post the user fixed (Walls & Beams: post size, wall); null under Auto and for shear walls. */
  fixedPost: FixedPostReport | null;
  /** Hold-down and post uplift summary (every hold-down of every shear wall line). */
  holdDowns: HoldDown[];
  baseReactions: BaseReactions;
  /** The full reaction set for each direction (sign +), for checking and for consumers that want both. */
  reactionsByDirection: Record<LateralDirection, BaseReactions>;
  bracing: BracingElement[];
  response: ResponseSummary;
  notes: string[];
  /** Values that could not be verified against the source text (shown in the UI). */
  unverified: string[];
  ok: boolean;
  summary: string;
}
