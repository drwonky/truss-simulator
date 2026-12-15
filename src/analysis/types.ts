/**
 * Phase 3 shared contract: analysis context, user-level loads, combinations and results.
 * Units: inches, pounds, psi, radians (see src/model/types.ts). psf/plf only at the UI edge
 * and in LoadInput (converted with the truss spacing).
 */
import type { SnowCalcInput } from '@/loads/snow';
import type { SteelGrade } from '@/steel/grades';
import type { HssSection } from '@/steel/section';
import type {
  AnalysisLoad,
  AnalysisModel,
  ElementId,
  LoadCase,
  LoadCaseId,
  MemberId,
  MemberRole,
  NodeId,
  SolveFailure,
  SolveResult,
  TrussModel,
} from '@/model/types';

/* ------------------------------------------------------------------ */
/* Analysis context: TrussModel -> AnalysisModel (src/analysis)        */
/* ------------------------------------------------------------------ */

export interface ElementInfo {
  element: ElementId;
  member: MemberId;
  role: MemberRole;
  i: NodeId;
  j: NodeId;
  /** Distance of end i / end j from the start of the user member, inches. */
  sStart: number;
  sEnd: number;
}

/** The steel of a steel member: its grade and HSS section (see src/steel). */
export interface SteelMemberInfo {
  grade: SteelGrade;
  sec: HssSection;
}

export interface MemberInfo {
  member: MemberId;
  role: MemberRole;
  /** Element ids from member start to end. */
  elements: ElementId[];
  length: number;
  section: string;
  lumber: string;
  /** Steel members: grade and section properties (A, I = Ix, S = Sx, b = B, d = H below are the steel values, E = 29,000,000 psi). */
  steel?: SteelMemberInfo;
  /** Section properties used (actual dressed size). */
  b: number;
  d: number;
  A: number;
  I: number;
  S: number;
  E: number;
}

export interface AnalysisContext {
  truss: TrussModel;
  analysis: AnalysisModel;
  elements: Record<ElementId, ElementInfo>;
  members: Record<MemberId, MemberInfo>;
  /** Truss spacing on center, inches (from TrussModel). */
  spacing: number;
  /** Horizontal extent of the top chord including overhangs, inches. */
  xMin: number;
  xMax: number;
  /** x of the peak (for unbalanced snow), inches. */
  xPeak: number;
}

/* ------------------------------------------------------------------ */
/* User-level loads (src/loads)                                        */
/* ------------------------------------------------------------------ */

/** A horizontal range [x0, x1] in inches; omitted = whole extent. */
export interface XRange {
  x0: number;
  x1: number;
}

export type LoadInput =
  | { id: string; type: 'tcdl'; psf: number; /** Apply along the slope (conservative) instead of on the horizontal projection (MiTek convention, default). */ alongSlope?: boolean }
  | { id: string; type: 'bcdl'; psf: number }
  | {
      id: string;
      type: 'snow';
      psf: number;
      regionId?: string;
      unbalanced?: boolean;
      calc?: SnowCalcInput;
      /** Ground snow load pg (psf) for the ASCE 7 unbalanced procedure when the snow load is entered directly. */
      pg?: number;
      /** Members are simply supported prismatic rafters ridge to eave: allows the W <= 20 ft rule (7.6.1). */
      rafterRule?: boolean;
    }
  | { id: string; type: 'roofLive'; psf: number }
  | { id: string; type: 'person'; lb: number; x: number; chord?: 'top' | 'bottom'; caseType?: 'L' | 'Lr' }
  | { id: string; type: 'atticLive'; psf: number; range: XRange }
  | { id: string; type: 'solarArea'; psf: number; range: XRange }
  | { id: string; type: 'solarPoints'; lbEach: number; xs: number[] }
  /** The array of the Solar tab on one roof plane: psf of roof surface along the slope over the horizontal range (dead load). Derived by the pipeline, never entered in the Loads tab. */
  | { id: string; type: 'solar'; psf: number; range: XRange }
  | {
      id: string;
      type: 'custom';
      caseType: LoadCaseId;
      /** Point load (fx, fy in lb, +y up) at x on a chord, or a uniform plf over a range. */
      point?: { x: number; chord: 'top' | 'bottom'; fx: number; fy: number };
      line?: { plf: number; range: XRange; chord: 'top' | 'bottom'; projected: boolean };
    };

export type LoadInputType = LoadInput['type'];

/** Load cases produced from inputs. Unbalanced snow produces extra cases (e.g. 'S-unbalL'). */
export type BuildLoadCases = (inputs: LoadInput[], ctx: AnalysisContext) => LoadCase[];

/* ------------------------------------------------------------------ */
/* Combinations (src/loads)                                            */
/* ------------------------------------------------------------------ */

export interface CombinationTerm {
  /** Load case type this factor applies to. */
  type: LoadCaseId;
  factor: number;
}

export interface Combination {
  id: string;
  label: string;
  /** ASD/LRFD expression, e.g. 'D + 0.75L + 0.75(Lr or S)', expanded to concrete terms. */
  terms: CombinationTerm[];
  /**
   * Which variant of a load case type to use when several exist (e.g. balanced vs. unbalanced
   * snow): caseId per type. Omitted = the type's primary case.
   */
  variants?: Partial<Record<LoadCaseId, string>>;
  /** NDS load duration factor CD for this combination (shortest-duration load governs). */
  CD: number;
}

export interface ComboSet {
  id: string;
  label: string;
  /** Expand to concrete combinations for the load cases actually present. */
  expand(cases: LoadCase[]): Combination[];
}

/** Combined analysis loads for one combination. */
export type CombineLoads = (combo: Combination, cases: LoadCase[]) => AnalysisLoad[];

/* ------------------------------------------------------------------ */
/* Results (src/analysis -> src/ui)                                    */
/* ------------------------------------------------------------------ */

export interface MemberResult {
  member: MemberId;
  role: MemberRole;
  section: string;
  lumber: string;
  length: number;
  /** Governing axial force, lb (+ tension, - compression), largest magnitude along the member. */
  axial: number;
  axialMax: number;
  axialMin: number;
  /** Largest |M| along the member, in-lb, signed. */
  moment: number;
  /** Largest |V|, lb. */
  shear: number;
  /** Stresses, psi: fa = N/A (signed), fb = |M|/S. */
  fa: number;
  fb: number;
}

export interface NodeResult {
  node: NodeId;
  ux: number;
  uy: number;
}

export interface ReactionResult {
  node: NodeId;
  rx: number;
  ry: number;
  uplift: boolean;
}

export interface ComboResult {
  combo: Combination;
  outcome: SolveResult | SolveFailure;
  members: MemberResult[];
  nodes: NodeResult[];
  reactions: ReactionResult[];
  /** Largest downward deflection of any node, inches (positive = down). */
  maxDeflection: number;
}

export interface EnvelopeRow extends MemberResult {
  /** Combination ids that govern max tension / max compression / max moment. */
  governsTension?: string;
  governsCompression?: string;
  governsMoment?: string;
}

export interface AnalysisRun {
  ctx: AnalysisContext;
  cases: LoadCase[];
  combos: ComboResult[];
  envelope: EnvelopeRow[];
}
