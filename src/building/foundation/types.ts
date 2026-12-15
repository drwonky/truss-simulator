/**
 * Foundation design types: the input, the soil classes of IBC Table 1806.2, the per-footing results
 * (checks, bars, quantities) and the whole-foundation result. Units: inches, pounds, psi, psf, pcf
 * (plf and psf where the name says so).
 */
import type { BuildingLoadType, FootingShape, LoadsByType, SeismicDesignCategory } from '../contract';

export type ConcreteStrength = 3000 | 4000 | 5000;
export const CONCRETE_STRENGTHS: ConcreteStrength[] = [3000, 4000, 5000];

/**
 * Foundation arrangement for the posts (stud walls always get a continuous strip): a continuous footing with a stem wall
 * under each post line, a spread footing (pad) at every post, or a round pier in a cardboard form (Sonotube) at every post.
 */
export type FoundationType = 'continuous' | 'strip-and-spread' | 'sonotube';

/** Footing minimums: IRC prescriptive (R403.1: 6 in footing, 6 in stem), ACI 318 plain concrete (8 in), or automatic (IRC for wood-framed, ACI for steel-framed). */
export type MinimumsSetting = 'auto' | 'irc' | 'aci';
export type MinimumsId = 'irc' | 'aci';

/** What sits under a tube pier: nothing (a straight pier on its end area), a square pad, a bell (round) footing, or the smallest that works. */
export type PierFooting = 'auto' | 'none' | 'pad' | 'bell';

/** The classes of material of IBC 2024 Table 1806.2, plus a custom entry. */
export type SoilClassId = 'crystalline-rock' | 'sedimentary-rock' | 'gravel' | 'sand' | 'clay' | 'custom';

export interface SoilClass {
  id: SoilClassId;
  label: string;
  /** Vertical foundation pressure, psf. */
  bearingPsf: number;
  /** Lateral bearing, psf per ft of depth below natural grade. */
  lateralPsfPerFt: number;
  /** Coefficient of friction (multiplied by the dead load); 0 where the table has no value. */
  friction: number;
  /** Cohesion, psf (multiplied by the contact area, limited to one-half the dead load by 1806.3.2). */
  cohesionPsf: number;
}

export interface FoundationInput {
  /** Specified compressive strength of the footing concrete, psi. */
  fc: ConcreteStrength;
  /** Reinforcing steel grade (ASTM A615 Grade 60: fy = 60,000 psi). Only grade 60 is offered. */
  rebarGrade: 60;
  /** Class of material under the footings (fills in the four soil numbers below unless 'custom'). */
  soilClass: SoilClassId;
  /** Allowable (presumptive) soil bearing, psf. */
  soilBearing: number;
  /** Frost depth, in: the bottom of every footing is at least this far below the finished grade. */
  frostDepth: number;
  /** Top of the concrete (stem wall, or pedestal at a post) above the finished grade, in. */
  reveal: number;
  /** Unit weight of the soil over the footing, pcf. */
  soilUnitWeight: number;
  /** Sliding friction coefficient (times the dead load). */
  friction: number;
  /** Cohesion for sliding, psf (times the contact area). */
  cohesion: number;
  /** Lateral (passive) bearing, psf per ft of depth. 0 ignores passive resistance. */
  passivePsfPerFt: number;
  /** Count the weight of the soil over the footing, in a 30 degree frustum, in the uplift check (off by default). */
  soilWedge: boolean;
  /** Continuous footing: the stem wall is poured on the hardened footing (a construction joint) instead of in one continuous pour. IRC R403.1.3.1 then asks for #4 vertical dowels at 4 ft in SDC D0 to D2 (off by default: one pour). */
  stemJoint: boolean;
  /** Foundation type. */
  type: FoundationType;
  /** Footing minimums (thickness, stem wall): 'auto' = IRC for wood-framed buildings, ACI 318 for steel-framed ones. */
  minimums: MinimumsSetting;
  /** Modulus of subgrade reaction for the continuous footing, pci; 0 = from the allowable bearing (Bowles, k = 40 x 3 x qa). */
  subgradeModulus: number;
  /** Tube pier diameter, in: 0 = the smallest standard form that works. */
  tubeDiameter: number;
  /** What sits under a tube pier. */
  pierFooting: PierFooting;
  /** Skin friction on the side of a tube pier below the frost depth, psf (a geotechnical value; 0 ignores it). */
  skinFriction: number;
  /** A slab or rigid floor at grade holds the top of a straight pier (IBC 1807.3.2.2 constrained); otherwise nonconstrained (1807.3.2.1). */
  pierConstrained: boolean;
}

export const DEFAULT_FOUNDATION_INPUT: FoundationInput = {
  fc: 3000,
  rebarGrade: 60,
  soilClass: 'gravel',
  soilBearing: 3000,
  frostDepth: 12,
  reveal: 8,
  soilUnitWeight: 110,
  friction: 0.35,
  cohesion: 0,
  passivePsfPerFt: 200,
  soilWedge: false,
  stemJoint: false,
  type: 'continuous',
  minimums: 'auto',
  subgradeModulus: 0,
  tubeDiameter: 0,
  pierFooting: 'auto',
  skinFriction: 0,
  pierConstrained: false,
};

/** Seismic and wind information the foundation design needs besides the reactions. */
export interface FoundationDesignOptions {
  /** Seismic design category (plain-concrete limits, grade beam detailing); default 'B'. */
  sdc?: SeismicDesignCategory;
  /** Design spectral acceleration SDS (vertical seismic effect on the dead load factors); default 0. */
  SDS?: number;
  /** Moments at fixed post bases (open steel portals), by point id; see PointMoment. */
  moments?: Record<string, PointMoment>;
}

/** Moment at a fixed base, in-lb. mx is about the plan x axis (tilts the footing in y), my about the y axis (tilts it in x). */
export interface BaseMoment {
  mx: number;
  my: number;
}
export type MomentsByType = Partial<Record<BuildingLoadType, BaseMoment>>;
/**
 * Optional extension of BaseReactionPoint (which carries forces only): the moment the post base passes
 * to the footing. Same sign convention as the forces (what the structure applies to the footing);
 * `reversed` goes with BaseReactionPoint.loadsReversed.
 */
export interface PointMoment {
  loads: MomentsByType;
  reversed?: MomentsByType;
}

/** One checked item: demand against capacity, with the code section and the governing combination. */
export interface FoundationCheck {
  id: string;
  name: string;
  /** Code section, e.g. 'ACI 318-19 22.6.5.2'. */
  section: string;
  demand: number;
  capacity: number;
  /** 'psf', 'lb', 'in-lb', 'in', 'in2', ... for display. */
  unit: string;
  /** demand / capacity (for a minimum: required / provided). */
  ratio: number;
  /** Governing load combination (text), '' when none applies. */
  combo: string;
  ok: boolean;
  /** One line of working shown in the report. */
  note?: string;
  /** A stated minimum (required against provided): its ratio is not a utilization. */
  isMinimum?: boolean;
}

/** A group of identical bars, for the takeoff and the sketches. */
export interface BarGroup {
  mark: string;
  /** Where the bars are: 'Longitudinal bottom', 'Transverse', 'Stirrups', ... */
  role: string;
  /** Bar size number (4 = #4). */
  size: number;
  count: number;
  /** Length of one bar, in. */
  lengthIn: number;
  /** Total weight, lb. */
  weightLb: number;
  /** Spacing, in, when the bars are spread at a spacing (0 otherwise). */
  spacing: number;
  /** One line: why this many bars of this size (strength, or which minimum governs), for the schedule. */
  why?: string;
  /** Stirrup groups: the stretches of the line that carry them, in inches from the start of the footing along its centre line, with the spacing in each. The drawings use this, not the text of `why`. */
  zones?: { from: number; to: number; spacing: number }[];
}

/** What sets the size of a footing, in words: 'soil bearing', 'minimum (IRC R403.1.1, 6 in)', ... */
export interface SizeSetBy {
  /** Plan width (pad, strip, continuous footing) or pier diameter. */
  width: string;
  /** Thickness (slab) or depth. */
  depth: string;
  /** One sentence for the tab and the report. */
  text: string;
}

/** The tube pier part of a pier design. */
export interface PierInfo {
  /** Form (tube) diameter, in. */
  diameter: number;
  /** 'straight': bearing on its own end area; 'pad': on a square pad; 'bell': on a round (bell) footing. */
  footing: 'straight' | 'pad' | 'bell';
  /** Length of the tube from the top of the concrete down, in. */
  tubeLength: number;
  /** Footing slab diameter or side, in (0 for a straight pier). */
  footingSize: number;
  plain: boolean;
  /** Vertical bars: count and size number (0 when plain). */
  bars: { count: number; size: number };
  /** Ties: size number, spacing at the top zone and below it, in; zone length, in. */
  ties: { size: number; spacingTop: number; spacingBelow: number; zone: number; count: number; spiral: boolean };
  /** One line: '4 #4 vertical, #3 ties at 6 in over the top 24 in, 8 in below'. */
  layout: string;
  coverIn: number;
  /** Hook / dowel development into the footing, in (0 when not applicable). */
  dowel: number;
  /** Lateral embedment required by IBC 1807.3.2 (straight pier), in; 0 when not used. */
  lateralEmbedment: number;
}

export interface FootingDesign {
  id: string;
  /** Short title, e.g. 'Strip footing under the left wall'. */
  label: string;
  kind: FootingShape['kind'] | 'pier';
  /** Governing checks, in words. */
  sizeSetBy?: SizeSetBy;
  pier?: PierInfo;
  /** Ids of the BaseReactionPoint / BaseReactionLine items this footing carries. */
  carries: string[];
  shape: FootingShape;
  /** Dimensions, in. width = across the strip / beam (pad: plan width in x), length = pad length (y) or centre-line length. */
  dims: {
    width: number;
    length: number;
    /** Slab (footing) thickness, or the beam depth. */
    thickness: number;
    /** Depth of the bottom below finished grade. */
    bottomBelowGrade: number;
    /** Stem wall / pedestal above the slab to the top of the concrete (0 for a grade beam). */
    stemHeight: number;
    /** Stem wall thickness / pedestal width. */
    stemWidth: number;
    /** Total depth from the top of the concrete to the bottom. */
    totalDepth: number;
  };
  plain: boolean;
  /** Continuous footing: where the stem widens under a steel post (a pilaster W x W, centred on the post) because the base plate and its rods need more concrete than the stem. Absent when no post needs one. */
  pilasters?: { at: string; along: number; width: number; length: number; height: number }[];
  concreteCuYd: number;
  bars: BarGroup[];
  rebarLb: number;
  /** Description of the reinforcement for tables ('#4 at 12 in each way', '2 #4 continuous'). */
  reinforcement: string;
  checks: FoundationCheck[];
  /** Total loads this footing carries (unfactored, lb) by type, for the equilibrium check. */
  loads: LoadsByType;
  /** Anchor embedment used (largest connector at this footing), in. */
  embedment: number;
  /** Connector footprint used (largest), in. */
  footprint: { width: number; length: number };
  ratio: number;
  ok: boolean;
  notes: string[];
}

export interface FoundationResult {
  input: FoundationInput;
  fy: number;
  footings: FootingDesign[];
  shapes: FootingShape[];
  totals: { concreteCuYd: number; rebarLb: number; footings: number; strips: number; pads: number; beams: number; piers: number };
  /** Cardboard forms: diameter, number of pieces and total length, in (cut from 12 ft stock lengths). */
  tubes: { diameter: number; pieces: number; totalLengthIn: number; stockLengths: number }[];
  /** Which footing minimums apply and why. */
  minimums: { id: MinimumsId; label: string; reason: string };
  /** Applied loads against the loads assigned to the footings, lb by type (fx, fy, fz). */
  equilibrium: { applied: LoadsByType; carried: LoadsByType; maxError: number };
  ok: boolean;
  /** Governing (largest) ratio over all footings. */
  ratio: number;
  /** Plain-language assumptions and limits. */
  notes: string[];
  warnings: string[];
  sdc: SeismicDesignCategory;
}

/** The pilasters of a continuous footing as text ('' when there are none): 'pilasters 8 x 12 in at 4 of 5 posts'. */
export function pilasterText(f: Pick<FootingDesign, 'pilasters' | 'carries'>): string {
  const q = f.pilasters;
  if (!q?.length) return '';
  const w = Math.max(...q.map((x) => x.width));
  const l = Math.max(...q.map((x) => x.length));
  return `pilasters ${w} x ${l} in under ${q.length === f.carries.length ? 'every post' : `${q.length} of ${f.carries.length} posts`}`;
}
