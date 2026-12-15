/**
 * The report as data: a list of sections made of simple blocks (headings, paragraphs, tables, lists,
 * calculation sheets, drawings). The PDF layout (pdf.ts) turns these into pages; nothing here knows
 * about pages, fonts or jsPDF.
 */
import type { AutoLumberResult } from '@/app/autoLumber';
import type { BuildingDesign } from '@/app/buildingDesign';
import type { AnalysisRun } from '@/analysis/types';
import type { Checks } from '@/design';
import type { ProgressiveResults } from '@/design/progressive';
import type { JointChecks } from '@/design/types';
import type { SteelJointChecks } from '@/design/steel/joints';
import type { WallDesign } from '@/design/walls';
import type { TrussModel } from '@/model/types';
import type { TemplateParams } from '@/templates/types';
import type { DrawCommand } from '@/viz/types';
import type { DrawingBounds } from './drawing';
import type { CutPiece } from './cuts';
import type { SpacingCheck, WoodSpliceCapacity, WoodSpliceGeom, WoodSpliceItem, WoodSpliceType } from '@/design/woodSplice';

export type Align = 'left' | 'right' | 'center';

export interface ReportColumn {
  label: string;
  align?: Align;
}

/** One stock bar of the steel cutting plan. */
export interface SteelBar {
  /** Bar number, from 1, across all tubes. */
  bar: number;
  tube: string;
  grade: string;
  /** Stock length, ft; null for an over-length piece that has a bar of its own. */
  stockFt: number | null;
  /** Length of the bar, in (the piece length for an over-length piece). */
  stockIn: number;
  pieceIds: string[];
  pieceNames: string[];
  /** Long point of each piece, in. */
  pieceLengths: number[];
  /** Pieces plus the kerfs between them, in. */
  usedIn: number;
  dropIn: number;
  oversize: boolean;
  stockWeightLb: number;
  cutWeightLb: number;
}

/** A weld splice of a steel chord piece longer than the stock bar, with its check. */
export interface SteelSplice {
  pieceId: string;
  /** Segments: ids, lengths (in) and the bars they are cut from. */
  segments: { id: string; length: number; bar: number }[];
  /** Splice position from the left long point, in. */
  at: number;
  tube: string;
  role: string;
  plateGrade: string;
  thickness: number;
  sidePlateDepth: number;
  edgeBarWidth: number;
  plateLength: number;
  weldSize: number;
  weldMin: number;
  weldMax: number;
  weldLength: number;
  plates: { label: string; qty: number; thickness: number; width: number; length: number; weightLb: number }[];
  weightLb: number;
  /** Capacities, lb and in-lb. */
  capacities: { tensionYield: number; tensionRupture: number; compression: number; moment: number; weld: number };
  /** Worst combination. */
  combo: string;
  N: number;
  M: number;
  ratios: { tensionYield: number; tensionRupture: number; compression: number; bending: number; interaction: number; weld: number };
  ratio: number;
  governing: string;
  ok: boolean;
}

/** A splice of a wood chord piece longer than the largest stock board: two segments, a square butt joint, plates or scabs. */
export interface WoodSplice {
  pieceId: string;
  role: string;
  /** Chord size and lumber. */
  section: string;
  lumber: string;
  type: WoodSpliceType;
  /** Segments: ids (P3a, P3b), lengths (in) and the stock board each is cut from (ft). */
  segments: { id: string; length: number; stockFt: number }[];
  /** Splice position from the left long point, in, and the joint in model coordinates with the unit vector along the piece. */
  at: number;
  point: { x: number; y: number };
  dir: { x: number; y: number };
  geometry: WoodSpliceGeom;
  /** Scab pieces (type 'scab'): id, length, and the stock board (one board holds both when `shared`). */
  scabs: { id: string; length: number; stockFt: number; shared: boolean }[];
  /** Axial capacities at the CD of the worst combination, lb. */
  capacities: WoodSpliceCapacity[];
  /** Spacing, end and edge distances (scab). */
  spacing: SpacingCheck[];
  combo: string;
  CD: number;
  N: number;
  M: number;
  items: WoodSpliceItem[];
  ratio: number;
  governing: string;
  ok: boolean;
  /** Hardware for one splice: item, quantity and a note. */
  hardware: { item: string; qty: number; note: string }[];
}

export type RowStatus = 'ok' | 'fail' | 'head' | undefined;

export type ReportBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string; style?: 'normal' | 'note' | 'ok' | 'fail' }
  | { kind: 'keyvalue'; title?: string; items: { label: string; value: string }[]; columns?: number }
  | { kind: 'list'; items: string[] }
  | {
      kind: 'table';
      id: string;
      title?: string;
      columns: ReportColumn[];
      rows: string[][];
      /** Per row: 'fail' shades the row red, 'head' makes it a sub-heading row. */
      status?: RowStatus[];
      note?: string;
    }
  | { kind: 'calcs'; title?: string; cards: { title: string; lines: string[]; ok: boolean }[] }
  | { kind: 'drawing'; id: 'sketch' | 'engineering' | 'foundation' | 'foundationSide'; title: string; caption?: string };

export interface ReportSection {
  id: string;
  title: string;
  blocks: ReportBlock[];
}

export interface ReportMeta {
  title: string;
  templateId: string;
  templateName: string;
  /** ISO date, yyyy-mm-dd. */
  date: string;
  /** ISO timestamp. */
  generatedAt: string;
  appName: string;
  appVersion: string;
  appCommit: string;
  disclaimer: string;
}

export interface ReportDrawing {
  commands: DrawCommand[];
  bounds: DrawingBounds;
  /** Color key of the sketch (low to high), when it has one. */
  legend?: { title: string; bands: { color: string; label: string }[]; note?: string };
}

/** The raw results behind the report, for the JSON export and for tests. */
export interface ReportData {
  truss: TrussModel;
  run: AnalysisRun;
  checks: Checks;
  joints: JointChecks | null;
  /** Welded steel joint checks (AISC 360 Chapter K), steel trusses only. */
  steelJoints: SteelJointChecks | null;
  /** Steel trusses: tube and doubler plate weights, lb (self-weight is already in the dead load). */
  steel: { tubeWeightLb: number; doublerWeightLb: number; totalWeightLb: number; stockFt: number; kerfIn: number; bars: SteelBar[]; splicePlateWeightLb: number; splices: SteelSplice[]; doublers: { point: number | string; chord: string; thickness: number; width: number; length: number; grade: string; weightLb: number }[] } | null;
  /** Splices of wood chord pieces longer than the stock board (also on the pieces, `CutPiece.woodSplice`). */
  woodSplices: WoodSplice[];
  progressive: ProgressiveResults;
  walls: WallDesign | null;
  /** The lumber pieces with their trimmed outlines, long and short point lengths and saw settings. */
  cutList: CutPiece[];
  /** Automatic lumber selection (target, pool, what was chosen and why); null when the lumber was chosen by hand. */
  autoLumber: AutoLumberResult | null;
  /** The lateral system, connectors and foundation (src/app/buildingDesign.ts); null when they could not be designed. */
  building: BuildingDesign | null;
}

export interface Report {
  meta: ReportMeta;
  /** Overall verdict of the checks, for the cover. */
  /** The explicit template parameter values the report was built from. */
  params: TemplateParams;
  summary: { ok: boolean; headline: string };
  sections: ReportSection[];
  drawings: { sketch: ReportDrawing; engineering: ReportDrawing; /** Plan of the footings (only when the foundation was designed). */ foundation?: ReportDrawing; /** Side view along the longest continuous footing: bar runs, laps, stirrup zones, dowels (only with a continuous footing or strip). */ foundationSide?: ReportDrawing };
  data: ReportData;
}
