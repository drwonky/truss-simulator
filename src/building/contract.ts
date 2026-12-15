/**
 * Shared contract between the building-level features: lateral loads (wind, seismic), the lateral
 * force-resisting system (shear walls, braced / gusseted frames), connectors (Simpson catalog, steel
 * base plates), foundations, and the 3D view. Each feature is written against these types so they can
 * be built independently; the integration wires producers to consumers.
 *
 * Conventions
 *  - Units: inches, pounds, psi, degrees (plf and psf only where the name says so).
 *  - Plan coordinates: x across the building along the truss span (x = 0 at the outside face of the
 *    left wall, x = span at the outside face of the right wall), y along the building length (y = 0
 *    at the front gable end, y = length at the back), z up with z = 0 at the top of the foundation
 *    (bottom of the wall's sill plate or the post base).
 *  - The two long walls carry the trusses (left wall at x = 0, right wall at x = span). The gable end
 *    walls are at y = 0 and y = length.
 *  - Lateral load directions: 'transverse' = wind / earthquake along x, resisted by the walls parallel
 *    to x (the gable end walls); 'longitudinal' = along y, resisted by the long walls. Every force is
 *    given for one direction and sign; designs check both signs.
 *  - Loads are unfactored, per ASCE 7 load type, so each consumer applies the ASCE 7-22 section 2.4
 *    ASD combinations itself: D, L, Lr, S, W (already the nominal wind; ASD uses 0.6W), E (the nominal
 *    seismic effect; ASD uses 0.7E, with Ev = 0.2 SDS D and Emh = Omega0 QE where the system requires
 *    it).
 */

/** ASCE 7 load types carried through the building contract. */
export type BuildingLoadType = 'D' | 'L' | 'Lr' | 'S' | 'W' | 'E';

/** A force vector per load type, lb: fx, fy horizontal, fz vertical (positive UP: uplift is positive). */
export interface LoadVector {
  fx: number;
  fy: number;
  fz: number;
}

export type LoadsByType = Partial<Record<BuildingLoadType, LoadVector>>;

/** Wall construction of the building, as the walls tab chooses it. */
export type WallSystem =
  /** Wood stud wall, sheathed (wood structural panel shear wall, AWC SDPWS). */
  | 'stud-sheathed'
  /** Post and beam with sheathing between the posts (the sheathing is the shear wall). */
  | 'post-beam-sheathed'
  /** Post and beam, open (no sheathing): racking is resisted by knee braces with gussets (or moment-connected corners). */
  | 'post-beam-open';

export type WallMaterial = 'wood' | 'steel';

/** The building as the building-level features see it. Built from the template, loads and walls inputs. */
export interface BuildingGeometry {
  /** Truss span out to out of the bearing walls, in. */
  span: number;
  /** Building length along the ridge, in. */
  length: number;
  /** Top of foundation to the truss bearing, the truss seat (wall or post height including plates / beam), in. Post and beam: the post height input plus the depth of the built eave beam; the top of every beam (the long ones and the gable end ones) is at this level, and a post ends at the underside of the beam it carries. */
  eaveHeight: number;
  /** Top of foundation to the highest point of the roof, in. */
  ridgeHeight: number;
  /** Roof slope of the top chord, degrees (the steeper side for unequal pitches). */
  roofAngleDeg: number;
  /** Overhangs past the wall face, in. */
  overhangLeft: number;
  overhangRight: number;
  /** Truss spacing on center, in. */
  trussSpacing: number;
  wallSystem: WallSystem;
  wallMaterial: WallMaterial;
  /** Post spacing along the long walls for post-and-beam, in (null for stud walls). */
  postSpacing: number | null;
}

/** A point where the superstructure lands on the foundation (post base or shear wall / brace end). */
export interface BaseReactionPoint {
  id: string;
  /** Plan position, in. */
  x: number;
  y: number;
  kind: 'post' | 'holddown' | 'brace' | 'wall-end';
  /** Unfactored reactions on the foundation (forces the structure applies to the footing), per load type, for the governing lateral direction and sign of W and E. */
  loads: LoadsByType;
  /** Same with W and E reversed (for the other sign); undefined when symmetric. */
  loadsReversed?: LoadsByType;
}

/** A continuous line of support (stud wall on a strip footing), per foot of wall. */
export interface BaseReactionLine {
  id: string;
  /** Plan end points, in. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Unfactored line loads, lb per ft of wall, per load type (fz positive up, fx / fy shear along / across the wall). */
  loadsPlf: LoadsByType;
}

/** Output of the lateral system design that the foundation and connector designs consume. */
export interface BaseReactions {
  points: BaseReactionPoint[];
  lines: BaseReactionLine[];
}

/** A connector to the foundation chosen by the connector design (Simpson product, or a steel base plate). */
export interface FoundationConnector {
  id: string;
  /** Where it is (matches a BaseReactionPoint id or a line id). */
  at: string;
  kind: 'anchor-bolt' | 'holddown' | 'post-base' | 'base-plate' | 'strap' | 'truss-tie' | 'weld' | 'clip-angle';
  /** e.g. 'Simpson HDU4-SDS2.5' or 'PL 3/4 x 10 x 10 A36, 4 F1554 Gr 36 3/4 in rods'. */
  label: string;
  /** Required embedment of anchors into the concrete, in (the footing must be at least this deep plus cover). */
  embedment: number;
  /** Plan footprint on the footing, in (for the 3D view and the edge distance checks). */
  footprint: { width: number; length: number };
  /** Utilization (demand / allowable), largest over the checked combinations. */
  ratio: number;
  /** Distance from the anchor group centre to the concrete edge the connector was designed for, in (a round pier needs a diameter of at least twice this). */
  edge?: number;
  /** Minimum edge distance from an anchor to the concrete edge (ACI 318-19 17.9.2), in. */
  caMin?: number;
  /** Largest distance from the connector centre to an anchor rod, in (0 for a single central rod). */
  rodRadius?: number;
  /** What set `edge`, in words: the plate on the concrete, the rod edge distance, or the anchor strength (a steel base plate). */
  edgeSetBy?: string;
  /** Anchor rod diameter, in (the clearance to the pier bars uses it). */
  rodDiameter?: number;
  /** Base plate thickness, in (the 3D view seats the post on top of the plate). */
  plateThickness?: number;
}

/** Footing chosen by the foundation design (for the 3D view and the report). */
export interface FootingShape {
  id: string;
  kind: 'strip' | 'spread' | 'grade-beam' | 'pier';
  /** Plan centre line (strip / grade beam) or centre point (spread and pier: x0 = x1, y0 = y1), in. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Width across the centre line (spread: plan width), in. */
  width: number;
  /** Spread footing plan length along y, in (strip / grade beam: the centre-line length). */
  length: number;
  /** Thickness / depth, in. Top of footing is z = 0 for spread and strip (the stem wall, if any, is not modelled), and the grade beam top is z = 0. */
  depth: number;
  /** Round pier (Sonotube) of a 'pier' footing: shaft diameter and height (its top is z = 0), in. */
  diameter?: number;
  height?: number;
  /** Pier base under the shaft: a square pad, a round bell (a frustum from the shaft diameter down to `width`), or none (a straight pier); `depth` is its thickness below the shaft, in. */
  base?: { shape: 'square' | 'bell' | 'none'; width: number; depth: number };
  /** Stem wall on a continuous footing (grade beam): its width and its height above the slab, in. The top of the stem is z = 0 and the slab is drawn at the bottom. */
  stem?: { width: number; height: number };
  /** Pilasters (local thickening of the stem under a steel post): plan centre, plan sizes in x and y and the height above the slab, in. */
  pilasters?: { x: number; y: number; sx: number; sy: number; height: number }[];
}

/** Lateral bracing members for the 3D view (knee braces, gussets, X-bracing, sheathing panels). */
export interface BracingElement {
  id: string;
  kind: 'knee-brace' | 'gusset' | 'x-brace' | 'sheathing';
  /** End points in 3D, in. For a gusset or sheathing panel: the corners of the plate in order. A knee brace may also give the corners of its outline in the plane of the wall (ends cut on the member faces), its thickness extruded across the wall. */
  points: { x: number; y: number; z: number }[];
  /** Member thickness (plate / panel thickness) and width, in. */
  thickness: number;
  width: number;
  material: WallMaterial;
}

/* ------------------------------------------------------------------ */
/* Lateral demand (ASCE 7-22), produced by src/loads/wind.ts and       */
/* src/loads/seismic.ts through src/loads/lateral.ts lateralDemand()   */
/* ------------------------------------------------------------------ */

export type LateralDirection = 'transverse' | 'longitudinal';

export interface WindDemand {
  /** Velocity pressure at the mean roof height qh, psf (ASCE 7-22 26.10). */
  qh: number;
  /** Nominal wind (W) horizontal force delivered to the roof diaphragm, lb, per direction. */
  diaphragm: Record<LateralDirection, number>;
  /** Total nominal horizontal wind on the building, lb, per direction (base shear). */
  baseShear: Record<LateralDirection, number>;
  /** Net MWFRS uplift on the roof, psf of plan area, worst zone, positive up (for truss uplift and hold-downs). */
  roofUpliftPsf: number;
  /** Components and cladding net uplift for the truss tributary area (truss-to-wall ties), psf, positive up. */
  ccUpliftPsf: number;
  /** Components and cladding wall pressure for stud / post bending (interior zone 4), psf. */
  wallPressurePsf: number;
  /** Plain-language notes (procedure, assumptions). */
  notes: string[];
}

export type SeismicDesignCategory = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type PeriodSystem = 'wood' | 'steel-moment' | 'steel-braced' | 'other';

export interface SeismicDemand {
  SDS: number;
  SD1: number;
  /** Importance factor Ie (Table 1.5-2). */
  Ie: number;
  /** Long-period transition period TL, s. */
  TL: number;
  sdc: SeismicDesignCategory;
  /** Seismic weight W of the roof level: roof dead load, half the wall weight, and 20% of the flat snow when it exceeds 30 psf (12.7.2), lb. */
  weight: number;
  /** Seismic response coefficient Cs (12.8.1.1, with the 12.8-2..6 limits) for response modification R and period T, s. */
  Cs(R: number, T: number): number;
  /** Approximate fundamental period Ta, s (12.8.2.1, Table 12.8-2) for the system type at this building's height. */
  Ta(system: PeriodSystem): number;
  notes: string[];
}

export interface LateralDemand {
  wind: WindDemand | null;
  seismic: SeismicDemand | null;
}
