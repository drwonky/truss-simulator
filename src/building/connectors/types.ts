/** Types of the connector design (src/building/connectors). Units: inches, pounds. */
import type { FoundationConnector, LoadsByType, SeismicDesignCategory } from '../contract';
import type { BasePlateDesign } from './steelBase';

export type ConcreteStrength = 3000 | 4000 | 5000;
export type WoodSpecies = 'DF-SP' | 'SPF-HF';

export interface ConnectorOptions {
  /** The truss bearing on the walls: a steel truss gets welded ties (steel beam) or a clip angle (wood wall) instead of the wood catalog ties. `count` is the number of trusses (each has a bearing on both long walls). */
  truss?: { steel: boolean; chordB: number; chordT: number; count: number };
  /** Concrete compressive strength f'c, psi. */
  fc: ConcreteStrength;
  material: 'wood' | 'steel';
  species: WoodSpecies;
  sdc: SeismicDesignCategory;
  /** SDS, for the vertical earthquake effect Ev = 0.2 SDS D (default 0). */
  sds?: number;
  /** Detached one- and two-family dwelling: SDC C may use the wind / SDC A-B catalog columns (IBC 1613.1 exception). */
  detachedDwelling?: boolean;
  /** Wood post (nominal, e.g. '4x4', '4x6', '6x6', '8x8'); default '4x4'. */
  postNominal?: string;
  /** Steel post (HSS outside H x B, nominal wall, grade id); default HSS 4x4x1/4 A500 Gr C. */
  steelPost?: { H: number; B: number; tNom: number; gradeId?: string };
  /** What the user fixed about the steel post base (undefined = Auto): the square plate side, the plate thickness and the anchor rod diameter, in. Used exactly and checked. */
  basePlate?: { plateSize?: number; plateThickness?: number; rodDiameter?: number };
  /** Anchor installation of the post base rods: 'snug' (default: not torqued, ca,min is the cover) or 'torqued' (ca,min = 6 da). */
  anchorInstall?: 'snug' | 'torqued';
  /** Base plate grade and anchor rod grade (steel). */
  plateGrade?: 'a36' | 'a572_50';
  rodGrade?: 'f1554-36' | 'f1554-55' | 'f1554-105';
  /** Distance from the post / hold-down anchor centre to the nearest concrete edge, in (a steel base: used exactly when given, else the smallest that works is found; hold-down anchors default 12 for a pier or footing; stem wall: half its width). */
  footingEdge?: number;
  /** Stem wall width under the sill, in (default 6; wood sill anchors). */
  stemWidth?: number;
  /** Sill plate nominal thickness: 1.5 (2x) or 3 (3x or double 2x), in (default 1.5). */
  sillThickness?: number;
  /** Grout pad under steel base plates (default true). */
  grout?: boolean;
  /** Condition A (supplementary reinforcement) or B (default) for ACI phi factors. */
  condition?: 'A' | 'B';
  /** Post base moments (in-lb) per load type, by BaseReactionPoint id: a fixed (moment) base of an open steel portal frame. */
  baseMoments?: Record<string, Partial<Record<'D' | 'L' | 'Lr' | 'S' | 'W' | 'E', { mx: number; my: number }>>>;
  /** Plain-language names for the reactions (point id to a location label). */
  labels?: Record<string, string>;
}

/** The truss bearing reactions: the uplift and lateral reaction of ONE truss on the wall (fz positive up), unfactored per ASCE 7 type. */
export interface TrussBearing {
  id: string;
  /** Plan position, in. */
  x: number;
  y: number;
  loads: LoadsByType;
  /** Wall direction the truss bears on: 'y' (a long wall, default: F1 is along y, F2 across) or 'x' (gable wall). */
  wallAlong?: 'x' | 'y';
}

export interface DirectionCheck {
  /** 'uplift', 'download', 'F1 (parallel to wall)', 'shear', ... */
  direction: string;
  demand: number;
  allowable: number;
  ratio: number;
  /** Governing combination. */
  combo: string;
  unit: 'lb' | 'plf' | 'lb-in';
}

export interface ConnectorRow {
  id: string;
  /** Matches the BaseReactionPoint / line / truss bearing id. */
  at: string;
  location: string;
  /** What the connector does: 'Hold-down', 'Hold-down anchor', 'Post base', 'Truss tie', 'Lateral clip', 'Sill anchor bolts', 'Steel base plate', 'Post cap'. */
  role: string;
  product: string;
  fasteners: string;
  checks: DirectionCheck[];
  ratio: number;
  ok: boolean;
  /** Catalog source (edition, page, URL). */
  source?: string;
  notes: string[];
  /** How many of this connector the building has (the truss bearing rows: the trusses on the wall, or on both walls for one row). */
  quantity?: number;
}

export interface ConnectorDetails {
  rows: ConnectorRow[];
  basePlates: { at: string; design: BasePlateDesign }[];
  postCaps: ConnectorRow[];
  options: ConnectorOptions;
  /** Catalog disclaimer text. */
  disclaimer: string;
  /** 'No catalog connector' lines. */
  failures: string[];
}

export interface ConnectorDesign {
  connectors: FoundationConnector[];
  details: ConnectorDetails;
  notes: string[];
  ok: boolean;
}
