/**
 * Foundation design types: the input, the soil classes of IBC Table 1806.2, the per-footing results
 * (checks, bars, quantities) and the whole-foundation result. Units: inches, pounds, psi, psf, pcf
 * (plf and psf where the name says so).
 */
import type { BuildingLoadType, FootingShape, LoadsByType, SeismicDesignCategory } from '../contract';

export type ConcreteStrength = 3000 | 4000 | 5000;
export const CONCRETE_STRENGTHS: ConcreteStrength[] = [3000, 4000, 5000];

/** Foundation arrangement: strip footings under stud walls with a pad at every post, or a grade beam under each post line. */
export type FoundationType = 'strip-and-spread' | 'grade-beam';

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
  /** Foundation type. */
  type: FoundationType;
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
  type: 'strip-and-spread',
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
}

export interface FootingDesign {
  id: string;
  /** Short title, e.g. 'Strip footing under the left wall'. */
  label: string;
  kind: FootingShape['kind'];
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
  totals: { concreteCuYd: number; rebarLb: number; footings: number; strips: number; pads: number; beams: number };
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
