/**
 * Everything the app knows about one truss design, gathered into a Report (src/report/types.ts).
 * Pure: no DOM, no PDF. It calls the same engines the panels use (runPipeline, runChecks,
 * designWall, the sketch renderer) and only formats their results; nothing is recomputed
 * differently here. pdf.ts lays the Report out; json.ts exports it.
 */
import type { AnalysisContext, AnalysisRun, Combination, LoadInput } from '@/analysis/types';
import { designBuilding, runPipeline, windPressureOf, type BuildingDesign, type BuildingDesignInput } from '@/app';
import { connectorReportBlocks } from '@/building/connectors';
import { foundationReportBlocks, type FoundationInput } from '@/building/foundation';
import { AUTO_ROLES, AUTO_ROLE_NAME, AUTO_SPECIES_LABELS, type AutoLumberResult } from '@/app/autoLumber';
import { getLumberSizeFactor, getLumberValues, getPlate, getSection } from '@/data';
import { lumberLabel, memberSizeLabel } from '@/data/lumberLabel';
import { getPlateGrade, getSteelGrade, isSteelSection, parseSteelSection, steelProperties } from '@/steel';
import { DEFAULT_STEEL_JOINT_SPEC, type SteelJointSpec } from '@/design/steel/joints';
import {
  adjustedValues,
  DEFAULT_LIVE_LIMIT,
  DEFAULT_TOTAL_LIMIT,
  describeBearingSupport,
  nominalWidth,
  runChecks,
  walls as wallsLib,
  type Checks,
} from '@/design';
import type { BoltSpec, ConnectionChoice } from '@/design/types';
import type { SteelJointChecks } from '@/design/steel/joints';
import type { WallDesign, WallInput } from '@/design/walls';
import { assemblyFactLines, beamName, bearingSupportOf, defaultWallInput, designWall, itemOk, wallLoadNotes, inchesText as wallInches } from '@/design/walls';
import type { ProgressiveEvent } from '@/design/progressive';
import type { LateralInput } from '@/loads';
import { lateralBlocks } from './lateral';
import { solarBlocks } from './solar';
import type { SolarInput } from '@/solar';
import { lateralReportBlocks } from './lateralDesign';
import { foundationDrawing, foundationSideDrawing } from './foundationDrawing';
import { computeSnowForSlopes, getLoadType, planUnbalanced, registerLoadTypes, roofWidthFt, topChordSlopesDeg, type UnbalancedPlan } from '@/loads';
import { memberName } from '@/model/numbering';
import type { HeelFixity, TrussMember, TrussModel, TrussNode } from '@/model/types';
import { DEFAULT_SKETCH_STYLE, renderFrame } from '@/render/sketch';
import { defaultParams, getTemplate } from '@/templates';
import type { ParamSpec, TemplateParams } from '@/templates';
import { formatQuantity, trimNumber } from '@/units';
import { describeEvent, describeOutcome } from '@/ui/failureSequence';
import { buildVizFrame, type VizSettings } from '@/viz';
import { memberCalcs } from './calc';
import { buildCutPieces, groupMembers, type CutEnd, type CutPiece } from './cuts';
import { nestPieces } from './nesting';
import { planSplices, planWoodSplices, type SplicePlan } from './splice';
import { DEFAULT_WOOD_SPLICE_SPEC, WOOD_SPLICE_STOCK_FT, type WoodSpliceSpec } from '@/design/woodSplice';
import { buildWoodSplices, woodSpliceMaterial, woodSpliceStockText } from './woodSplices';
import { DEFAULT_SPLICE_SPEC, type SpliceSpec } from '@/design/steel/splice';
import { boundsOf, engineeringDrawing } from './drawing';
import { deg, ftIn, inch, isoDate, n0, n2, nd, okText, pct, ratio, riseOver12, signed } from './format';
import type { Report, ReportBlock, ReportColumn, ReportData, ReportSection, RowStatus, SteelBar, SteelSplice, WoodSplice } from './types';

export const APP_NAME = 'Roof Truss Simulator';
export const DISCLAIMER =
  'Educational tool only. This report is not a sealed engineering design, not a truss design drawing under ANSI/TPI 1 and not a substitute for design by a licensed professional engineer or a truss manufacturer. ' +
  'The results come from simplified models (see Method and limits) and must not be used to build, to buy lumber for, or to obtain a permit for a structure.';

/** What the report needs to rebuild every result of the app (the same inputs the panels hold). */
export interface ReportInput {
  templateId: string;
  params: Partial<TemplateParams>;
  loads: LoadInput[];
  heelFixity?: HeelFixity;
  heelStiffness?: number;
  connection?: ConnectionChoice;
  bolt?: BoltSpec;
  /** Steel trusses: the reinforcing plate (doubler) option of the Material & Connections tab. */
  steelJoint?: SteelJointSpec;
  /** Checks tab settings (defaults: L/240 live, L/180 total, 3.5 in bearing). */
  checks?: { liveLimit?: number; totalLimit?: number; bearingWidth?: number };
  /** Walls & Beams tab inputs (default: the tab's defaults). */
  walls?: WallInput;
  /** Wind and seismic (Loads tab). Absent: both off. */
  lateral?: LateralInput;
  /** Foundation tab inputs. Absent: the defaults (gravel, 3000 psi, strip and spread footings). */
  foundation?: Partial<FoundationInput>;
  /** Solar tab: the array. Absent: solar off. */
  solar?: SolarInput;
  generatedAt?: Date;
  appVersion?: string;
  appCommit?: string;
}

export type ReportResult = { ok: true; report: Report } | { ok: false; error: string };

/* ------------------------------------------------------------------ */
/* Small block builders                                                */
/* ------------------------------------------------------------------ */

const L = (label: string, align: ReportColumn['align'] = 'left'): ReportColumn => ({ label, align });
const R = (label: string): ReportColumn => L(label, 'right');

function table(id: string, title: string | undefined, columns: ReportColumn[], rows: string[][], status?: RowStatus[], note?: string): ReportBlock {
  return { kind: 'table', id, ...(title ? { title } : {}), columns, rows, ...(status ? { status } : {}), ...(note ? { note } : {}) };
}
const para = (text: string, style?: 'normal' | 'note' | 'ok' | 'fail'): ReportBlock => ({ kind: 'paragraph', text, ...(style ? { style } : {}) });
const heading = (text: string): ReportBlock => ({ kind: 'heading', text });
const failStatus = (oks: boolean[]): RowStatus[] => oks.map((ok) => (ok ? undefined : 'fail'));

const ROLE_NAME = { topChord: 'Top chord', bottomChord: 'Bottom chord', web: 'Web' } as const;
const ROLE_SHORT = { topChord: 'TC', bottomChord: 'BC', web: 'Web' } as const;

/* ------------------------------------------------------------------ */
/* Design inputs                                                       */
/* ------------------------------------------------------------------ */

function visible(spec: ParamSpec, params: TemplateParams): boolean {
  const c = spec.visibleWhen;
  if (!c) return true;
  const v = params[c.param];
  if (c.equals !== undefined && v !== c.equals) return false;
  if (c.notEquals !== undefined && v === c.notEquals) return false;
  if (typeof v === 'number') {
    if (c.min !== undefined && v < c.min) return false;
    if (c.max !== undefined && v > c.max) return false;
  }
  return true;
}

function paramText(spec: ParamSpec, value: unknown): string {
  if (spec.type === 'boolean') return value ? 'Yes' : 'No';
  if (spec.type === 'string') {
    const i = spec.enum.indexOf(String(value));
    return i >= 0 && spec.enumLabels?.[i] ? spec.enumLabels[i]! : String(value);
  }
  if (typeof value !== 'number') return String(value);
  return formatQuantity(spec.unit, value);
}

/** Total downward load of a load case on one truss, lb (for the load table). */
function caseTotal(run: AnalysisRun, caseIndex: number): number {
  const c = run.cases[caseIndex]!;
  const nodes = new Map(run.ctx.analysis.nodes.map((n) => [n.id, n]));
  const elements = new Map(run.ctx.analysis.elements.map((e) => [e.id, e]));
  let down = 0;
  for (const l of c.loads) {
    if (l.kind === 'nodal') down -= l.fy;
    else if (l.kind === 'elementPoint') down -= l.fy;
    else if (l.kind === 'distributed') {
      const e = elements.get(l.element);
      const a = nodes.get(e?.i ?? '');
      const b = nodes.get(e?.j ?? '');
      if (!e || !a || !b) continue;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const span = (l.b ?? len) - (l.a ?? 0);
      const w = (l.wStart + l.wEnd) / 2;
      if (l.direction === 'global') down += w * span;
      else if (l.direction === 'projected') down += w * span * (len > 0 ? Math.abs(b.x - a.x) / len : 0);
      else down -= w * span * (len > 0 ? Math.abs(b.x - a.x) / len : 0);
    }
  }
  return down;
}

function termsText(c: Combination): string {
  return c.terms.map((t, i) => `${i > 0 ? (t.factor < 0 ? ' - ' : ' + ') : t.factor < 0 ? '-' : ''}${Math.abs(t.factor) === 1 ? '' : `${Math.abs(t.factor)} `}${t.type}`).join('');
}

function inputsSection(input: ReportInput, params: TemplateParams, run: AnalysisRun, truss: TrussModel, checks: Checks, auto: AutoLumberResult | null = null): ReportSection {
  const template = getTemplate(input.templateId)!;
  const blocks: ReportBlock[] = [];
  blocks.push(para(`Template: ${template.name}. ${template.description}`));

  // Parameters with the schema's labels and units.
  const rows: string[][] = [];
  const status: RowStatus[] = [];
  let group = '';
  for (const [key, spec] of Object.entries(template.paramSchema.properties)) {
    if (!visible(spec, params)) continue;
    if ((spec.group ?? '') !== group) {
      group = spec.group ?? '';
      if (group) {
        rows.push([group, '']);
        status.push('head');
      }
    }
    rows.push([`${group ? '   ' : ''}${spec.title}`, paramText(spec, params[key])]);
    status.push(undefined);
  }
  blocks.push(table('params', 'Template parameters', [L('Parameter'), L('Value')], rows, status));

  if (auto) {
    blocks.push(heading('Lumber chosen automatically'));
    blocks.push(para(`${auto.summary.replace(/\.$/, "")}. Pool: ${auto.settings.pool === 'msr' ? 'machine stress rated chords with visually graded webs' : 'conventional (visually graded) lumber'}; species: ${AUTO_SPECIES_LABELS[auto.settings.species]}; target CSI ${nd(auto.settings.target, 2)}. Each role uses the cheapest size and grade (relative prices, board feet x price) that keeps every member at or below the target and passes deflection, bearing and the truss plates.`));
    if (!auto.error) blocks.push({ kind: 'list', items: AUTO_ROLES.map((r) => `${AUTO_ROLE_NAME[r]}: ${auto.roles[r].label}, CSI ${nd(auto.roles[r].csi, 2)}; ${auto.roles[r].why}.`) });
    for (const n of auto.notes) if (n !== auto.summary) blocks.push(para(n, 'note'));
  }

  // Lumber per role.
  const seen = new Map<string, TrussMember>();
  for (const m of truss.members) if (!isSteelSection(m.section)) seen.set(`${m.role}|${m.section}|${m.lumber}`, seen.get(`${m.role}|${m.section}|${m.lumber}`) ?? m);
  const lumberRows: string[][] = [];
  for (const m of seen.values()) {
    const info = run.ctx.members[m.id]!;
    const w = nominalWidth(info);
    const v = getLumberValues(m.lumber, w);
    const cf = getLumberSizeFactor(m.lumber, w);
    const av = adjustedValues(info, truss.spacing, 1);
    lumberRows.push([
      ROLE_NAME[m.role],
      m.section,
      `${n2(info.b)} x ${n2(info.d)}`,
      lumberLabel(m.lumber),
      n0(v.Fb ?? 0),
      n0(v.Ft ?? 0),
      n0(v.Fv ?? 0),
      n0(v.Fc_perp ?? 0),
      n0(v.Fc ?? 0),
      n0(v.E ?? 0),
      n0(v.Emin ?? 0),
      cf ? `${nd(cf.Fb, 2)} / ${nd(cf.Ft, 2)} / ${nd(cf.Fc, 2)}` : '1.00 (MSR)',
      `${nd(av.CrFb, 2)} / ${nd(av.CrOther, 2)}`,
    ]);
  }
  if (steelRows(truss).length > 0) blocks.push(...steelInputBlocks(truss, input));
  if (lumberRows.length > 0) blocks.push(
    table(
      'lumber',
      'Lumber and reference design values (psi, NDS 2024 Supplement)',
      [L('Member role'), L('Size'), L('Actual b x d (in)'), L('Species / grade'), R('Fb'), R('Ft'), R('Fv'), R('Fc-perp'), R('Fc'), R('E'), R('Emin'), R('CF (Fb/Ft/Fc)'), R('Cr (Fb / Fc,Ft)')],
      lumberRows,
      undefined,
      'CF is the size factor, Cr the repetitive member factor of TPI 1 6.4.2.1 (chords at 24 in or closer with sheathing or ceiling attached; webs are not repetitive). All values for dry service, normal temperature, not incised.',
    ),
  );

  // Truss-level facts.
  const bolted = truss.joints.some((j) => j.connection === 'bolted');
  const welded = truss.joints.some((j) => j.connection === 'welded');
  const doubler = (input.steelJoint ?? DEFAULT_STEEL_JOINT_SPEC).doubler;
  const heel = truss.joints.find((j) => j.isHeel);
  const facts: { label: string; value: string }[] = [
    { label: 'Truss spacing, on center', value: ftIn(truss.spacing) },
    { label: 'Joints', value: welded ? `Welded HSS (AISC 360-22 Chapter K); chord face reinforcing plate (doubler): ${doubler.mode === 'off' ? 'none' : `${doubler.mode === 'all' ? 'on every joint with webs' : 'automatic, only where the bare chord face fails'}, ${trimNumber(doubler.thickness, 4)} in ${getPlateGrade(doubler.grade).label} plate`}` : bolted ? `Bolted steel side plates, ${input.bolt ? `${bolt16(input.bolt.diameter)} in bolts, ${input.bolt.perPiece} per member, ${bolt16(input.bolt.plateThickness)} in plates` : 'default bolt layout'}` : `Truss connector plates (${getPlate(truss.joints.find((j) => j.plate)?.plate ?? 'mitek-mt20').product})` },
    { label: 'Heel joint', value: heel?.heelFixity === 'rigid' ? 'Rigid (fully continuous)' : heel?.heelFixity === 'semiRigid' ? `Semi-rigid, ${n0(heel.rotationalStiffness ?? 0)} in-lb/rad` : 'Pinned (typical plated heel)' },
    { label: 'Supports', value: truss.supports.map((s) => `${s.type === 'pin' ? 'pin' : 'roller'} at point ${truss.nodes.find((n) => n.id === s.node)?.point ?? s.node}`).join(', ') },
    { label: 'Bearing length', value: `${nd(checks.options.bearingWidth, 2)} in` },
    { label: 'Deflection limits', value: `live L/${checks.options.liveLimit}, total L/${checks.options.totalLimit}` },
  ];
  blocks.push({ kind: 'keyvalue', title: 'Supports, joints and limits', items: facts, columns: 2 });

  // Loads.
  registerLoadTypes();
  const loadRows = input.loads.map((l) => {
    const t = getLoadType(l.type);
    return [t?.label ?? l.type, t ? safeDescribe(t.describe, l) : l.type, t?.caseType ?? ''];
  });
  blocks.push(table('loads', 'Load inputs (the Loads tab)', [L('Load'), L('As entered'), L('Load case')], loadRows));
  for (const l of input.loads) {
    if (l.type !== 'snow' || !l.calc) continue;
    const r = computeSnowForSlopes(l.calc, topChordSlopesDeg(run.ctx), roofWidthFt(run.ctx));
    blocks.push(heading('Snow load calculation (ASCE 7)'));
    blocks.push({ kind: 'list', items: r.steps });
    for (const note of r.notes) blocks.push(para(note, 'note'));
  }
  for (const l of input.loads) {
    if (l.type !== 'snow' || !l.unbalanced) continue;
    blocks.push(heading('Unbalanced snow load (ASCE 7 section 7.6.1)'));
    const plans = unbalancedPlans(l, run.ctx);
    if (plans.every((p) => p.kind === 'legacy')) {
      blocks.push(para('Ground snow load pg was not given, so the simplified rule was used: leeward 1.5 times and windward 0.3 times the balanced load, split at the peak. This is not the ASCE 7 procedure; enter pg (or use the calculator) to get section 7.6.1.', 'note'));
      continue;
    }
    const lines: string[] = [];
    const [pl, pr] = plans;
    if (pl && pl.kind !== 'legacy') lines.push(`Ground snow load: ${pl.ground.source}`);
    const same = pl && pr && pl.kind !== 'legacy' && pr.kind !== 'legacy' && pl.result.steps.slice(1).join() === pr.result.steps.slice(1).join();
    if (same) lines.push(...(pl as Extract<UnbalancedPlan, { result: unknown }>).result.steps);
    else {
      for (const [name, p] of [['Heavy side left', pl], ['Heavy side right', pr]] as const) {
        if (p && p.kind !== 'legacy') lines.push(`${name}:`, ...p.result.steps);
      }
    }
    blocks.push({ kind: 'list', items: lines });
    if (!l.rafterRule) blocks.push(para('The W ≤ 20 ft rule applies to simply supported prismatic rafters spanning ridge to eave. A truss is not a prismatic member, so the general case is used. For an A-frame rafter pair, tick the rafter rule on the snow load.', 'note'));
    blocks.push(para('Windward and leeward sides are separate load cases (heavy left, heavy right). Hip and gable roofs only; roofs with a single slope have no unbalanced case.', 'note'));
  }
  blocks.push(...lateralBlocks({ templateId: input.templateId, params: input.params, loads: input.loads, ...(input.walls ? { walls: input.walls } : {}), ...(input.lateral ? { lateral: input.lateral } : {}), ...(input.solar ? { solar: input.solar } : {}) }, truss));
  blocks.push(...solarBlocks(input.solar, truss, input.walls));
  const caseRows = run.cases.map((c, i) => [c.id, c.label, c.type, nd(caseTotal(run, i), 0)]);
  blocks.push(table('cases', 'Load cases applied to one truss', [L('Case'), L('Label'), L('Type'), R('Total downward load (lb)')], caseRows, undefined, `Area loads (psf) are converted to line loads with the truss spacing of ${ftIn(truss.spacing)}. Snow, roof live and top chord dead loads act on the horizontal projection (MiTek convention); bottom chord dead load acts along the member.`));
  const comboRows = run.combos.map((c) => [c.combo.label, termsText(c.combo), nd(c.combo.CD, 2), c.outcome.ok ? 'solved' : `not solved: ${c.outcome.message}`]);
  blocks.push(
    table(
      'combos',
      run.combos.some((c) => c.combo.terms.some((t) => t.type === 'W' || t.type === 'E')) ? 'Load combinations (ASCE 7-22 section 2.4.1 ASD, with wind and seismic)' : 'Load combinations (ASCE 7-22 section 2.4.1 ASD, gravity)',
      [L('Combination'), L('Terms'), R('CD'), L('Result')],
      comboRows,
      undefined,
      'D = dead, L = live, Lr = roof live, S = snow (balanced and unbalanced). CD is the NDS 2.3.2 load duration factor of the shortest-duration load in the combination: dead 0.9, live 1.0, snow 1.15, roof live 1.25. ' + (run.combos.some((c) => c.combo.terms.some((t) => t.type === 'W' || t.type === 'E')) ? 'W = wind (the nominal MWFRS roof pressures, ASD uses 0.6 W; the 0.75 combination carries 0.45 W) and E = the vertical seismic effect Ev = 0.2 SDS D (the horizontal seismic force is in the plane of the walls); CD is 1.6 for combinations with W or E. A negative reaction is uplift: the truss ties are designed in the Connectors section.' : 'Wind (W) and seismic (E) loads are switched off (Loads tab), so there are no wind or seismic combinations and no uplift design.'),
    ),
  );
  return { id: 'inputs', title: 'Design inputs', blocks };
}

function bolt16(v: number): string {
  return trimNumber(v, 4);
}

function safeDescribe(f: (i: LoadInput) => string, l: LoadInput): string {
  try {
    return f(l);
  } catch {
    return l.type;
  }
}

/* ------------------------------------------------------------------ */
/* Steel: inputs, weights, take-off                                    */
/* ------------------------------------------------------------------ */

/** One row per distinct (role, section, grade) of steel members. */
function steelRows(truss: TrussModel): TrussMember[] {
  const seen = new Map<string, TrussMember>();
  for (const m of truss.members) if (isSteelSection(m.section)) seen.set(`${m.role}|${m.section}|${m.lumber}`, seen.get(`${m.role}|${m.section}|${m.lumber}`) ?? m);
  return [...seen.values()];
}

function steelInputBlocks(truss: TrussModel, input: ReportInput): ReportBlock[] {
  const rows = steelRows(truss).map((m) => {
    const g = getSteelGrade(m.lumber);
    const s = steelProperties(m.section, m.lumber);
    return [ROLE_NAME[m.role], steelSizeLabelShort(m.section), g.label + (g.typical ? ' (typical)' : ''), n0(g.Fy), n0(g.Fu), nd(s.tNom, 3), nd(s.t, 3), nd(s.A, 3), nd(s.Ix, 3), nd(s.Iy, 3), nd(s.Sx, 3), nd(s.Zx, 3), nd(s.rx, 3), nd(s.ry, 3), nd(s.J, 2), nd(s.weightPlf, 2)];
  });
  const blocks: ReportBlock[] = [
    table(
      'steel',
      'Steel tube (HSS) and section properties (AISC 360-22; E = 29,000 ksi, G = 11,200 ksi)',
      [L('Member role'), L('Size'), L('Grade'), R('Fy (ksi)'), R('Fu (ksi)'), R('t nom (in)'), R('t des (in)'), R('A (in2)'), R('Ix (in4)'), R('Iy (in4)'), R('Sx (in3)'), R('Zx (in3)'), R('rx (in)'), R('ry (in)'), R('J (in4)'), R('Weight (plf)')],
      rows,
      undefined,
      'Size = depth in the plane of the truss x width x nominal wall (gauge or inches). The properties are computed from the tube geometry (outside corner radius 2 t, inside radius t) with the design wall t des = 0.93 t nom for ERW A500 and A513 (AISC 360 B4.2) and t nom for A1085; weight uses the nominal wall at 490 pcf. A513 has no specified minimum strength: the Fy and Fu shown are typical supplier values, check the mill certificate.',
    ),
  ];
  const spec = input.steelJoint ?? DEFAULT_STEEL_JOINT_SPEC;
  const bracing = truss.steel ? `top chord braced out of plane every ${trimNumber(truss.steel.braceTop, 1)} in, bottom chord every ${trimNumber(truss.steel.braceBottom, 1)} in` : 'default bracing';
  blocks.push(
    para(`Steel truss: members are welded all round; the analysis treats the webs as pinned (axial force only) and the chords as continuous, the same as for wood. Out-of-plane bracing: ${bracing}. Doubler: ${spec.doubler.mode === 'off' ? 'none' : `${trimNumber(spec.doubler.thickness, 4)} in ${getPlateGrade(spec.doubler.grade).label} (${spec.doubler.mode === 'all' ? 'every joint with webs' : 'automatic'})`}. The weight of the steel is added to the dead load automatically.`, 'note'),
  );
  return blocks;
}

/** Cutting plan of the steel pieces: nest them into stock bars, number the bars and record the bar on each piece. */
function nestSteel(pieces: CutPiece[], stockFt: number, kerf: number, joints: SteelJointChecks | null, plans: SplicePlan[]): { pieces: CutPiece[]; steel: ReportData['steel'] } {
  const steelPieces = pieces.filter((p) => p.steel);
  if (steelPieces.length === 0) return { pieces, steel: null };
  const keyOf = (p: CutPiece): string => `${steelSizeLabelShort(p.section)}|${getSteelGrade(p.lumber).label}`;
  const planOf = new Map(plans.map((x) => [x.pieceId, x]));
  // What is cut: whole pieces, and the two segments of a spliced piece (a = first, b = the filler).
  interface Item {
    id: string;
    piece: CutPiece;
    length: number;
  }
  const items: Item[] = steelPieces.flatMap((p): Item[] => {
    const sp = planOf.get(p.id);
    return sp ? [{ id: `${p.id}a`, piece: p, length: sp.segmentLengths[0] }, { id: `${p.id}b`, piece: p, length: sp.segmentLengths[1] }] : [{ id: p.id, piece: p, length: p.longPoint }];
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  const nested = nestPieces(items.map((i) => ({ id: i.id, length: i.length, key: keyOf(i.piece) })), stockFt * 12, kerf);
  const bars: SteelBar[] = nested.map((b, i) => {
    const its = b.pieceIds.map((id) => byId.get(id)!);
    const first = its[0]!.piece;
    const plf = first.steel!.weightPlf;
    return {
      bar: i + 1,
      tube: steelSizeLabelShort(first.section),
      grade: getSteelGrade(first.lumber).label,
      stockFt: b.oversize ? null : stockFt,
      stockIn: b.stockLength,
      pieceIds: b.pieceIds,
      pieceNames: its.map((x) => x.piece.memberNames.join(' + ')),
      pieceLengths: its.map((x) => x.length),
      usedIn: b.used,
      dropIn: b.drop,
      oversize: b.oversize,
      stockWeightLb: (plf * b.stockLength) / 12,
      cutWeightLb: its.reduce((a, x) => a + (plf * x.length) / 12, 0),
    };
  });
  const barOf = new Map<string, SteelBar>();
  for (const b of bars) for (const id of b.pieceIds) barOf.set(id, b);
  const out = pieces.map((p): CutPiece => {
    if (!p.steel) return p;
    const sp = planOf.get(p.id);
    if (sp) {
      const segs = [`${p.id}a`, `${p.id}b`].map((id, k) => ({ id, length: sp.segmentLengths[k]!, bar: barOf.get(id)!.bar }));
      return { ...p, stockFt, steel: { ...p.steel, splice: { at: sp.at, segments: segs, point: sp.point, dir: sp.dir } } };
    }
    const b = barOf.get(p.id);
    return b ? { ...p, stockFt: b.stockFt, steel: { ...p.steel, bar: b.bar } } : p;
  });
  const tube = steelPieces.reduce((s, p) => s + (p.steel?.weightLb ?? 0), 0);
  const splices: SteelSplice[] = plans.map((sp) => {
    const p = byId.get(`${sp.pieceId}a`)!.piece;
    const g = sp.geometry;
    const w = sp.worst;
    const cap = sp.capacities;
    return {
      pieceId: sp.pieceId,
      segments: [`${sp.pieceId}a`, `${sp.pieceId}b`].map((id, k) => ({ id, length: sp.segmentLengths[k]!, bar: barOf.get(id)!.bar })),
      at: sp.at,
      tube: steelSizeLabelShort(p.section),
      role: ROLE_NAME[p.role],
      plateGrade: getPlateGrade(sp.grade).label,
      thickness: g.tp,
      sidePlateDepth: g.dp,
      edgeBarWidth: g.bb,
      plateLength: g.Lp,
      weldSize: cap.weldSize,
      weldMin: cap.weldMin,
      weldMax: cap.weldMax,
      weldLength: cap.weldLength,
      plates: g.plates,
      weightLb: g.weightLb,
      capacities: { tensionYield: cap.tensionYield, tensionRupture: cap.tensionRupture, compression: cap.compression, moment: cap.moment, weld: cap.weld },
      combo: w.combo,
      N: w.N,
      M: w.M,
      ratios: { tensionYield: w.tensionYield, tensionRupture: w.tensionRupture, compression: w.compression, bending: w.bending, interaction: w.interaction, weld: w.weld },
      ratio: w.ratio,
      governing: w.governing,
      ok: w.ratio <= 1 + 1e-9 && cap.weldMax >= cap.weldMin - 1e-9,
    };
  });
  const spliceWeight = splices.reduce((s, x) => s + x.weightLb, 0);
  const doublers = (joints?.envelope ?? []).flatMap((j) => (j.doubler ? [{ point: j.point ?? j.node, chord: j.chord ?? '', thickness: j.doubler.thickness, width: j.doubler.width, length: j.doubler.length, grade: j.doubler.grade, weightLb: j.doubler.weightLb }] : []));
  const plates = doublers.reduce((s, d) => s + d.weightLb, 0);
  return { pieces: out, steel: { tubeWeightLb: tube, doublerWeightLb: plates, totalWeightLb: tube + plates + spliceWeight, doublers, stockFt, kerfIn: kerf, bars, splicePlateWeightLb: spliceWeight, splices } };
}

function woodSpliceSize(x: WoodSplice): string {
  const g = x.geometry;
  const f = (v: number): string => trimNumber(Math.round(v * 1000) / 1000, 3);
  return g.type === 'plate'
    ? `2 x ${g.product} ${f(g.width)} x ${f(g.length)} in plate (one each face)`
    : `2 x ${x.section} scab ${f(g.length)} in, ${g.bolts} x ${f(g.D)} in bolts (${g.rows} row${g.rows > 1 ? 's' : ''} x ${g.cols} per side, ${f(g.boltSpacing)} in apart)`;
}

/** The splices table and the splice hardware of wood chords longer than the stock board. */
function woodSpliceBlocks(splices: WoodSplice[]): ReportBlock[] {
  if (splices.length === 0) return [];
  const f = (v: number, d = 3): string => trimNumber(Math.round(v * 10 ** d) / 10 ** d, d);
  const blocks: ReportBlock[] = [];
  blocks.push(
    table(
      'splices',
      'Splices of chord pieces longer than the stock board (NDS 2024, ANSI/TPI 1)',
      [L('Piece'), L('Chord'), L('Type'), R('Splice at (in from left long point)'), L('Segments (cut length, stock board)'), L('Splice'), L('Governing combination'), R('N (lb)'), R('M (in-lb)'), L('Check ratios'), L('Capacity (lb, axial)'), L('Governs'), R('Ratio'), L('Result')],
      splices.map((x) => [
        x.pieceId,
        woodSpliceMaterial(x),
        x.type === 'plate' ? 'Metal truss plate' : 'Scab, bolted',
        f(x.at, 2),
        x.segments.map((g) => `${g.id} ${f(g.length, 2)} in, ${g.stockFt} ft board`).join(' + '),
        woodSpliceSize(x),
        `${x.combo} (CD ${f(x.CD, 2)})`,
        n0(x.N),
        n0(x.M),
        x.items.map((i) => `${i.label}: ${nd(i.ratio, 2)}`).join('; '),
        x.capacities.map((c) => `${c.label} ${n0(c.value)}`).join('; '),
        x.governing,
        nd(x.ratio, 2),
        okText(x.ok),
      ]),
      splices.map((x) => (x.ok ? undefined : 'fail')),
      'Splice: the chord piece is cut in two at a square cut and the ends are butted; the splice carries the whole force (bearing of the butted ends is not relied on). The position is clear of every panel point by half the splice plus half a panel point plate (8 in), both segments fit the stock board, then the lowest axial force and moment from the analysis (all combinations) governs the choice, then the longer first segment. N and M are the worst combination at the splice; ratios are demand / capacity, at most 1.00 passes. Metal truss plate (default, the usual truss industry splice): an MT20 plate of the widest standard width that fits the chord on each face, plate axis along the chord; tooth holding VLR\u2032 = 2 x VLR x CD x Cq (CM = 1) on the contact area of each segment with the 1/2 in end and 1/4 in edge distances of TPI 1 8.3 taken out, force N / A + M / S on the teeth, and the steel tension allowance of ESR-1988 Table 2 (also used in compression, no compression value is tabulated); the shortest standard plate that passes is chosen. Scab splice: a scab of the chord size and grade on each face, through-bolted with 1/2 in A307 bolts (NDS 12.3 double-shear yield modes with wood side members, Z\u2032 = Z x CD x Cg, CM = Ct = C\u0394 = 1), the force shared by the bolts of one side of the joint, the moment as a couple on the extreme bolts (polar moment); the scab is checked for net-section tension (NDS 3.8, hole = bolt + 1/16 in) and compression (NDS 3.6, CP between the end bolts) combined with its bending (NDS 3.9), and the bolt spacing, row spacing, edge and end distances against NDS Table 12.5.1 (4D in a row, 1.5D rows and edge, 7D end in tension, 4D in compression); the scab grows by whole columns of bolts until it passes.',
    ),
  );
  const hw = new Map<string, { item: string; qty: number; note: string; pieces: string[] }>();
  for (const x of splices) {
    for (const h of x.hardware) {
      const cur = hw.get(h.item) ?? { item: h.item, qty: 0, note: h.note, pieces: [] };
      cur.qty += h.qty;
      cur.pieces.push(x.pieceId);
      hw.set(h.item, cur);
    }
  }
  blocks.push(
    table(
      'splice-hardware',
      'Splice hardware for one truss',
      [L('Item'), R('Quantity'), L('Used at'), L('Note')],
      [...hw.values()].map((h) => [h.item, String(h.qty), h.pieces.join(', '), h.note]),
      undefined,
      'Plates and bolts for the chord splices; the scab lumber is in the cut list and the take-off. Quantities are for one truss.',
    ),
  );
  return blocks;
}

/** Text for the stock column of a steel piece: its bar (or bars, spliced), or why it has none. */
export function steelBarText(p: CutPiece, bars: SteelBar[] | undefined, stockFt: number): string {
  const sp = p.steel?.splice;
  if (sp) return `Spliced at ${nd(sp.at, 2)} in from the left long point: ${sp.segments.map((x) => `${x.id} ${nd(x.length, 2)} in, Bar ${x.bar}`).join(' + ')}`;
  const b = bars?.find((x) => x.bar === p.steel?.bar);
  if (!b) return '';
  if (!b.oversize) return `Bar ${b.bar} (${b.stockFt} ft)`;
  return stockFt === 20 && p.longPoint <= 24 * 12 + 1e-9 ? `Bar ${b.bar}: longer than 20 ft stock, use 24 ft stock or splice` : `Bar ${b.bar}: longer than stock, splice or special order`;
}

function steelTakeoffBlocks(steel: ReportData['steel']): ReportBlock[] {
  if (!steel) return [];
  const groups = new Map<string, SteelBar[]>();
  for (const b of steel.bars) groups.set(`${b.tube}|${b.grade}`, [...(groups.get(`${b.tube}|${b.grade}`) ?? []), b]);
  const sums = [...groups.values()].map((bs) => {
    const first = bs[0]!;
    const over = bs.some((b) => b.oversize);
    return {
      over,
      row: [
        first.tube,
        first.grade,
        `${steel.stockFt} ft${over ? ' (and over-length pieces)' : ''}`,
        String(bs.length),
        nd(bs.reduce((a, b) => a + b.stockIn, 0) / 12, 2),
        nd(bs.reduce((a, b) => a + b.stockWeightLb, 0), 1),
        nd(bs.reduce((a, b) => a + b.cutWeightLb, 0), 1),
        nd(bs.reduce((a, b) => a + b.dropIn, 0) / 12, 2),
      ],
    };
  });
  const blocks: ReportBlock[] = [
    table(
      'takeoff-steel',
      'Material take-off for one truss: steel tube bars to buy',
      [L('Tube'), L('Grade'), L('Stock length'), R('Bars'), R('Total stock (ft)'), R('Weight of the stock (lb)'), R('Weight of the cut pieces (lb)'), R('Total drop (ft)')],
      sums.map((x) => x.row),
      sums.map((x) => (x.over ? 'fail' : undefined)),
      `The cut pieces are nested into ${steel.stockFt} ft bars of one tube size, wall and grade (first-fit decreasing on the long point, ${trimNumber(steel.kerfIn, 4)} in of saw kerf between cuts; set both in the Template tab). Drop = the offcut left on each bar; it is not reused for another tube. A chord piece longer than the stock is cut in two and joined with a weld splice (see the splices table) when the splice setting is on; otherwise, or when it cannot be spliced, it is flagged and gets a bar of its own (splice or special order). Weights use 490 pcf and the nominal wall. Quantities are for one truss.`,
    ),
    table(
      'cutting-plan',
      'Cutting plan for one truss: the pieces cut from each bar',
      [R('Bar'), L('Tube'), L('Grade'), R('Stock (ft)'), L('Pieces, in cut order (long point, in)'), R('Used incl. kerf (in)'), R('Drop (in)'), L('Note')],
      steel.bars.map((b) => [
        String(b.bar),
        b.tube,
        b.grade,
        b.oversize ? '-' : String(b.stockFt),
        b.pieceIds.map((id, i) => `${id} ${b.pieceNames[i]} (${nd(b.pieceLengths[i]!, 4)})`).join(', '),
        nd(b.usedIn, 3),
        nd(b.dropIn, 3),
        b.oversize ? (steel.stockFt === 20 && b.usedIn <= 24 * 12 + 1e-9 ? 'longer than 20 ft stock: use 24 ft stock or splice' : 'longer than stock: splice or special order') : '',
      ]),
      steel.bars.map((b) => (b.oversize ? 'fail' : undefined)),
      'Pieces are listed longest first, which is the order to cut them from the bar. Used = the sum of the long points plus one kerf between consecutive cuts.',
    ),
  ];
  if (steel.splices.length > 0) {
    const f = (v: number, d = 2): string => nd(v, d);
    blocks.push(
      table(
        'splices',
        'Weld splices of chord pieces longer than the stock bar (AISC 360-22 ASD)',
        [L('Piece'), L('Tube'), R('Splice at (in from left long point)'), L('Segments (cut length, bar)'), L('Plates (thickness x width x length, in)'), R('Fillet weld (in)'), R('Plate ratio'), R('Weld ratio'), L('Governing combination'), R('N (lb)'), R('M (in-lb)'), L('Governs'), L('Result')],
        steel.splices.map((x) => [
          x.pieceId,
          `${x.role} ${x.tube}`,
          f(x.at),
          x.segments.map((g) => `${g.id} ${f(g.length)} in, Bar ${g.bar}`).join(' + '),
          `2 side ${f(x.thickness, 4)} x ${f(x.sidePlateDepth)} x ${f(x.plateLength)}; 1 edge ${f(x.thickness, 4)} x ${f(x.edgeBarWidth)} x ${f(x.plateLength)} (${x.plateGrade})`,
          `${f(x.weldSize, 4)} E70XX x ${f(x.weldLength)} in per side`,
          ratio(Math.max(x.ratios.tensionYield, x.ratios.tensionRupture, x.ratios.compression, x.ratios.interaction)),
          ratio(x.ratios.weld),
          x.combo,
          n0(x.N),
          n0(x.M),
          x.governing,
          okText(x.ok),
        ]),
        steel.splices.map((x) => (x.ok ? undefined : 'fail')),
        'Splice: the chord piece is cut in two at a square cut and the ends are butted and welded. A plate is lapped over the joint on each side face of the tube (depth = the flat of the face, H - 4t) and a short bar on the edge away from the webs (bottom face of a bottom chord, top face of a top chord; width = the flat, B - 4t), all fillet welded to the tube on their long edges and free ends. The plates carry the whole force (the tube ends and the butt weld are not credited; the butted ends are not relied on in compression). Plates: tension yielding D2 Fy Ag / 1.67, rupture Fu Ag / 2.00, compression J4.4 Fy Ag / 1.67, bending Fy S / 1.67 on the plate group, combined N / Nallow + M / Mallow. Welds J2.4: 0.60 x 70 ksi x 0.707 w l / 2.00 on the weld length of one side of the joint, size between the J2.4 minimum and the J2.2b maximum, force |N| + |M| / (H - t). N and M are the worst combination at the splice from the analysis. The splice is placed clear of every panel point by a tube depth plus half the plate length plus the deepest web, where the bars bought are fewest and then the plate stress lowest.',
      ),
      table(
        'splice-plates',
        'Splice plates (one set per splice, per truss)',
        [L('Piece'), L('Plate'), R('Qty'), R('Thickness (in)'), R('Width (in)'), R('Length (in)'), L('Grade'), R('Weight each (lb)')],
        steel.splices.flatMap((x) => x.plates.map((pl) => [x.pieceId, pl.label, String(pl.qty), f(pl.thickness, 4), f(pl.width), f(pl.length), x.plateGrade, f(pl.weightLb)])),
        undefined,
        'Cut from plate or flat bar stock; not included in the bar take-off above.',
      ),
    );
  }
  if (steel.doublers.length > 0) {
    blocks.push(
      table(
        'doublers',
        'Reinforcing plates (doublers) on the chord face, one set per truss',
        [L('Joint'), L('On chord'), R('Thickness (in)'), R('Width across chord (in)'), R('Length along chord (in)'), L('Plate grade'), R('Weight (lb)')],
        steel.doublers.map((d) => [String(d.point), d.chord, nd(d.thickness, 4), nd(d.width, 2), nd(d.length, 2), getPlateGrade(d.grade).label, nd(d.weightLb, 2)]),
        undefined,
        'Plates are cut from plate stock, centred on the web footprints and welded all round to the chord face; the weld throat is at least the web wall. The plate is cut square (no miter).',
      ),
    );
  }
  blocks.push({
    kind: 'keyvalue',
    title: 'Steel weight of one truss',
    columns: 4,
    items: [
      { label: 'Tube (cut pieces)', value: `${nd(steel.tubeWeightLb, 1)} lb` },
      { label: 'Doubler plates', value: `${nd(steel.doublerWeightLb, 1)} lb` },
      { label: 'Splice plates', value: `${nd(steel.splicePlateWeightLb, 1)} lb` },
      { label: 'Total steel', value: `${nd(steel.totalWeightLb, 1)} lb` },
    ],
  });
  return blocks;
}

/* ------------------------------------------------------------------ */
/* Geometry, cut list                                                  */
/* ------------------------------------------------------------------ */

export interface KeyDims {
  span: number | null;
  /** Industry heel height at the outside face of the left wall: bottom of the bottom chord to top of the top chord (null if unknown). */
  heelEdge: number | null;
  overall: number;
  overhangL: number;
  overhangR: number;
  heel: number;
  rise: number;
  height: number;
  pitches: string[];
}

/**
 * The heel height as the truss industry quotes it: at the outside face of the left wall (x = `face`),
 * from the bottom edge of the bottom chord to the top edge of the top chord. The member centre lines
 * are offset by half their depth (perpendicular to the member).
 */
function heelEdgeHeight(truss: TrussModel, face: number | undefined): number | null {
  if (face === undefined) return null;
  const nodeOf = new Map(truss.nodes.map((n) => [n.id, n]));
  const heel = truss.joints.filter((j) => j.isHeel).map((j) => nodeOf.get(j.node)).filter((n): n is TrussNode => n !== undefined).sort((a, b) => a.x - b.x)[0];
  if (!heel) return null;
  /** Height of the member's centre line at x, and half its vertical depth there, for the member that leaves the heel inward. */
  const edgeAt = (role: TrussMember['role'], sign: 1 | -1): number | null => {
    for (const m of truss.members) {
      if (m.role !== role || (m.start !== heel.id && m.end !== heel.id)) continue;
      const other = nodeOf.get(m.start === heel.id ? m.end : m.start);
      if (!other || other.x <= heel.x + 1e-6) continue;
      const slope = (other.y - heel.y) / (other.x - heel.x);
      const half = (isSteelSection(m.section) ? parseSteelSection(m.section).H : getSection(m.section).d) / 2 / Math.cos(Math.atan(slope));
      return heel.y + slope * (face - heel.x) + sign * half;
    }
    return null;
  };
  const top = edgeAt('topChord', 1);
  if (top === null) return null;
  return top - (edgeAt('bottomChord', -1) ?? 0);
}

export function keyDimensions(truss: TrussModel): KeyDims {
  const xs = truss.nodes.map((n) => n.x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const nodeOf = new Map(truss.nodes.map((n) => [n.id, n]));
  // Support nodes are bearing centres: the outside faces of the walls are half a bearing width further out.
  const faces = truss.supports
    .map((s) => ({ x: nodeOf.get(s.node)?.x, bw: s.bearingWidth }))
    .filter((f): f is { x: number; bw: number } => f.x !== undefined)
    .sort((a, b) => a.x - b.x);
  const sx = faces.length >= 2 ? [faces[0]!.x - faces[0]!.bw / 2, faces[faces.length - 1]!.x + faces[faces.length - 1]!.bw / 2] : faces.map((f) => f.x);
  const heelNodes = truss.joints.filter((j) => j.isHeel).map((j) => nodeOf.get(j.node)).filter((n): n is TrussNode => n !== undefined);
  const sy = (heelNodes.length > 0 ? heelNodes : truss.supports.map((s) => nodeOf.get(s.node)).filter((n): n is TrussNode => n !== undefined)).map((n) => n.y);
  // Heel working point height (bearing level = bottom edge of the bottom chord = 0).
  const heel = sy.length ? Math.min(...sy) : Math.min(...truss.nodes.map((n) => n.y));
  const peak = Math.max(...truss.nodes.map((n) => n.y));
  const slopes = new Map<string, number>();
  for (const m of truss.members) {
    if (m.role !== 'topChord') continue;
    const a = nodeOf.get(m.start)!;
    const b = nodeOf.get(m.end)!;
    const ang = Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x));
    slopes.set(ang.toFixed(3), ang);
  }
  return {
    heelEdge: heelEdgeHeight(truss, sx[0]),
    span: sx.length >= 2 ? sx[sx.length - 1]! - sx[0]! : null,
    overall: maxX - minX,
    overhangL: sx.length ? sx[0]! - minX : 0,
    overhangR: sx.length ? maxX - sx[sx.length - 1]! : 0,
    heel,
    rise: peak - heel,
    height: peak,
    pitches: [...slopes.values()].sort((a, b) => a - b).map((a) => `${riseOver12(a)} (${deg(a, 2)})`),
  };
}

/** Description of how a member end is cut: the angle to the member it butts against. */
function endCut(truss: TrussModel, m: TrussMember, nodeId: string): string {
  const nodeOf = new Map(truss.nodes.map((n) => [n.id, n]));
  const dirFrom = (mem: TrussMember, at: string): { x: number; y: number } => {
    const a = nodeOf.get(at)!;
    const b = nodeOf.get(mem.start === at ? mem.end : mem.start)!;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  };
  const mine = dirFrom(m, nodeId);
  const slope = (Math.atan2(Math.abs(mine.y), Math.abs(mine.x)) * 180) / Math.PI;
  const plumb = `${nd(90 - slope, 1)}° plumb`;
  const others = truss.members.filter((o) => o.id !== m.id && (o.start === nodeId || o.end === nodeId));
  if (others.length === 0) return plumb;
  // A collinear neighbour of the same role: the chord runs on through this panel point (no cut here).
  for (const o of others) {
    const d = dirFrom(o, nodeId);
    if (o.role === m.role && mine.x * d.x + mine.y * d.y < -0.9995) return 'continues';
  }
  // Two chords of the same role meeting at an angle (the peak): a plumb cut.
  if (m.role !== 'web' && others.some((o) => o.role === m.role)) return plumb;
  const rank = { bottomChord: 0, topChord: 1, web: 2 } as const;
  const sorted = [...others].sort((a, b) => rank[a.role] - rank[b.role]);
  const abut = m.role !== 'web' ? (sorted.find((o) => o.role !== m.role) ?? null) : sorted[0]!;
  if (!abut) return plumb;
  const d = dirFrom(abut, nodeId);
  const ang = (Math.acos(Math.min(1, Math.abs(mine.x * d.x + mine.y * d.y))) * 180) / Math.PI;
  return `${nd(ang, 1)}° to ${abut.name ?? abut.id}`;
}

const FACE_LABEL = { upper: 'upper', lower: 'lower', left: 'left', right: 'right' } as const;

/** One end cut as text: "square", "45.0° (long: upper)", "26.6° + 33.7° (long: lower)". */
function cutText(e: CutEnd): string {
  const ang = e.angles.filter((a) => a > 0.05);
  if (ang.length === 0) return 'square';
  return `${ang.map((a) => `${nd(a, 1)}°`).join(' + ')}${e.longFace ? ` (long: ${FACE_LABEL[e.longFace]})` : ''}`;
}

function stockText(p: CutPiece, steel: ReportData['steel']): string {
  if (p.woodSplice) return woodSpliceStockText(p.woodSplice);
  if (p.steel) return steelBarText(p, steel?.bars, steel?.stockFt ?? 20);
  return p.stockFt !== null ? `${p.stockFt} ft` : 'over 20 ft: splice or special order';
}

const materialLabel = (section: string, lumber: string): string => (isSteelSection(section) ? getSteelGrade(lumber).label : lumberLabel(lumber));
const steelSizeLabelShort = (section: string): string => memberSizeLabel(section, 'a500c').replace(/ A500C$/, '');

function geometrySection(truss: TrussModel, run: AnalysisRun, pieces: CutPiece[], steel: ReportData['steel'], woodSplices: WoodSplice[]): ReportSection {
  const k = keyDimensions(truss);
  const blocks: ReportBlock[] = [];
  const kv = (label: string, value: string): { label: string; value: string } => ({ label, value });
  blocks.push({
    kind: 'keyvalue',
    title: 'Key dimensions',
    columns: 3,
    items: [
      kv('Span, out to out of bearings', k.span !== null ? `${ftIn(k.span)}  (${inch(k.span)})` : 'n/a'),
      kv('Overall length, tip to tip', `${ftIn(k.overall)}  (${inch(k.overall)})`),
      kv('Overhang, left / right', `${ftIn(k.overhangL)} / ${ftIn(k.overhangR)}`),
      ...(k.heelEdge !== null ? [kv('Heel height (outside face: bottom of bottom chord to top of top chord)', `${ftIn(k.heelEdge)}  (${inch(k.heelEdge)})`)] : []),
      kv('Heel working point height (chord centre lines meet)', `${ftIn(k.heel)}  (${inch(k.heel)})`),
      kv('Rise, heel to peak', `${ftIn(k.rise)}  (${inch(k.rise)})`),
      kv('Overall height at the peak working point', `${ftIn(k.height)}`),
      kv('Top chord pitch', k.pitches.join(', ') || 'n/a'),
      kv('Truss spacing, on center', ftIn(truss.spacing)),
      kv('Members / panel points', `${truss.members.length} / ${truss.nodes.length}`),
    ],
  });

  // Panel points.
  const supportAt = new Map(truss.supports.map((s) => [s.node, s]));
  const role = (id: string): string => {
    const parts: string[] = [];
    if (truss.members.some((m) => m.role === 'topChord' && (m.start === id || m.end === id))) parts.push('top chord');
    if (truss.members.some((m) => m.role === 'bottomChord' && (m.start === id || m.end === id))) parts.push('bottom chord');
    if (parts.length === 0) parts.push('web');
    return parts.join(' + ');
  };
  const points = [...truss.nodes].sort((a, b) => (a.point ?? 0) - (b.point ?? 0));
  blocks.push(
    table(
      'points',
      'Panel point coordinates (origin at the left bearing, x right, y up)',
      [L('Point'), L('On'), R('x (ft-in)'), R('y (ft-in)'), R('x (in)'), R('y (in)'), L('Support')],
      points.map((n) => [String(n.point ?? n.id), role(n.id), ftIn(n.x), ftIn(n.y), nd(n.x, 3), nd(n.y, 3), supportAt.has(n.id) ? supportAt.get(n.id)!.type === 'pin' ? 'pin (bearing)' : 'roller (bearing)' : '']),
    ),
  );

  // Member list: one row per member between panel points (centerline, for reference).
  const nodeOf = new Map(truss.nodes.map((n) => [n.id, n]));
  const memberRows: string[][] = [];
  for (const m of truss.members) {
    const info = run.ctx.members[m.id]!;
    const a = nodeOf.get(m.start)!;
    const b = nodeOf.get(m.end)!;
    const slope = Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x));
    memberRows.push([
      m.name ?? m.id,
      ROLE_SHORT[m.role],
      isSteelSection(m.section) ? steelSizeLabelShort(m.section) : m.section,
      materialLabel(m.section, m.lumber),
      ftIn(info.length),
      nd(info.length, 3),
      `${nd((slope * 180) / Math.PI, 2)}° (${riseOver12(slope)})`,
      `${a.point ?? ''} -> ${b.point ?? ''}`,
      endCut(truss, m, m.start),
      endCut(truss, m, m.end),
    ]);
  }
  blocks.push(
    table(
      'memberlist',
      'Member list (one row per member between panel points, centerline)',
      [L('Member'), L('Role'), L('Size'), L('Lumber / steel'), R('Centerline (ft-in)'), R('Centerline (in)'), R('Slope'), L('Points'), L('Start joint'), L('End joint')],
      memberRows,
      undefined,
      'Centerline lengths are working point to working point, to 1/16 in, and are for reference; saw the boards from the cut list below. Joint = the angle between the member axis and the member it butts against at that end, for example "26.6° to C1-2"; "plumb" is a vertical cut, given as the angle from the member axis; "continues" means the chord runs on through that panel point.',
    ),
  );

  // Cut list: one row per board, trimmed outline.
  const cutRows: string[][] = pieces.map((p) => [
    p.id,
    `${ROLE_NAME[p.role]} ${isSteelSection(p.section) ? steelSizeLabelShort(p.section) : p.section}`,
    materialLabel(p.section, p.lumber),
    p.memberNames.join(' + '),
    `${p.startPoint} -> ${p.endPoint}`,
    nd(p.centerline, 3),
    ftIn(p.longPoint),
    nd(p.longPoint, 4),
    nd(p.shortPoint, 4),
    cutText(p.start),
    cutText(p.end),
    stockText(p, steel),
  ]);
  for (const sp of woodSplices) {
    for (const sc of sp.scabs) {
      cutRows.push([sc.id, `Scab of ${sp.pieceId} (${sp.section})`, lumberLabel(sp.lumber), `${sp.pieceId} splice`, `at ${nd(sp.at, 2)} in`, '', ftIn(sc.length), nd(sc.length, 4), nd(sc.length, 4), 'square', 'square', sc.shared ? `${sc.stockFt} ft (both scabs of ${sp.pieceId} from one board)` : `${sc.stockFt} ft`]);
    }
  }
  blocks.push(
    table(
      'cutlist',
      'Cut list (one row per board, with the end cuts trimmed to what each end butts against)',
      [L('Piece'), L('Role, size'), L('Lumber / steel'), L('Made of'), L('Points'), R('Centerline (in)'), R('Long point (ft-in)'), R('Long point (in)'), R('Short point (in)'), L('Left end cut'), L('Right end cut'), L('Stock')],
      cutRows,
      undefined,
      'Long point = the length of board to cut from: the overall length of the trimmed outline from the longest point of one end to the longest point of the other, rounded up to the next 1/16 in. Short point = the distance between the two short points (the innermost corners of the end cuts), to the nearest 1/16 in; with square ends both equal the centerline length. Centerline = working point to working point, for reference. Miter angles are from square, as set on a miter saw: 0° is a square cut, a plumb cut on a 12/12 rafter is 45°; the saw is set with the board lying flat on its wide face. "long: upper" means the long point is on the upper edge of the board as drawn (lower, left, right likewise; the board is read left to right, a vertical piece bottom to top, so "Left end" is its lower end). Two angles are a double cut: the first is the cut against the chord face, the second the miter against the neighbouring web. Cuts steeper than about 50° are beyond most miter saws; lay them out with a square and cut them with a circular saw. Add the shop kerf and any plate or bolt clearance. Stock = for lumber, the smallest standard length that holds the long point (8, 10, 12, 14, 16, 18 or 20 ft); a chord longer than the largest stock board (20 ft unless set lower) is cut in two and spliced when the splice setting is on (Stock then names the two segments and their boards, see the splices table); otherwise it is flagged and needs a special order. Scab rows are the lumber scabs of a scab splice. For steel tube it is the bar the piece is cut from (see the cutting plan).',
    ),
  );
  const take = new Map<string, { size: string; lumber: string; stock: string; stockNum: number; count: number; length: number; bf: number }>();
  const addBoard = (section: string, lumber: string, stockFt: number | null, longPoint: number): void => {
    const [t, w] = getSection(section).nominal.split('x').map(Number) as [number, number];
    const len = stockFt !== null ? stockFt * 12 : longPoint;
    const stock = stockFt !== null ? `${stockFt} ft` : 'over 20 ft (special order or splice)';
    const key = `${section}|${lumber}|${stock}`;
    const cur = take.get(key) ?? { size: section, lumber, stock, stockNum: stockFt ?? 1000, count: 0, length: 0, bf: 0 };
    cur.count += 1;
    cur.length += len;
    cur.bf += (t * w * len) / 144;
    take.set(key, cur);
  };
  for (const p of pieces) {
    if (p.steel) continue;
    if (p.woodSplice) {
      for (const seg of p.woodSplice.segments) addBoard(p.section, p.lumber, seg.stockFt, seg.length);
    } else addBoard(p.section, p.lumber, p.stockFt, p.longPoint);
  }
  for (const sp of woodSplices) {
    // One board holds both scabs when they fit (2 x length + kerf in 8 ft), else one board each.
    const [first, second] = sp.scabs;
    if (first) addBoard(sp.section, sp.lumber, first.stockFt, first.length);
    if (second && !second.shared) addBoard(sp.section, sp.lumber, second.stockFt, second.length);
  }
  const takeRows = [...take.values()].sort((a, b) => a.size.localeCompare(b.size) || a.lumber.localeCompare(b.lumber) || a.stockNum - b.stockNum);
  if (takeRows.length > 0) {
    blocks.push(
      table(
        'takeoff',
        'Material take-off for one truss (stock boards to buy)',
        [L('Size'), L('Lumber'), L('Stock length'), R('Boards'), R('Total stock (ft)'), R('Board feet (nominal)')],
        takeRows.map((t) => [t.size, lumberLabel(t.lumber), t.stock, String(t.count), nd(t.length / 12, 2), nd(t.bf, 2)]),
        undefined,
        'Quantities are for one truss (the program does not know the number of trusses in the building; multiply by the count at the spacing used). One board per piece, each from the smallest standard stock length that holds its long point; one piece per board, so no offcuts are reused. A spliced chord counts the boards of its two segments, and a scab splice adds its scabs (both from one 8 ft board when they fit). Board feet = nominal thickness x nominal width x stock length / 144. Splice plates and bolts are in the splice hardware table; waste is not included.',
      ),
    );
  }
  blocks.push(...steelTakeoffBlocks(steel));
  blocks.push(...woodSpliceBlocks(woodSplices));
  return { id: 'geometry', title: 'Dimensions and cut list', blocks };
}

/* ------------------------------------------------------------------ */
/* Analysis                                                            */
/* ------------------------------------------------------------------ */

function analysisSection(run: AnalysisRun, truss: TrussModel): ReportSection {
  const blocks: ReportBlock[] = [];
  const point = (id: string): string => String(truss.nodes.find((n) => n.id === id)?.point ?? id);
  blocks.push(
    para(
      'Linear-elastic plane frame analysis (direct stiffness method). Chords are continuous beam-column elements (subdivided along their length); webs are pinned at both ends and carry axial force only; heel joints follow the heel fixity setting. Loads are applied per combination and the results are combined at the member level. Forces: axial + tension, - compression; moment + sagging.',
      'note',
    ),
  );

  const reactionRows: string[][] = [];
  const reactionStatus: RowStatus[] = [];
  for (const c of run.combos) {
    for (const r of c.reactions) {
      reactionRows.push([c.combo.label, point(r.node), nd(r.rx, 0), nd(r.ry, 0), r.uplift ? 'uplift (needs a hold-down)' : '']);
      reactionStatus.push(undefined);
    }
  }
  blocks.push(table('reactions', 'Support reactions by load combination (lb; ry + up, rx + toward +x)', [L('Combination'), L('Support point'), R('Horizontal rx (lb)'), R('Vertical ry (lb)'), L('Note')], reactionRows, reactionStatus));

  blocks.push(
    table(
      'envelope',
      'Member forces, envelope of all combinations',
      [L('Member'), L('Role'), L('Size'), R('Length (ft-in)'), R('Max tension (lb)'), R('Max compression (lb)'), R('Max shear (lb)'), R('Max moment (in-lb)'), L('Governing combinations')],
      run.envelope.map((e) => {
        const gov = (id?: string): string => (id ? (run.combos.find((c) => c.combo.id === id)?.combo.label ?? id) : '-');
        return [
          memberName(truss, e.member),
          ROLE_SHORT[e.role],
          e.section,
          ftIn(e.length),
          n0(Math.max(0, e.axialMax)),
          n0(Math.min(0, e.axialMin)),
          n0(e.shear),
          n0(Math.abs(e.moment)),
          `T: ${gov(e.governsTension)}; C: ${gov(e.governsCompression)}; M: ${gov(e.governsMoment)}`,
        ];
      }),
    ),
  );

  const byCombo: string[][] = [];
  for (const c of run.combos) {
    if (!c.outcome.ok) continue;
    for (const m of c.members) byCombo.push([c.combo.label, memberName(truss, m.member), ROLE_SHORT[m.role], signed(m.axial, 0), n0(m.shear), signed(m.moment, 0), n0(Math.abs(m.fa)), n0(m.fb)]);
  }
  blocks.push(
    table('forces', 'Member forces by load combination', [L('Combination'), L('Member'), L('Role'), R('Axial (lb)'), R('Max shear (lb)'), R('Max moment (in-lb)'), R('|fa| = N/A (psi)'), R('fb = M/S (psi)')], byCombo, undefined, 'Axial is the largest force along the member; moment and shear are the largest magnitudes along it.'),
  );

  // Deflections.
  const solved = run.combos.filter((c) => c.outcome.ok);
  blocks.push(
    table(
      'maxdefl',
      'Largest downward deflection by combination',
      [L('Combination'), R('Max deflection (in)'), L('At point')],
      solved.map((c) => {
        const worst = c.nodes.reduce((a, n) => (-n.uy > -a.uy ? n : a), c.nodes[0]!);
        return [c.combo.label, nd(c.maxDeflection, 3), worst ? point(worst.node) : ''];
      }),
    ),
  );
  const worstCombo = solved.reduce<(typeof solved)[number] | null>((a, c) => (!a || c.maxDeflection > a.maxDeflection ? c : a), null);
  if (worstCombo) {
    blocks.push(
      table(
        'displacements',
        `Node displacements under ${worstCombo.combo.label} (the largest deflection)`,
        [L('Point'), R('x (ft-in)'), R('y (ft-in)'), R('Horizontal ux (in)'), R('Vertical uy (in)')],
        [...truss.nodes]
          .sort((a, b) => (a.point ?? 0) - (b.point ?? 0))
          .map((n) => {
            const d = worstCombo.nodes.find((x) => x.node === n.id);
            return [String(n.point ?? n.id), ftIn(n.x), ftIn(n.y), nd(d?.ux ?? 0, 4), nd(d?.uy ?? 0, 4)];
          }),
      ),
    );
  }
  return { id: 'analysis', title: 'Analysis results', blocks };
}

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

function steelJointBlocks(sj: SteelJointChecks): ReportBlock[] {
  const blocks: ReportBlock[] = [];
  const rows = [...sj.envelope].sort((a, b) => (a.point ?? 0) - (b.point ?? 0));
  blocks.push(heading('Joints: welded HSS (AISC 360-22 Chapter K, Table K3.2A and K3.2B)'));
  blocks.push(
    table(
      'welded',
      'Joint type and governing limit state of each joint',
      [L('Point'), L('Type'), L('Chord'), L('Webs'), L('Governing load'), L('Governs'), L('Doubler'), R('Use'), L('Result')],
      rows.map((j) => [
        String(j.point ?? j.node),
        j.kind,
        j.chord ?? '-',
        j.branches.join(' + ') || '-',
        j.combo,
        j.status === 'outside' ? 'outside the limits of applicability' : j.status === 'na' ? 'not a Chapter K connection' : j.governing,
        j.doubler ? `${trimNumber(j.doubler.thickness, 4)} x ${nd(j.doubler.width, 2)} x ${nd(j.doubler.length, 2)} in ${getPlateGrade(j.doubler.grade).label}${j.doubler.auto ? ' (auto)' : ''}` : 'none',
        j.status === 'ok' || j.status === 'fail' ? pct(j.ratio) : '-',
        j.status === 'fail' ? 'FAILS' : j.status === 'ok' ? 'OK' : j.status === 'outside' ? 'NOT VERIFIED' : 'n/a',
      ]),
      rows.map((j) => (j.status === 'fail' ? 'fail' : undefined)),
      'Gapped K and N connections and T and Y connections of rectangular HSS with a continuous chord, welded all round. A joint outside the limits of applicability of Table K3.2A gets no number (NOT VERIFIED); a heel, peak or chord splice is a mitred chord weld that is not a Chapter K connection (n/a: the member strengths govern, the weld is assumed to develop the members).',
    ),
  );
  const lsRows: string[][] = [];
  const lsStatus: RowStatus[] = [];
  for (const j of rows) {
    for (const ls of j.limitStates) {
      lsRows.push([String(j.point ?? j.node), ls.member ?? '', ls.name, ls.ref, nd(ls.demand, 2), nd(ls.capacity, 2), pct(ls.ratio)]);
      lsStatus.push(ls.ratio > 1 + 1e-9 ? 'fail' : undefined);
    }
  }
  if (lsRows.length > 0) {
    blocks.push(
      table(
        'weldedstates',
        "Limit states of each joint (under the joint's governing load)",
        [L('Point'), L('Branch'), L('Limit state'), L('Reference'), R('Branch force (kips)'), R('Allowable (kips)'), R('Use')],
        lsRows,
        lsStatus,
        'Allowable strength = Pn / omega with omega = 1.67, along the branch axis. Chord wall plastification and punching shear use the chord (or the doubler plate where there is one); the chord side wall and the chord shear in the gap always use the chord wall.',
      ),
    );
  }
  const welds = rows.filter((j) => j.status === 'ok' || j.status === 'fail');
  if (welds.length > 0) {
    blocks.push(
      table(
        'weldsizes',
        'Weld the branches need',
        [L('Point'), R('Required throat (in)'), R('Required fillet leg (in)'), L('Doubler weld')],
        welds.map((j) => [String(j.point ?? j.node), nd(j.weldThroat, 3), nd(j.weldLeg, 3), j.doubler ? `fillet leg ${nd(j.doubler.weldLeg, 3)} in all round the plate` : '-']),
        undefined,
        'Assumption: every branch is welded all round with a weld that develops the strength of the branch wall (throat at least the branch wall thickness, fillet leg = throat / 0.707). The weld itself is not otherwise checked; weld the full perimeter and size it for the actual detail.',
      ),
    );
  }
  const notes = new Set(rows.flatMap((j) => [...j.notes, ...(j.doubler?.notes ?? [])]));
  if (notes.size > 0) blocks.push({ kind: 'list', items: [...notes] });
  const outside = rows.filter((j) => j.status === 'outside');
  if (outside.length > 0) blocks.push({ kind: 'list', items: outside.map((j) => `Joint ${j.point ?? j.node} is outside the limits of applicability: ${j.outside.join('; ')}`) });
  return blocks;
}

function checksSection(run: AnalysisRun, truss: TrussModel, checks: Checks, calcs: ReturnType<typeof memberCalcs>): { checks: ReportSection; calcs: ReportSection } {
  const blocks: ReportBlock[] = [];
  const s = checks.summary;
  blocks.push(para(`${s.ok ? 'PASS' : 'FAILS'}: ${s.headline}`, s.ok ? 'ok' : 'fail'));
  if (s.issues.length > 1) blocks.push({ kind: 'list', items: s.issues.slice(1).map((i) => i.text) });

  // Pass / fail summary.
  const m = checks.members.envelope;
  const worstM = s.worstMember;
  const summaryRows: string[][] = [];
  const summaryStatus: RowStatus[] = [];
  const add = (what: string, count: number, fails: number, worst: string, governs: string): void => {
    summaryRows.push([what, String(count), String(fails), worst, governs]);
    summaryStatus.push(fails > 0 ? 'fail' : undefined);
  };
  add('Members (stress index)', m.length, m.filter((x) => !x.ok).length, worstM ? ratio(worstM.ratio) : '-', worstM ? `${worstM.name}, ${worstM.mode}, ${worstM.comboLabel}` : '');
  if (checks.plates) {
    const w = checks.plates.worst;
    add('Plate joints', checks.plates.joints.length, checks.plates.joints.filter((j) => !j.ok).length, w ? pct(w.ratio) : '-', w ? `joint ${w.point ?? w.node}, ${w.mode}, ${w.combo}` : '');
  }
  if (checks.bolted) {
    const wb = s.worstBolted;
    add('Bolted joints', checks.boltedRows.length, checks.boltedRows.filter((j) => !j.ok).length, wb ? pct(wb.ratio) : '-', wb ? `joint ${wb.point ?? '?'}, ${wb.combo}` : '');
  }
  if (checks.steelJoints) {
    const sj = checks.steelJoints.envelope;
    const checked = sj.filter((j) => j.status === 'ok' || j.status === 'fail');
    const wj = s.worstWelded;
    add('Welded joints (Chapter K)', checked.length, checked.filter((j) => j.status === 'fail').length, wj ? pct(wj.ratio) : '-', wj ? `joint ${wj.point ?? '?'}, ${wj.combo}` : `${sj.length} joints, none checked`);
  }
  const wBear = s.worstBearing;
  add('Bearing at supports', checks.bearing.length, checks.bearing.filter((b) => !b.ok).length, wBear ? pct(wBear.ratio) : '-', wBear ? `joint ${wBear.point ?? wBear.node}` : '');
  const defl = checks.deflection;
  add('Deflection', defl.items.length, defl.items.filter((i) => !i.ok).length, defl.total ? pct(Math.max(defl.total.utilization, defl.live?.utilization ?? 0)) : '-', `live L/${defl.liveLimit}, total L/${defl.totalLimit}`);
  blocks.push(table('summary', 'Pass / fail summary', [L('Check'), R('Items'), R('Failing'), R('Highest use'), L('Governing')], summaryRows, summaryStatus));

  const isSteelTruss = m.some((c) => c.steel);
  if (isSteelTruss) {
    blocks.push(heading('Member checks (AISC 360-22 ASD)'));
    blocks.push(
      table(
        'members',
        'Governing check of each member (the combination with the highest ratio)',
        [L('Member'), L('Role'), L('Size / steel'), L('Governing load'), R('Axial stress (psi)'), R('fb (psi)'), R('Shear'), R('Ratio'), L('Governs (AISC section)'), L('Result')],
        m.map((c) => [c.name, ROLE_SHORT[c.role], memberSizeLabel(c.section, c.lumber), c.comboLabel, c.fc > c.ft ? `${n0(c.fc)} C` : c.ft > 0 ? `${n0(c.ft)} T` : '0', n0(c.fb), ratio(c.shearRatio), ratio(c.ratio), c.steel ? `${c.steel.governing} (${c.steel.section})` : c.mode, okText(c.ok)]),
        failStatus(m.map((c) => c.ok)),
        'Ratio = required strength / allowable strength (ASD): compression E3 and E7 (slender walls by effective width), tension D2 (yield 1.67, rupture 2.00), flexure F7, shear G4, and the combined axial and flexure interaction H1-1a and H1-1b, with the B1 amplifier (Cm = 1, alpha = 1.6) in compression, evaluated at every station along the member. The load duration factor CD does not apply to steel. 1.00 is the limit; the slenderness limits KL/r 200 and L/r 300 are advisories, not strength limits.',
      ),
    );
    blocks.push(
      table(
        'steelslender',
        'Effective lengths and slenderness',
        [L('Member'), R('K (in plane)'), R('L (in)'), R('K L (in)'), R('Governing KL/r'), L('Advisories')],
        m.map((c) => [c.name, nd(c.K, 2), nd(run.ctx.members[c.member]!.length, 1), nd(c.effectiveLength, 1), nd(c.steel?.KLr ?? 0, 1), (c.steel?.advisories ?? []).join('; ')]),
        undefined,
        'K = 1.0 for chords (continuous, braced at the panel points), 0.9 for webs welded all round (in plane), 2.1 for an overhang tip (cantilever, AISC Commentary Table C-A-7.1 with 2.0 rounded up). Out of plane: the chord brace spacing set on the Template tab (K = 1) and the member length for webs.',
      ),
    );
  } else {
    blocks.push(heading('Member checks (NDS 2024 ASD, ANSI/TPI 1 Chapter 7)'));
    blocks.push(
      table(
        'members',
        'Governing check of each member (the combination with the highest use)',
        [L('Member'), L('Role'), L('Size / lumber'), L('Governing load'), R('Axial stress (psi)'), R('fb (psi)'), R('fv (psi)'), R('CSI'), L('Governs'), L('Result')],
        m.map((c) => [c.name, ROLE_SHORT[c.role], `${c.section} ${lumberLabel(c.lumber)}`, c.comboLabel, c.fc > c.ft ? `${n0(c.fc)} C` : c.ft > 0 ? `${n0(c.ft)} T` : '0', n0(c.fb), n0(c.fv), ratio(c.csi), c.mode, okText(c.ok)]),
        failStatus(m.map((c) => c.ok)),
        'CSI (combined stress index) is the largest value of the combined axial + bending equation along the member; 1.00 is the limit. The result also includes the shear ratio and, for compression members, the slenderness limit L\'/d <= 50.',
      ),
    );
    blocks.push(
      table(
        'factors',
        'Adjustment factors used (governing combination)',
        [L('Member'), L('Governing load'), R('CD'), R('CM'), R('Ct'), R('CF (b/t/c)'), R('Cr (b / c,t)'), R('K'), R("L' (in)"), R("L'/d"), R('CT'), R('CP'), R('Km')],
        m.map((c) => {
          const info = run.ctx.members[c.member]!;
          const v = adjustedValues(info, truss.spacing, c.CD);
          return [c.name, c.comboLabel, nd(c.CD, 2), '1.00', '1.00', `${nd(v.CFb, 2)}/${nd(v.CFt, 2)}/${nd(v.CFc, 2)}`, `${nd(v.CrFb, 2)} / ${nd(v.CrOther, 2)}`, nd(c.K, 2), nd(c.effectiveLength, 1), nd(c.slenderness, 1), nd(c.CT, 3), nd(c.CP, 3), nd(c.Km, 2)];
        }),
        undefined,
        'CD load duration (NDS 2.3.2); CM wet service and Ct temperature (both 1.0: dry, normal temperature); CF size, Cr repetitive member; K buckling length factor (TPI 1 E7.2-1); L\' = K L effective length; CT buckling stiffness (TPI 1 6.4.5); CP column stability (TPI 1 E7.3-3, c = 0.8); Km bending capacity modification of compression chords (TPI 1 Table 6.4-2). CL = 1: chords are braced by sheathing and ceiling.',
      ),
    );
    blocks.push(
      table(
        'allowables',
        'Allowable and actual stresses (psi, governing combination)',
        [L('Member'), R("Fb*"), R('fb'), R("Ft'"), R('ft'), R('Fc*'), R("Fc'"), R('fc'), R('FcE'), R("Fv'"), R('fv'), L('Equation'), R('CSI'), R('Shear'), R('Use')],
        m.map((c) => {
          const info = run.ctx.members[c.member]!;
          const v = adjustedValues(info, truss.spacing, c.CD);
          return [c.name, n0(c.Fb), n0(c.fb), n0(c.Ft), n0(c.ft), n0(v.FcStar), n0(c.Fc), n0(c.fc), n0(c.FcE), n0(c.Fv), n0(c.fv), calcs[c.member]?.equation ?? '', ratio(c.csi), ratio(c.shearRatio), ratio(c.ratio)];
        }),
        failStatus(m.map((c) => c.ok)),
        "Fb* includes Km; Fc' = Fc* CP; Ft' = Ft CD CF Cr; Fv' = Fv CD. Equations: tension + bending E7.3-5 and E7.3-6, compression E7.3-2 with E7.3-7 (in plane), shear E7.3-8, at every station along the member and at the panel points (a panel point uses Fc* with no amplification).",
      ),
    );
  }

  // CSI per combination.
  const combos = run.combos.filter((c) => c.outcome.ok);
  blocks.push(
    table(
      'csi',
      'Use (largest of CSI, shear and slenderness) of every member under every combination',
      [L('Member'), ...combos.map((c) => R(c.combo.label))],
      truss.members.map((tm, i) => [tm.name ?? tm.id, ...combos.map((c) => ratio(checks.members.byCombo[c.combo.id]![i]!.ratio))]),
      undefined,
      '1.00 is the limit. The highest value of each row is the governing check above.',
    ),
  );

  // Joints.
  if (checks.plates) {
    const plateName = getPlate(truss.joints.find((j) => j.plate)?.plate ?? 'mitek-mt20').product;
    const joints = [...checks.plates.joints].sort((a, b) => (a.point ?? 0) - (b.point ?? 0));
    blocks.push(heading(`Joints: truss plates (${plateName}, ESR-1988 values, ANSI/TPI 1 method)`));
    blocks.push(
      table(
        'plates',
        'Plate size and governing check of each joint',
        [L('Point'), L('Plate'), R('Axis angle'), R('HR'), L('Governing load'), L('Governs'), R('Use'), L('Result')],
        joints.map((p) => [String(p.point ?? p.node), `${plateName} ${nd(p.size.width, 1)} x ${nd(p.size.length, 1)} in${p.auto ? ' (auto)' : ' (set)'}`, `${nd(p.angle, 0)}°`, nd(p.HR, 2), p.combo, p.isHeel && p.mode === 'tooth holding' ? 'teeth in wood (heel reduced)' : p.mode, pct(p.ratio), okText(p.ok)]),
        failStatus(joints.map((p) => p.ok)),
        'Plates are sized automatically: the smallest standard plate (by area) that holds. A pair of plates, one on each face. Cq = quality control factor; HR = heel reduction factor; CD applies to the tooth holding only.',
      ),
    );
    const pieceRows: string[][] = [];
    const pieceStatus: RowStatus[] = [];
    for (const p of joints) {
      for (const pc of p.pieces) {
        pieceRows.push([String(p.point ?? p.node), pc.members.join(' + '), n0(pc.force), nd(pc.area, 1), nd(pc.requiredArea, 1), pct(pc.tooth), pct(pc.tension), pct(pc.shear), pct(pc.ratio), pc.mode]);
        pieceStatus.push(pc.ratio > 1 + 1e-9 ? 'fail' : undefined);
      }
    }
    blocks.push(
      table(
        'platepieces',
        'Plate checks piece by piece (under each joint\'s governing load)',
        [L('Point'), L('Members of the piece'), R('Force (lb)'), R('Contact area (in2)'), R('Area needed (in2)'), R('Tooth'), R('Tension'), R('Shear'), R('Use'), L('Governs')],
        pieceRows,
        pieceStatus,
        'Tooth holding: P / (VLR\' x area) with VLR\' = 2 VLR CD CM Cq HR; steel tension and shear from ESR-1988 Table 2. Each use is demand / capacity; the joint\'s use is the worst of its pieces.',
      ),
    );
    const notes = new Set(joints.flatMap((p) => p.notes));
    if (notes.size > 0) blocks.push(para([...notes].join(' '), 'note'));
  }
  if (checks.bolted) {
    const rows = [...checks.boltedRows].sort((a, b) => (a.point ?? 0) - (b.point ?? 0));
    blocks.push(heading('Joints: bolted steel side plates (NDS 2024 chapter 12, ASTM A307 bolts in double shear)'));
    blocks.push(
      table(
        'bolted',
        `Bolted joints: ${checks.bolted.spec.perPiece} x ${bolt16(checks.bolted.spec.diameter)} in bolts per member, ${bolt16(checks.bolted.spec.plateThickness)} in steel plates`,
        [L('Point'), L('Bolts'), L('Governing load'), L('Governs'), R('Use'), L('Result')],
        rows.map((j) => [String(j.point ?? j.node), `${j.bolts} x ${bolt16(j.diameter)} in`, j.combo, `${j.mode} (${j.members.join(' + ')})`, pct(j.ratio), okText(j.ok)]),
        failStatus(rows.map((j) => j.ok)),
      ),
    );
    const pr: string[][] = [];
    const ps: RowStatus[] = [];
    for (const j of [...checks.bolted.envelope].sort((a, b) => (truss.nodes.find((n) => n.id === a.node)?.point ?? 0) - (truss.nodes.find((n) => n.id === b.node)?.point ?? 0))) {
      for (const pc of j.pieces) {
        pr.push([String(truss.nodes.find((n) => n.id === j.node)?.point ?? j.node), pc.members.map((id) => memberName(truss, id)).join(' + '), n0(pc.force), `${nd(pc.angleToGrain, 0)}°`, String(pc.bolts), n0(pc.boltShearStress), n0(pc.capacity), pct(pc.ratio), pc.mode === 'steel' ? 'bolt steel shear' : `wood, mode ${pc.mode}`, pc.warnings.join('; ')]);
        ps.push(pc.ratio > 1 + 1e-9 ? 'fail' : undefined);
      }
    }
    blocks.push(
      table('boltpieces', 'Bolted joints piece by piece (under each joint\'s governing load)', [L('Point'), L('Members'), R('Force (lb)'), R('Angle to grain'), R('Bolts'), R('Bolt shear (psi)'), R('Capacity (lb)'), R('Use'), L('Governs'), L('Warnings')], pr, ps, 'Capacity = n x Z\' with CD, group action Cg and the angle-to-grain factor applied (NDS 12.3). Bolt shear stress = force / (bolts x 2 shear planes x bolt area).'),
    );
  }

  if (checks.steelJoints) blocks.push(...steelJointBlocks(checks.steelJoints));

  // Bearing.
  const bsup = checks.bearingSupport;
  blocks.push(heading(isSteelTruss ? 'Bearing at the supports (steel chord walls, AISC 360-22 J10; wood under the tube, NDS 3.10)' : 'Bearing at the supports (NDS 3.10)'));
  const bearingRows: string[][] = [];
  const bearingStatus: ('fail' | undefined)[] = [];
  for (const b of checks.bearing) {
    b.limits.forEach((l, i) => {
      const amount = (v: number): string => (Number.isFinite(v) ? `${n0(v)} ${l.unit}` : '-');
      bearingRows.push([i === 0 ? String(b.point ?? b.node) : '', i === 0 ? b.members.join(', ') : '', i === 0 ? b.combo : '', i === 0 ? n0(b.reaction) : '', `${l.name}: ${l.material}`, l.ref, l.detail, amount(l.demand), amount(l.allowable), pct(l.ratio), i === 0 && b.uplift > 0 ? n0(b.uplift) : '-', okText(l.ok)]);
      bearingStatus.push(l.ok ? undefined : 'fail');
    });
  }
  blocks.push(
    table(
      'bearing',
      `Bearing length ${nd(checks.options.bearingWidth, 2)} in, on ${describeBearingSupport(bsup)}`,
      [L('Point'), L('Members'), L('Governing load'), R('Reaction (lb)'), L('Limit state'), L('Source'), L('Basis'), R('Demand'), R('Allowed'), R('Use'), R('Uplift (lb)'), L('Result')],
      bearingRows,
      bearingStatus,
      isSteelTruss
        ? 'Steel chord: the reaction goes up the two side walls of the tube; web local yielding (J10.2, Omega 1.50), local crippling (J10.3, Omega 2.00) and compression buckling (J10.5, Omega 1.67) in the HSS form (design wall thickness, end equations where the chord ends on the support). Wood under the tube: R / (B lb) against Fc-perp\' = Fc-perp Cb (NDS 3.10; CD, CM and Ct do not apply). On a steel beam there is no crushing of steel on steel; the beam web under the truss is checked with the wall (J10). A support that lifts needs a truss tie (see Connectors); uplift is not a bearing check.'
        : 'fc-perp = R / (b lb) against Fc-perp\' = Fc-perp Cb (CD, CM and Ct do not apply). Cb = (lb + 0.375) / lb for lb under 6 in, only where the chord runs on through the support. The wall plate or beam under the truss is checked with the wall (Walls and beams). A support that lifts needs a truss tie (see Connectors); uplift is not a bearing check.',
    ),
  );

  // Deflection.
  blocks.push(heading('Deflection'));
  const dItems = checks.deflection.items;
  const governing = new Set([checks.deflection.live, checks.deflection.total]);
  blocks.push(
    table(
      'deflection',
      `Deflection limits: live L/${checks.deflection.liveLimit}, total L/${checks.deflection.totalLimit}`,
      [L('Kind'), L('Load'), L('Where'), R('L (in)'), R('Deflection (in)'), R('Ratio'), R('Limit'), R('Use'), L('Result'), L('Governing')],
      dItems.map((d) => [d.kind === 'live' ? 'Live' : 'Total', d.load, d.where === 'overhang' ? 'overhang (L = 2 x tail)' : 'span', nd(d.L, 1), nd(d.delta, 3), Number.isFinite(d.ratio) ? `L/${n0(d.ratio)}` : 'L/inf', `L/${d.limit}`, pct(d.utilization), okText(d.ok), governing.has(d) ? 'yes' : '']),
      failStatus(dItems.map((d) => d.ok)),
      'Vertical deflection from the straight line between the displaced supports; live load = snow, roof live and other live loads acting alone; total = every combination.',
    ),
  );

  // Calculation sheets.
  const cards = checks.members.envelope.map((c) => ({ title: c.name, lines: calcs[c.member]?.lines ?? [], ok: c.ok })).filter((c) => c.lines.length > 0);
  const calcSection: ReportSection = {
    id: 'calcs',
    title: 'Member calculations',
    blocks: [
      para(isSteelTruss ? 'The governing check of every member with the numbers worked out: section properties, effective lengths, the allowable strengths (AISC 360-22 chapters D, E, F, G) and the interaction equations of chapter H at the governing station.' : 'The governing check of every member with the numbers worked out: adjusted design values, buckling, stresses at the governing station and the interaction equations (ANSI/TPI 1-2014 Chapter 7 with the NDS 2024 values). Equation numbers are those of TPI 1.', 'note'),
      { kind: 'calcs', cards },
    ],
  };
  return { checks: { id: 'checks', title: 'Design checks', blocks }, calcs: calcSection };
}

/* ------------------------------------------------------------------ */
/* Walls & beams                                                       */
/* ------------------------------------------------------------------ */

function wallsSection(d: WallDesign): ReportSection {
  const blocks: ReportBlock[] = [];
  blocks.push(para(`${d.ok ? 'OK' : 'FAILS'}: ${d.summary}`, d.ok ? 'ok' : 'fail'));
  const input = d.stud?.input;
  const pb = d.postBeam?.input;
  const items: { label: string; value: string }[] = [
    { label: 'Wall type', value: d.option === 'stud' ? 'Standard stud wall' : 'Post and beam' },
    { label: 'Building (wall) length', value: `${trimNumber(d.wallLength / 12, 1)} ft` },
    { label: 'Wall designed', value: d.selected?.name ?? 'none' },
  ];
  if (input) {
    items.push({ label: 'Lumber', value: lumberLabel(input.lumber) }, { label: 'Studs', value: `${input.size} at ${trimNumber(input.spacing, 1)} in o.c.` }, { label: 'Wall height', value: ftIn(input.height) }, { label: 'Wall weight', value: `${input.wallWeightPsf} psf` });
  }
  if (pb) {
    items.push(
      { label: 'Beam connection', value: wallsLib.connectionName(pb.connection) },
      { label: 'Beam material', value: pb.material === 'any' ? 'any (smallest of each)' : pb.material },
      { label: 'Post spacing, post height', value: `${ftIn(pb.postSpacing)}, ${ftIn(pb.postHeight)}` },
      { label: 'Gable end wall posts', value: wallsLib.gableEndText(pb) },
      { label: 'Gable end beam', value: wallsLib.gableEndBeamText(pb) },
      { label: 'Post size', value: d.postBeam!.postSize === 'auto' ? 'Auto (the smallest that passes)' : `${d.postBeam!.postSize} (fixed by the user)` },
      { label: 'Beam plies lumber', value: lumberLabel(pb.lumber) },
      { label: 'Bolts', value: `${wallInches(pb.boltDiameter)} in A307` },
      { label: 'Deflection limits', value: `live L/${pb.liveLimit}, total L/${pb.totalLimit}` },
    );
  }
  const sb = d.steelPostBeam?.input;
  if (sb) {
    items.push(
      { label: 'Post and beam construction', value: 'Steel (AISC 360-22 ASD)' },
      { label: 'Beam shapes tried', value: sb.steel.beamShape === 'any' ? 'rectangular HSS and W-shapes' : sb.steel.beamShape === 'hss' ? 'rectangular HSS' : 'W-shapes' },
      { label: 'HSS grade', value: getSteelGrade(sb.steel.grade).label },
      { label: 'Post size and wall', value: wallsLib.steelPostFixed(d.steelPostBeam!.postChoice) ? `${wallsLib.steelPostChoiceText(d.steelPostBeam!.postChoice)} (fixed by the user)` : 'Auto (the lightest that passes)' },
      { label: 'Post spacing, post height', value: `${ftIn(sb.postSpacing)}, ${ftIn(sb.postHeight)}` },
      { label: 'Gable end wall posts', value: wallsLib.gableEndText(sb) },
      { label: 'Gable end beam', value: wallsLib.gableEndBeamText(sb) },
      { label: 'Deflection limits', value: `live L/${sb.liveLimit}, total L/${sb.totalLimit}` },
      { label: 'Post base plate and anchor rods', value: baseChoiceText(sb.steel) },
    );
  }
  blocks.push({ kind: 'keyvalue', title: 'Wall inputs', items, columns: 3 });

  blocks.push(
    table(
      'wallloads',
      'Load on the wall from the truss reactions',
      [L('Wall'), R('Dead (plf)'), R('Snow (plf)'), R('Total (plf)'), L('Governs'), R('CD'), R('Per truss (lb)'), R('Whole wall (lb)'), R('Horizontal thrust (lb)')],
      d.walls.map((w) => [w.name, n0(w.deadPlf), n0(w.snowPlf), n0(w.max.plf), w.governing.combo, String(w.governing.CD), n0(w.max.reaction), n0((w.max.plf * d.wallLength) / 12), n0(w.thrust)]),
    ),
  );
  const notes = wallLoadNotes(d);
  if (notes.line) blocks.push(para(notes.line, 'note'));
  if (notes.thrust) blocks.push(para(notes.thrust, 'fail'));

  const itemRows = (list: { label: string; combo?: string; ratio: number; detail: string }[]): { rows: string[][]; status: RowStatus[] } => ({
    rows: list.map((i) => [i.label, i.combo ?? '', pct(i.ratio), okText(itemOk(i)), i.detail]),
    status: failStatus(list.map(itemOk)),
  });
  const cols = [L('Check'), L('Governing load'), R('Use'), L('Result'), L('Numbers')];

  if (d.stud) {
    const st = d.stud;
    blocks.push(heading(`${st.chosen.size} studs at ${trimNumber(st.chosen.spacing, 1)} in o.c.`));
    const t = itemRows(st.chosen.items);
    blocks.push(table('studchecks', 'Stud wall checks (NDS 2024)', cols, t.rows, t.status));
    blocks.push(para(st.maxSpacing !== null ? `Largest stud spacing that passes for ${st.input.size}: ${trimNumber(st.maxSpacing, 1)} in o.c. (passes at ${st.passingSpacings.map((x) => trimNumber(x, 1)).join(', ')} in).` : `${st.input.size} studs do not pass at any listed spacing.`));
    blocks.push(para(`Top plate: ${st.chosen.placement.text}`));
    blocks.push(para(`IRC prescriptive: ${st.irc.text}`));
    blocks.push(para(st.irc.rule, 'note'));
    blocks.push(
      table(
        'studalts',
        'Alternatives',
        [L('Size'), R('Spacing (in)'), R('Stud load (lb)'), L('Governs'), R('Use'), L('Result')],
        st.options.map((o) => [o.size, trimNumber(o.spacing, 1), n0(o.studLoad), o.governing.label, pct(o.ratio), okText(o.ok)]),
        failStatus(st.options.map((o) => o.ok)),
      ),
    );
  } else if (d.steelPostBeam) {
    const p = d.steelPostBeam;
    const rec = p.recommended;
    const focus = rec?.assembly ?? p.posts.reduce<(typeof p.posts)[number] | undefined>((a, x) => (!a || x.ratio < a.ratio ? x : a), undefined);
    blocks.push(heading(rec ? 'Lightest steel beam and post that pass' : 'Closest to passing'));
    if (focus) {
      blocks.push({ kind: 'list', items: wallsLib.steelAssemblyFactLines(focus, d) });
      const t = itemRows(focus.items);
      blocks.push(table('steelpbchecks', 'Steel post and beam checks (AISC 360-22 ASD)', cols, t.rows, t.status));
    }
    const kinds: string[] = [];
    for (const k of ['hss', 'w'] as const) {
      if (p.input.steel.beamShape !== 'any' && p.input.steel.beamShape !== k) continue;
      const b = p.bestByKind[k];
      kinds.push(`${k === 'hss' ? 'Rectangular HSS' : 'W-shape'}: ${b ? `${b.beam.label}, ${nd(b.beam.weightPlf, 1)} plf, on ${b.assembly.post.label} posts (${pct(b.assembly.ratio)})` : 'nothing in the list passes'}`);
    }
    blocks.push(heading('Lightest by shape'));
    blocks.push({ kind: 'list', items: kinds });
    const find = (a: (typeof p.posts)[number], id: string): number => a.items.find((i) => i.id === id)?.ratio ?? 0;
    const conn = (a: (typeof p.posts)[number]): number => Math.max(0, ...a.items.filter((i) => !['bending', 'shear', 'deflection-live', 'deflection-total'].includes(i.id)).map((i) => i.ratio));
    const shown = p.rows.filter((r, i) => r.ok || r === rec || i < 40);
    blocks.push(
      table(
        'steelbeamalts',
        'Steel beams tried (lightest first; every passing beam and the 40 lightest)',
        [L('Beam'), R('Weight (plf)'), L('Post'), R('Bending'), R('Shear'), R('Deflection live / total'), R('Bearing and post'), L('Governs'), R('Use'), L('Result')],
        shown.map((r) => [r.beam.label, nd(r.beam.weightPlf, 1), r.assembly.post.label, pct(find(r.assembly, 'bending')), pct(find(r.assembly, 'shear')), `${pct(find(r.assembly, 'deflection-live'))} / ${pct(find(r.assembly, 'deflection-total'))}`, pct(conn(r.assembly)), r.assembly.governing.label, pct(r.assembly.ratio), okText(r.ok)]),
        failStatus(shown.map((r) => r.ok)),
        `${p.rows.length} beams were tried.`,
      ),
    );
    blocks.push(
      table(
        'steelpostalts',
        'Posts under that beam',
        [L('Post'), R('Weight (plf)'), R('Load (lb)'), R('Column'), L('Governs'), R('Use'), L('Result')],
        p.posts.map((a) => [a.post.label, nd(a.post.weightPlf, 1), n0(a.postLoad), pct(find(a, 'post-column')), a.governing.label, pct(a.ratio), okText(a.ok)]),
        failStatus(p.posts.map((a) => a.ok)),
      ),
    );
  } else if (d.postBeam) {
    const p = d.postBeam;
    const style = p.input.connection === 'top' ? 'top' : 'sandwich';
    const rec = p.recommended;
    const focus = rec?.assembly ?? p.posts.reduce<(typeof p.posts)[number] | undefined>((a, x) => (!a || x.ratio < a.ratio ? x : a), undefined);
    blocks.push(heading(rec ? 'Smallest beam and post that pass' : 'Closest to passing'));
    if (focus) {
      blocks.push({ kind: 'list', items: assemblyFactLines(focus, d) });
      const t = itemRows(focus.items);
      blocks.push(table('pbchecks', 'Post and beam checks (NDS 2024)', cols, t.rows, t.status));
    }
    const mats: string[] = [];
    const names = { dimension: 'Dimensional lumber', lvl: 'LVL', glulam: 'Glulam' } as const;
    for (const m of ['dimension', 'lvl', 'glulam'] as const) {
      if (p.input.material !== 'any' && p.input.material !== m) continue;
      if (m === 'glulam' && style === 'sandwich') continue;
      const b = p.bestByMaterial[m];
      mats.push(`${names[m]}: ${b ? `${beamName(b.beam, style)} on ${b.assembly.post.nominal} posts (${pct(b.assembly.ratio)})` : 'nothing in the list passes'}`);
    }
    blocks.push(heading('Smallest by material'));
    blocks.push({ kind: 'list', items: mats });
    const find = (a: (typeof p.posts)[number], id: string): number => a.items.find((i) => i.id === id)?.ratio ?? 0;
    const conn = (a: (typeof p.posts)[number]): number => Math.max(0, ...a.items.filter((i) => !['bending', 'shear', 'deflection-live', 'deflection-total', 'post-column'].includes(i.id)).map((i) => i.ratio));
    blocks.push(
      table(
        'beamalts',
        'All beams tried (each on the smallest post that passes with it)',
        [L('Beam'), L('Material'), L('Post'), R('Bending'), R('Shear'), R('Deflection live / total'), R('Connection'), L('Governs'), R('Use'), L('Result')],
        p.rows.map((r) => [beamName(r.beam, style), names[r.beam.material], r.assembly.post.nominal, pct(find(r.assembly, 'bending')), pct(find(r.assembly, 'shear')), `${pct(find(r.assembly, 'deflection-live'))} / ${pct(find(r.assembly, 'deflection-total'))}`, pct(conn(r.assembly)), r.assembly.governing.label, pct(r.assembly.ratio), okText(r.ok)]),
        failStatus(p.rows.map((r) => r.ok)),
      ),
    );
    blocks.push(
      table(
        'postalts',
        'Posts under that beam',
        [L('Post'), R('Load (lb)'), R('Column'), R('Connection'), L('Governs'), R('Use'), L('Result')],
        p.posts.map((a) => [`${a.post.nominal} (${a.post.table})`, n0(a.postLoad), pct(find(a, 'post-column')), pct(conn(a)), a.governing.label, pct(a.ratio), okText(a.ok)]),
        failStatus(p.posts.map((a) => a.ok)),
      ),
    );
  }
  const notesList = [...(d.stud?.notes ?? d.steelPostBeam?.notes ?? d.postBeam?.notes ?? [])];
  notesList.push(
    'Load durations: each combination uses its own CD on the allowable stresses; the combination that gives the highest use is the one reported. CD does not apply to bearing (Fc,perp).',
    'Dry service, normal temperature, no incising. Design values are from the 2024 NDS Supplement and manufacturer data; some inputs are illustrative and are marked in the data files.',
  );
  blocks.push(heading('Assumptions and simplifications'));
  blocks.push({ kind: 'list', items: notesList });
  return { id: 'walls', title: 'Walls & Beams', blocks };
}

/* ------------------------------------------------------------------ */
/* Failure sequence, references                                        */
/* ------------------------------------------------------------------ */

function failureSection(report: { run: AnalysisRun; truss: TrussModel; progressive: Report['data']['progressive'] }): ReportSection {
  const { truss, progressive } = report;
  const seq = progressive.envelope;
  const blocks: ReportBlock[] = [];
  blocks.push(para('Progressive failure analysis: as the load grows to its full value, what lets go first, and what the load does next. A single check says "overstressed"; this follows the chain of failures until the truss stands (damaged) or collapses. Joints can fail only for bolted connections and welded steel connections (a branch weld or chord face check); with truss plates only members can fail.', 'note'));
  if (seq.events.length === 0) {
    blocks.push(para('No failure occurs up to the full load of any combination: nothing in the truss reaches its limit.', 'ok'));
  } else {
    blocks.push(para(`Failure sequence under ${seq.combo} (the combination whose first failure comes earliest):`));
    blocks.push(
      table(
        'failures',
        undefined,
        [R('#'), R('Load factor'), L('Kind'), L('Event'), L('Cause')],
        seq.events.map((e: ProgressiveEvent, i) => [String(i + 1), pct(e.atLoadFactor), e.kind === 'joint' ? 'joint' : 'member', describeEvent(e, truss), e.cause]),
        seq.events.map(() => 'fail' as RowStatus),
      ),
    );
    blocks.push(para(describeOutcome(seq), seq.status === 'collapse' ? 'fail' : 'normal'));
  }
  const rows = Object.entries(progressive.byCombo).map(([id, a]) => [run_label(report.run, id), String(a.events.length), a.events[0] ? pct(a.events[0].atLoadFactor) : '-', a.events.length === 0 ? 'no failure' : a.status === 'collapse' ? 'collapse' : 'stands, damaged']);
  blocks.push(table('failcombos', 'Every combination', [L('Combination'), R('Failures'), R('First failure at load'), L('Outcome')], rows));
  return { id: 'failure', title: 'Progressive failure', blocks };
}

function run_label(run: AnalysisRun, id: string): string {
  return run.combos.find((c) => c.combo.id === id)?.combo.label ?? id;
}

export const CODE_REFERENCES: { code: string; used: string }[] = [
  { code: 'NDS 2024: National Design Specification for Wood Construction (AWC)', used: 'Reference design values (Supplement Tables 4A, 4B, 4C, 4D), load duration CD (2.3.2), size factor CF, repetitive member Cr, bearing perpendicular to grain and Cb (3.10), column stability CP (3.7), bolt yield limit equations and group action (chapters 11 and 12), beam stability, bearing and shear (chapters 3 and 5).' },
  { code: 'ANSI/TPI 1-2014: National Design Standard for Metal Plate Connected Wood Truss Construction', used: 'Chapter 6 (design values, Km, CT, Cr), Chapter 7 (member design: effective lengths E7.2-1, tension + bending E7.3-5/6, compression + bending E7.3-7, shear E7.3-8, L\'/d <= 50), Chapter 8 (plate design, heel reduction).' },
  { code: 'ASCE/SEI 7-22: Minimum Design Loads and Associated Criteria for Buildings and Other Structures', used: 'ASD basic load combinations (2.4.1): D; D + L; D + (Lr or S); D + 0.75L + 0.75(Lr or S); balanced and unbalanced snow cases (chapter 7).' },
  { code: 'ICC-ES ESR-1988 (MiTek MT20 truss plates)', used: 'Plate lateral resistance, steel tension and shear values.' },
  { code: 'IRC R602.3.3 and Table R602.3(5) (International Residential Code)', used: 'Top plate placement and prescriptive stud sizes shown next to the stud wall calculation.' },
];

const STEEL_REFERENCES: { code: string; used: string }[] = [
  { code: 'ANSI/AISC 360-22: Specification for Structural Steel Buildings', used: 'ASD (Omega) member design of HSS: tension D2, compression E3 and E7 (slender walls), flexure F7, shear G4, combined forces H1-1; hollow section connections Chapter K (K3, Table K3.2A for gapped K and N, T and Y connections); design wall thickness B4.2; concentrated force on the tube walls at a support J10.2, J10.3, J10.5 (HSS form, Wei and Packer, AISC Engineering Journal 2021 Table 1).' },
  { code: 'AISC Design Guide 24: Hollow Structural Section Connections, and CIDECT Design Guide 3 (rectangular hollow sections under predominantly static loading)', used: 'Chord face reinforcing plate (doubler): equivalent chord wall for the chord face limit states, plate length rules, plate weld. See Method and limits for how the plate is credited (conservatively).' },
  { code: 'ASTM A500, A1085, A513 and A36, A572 (material specifications)', used: 'Fy and Fu of the tube and plate grades. A513 mechanical tubing has no specified minimum: its values are typical supplier values.' },
];

function referencesSection(steel = false, steelWalls = false): ReportSection {
  return {
    id: 'references',
    title: 'Method, limits and code references',
    blocks: [
      table('codes', 'Codes and standards used', [L('Reference'), L('Used for')], [...(steel ? CODE_REFERENCES.filter((c) => !/NDS|ESR/.test(c.code)) : CODE_REFERENCES), ...(steel || steelWalls ? STEEL_REFERENCES : [])].map((c) => [c.code, c.used])),
      heading('Method'),
      {
        kind: 'list',
        items: [
          'Geometry and members come from the chosen template; panel points are numbered from 1 at the left end, clockwise around the outside, and members are named after their end points (C chords, W webs).',
          steel
            ? 'Analysis: linear-elastic plane frame, 2D direct stiffness. Chords are continuous and subdivided; webs are pinned (axial only), although welded tube joints are rigid in reality (secondary bending is not computed). The weight of the steel is added to the dead load automatically.'
            : 'Analysis: linear-elastic plane frame, 2D direct stiffness. Chords are continuous and subdivided; webs are pinned (axial only). Self-weight is part of the dead load input, not computed.',
          'Member design: ASD, one combination at a time, at every station along each member. Out-of-plane buckling of chords is taken as braced by sheathing (top) and ceiling (bottom).',
          steel
            ? 'Welded steel joints: per joint, the worst combination governs; every Chapter K limit state is computed with the doubler plate where there is one. Joints outside the limits of applicability of Table K3.2A are reported as not verified, never given a number. Steel strengths are checked for the member alone; the tube walls are checked for the reaction at the supports (AISC 360-22 J10), and the wall plate or wood beam under the tube is the one chosen in the wall design (an SPF No. 2 plate is assumed when none is).'
            : 'Plates and bolts: per joint, per piece, the worst combination governs. Plate sizes are chosen automatically.',
        ],
      },
      heading('Not modelled or not applied'),
      {
        kind: 'list',
        items: [
          'Torsional wind load cases, the seismic design of the roof diaphragm chords and collectors, permanent bracing and web bracing, and wind and seismic on steel trusses beyond the vertical cases.',
          'The 30% heel panel point increase (TPI 1 7.3.3.6), out-of-plane bending, tapered heel shear, wet service, elevated temperature, fire treatment, creep and long-term deflection.',
          'Plate placement details of a real truss design drawing (dimensioned plate positions, plate orientation, tooth patterns); plate checks use a rectangle centred on each joint and a Hankinson interpolation between the table values.',
          'Handling, installation and erection stresses; the wall below beyond the checks in the Walls & Beams, Lateral system, Connectors and Foundation sections.',
          'Support settlement, dynamic loads, snow drift and sliding snow, rain on snow, and ponding.',
        ],
      },
    ],
  };
}

/* ------------------------------------------------------------------ */
/* The report                                                          */
/* ------------------------------------------------------------------ */

const SKETCH_SETTINGS: VizSettings = {
  mode: 'tensionCompression',
  view: 'envelope',
  exaggeration: 'auto',
  showDeflected: false,
  showUndeformedGhost: false,
  showLoads: true,
  showReactions: true,
  showForceLabels: true,
  showPanelPoints: true,
  loadFactor: 1,
  selected: null,
};

/** Build the full report of one design. Never throws: a design that cannot be analysed returns `{ ok: false }`. */
/** The post base choices as words: what the user fixed and the installation. */
function baseChoiceText(steel: wallsLib.SteelWallInput): string {
  const c = wallsLib.steelBaseChoice(steel);
  const fr = (v: number): string => (v === 0.375 ? '3/8' : v === 0.625 ? '5/8' : v === 0.875 ? '7/8' : v === 0.5 ? '1/2' : v === 0.75 ? '3/4' : String(v));
  const parts = [c.plateSize ? `plate ${c.plateSize} x ${c.plateSize} in (fixed by the user)` : 'plate size Auto', c.plateThickness ? `thickness ${fr(c.plateThickness)} in (fixed by the user)` : 'thickness Auto', c.rodDiameter ? `rods ${fr(c.rodDiameter)} in (fixed by the user)` : 'rod diameter Auto'];
  return `${parts.join(', ')}; anchors ${c.anchorInstall === 'snug' ? 'snug tight, not torqued' : 'torqued'}`;
}

export function buildReport(input: ReportInput): ReportResult {
  try {
    return buildReportOrThrow(input);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

function buildReportOrThrow(input: ReportInput): ReportResult {
  const template = getTemplate(input.templateId);
  if (!template) return { ok: false, error: `Unknown template '${input.templateId}'` };
  // The explicit parameter set the Template tab shows (never "0 = automatic").
  const set = Object.fromEntries(Object.entries(input.params).filter(([, v]) => v !== undefined)) as TemplateParams;
  const params = template.normalize({ ...defaultParams(template.paramSchema), ...set });
  const out = runPipeline({ ...input, params });
  if (!out.ok) return { ok: false, error: out.error };
  const { truss, run, progressive } = out;
  const joints = out.joints ?? null;
  const checks = runChecks(run, truss, {
    liveLimit: input.checks?.liveLimit ?? DEFAULT_LIVE_LIMIT,
    totalLimit: input.checks?.totalLimit ?? DEFAULT_TOTAL_LIMIT,
    ...(input.checks?.bearingWidth !== undefined ? { bearingWidth: input.checks.bearingWidth } : {}),
    support: bearingSupportOf(run, truss, input.walls ?? defaultWallInput()),
    ...(joints ? { bolted: joints } : {}),
    ...(out.steelJoints ? { steelJoints: out.steelJoints } : {}),
  });
  // The wall design carries the wind bending of the studs and posts; the building design (lateral system, connectors, foundation) follows from it.
  const buildingInput: BuildingDesignInput = { templateId: input.templateId, params, loads: input.loads, ...(input.walls ? { walls: input.walls } : {}), ...(input.lateral ? { lateral: input.lateral } : {}), ...(input.foundation ? { foundation: input.foundation } : {}), ...(input.solar ? { solar: input.solar } : {}) };
  const windPsf = windPressureOf(truss, buildingInput);
  const walls = designWall(run, truss, input.walls ?? defaultWallInput(), windPsf ? { windPressurePsf: windPsf } : {});
  let building: BuildingDesign | null;
  try {
    building = designBuilding(truss, run, walls, buildingInput);
  } catch {
    building = null;
  }
  // The wall tables, headline and checks describe the post and beam that are built (the knee-braced frames may need a larger post or a heavier beam than gravity does).
  const shownWalls = building?.assembly?.upsized ? wallsLib.withBuiltAssembly(walls, input.walls ?? defaultWallInput(), building.assembly.spec, windPsf) : walls;
  const calcs = memberCalcs(run, truss, checks.members);

  const when = input.generatedAt ?? new Date();
  const meta = {
    title: `${template.name} truss design report`,
    templateId: template.id,
    templateName: template.name,
    date: isoDate(when),
    generatedAt: when.toISOString(),
    appName: APP_NAME,
    appVersion: input.appVersion ?? 'dev',
    appCommit: input.appCommit ?? 'unknown',
    disclaimer: DISCLAIMER,
  };

  // Drawings.
  const frame = buildVizFrame(run, truss, SKETCH_SETTINGS, joints ?? undefined, progressive, out.steelJoints ?? undefined);
  const sketchCommands = renderFrame(frame, DEFAULT_SKETCH_STYLE);
  const depthOf = (id: string): number => run.ctx.members[id]?.d ?? 3.5;
  const stockFt = Number(params.steelStockFt) === 24 ? 24 : 20;
  const kerf = typeof params.steelKerf === 'number' && Number.isFinite(params.steelKerf) ? Math.max(0, params.steelKerf) : 0.125;
  const rawPieces = buildCutPieces({ truss, depthOf, groups: groupMembers(truss) }).map((p): CutPiece => {
    const sec = run.ctx.members[p.memberIds[0]!]?.steel?.sec;
    return sec ? { ...p, steel: { weightPlf: sec.weightPlf, weightLb: (sec.weightPlf * p.longPoint) / 12 } } : p;
  });
  const spliceSpec: SpliceSpec = {
    enabled: params.steelSplice !== false,
    thickness: typeof params.steelSpliceThickness === 'string' && params.steelSpliceThickness !== 'auto' ? Number(params.steelSpliceThickness) : null,
    grade: typeof params.steelSpliceGrade === 'string' ? params.steelSpliceGrade : DEFAULT_SPLICE_SPEC.grade,
  };
  const splicePlans = planSplices(rawPieces, run, truss, stockFt * 12, kerf, spliceSpec);
  const { pieces: steelPieces, steel } = nestSteel(rawPieces, stockFt, kerf, out.steelJoints ?? null, splicePlans);
  const woodSpec: WoodSpliceSpec = {
    enabled: params.woodSplice !== false,
    maxStockFt: WOOD_SPLICE_STOCK_FT.find((f) => f === Number(params.woodSpliceStockFt)) ?? DEFAULT_WOOD_SPLICE_SPEC.maxStockFt,
    type: params.woodSpliceType === 'scab' ? 'scab' : DEFAULT_WOOD_SPLICE_SPEC.type,
  };
  const { pieces: cutList, splices: woodSplices } = buildWoodSplices(steelPieces, steel ? [] : planWoodSplices(steelPieces, run, truss, woodSpec), run);
  const eng = engineeringDrawing(truss, depthOf, cutList);
  const drawings = {
    sketch: { commands: sketchCommands, bounds: boundsOf(sketchCommands), ...(frame.legend ? { legend: frame.legend } : {}) },
    engineering: eng,
  };

  const k = keyDimensions(truss);
  const inputs = inputsSection(input, params, run, truss, checks, out.auto ?? null);
  const geometry = geometrySection(truss, run, cutList, steel, woodSplices);
  const analysis = analysisSection(run, truss);
  const { checks: checksSec, calcs: calcsSec } = checksSection(run, truss, checks, calcs);

  const summary: ReportSection = {
    id: 'summary',
    title: 'Summary',
    blocks: [
      para(`${checks.summary.ok ? 'PASS' : 'FAILS'}: ${checks.summary.headline}`, checks.summary.ok ? 'ok' : 'fail'),
      { kind: 'keyvalue', title: 'At a glance', columns: 3, items: [
        { label: 'Truss type', value: template.name },
        { label: 'Span (out to out of bearings)', value: k.span !== null ? ftIn(k.span) : 'n/a' },
        { label: 'Overall length', value: ftIn(k.overall) },
        { label: 'Top chord pitch', value: k.pitches.join(', ') || 'n/a' },
        { label: 'Rise (heel to peak)', value: ftIn(k.rise) },
        { label: 'Spacing on center', value: ftIn(truss.spacing) },
        { label: 'Members / panel points', value: `${truss.members.length} / ${truss.nodes.length}` },
        { label: 'Load combinations', value: String(run.combos.length) },
        ...(steel ? [{ label: 'Steel weight (tube + doublers)', value: `${nd(steel.totalWeightLb, 0)} lb` }] : []),
        { label: 'Highest member stress index', value: checks.summary.worstMember ? `${checks.summary.worstMember.name}: ${ratio(checks.summary.worstMember.ratio)}` : 'n/a' },
        { label: 'Walls & Beams', value: `${shownWalls.ok ? 'OK' : 'FAILS'}: ${shownWalls.summary}` },
        ...(building ? [
          ...(building.post ? [{ label: 'Post as built', value: building.post.text }] : []),
          ...(building.beam ? [{ label: 'Beam as built', value: building.beam.text }] : []),
          { label: 'Lateral system', value: building.lateralOn ? `${building.lateral.ok ? 'OK' : 'FAILS'}: ${building.lateral.summary}` : 'Wind and seismic are off (Loads tab)' },
          { label: 'Connectors', value: `${building.connectors.ok ? 'OK' : 'FAILS'}: ${building.connectors.details.rows.length} connectors chosen` },
          { label: 'Foundation', value: `${building.foundation.ok ? 'OK' : 'FAILS'}: ${building.foundation.totals.footings} footings, ${nd(building.foundation.totals.concreteCuYd, 1)} cu yd of concrete` },
        ] : []),
      ] },
      para(DISCLAIMER, 'note'),
    ],
  };
  const drawingSection: ReportSection = {
    id: 'drawings',
    title: 'Drawings',
    blocks: [
      { kind: 'drawing', id: 'engineering', title: 'Dimensioned drawing', caption: `${template.name}, ${k.span !== null ? ftIn(k.span) : ''} span. Boards are drawn as the trimmed outlines of the cut list (end cuts against the faces they butt against). Member names (C = chord, W = web) are written along each member; circled numbers are panel points; the triangles are the bearings. Dimensions are horizontal and vertical distances between working points.` },
      { kind: 'keyvalue', title: 'Key dimensions', columns: 3, items: [
        { label: 'Span, out to out of bearings', value: k.span !== null ? ftIn(k.span) : 'n/a' },
        { label: 'Overall length', value: ftIn(k.overall) },
        { label: 'Overhang left / right', value: `${ftIn(k.overhangL)} / ${ftIn(k.overhangR)}` },
        ...(k.heelEdge !== null ? [{ label: 'Heel height', value: ftIn(k.heelEdge) }] : []),
      { label: 'Heel working point height', value: ftIn(k.heel) },
        { label: 'Rise, heel to peak', value: ftIn(k.rise) },
        { label: 'Pitch', value: k.pitches.join(', ') || 'n/a' },
      ] },
      { kind: 'drawing', id: 'sketch', title: 'Sketch with forces and loads', caption: 'Member colour shows tension (blue) and compression (orange); numbers on the members are the largest axial force over all load combinations (lb). Blue arrows are the applied loads, green arrows the support reactions.' },
    ],
  };

  const sections: ReportSection[] = [
    summary,
    inputs,
    drawingSection,
    geometry,
    analysis,
    checksSec,
    calcsSec,
    wallsSection(shownWalls),
    ...buildingSections(building),
  ];
  sections.push(failureSection({ run, truss, progressive }));
  sections.push(referencesSection(steel !== null, shownWalls.steelPostBeam !== null));

  const sideDrawing = building ? foundationSideDrawing(building.foundation, { connectors: building.connectors.connectors, reactions: building.lateral.baseReactions }) : undefined;
  const report: Report = {
    meta,
    params,
    summary: { ok: checks.summary.ok, headline: checks.summary.headline },
    sections,
    drawings: { ...drawings, ...(building ? { foundation: foundationDrawing(building.foundation, building.resolved.geometry.span, building.resolved.geometry.length), ...(sideDrawing ? { foundationSide: sideDrawing } : {}) } : {}) },
    data: { truss, run, checks, joints, steelJoints: out.steelJoints ?? null, steel, woodSplices, progressive, walls: shownWalls, cutList, autoLumber: out.auto ?? null, building },
  };
  return { ok: true, report };
}

/** The lateral system, connectors and foundation sections (the lateral one only when wind or seismic is on). */
function buildingSections(b: BuildingDesign | null): ReportSection[] {
  if (!b) return [];
  const out: ReportSection[] = [];
  if (b.lateralOn) out.push({ id: 'lateral', title: 'Lateral system', blocks: lateralReportBlocks(b.lateral) });
  // The block builders start with a heading of their own: the section title replaces it.
  out.push({ id: 'connectors', title: 'Connectors to the foundation', blocks: connectorReportBlocks(b.connectors).slice(1) });
  out.push({
    id: 'foundation',
    title: 'Foundation',
    blocks: [
      ...foundationReportBlocks(b.foundation).slice(1),
      { kind: 'drawing', id: 'foundation', title: 'Foundation plan', caption: 'Footings to scale (concrete grey, a failing footing red); strip and grade beam centre lines dashed; sizes in inches. The front gable end (y = 0) is at the bottom.' },
      ...(b.foundation.footings.some((f) => f.kind === 'grade-beam' || f.kind === 'strip') ? [{ kind: 'drawing' as const, id: 'foundationSide' as const, title: 'Continuous footing: side view of the reinforcement', caption: 'Along the longest continuous footing, from the same bar layout as the 3D view: longitudinal bars (steel grey) with lap splices and their lengths, every stirrup (brown) at its place over the zones the schedule gives, dowels (green) with their hooks, posts and anchor rods (orange); a long footing is shown as its two ends with the first full post bay, break lines between. Concrete cover 3 in against the earth, 1.5 in formed.' }] : []),
    ],
  });
  return out;
}

/** File name of a report download: truss-report-fink-2026-12-04.pdf */
export function reportFileName(report: Report, ext: 'pdf' | 'json'): string {
  const slug = report.meta.templateId.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  return `truss-report-${slug}-${report.meta.date}.${ext}`;
}

/** Unbalanced plans (heavy left, heavy right) of a snow input, for the report and JSON. */
export function unbalancedPlans(l: Extract<LoadInput, { type: 'snow' }>, ctx: AnalysisContext): UnbalancedPlan[] {
  return [planUnbalanced(l, ctx, 'unbalL'), planUnbalanced(l, ctx, 'unbalR')];
}
