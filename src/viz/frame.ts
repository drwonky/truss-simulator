/**
 * buildVizFrame: AnalysisRun + view settings -> VizFrame (PLAN.md section 8.2). Pure; model
 * coordinates (inches, y up). The sketch renderer (Phase 5) turns the frame into draw commands.
 */
import { getSection } from '@/data';
import type { AnalysisRun, ComboResult, MemberResult } from '@/analysis/types';
import { combineLoads } from '@/loads';
import { DEFAULT_BOLT_SPEC, type BoltedPiece, type JointCheck, type JointChecks } from '@/design/types';
import type { ProgressiveResults } from '@/design/progressive';
import type { SteelJointCheck, SteelJointChecks } from '@/design/steel/joints';
import { isSteelSection, parseSteelSection } from '@/steel/catalog';
import type { ElementResult, MemberId, NodeId, TrussMember, TrussModel } from '@/model/types';
import { formatForce, formatLinearLoad, trimNumber, withThousands } from '@/units';
import { boltedPlate, layoutBoltRows, type BoltMember } from './bolts';
import { getVizMode, viewRows, type VizMode, type VizSample } from './modes';
import type {
  ColorBand,
  Pt,
  VizArrow,
  VizFrame,
  VizJoint,
  VizLoadBand,
  VizMember,
  VizSettings,
  VizSupport,
} from './types';

/** Max deflection is drawn as this fraction of the span under 'auto' exaggeration. */
export const AUTO_EXAGGERATION_TARGET = 0.025;
export const MIN_EXAGGERATION = 1;
export const MAX_EXAGGERATION = 500;
/** Longest force arrow / tallest load band as a fraction of the span. */
export const ARROW_SPAN_FRACTION = 0.15;
export const LOAD_BAND_SPAN_FRACTION = 0.1;

const DEFAULT_DEPTH = 3.5;
const EPS = 1e-9;

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

/** Bearing-to-bearing distance (support nodes), falling back to the x extent of the nodes. */
export function trussSpan(truss: TrussModel): number {
  const pos = new Map(truss.nodes.map((n) => [n.id, n.x]));
  const xs = truss.supports.map((s) => pos.get(s.node)).filter((x): x is number => x !== undefined);
  if (xs.length >= 2) {
    const d = Math.max(...xs) - Math.min(...xs);
    if (d > EPS) return d;
  }
  if (truss.nodes.length === 0) return 0;
  const all = truss.nodes.map((n) => n.x);
  return Math.max(...all) - Math.min(...all);
}

/** Exaggeration at which `maxDeflection` appears as ~2.5% of `span`, clamped to [1, 500]. */
export function autoExaggeration(maxDeflection: number, span: number): number {
  if (!(maxDeflection > 1e-9) || !(span > 0)) return MIN_EXAGGERATION;
  const k = (AUTO_EXAGGERATION_TARGET * span) / maxDeflection;
  return Math.min(MAX_EXAGGERATION, Math.max(MIN_EXAGGERATION, k));
}

const fmtCount = (x: number): string => withThousands(trimNumber(x, 0));

/** "1,409 C" / "1,260 T" (a force within rounding of zero is just "0"). */
/** Force magnitude for a member label, e.g. "1,409". The sense is shown with arrows (forceSense). */
export function forceLabel(axial: number): string {
  return fmtCount(Math.round(Math.abs(axial)));
}

/** Compression (squeezed) or tension (pulled); undefined when the force rounds to zero. */
export function forceSense(axial: number): 'compression' | 'tension' | undefined {
  if (Math.round(Math.abs(axial)) === 0) return undefined;
  return axial > 0 ? 'tension' : 'compression';
}

function memberDepth(run: AnalysisRun | null, m: TrussMember): number {
  const info = run?.ctx.members[m.id];
  if (info) return info.d;
  try {
    return getSection(m.section).d;
  } catch {
    return DEFAULT_DEPTH;
  }
}

/** A polyline with a parameter (distance along the member, s) per point. */
interface Track {
  s: number[];
  pts: Pt[];
}

/** Point at distance s along the track (clamped), by linear interpolation. */
function pointAt(t: Track, s: number): Pt {
  const n = t.pts.length;
  if (s <= t.s[0]!) return t.pts[0]!;
  if (s >= t.s[n - 1]!) return t.pts[n - 1]!;
  let i = 1;
  while (i < n - 1 && t.s[i]! < s) i++;
  const s0 = t.s[i - 1]!;
  const s1 = t.s[i]!;
  const f = s1 - s0 > EPS ? (s - s0) / (s1 - s0) : 0;
  const a = t.pts[i - 1]!;
  const b = t.pts[i]!;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** Sub-polyline of the track between s0 and s1. */
function sliceTrack(t: Track, s0: number, s1: number): Pt[] {
  const out: Pt[] = [pointAt(t, s0)];
  for (let i = 0; i < t.pts.length; i++) {
    const s = t.s[i]!;
    if (s > s0 + EPS && s < s1 - EPS) out.push(t.pts[i]!);
  }
  out.push(pointAt(t, s1));
  return out;
}

/* ------------------------------------------------------------------ */
/* Station sampling                                                    */
/* ------------------------------------------------------------------ */

interface MemberSamples {
  s: number[];
  /** Undeformed position of each sample point. */
  undeformed: Pt[];
  /** Global displacement (inches, un-exaggerated) of each point. */
  disp: Pt[];
  N: number[];
  M: number[];
}

/**
 * Sample a member's centreline from the solver stations of its elements, start -> end. Webs use
 * the end stations only (they stay straight); the first station of every element after the first
 * is dropped so shared points are not duplicated. Returns null when a result is missing.
 */
function sampleMember(
  run: AnalysisRun,
  byElement: Map<string, ElementResult>,
  member: MemberId,
): MemberSamples | null {
  const info = run.ctx.members[member];
  if (!info) return null;
  const nodePos = nodePositions(run);
  const out: MemberSamples = { s: [], undeformed: [], disp: [], N: [], M: [] };
  let missing = false;
  info.elements.forEach((id, idx) => {
    const er = byElement.get(id);
    const ei = run.ctx.elements[id];
    const pi = ei && nodePos.get(ei.i);
    const pj = ei && nodePos.get(ei.j);
    if (!er || !ei || !pi || !pj) {
      missing = true;
      return;
    }
    const len = Math.hypot(pj.x - pi.x, pj.y - pi.y);
    const c = (pj.x - pi.x) / len;
    const sn = (pj.y - pi.y) / len;
    const st = info.role === 'web' ? [er.stations[0], er.stations[er.stations.length - 1]] : er.stations;
    st.forEach((q, k) => {
      if (!q || (idx > 0 && k === 0)) return;
      const t = er.length > 0 ? q.x / er.length : 0;
      out.s.push(ei.sStart + q.x);
      out.undeformed.push({ x: pi.x + (pj.x - pi.x) * t, y: pi.y + (pj.y - pi.y) * t });
      out.disp.push({ x: c * q.dx - sn * q.dy, y: sn * q.dx + c * q.dy });
      out.N.push(q.N);
      out.M.push(q.M);
    });
  });
  return !missing && out.s.length >= 2 ? out : null;
}

const nodeCache = new WeakMap<AnalysisRun, Map<NodeId, Pt>>();
function nodePositions(run: AnalysisRun): Map<NodeId, Pt> {
  let m = nodeCache.get(run);
  if (!m) {
    m = new Map(run.ctx.analysis.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    nodeCache.set(run, m);
  }
  return m;
}

/* ------------------------------------------------------------------ */
/* View resolution                                                     */
/* ------------------------------------------------------------------ */

interface ResolvedView {
  /** Rows the colours come from; null = none available (neutral). */
  rows: readonly MemberResult[] | null;
  /** The combination shown (deflection, loads, reactions); null = none. */
  combo: ComboResult | null;
  /** 'envelope' or the combination id the colours come from. */
  viewId: string;
  /** Solved combinations whose stations feed along-member colours. */
  solved: ComboResult[];
  message?: string;
}

function resolveView(run: AnalysisRun | null, view: string): ResolvedView {
  if (!run) return { rows: null, viewId: view, combo: null, solved: [] };
  const ok = run.combos.filter((c) => c.outcome.ok);
  let notFound: string | undefined;
  if (view !== 'envelope') {
    const c = run.combos.find((x) => x.combo.id === view);
    if (c) {
      if (c.outcome.ok) return { rows: viewRows(run, view), viewId: view, combo: c, solved: [c] };
      return {
        rows: null,
        viewId: view,
        combo: c,
        solved: [],
        message: `Combination "${c.combo.label}" could not be solved: ${c.outcome.message}`,
      };
    }
    notFound = `Combination "${view}" not found; showing the envelope.`;
  }
  if (ok.length === 0) {
    return {
      rows: null,
      viewId: 'envelope',
      combo: null,
      solved: [],
      message: run.combos.length === 0 ? 'No load combinations to show.' : 'No load combination could be solved.',
    };
  }
  let worst = ok[0]!;
  for (const c of ok) if (c.maxDeflection > worst.maxDeflection) worst = c;
  return { rows: run.envelope, viewId: 'envelope', combo: worst, solved: ok, ...(notFound ? { message: notFound } : {}) };
}

/* ------------------------------------------------------------------ */
/* Loads                                                               */
/* ------------------------------------------------------------------ */

interface BandSeg {
  member: MemberId;
  s0: number;
  s1: number;
  /** Net downward load per unit horizontal length, lb/in. */
  w: number;
}

/** Net vertical distributed load per element, split at every load boundary, per horizontal inch. */
function distributedSegments(run: AnalysisRun, loads: ReturnType<typeof combineLoads>): BandSeg[] {
  const nodePos = nodePositions(run);
  const byElement = new Map<string, Extract<(typeof loads)[number], { kind: 'distributed' }>[]>();
  for (const l of loads) {
    if (l.kind !== 'distributed') continue;
    const list = byElement.get(l.element);
    if (list) list.push(l);
    else byElement.set(l.element, [l]);
  }
  const out: BandSeg[] = [];
  for (const [id, list] of byElement) {
    const ei = run.ctx.elements[id];
    const pi = ei && nodePos.get(ei.i);
    const pj = ei && nodePos.get(ei.j);
    if (!ei || !pi || !pj) continue;
    const len = Math.hypot(pj.x - pi.x, pj.y - pi.y);
    const cos = (pj.x - pi.x) / len;
    if (Math.abs(cos) < 1e-6) continue;
    const cuts = new Set<number>([0, len]);
    for (const l of list) {
      cuts.add(Math.min(len, Math.max(0, l.a ?? 0)));
      cuts.add(Math.min(len, Math.max(0, l.b ?? len)));
    }
    const xs = [...cuts].sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k++) {
      const a = xs[k]!;
      const b = xs[k + 1]!;
      if (b - a < EPS) continue;
      const mid = (a + b) / 2;
      let w = 0;
      for (const l of list) {
        const la = l.a ?? 0;
        const lb = l.b ?? len;
        if (mid < la || mid > lb || lb - la < EPS) continue;
        const wm = l.wStart + ((l.wEnd - l.wStart) * (mid - la)) / (lb - la);
        if (l.direction === 'projected') w += wm;
        else if (l.direction === 'global') w += wm / Math.abs(cos);
        else w -= wm * Math.sign(cos);
      }
      if (Math.abs(w) > EPS) out.push({ member: ei.member, s0: ei.sStart + a, s1: ei.sStart + b, w });
    }
  }
  return out;
}

/** Merge touching segments of equal load on the same member. */
function mergeSegments(segs: BandSeg[]): BandSeg[] {
  const sorted = [...segs].sort((p, q) => (p.member === q.member ? p.s0 - q.s0 : p.member < q.member ? -1 : 1));
  const out: BandSeg[] = [];
  for (const sg of sorted) {
    const last = out[out.length - 1];
    if (
      last &&
      last.member === sg.member &&
      Math.abs(last.s1 - sg.s0) < 1e-6 &&
      Math.abs(last.w - sg.w) <= 1e-9 * Math.max(Math.abs(last.w), Math.abs(sg.w), 1)
    ) {
      last.s1 = sg.s1;
    } else out.push({ ...sg });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Frame                                                               */
/* ------------------------------------------------------------------ */

function emptyFrame(message: string, exaggeration: number): VizFrame {
  return {
    members: [],
    joints: [],
    supports: [],
    arrows: [],
    loadBands: [],
    legend: null,
    exaggeration,
    maxDeflection: 0,
    bounds: { x0: 0, x1: 0, y0: 0, y1: 0 },
    message,
  };
}

function numericExaggeration(e: number | 'auto'): number | 'auto' {
  return e === 'auto' ? 'auto' : Number.isFinite(e) && e > 0 ? e : 1;
}

/** Two directions pointing away from a joint that run (nearly) straight through it. */
const STRAIGHT_THROUGH = -0.985;

/**
 * Group the members at a node into bolted pieces: every member end is its own piece, except two
 * chords that continue straight through the node (one piece of two members), as in the joint checks.
 */
function geometricPieces(node: NodeId, members: TrussMember[], dirOf: (m: TrussMember) => Pt): MemberId[][] {
  const at = members.filter((m) => m.start === node || m.end === node);
  const used = new Set<MemberId>();
  const pieces: MemberId[][] = [];
  const chords = at.filter((m) => m.role !== 'web');
  for (let i = 0; i < chords.length; i++) {
    const a = chords[i]!;
    if (used.has(a.id)) continue;
    for (let k = i + 1; k < chords.length; k++) {
      const b = chords[k]!;
      if (used.has(b.id) || a.role !== b.role) continue;
      const da = dirOf(a);
      const db = dirOf(b);
      if (da.x * db.x + da.y * db.y < STRAIGHT_THROUGH) {
        used.add(a.id);
        used.add(b.id);
        pieces.push([a.id, b.id]);
        break;
      }
    }
  }
  for (const m of at) if (!used.has(m.id)) pieces.push([m.id]);
  return pieces;
}

/** Worst piece of a joint check. */
/**
 * Weld beads and the doubler of a welded steel joint, in model coordinates. Each web that ends at the joint gets a fillet
 * triangle at both of its edges where they meet the chord face; the doubler is a thin plate on the chord face that the
 * webs are welded to (drawn at least 0.3 in thick so it reads), centred on the joint.
 */
function weldGeometry(members: VizMember[], model: TrussModel, node: NodeId, at: Pt, sj: SteelJointCheck | undefined): { welds: Pt[][]; doubler?: { polygon: Pt[]; thickness: number } } {
  const dirAway = (m: TrussMember, vm: VizMember): Pt | null => {
    const c = vm.centerline;
    if (c.length < 2) return null;
    const atStart = m.start === node;
    if (!atStart && m.end !== node) return null;
    const p = atStart ? c[0]! : c[c.length - 1]!;
    const q = atStart ? c[1]! : c[c.length - 2]!;
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    return l > EPS ? { x: (q.x - p.x) / l, y: (q.y - p.y) / l } : null;
  };
  const vmOf = new Map(members.map((m) => [m.member, m]));
  const here = model.members.filter((m) => m.start === node || m.end === node).map((m) => ({ m, vm: vmOf.get(m.id), d: vmOf.get(m.id) ? dirAway(m, vmOf.get(m.id)!) : null }));
  const webs = here.filter((x) => x.m.role === 'web' && x.vm && x.d);
  const chords = here.filter((x) => x.m.role !== 'web' && x.vm && x.d);
  if (webs.length === 0 || chords.length === 0) return { welds: [] };
  // The chord direction at the joint (the first chord member), and the side of the chord the webs lie on.
  const cd = chords[0]!.d!;
  const depth = chords[0]!.vm!.depth;
  const mean = webs.reduce((s, w) => ({ x: s.x + w.d!.x, y: s.y + w.d!.y }), { x: 0, y: 0 });
  let n = { x: -cd.y, y: cd.x };
  if (n.x * mean.x + n.y * mean.y < 0) n = { x: -n.x, y: -n.y };
  const welds: Pt[][] = [];
  const leg = Math.max(0.5, (sj?.weldLeg ?? 0.12) * 3);
  for (const w of webs) {
    const wd = w.d!;
    const wn = { x: -wd.y, y: wd.x };
    const half = w.vm!.depth / 2;
    for (const side of [1, -1]) {
      // Point on the web edge (offset side*half from the web axis) that lies on the chord face (n . (p - at) = depth/2 + plate).
      const e0 = { x: at.x + wn.x * half * side, y: at.y + wn.y * half * side };
      const nd = wd.x * n.x + wd.y * n.y;
      if (Math.abs(nd) < 0.05) continue;
      const t = (depth / 2 - ((e0.x - at.x) * n.x + (e0.y - at.y) * n.y)) / nd;
      const p = { x: e0.x + wd.x * t, y: e0.y + wd.y * t };
      // Along the chord face, away from the web footprint.
      const along = (p.x - at.x) * cd.x + (p.y - at.y) * cd.y;
      const away = { x: cd.x * Math.sign(along || side), y: cd.y * Math.sign(along || side) };
      welds.push([p, { x: p.x + away.x * leg, y: p.y + away.y * leg }, { x: p.x + wd.x * leg, y: p.y + wd.y * leg }]);
    }
  }
  const out: { welds: Pt[][]; doubler?: { polygon: Pt[]; thickness: number } } = { welds };
  if (sj?.doubler) {
    const th = Math.max(0.3, sj.doubler.thickness);
    const hl = sj.doubler.length / 2;
    const base = { x: at.x + n.x * (depth / 2), y: at.y + n.y * (depth / 2) };
    const top = { x: at.x + n.x * (depth / 2 + th), y: at.y + n.y * (depth / 2 + th) };
    out.doubler = {
      polygon: [
        { x: base.x - cd.x * hl, y: base.y - cd.y * hl },
        { x: base.x + cd.x * hl, y: base.y + cd.y * hl },
        { x: top.x + cd.x * hl, y: top.y + cd.y * hl },
        { x: top.x - cd.x * hl, y: top.y - cd.y * hl },
      ],
      thickness: sj.doubler.thickness,
    };
  }
  return out;
}

function worstPiece(check: JointCheck): BoltedPiece | null {
  let worst: BoltedPiece | null = null;
  for (const p of check.pieces) if (!worst || p.ratio > worst.ratio) worst = p;
  return worst;
}

export function buildVizFrame(
  run: AnalysisRun | null,
  truss: TrussModel | null,
  settings: VizSettings,
  joints?: JointChecks,
  progressive?: ProgressiveResults,
  steelJoints?: SteelJointChecks,
): VizFrame {
  const model = truss ?? run?.ctx.truss ?? null;
  const exagSetting = numericExaggeration(settings.exaggeration);
  if (!model) return emptyFrame('No truss to show.', exagSetting === 'auto' ? 1 : exagSetting);

  const mode: VizMode = getVizMode(settings.mode) ?? (getVizMode('none') as VizMode);
  const lf = Number.isFinite(settings.loadFactor) ? Math.max(0, settings.loadFactor) : 1;
  const view = resolveView(run, settings.view);
  const outcome = view.combo && view.combo.outcome.ok ? view.combo.outcome : null;

  // Exaggeration (auto is judged at full load so the load ramp grows from 0).
  const fullMax = outcome && view.combo ? view.combo.maxDeflection : 0;
  const span = trussSpan(model);
  const exaggeration = exagSetting === 'auto' ? autoExaggeration(fullMax, span) : exagSetting;
  const k = outcome && settings.showDeflected ? exaggeration * lf : 0;

  const scale = mode.scale(view.rows);
  const rowOf = new Map((view.rows ?? []).map((r) => [r.member, r]));
  const elementResults = new Map<string, ElementResult>();
  if (outcome) for (const e of outcome.elements) elementResults.set(e.element, e);

  // Per-combination element results for along-member colours in the envelope view.
  const solvedMaps = mode.alongMember
    ? view.solved.map((c) => {
        const m = new Map<string, ElementResult>();
        if (c.outcome.ok) for (const e of c.outcome.elements) m.set(e.element, e);
        return m;
      })
    : [];

  const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
  const dispById = new Map((view.combo?.nodes ?? []).map((n) => [n.node, n]));
  const nodeAt = (id: NodeId, deflected: boolean): Pt => {
    const n = nodeById.get(id);
    if (!n) return { x: 0, y: 0 };
    const d = deflected ? dispById.get(id) : undefined;
    return d && outcome ? { x: n.x + d.ux * k, y: n.y + d.uy * k } : { x: n.x, y: n.y };
  };

  const tracks = new Map<MemberId, Track>();
  const members: VizMember[] = [];
  for (const m of model.members) {
    const row = rowOf.get(m.id);
    const sample: VizSample | null = row ? { axial: row.axial * lf, fa: row.fa * lf, fb: row.fb * lf } : null;
    const memberBand: ColorBand = sample ? mode.colorFor(sample, scale) : mode.neutral;
    const info = run?.ctx.members[m.id];
    const samples = run && outcome ? sampleMember(run, elementResults, m.id) : null;
    // Along-member colours: the samples of every solved combination in view (envelope: all of them).
    const candidates: MemberSamples[] = [];
    if (samples && mode.alongMember && run) {
      for (const map of solvedMaps) {
        const sm = sampleMember(run, map, m.id);
        if (sm && sm.s.length === samples.s.length) candidates.push(sm);
      }
      if (candidates.length === 0) candidates.push(samples);
    }

    let undeformed: Pt[];
    let centerline: Pt[];
    let track: Track;
    let segmentColors: ColorBand[];
    if (samples) {
      undeformed = samples.undeformed;
      centerline = samples.undeformed.map((p, i) => ({ x: p.x + samples.disp[i]!.x * k, y: p.y + samples.disp[i]!.y * k }));
      track = { s: samples.s, pts: centerline };
      segmentColors = [];
      for (let i = 0; i + 1 < centerline.length; i++) {
        segmentColors.push(
          candidates.length > 0 && info ? segmentBand(mode, scale, lf, info.A, info.S, candidates, i) : memberBand,
        );
      }
    } else {
      const a = nodeAt(m.start, false);
      const b = nodeAt(m.end, false);
      undeformed = [a, b];
      centerline = [a, b];
      const len = info?.length ?? Math.hypot(b.x - a.x, b.y - a.y);
      track = { s: [0, len], pts: centerline };
      segmentColors = [memberBand];
    }
    tracks.set(m.id, track);

    const value = sample ? Math.abs(mode.value(sample)) : 0;
    const vm: VizMember = {
      member: m.id,
      role: m.role,
      depth: memberDepth(run, m),
      centerline,
      segmentColors,
      undeformed,
      selected: settings.selected === m.id,
      intensity: scale > 0 ? value / scale : 0,
    };
    if (settings.showForceLabels && row) {
      vm.label = forceLabel(row.axial * lf);
      const sense = forceSense(row.axial * lf);
      if (sense) vm.force = sense;
    }
    if (isSteelSection(m.section)) {
      vm.material = 'steel';
      vm.wall = parseSteelSection(m.section).t;
    }
    members.push(vm);
  }

  // Joint checks of the shown view: the envelope, or the combination that supplies the colours.
  const checkList: readonly JointCheck[] | undefined = joints
    ? view.viewId === 'envelope'
      ? joints.envelope
      : joints.byCombo[view.viewId]
    : undefined;
  const checkOf = new Map<NodeId, JointCheck>((checkList ?? []).map((c) => [c.node, c]));
  const spec = joints?.spec ?? DEFAULT_BOLT_SPEC;
  const steelList = steelJoints ? (view.viewId === 'envelope' ? steelJoints.envelope : (steelJoints.byCombo[view.viewId] ?? steelJoints.envelope)) : [];
  const steelJointOf = new Map<NodeId, SteelJointCheck>(steelList.map((c) => [c.node, c]));
  const memberById = new Map(model.members.map((m) => [m.id, m]));
  let failure: VizFrame['failure'];
  let failureRatio = 1;

  const vizJoints: VizJoint[] = model.joints
    .filter((j) => nodeById.has(j.node))
    .map((j) => {
      const at = nodeAt(j.node, true);
      const vj: VizJoint = { node: j.node, at, connection: j.connection };
      if (j.connection === 'welded') {
        const sj = steelJointOf.get(j.node);
        const w = weldGeometry(members, model, j.node, at, sj);
        if (w.welds.length > 0) vj.welds = w.welds;
        if (w.doubler) vj.doubler = w.doubler;
        if (sj && sj.status === 'fail') vj.failed = true;
        if (sj && (sj.status === 'ok' || sj.status === 'fail')) vj.ratio = sj.ratio;
        return vj;
      }
      if (j.connection !== 'bolted') return vj;

      // Walk along a member's drawn (deflected) centreline from this joint.
      const boltMember = (id: MemberId): BoltMember | null => {
        const m = memberById.get(id);
        const tr = tracks.get(id);
        if (!m || !tr || tr.pts.length < 2) return null;
        const atStart = m.start === j.node;
        if (!atStart && m.end !== j.node) return null;
        const s0 = tr.s[0]!;
        const s1 = tr.s[tr.s.length - 1]!;
        return {
          member: id,
          depth: members.find((x) => x.member === id)?.depth ?? DEFAULT_DEPTH,
          chord: m.role !== 'web',
          at: (d) => pointAt(tr, atStart ? Math.min(s1, s0 + d) : Math.max(s0, s1 - d)),
        };
      };
      const dirAway = (m: TrussMember): Pt => {
        const tr = tracks.get(m.id);
        if (!tr) return { x: 1, y: 0 };
        const atStart = m.start === j.node;
        const a = atStart ? tr.pts[0]! : tr.pts[tr.pts.length - 1]!;
        const b = pointAt(tr, atStart ? tr.s[0]! + 12 : tr.s[tr.s.length - 1]! - 12);
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
      };

      const check = checkOf.get(j.node);
      const memberGroups =
        check && check.pieces.length > 0
          ? check.pieces.map((p) => p.members)
          : geometricPieces(j.node, model.members, dirAway);
      const pieces = memberGroups.map((g) => g.map(boltMember).filter((x): x is BoltMember => x !== null));
      const rows = layoutBoltRows(at, pieces, spec.diameter, spec.perPiece);
      vj.bolts = rows.flatMap((r) => r.bolts);
      vj.boltDiameter = spec.diameter;
      vj.plate = boltedPlate(at, rows, spec.diameter);

      if (check) {
        const ratio = check.ratio;
        vj.ratio = ratio;
        let stress = 0;
        for (const p of check.pieces) stress = Math.max(stress, p.boltShearStress);
        vj.stressLabel = `${fmtCount(Math.round(stress * lf))} psi`;
        vj.failed = ratio * lf > 1;
        if (ratio > failureRatio) {
          const worst = worstPiece(check);
          failureRatio = ratio;
          failure = {
            node: j.node,
            members: worst ? [...worst.members] : [],
            atLoadFactor: 1 / ratio,
          };
        }
      }
      return vj;
    });
  const supports: VizSupport[] = model.supports
    .filter((s) => nodeById.has(s.node))
    .map((s) => ({ node: s.node, at: nodeAt(s.node, false), type: s.type }));

  // Loads and reactions for the shown combination.
  const arrows: VizArrow[] = [];
  const loadBands: VizLoadBand[] = [];
  if (run && view.combo) {
    const pos = (node: NodeId, deflected = true): Pt => nodeAt(node, deflected);
    const maxArrow = ARROW_SPAN_FRACTION * span;
    let combined: ReturnType<typeof combineLoads> = [];
    if (settings.showLoads) {
      try {
        combined = combineLoads(view.combo.combo, run.cases);
      } catch {
        combined = [];
      }
    }
    const points: { at: Pt; fx: number; fy: number }[] = [];
    for (const l of combined) {
      if (l.kind === 'nodal') points.push({ at: pos(l.node), fx: l.fx, fy: l.fy });
      else if (l.kind === 'elementPoint') {
        const ei = run.ctx.elements[l.element];
        const tr = ei && tracks.get(ei.member);
        if (ei && tr) points.push({ at: pointAt(tr, ei.sStart + l.at), fx: l.fx, fy: l.fy });
      }
    }
    const reactions = settings.showReactions && outcome ? view.combo.reactions : [];
    const maxForce = Math.max(
      0,
      ...points.map((p) => Math.hypot(p.fx, p.fy)),
      ...reactions.map((r) => Math.hypot(r.rx, r.ry)),
    );
    const arrow = (at: Pt, fx: number, fy: number, kind: VizArrow['kind']): void => {
      const f = Math.hypot(fx, fy);
      if (f < EPS || !(maxForce > 0)) return;
      const len = (f / maxForce) * maxArrow * lf;
      const label = formatForce(Math.round(f * lf));
      arrows.push({ from: { x: at.x - (fx / f) * len, y: at.y - (fy / f) * len }, to: at, kind, label });
    };
    for (const p of points) arrow(p.at, p.fx, p.fy, 'load');
    for (const r of reactions) arrow(pos(r.node, false), r.rx, r.ry, 'reaction');

    const memberInfo = new Map(members.map((m) => [m.member, { role: m.role, depth: m.depth }]));
    const segs = mergeSegments(distributedSegments(run, combined));
    const maxW = Math.max(0, ...segs.map((q) => Math.abs(q.w)));
    for (const q of segs) {
      const tr = tracks.get(q.member);
      if (!tr || !(maxW > 0)) continue;
      loadBands.push({
        along: sliceTrack(tr, q.s0, q.s1),
        height: (q.w / maxW) * LOAD_BAND_SPAN_FRACTION * span * lf,
        label: formatLinearLoad(Math.round(q.w * 12 * lf)),
        member: q.member,
        ...(memberInfo.get(q.member) ?? {}),
      });
    }
  }

  // Bounds of everything drawn.
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (p: Pt, pad = 0): void => {
    xs.push(p.x - pad, p.x + pad);
    ys.push(p.y - pad, p.y + pad);
  };
  for (const m of members) {
    for (const p of m.centerline) add(p, m.depth / 2);
    if (settings.showUndeformedGhost) for (const p of m.undeformed) add(p, m.depth / 2);
  }
  for (const j of vizJoints) {
    add(j.at);
    if (j.plate) for (const p of j.plate) add(p);
    if (j.doubler) for (const p of j.doubler.polygon) add(p);
  }
  for (const s of supports) add(s.at);
  for (const a of arrows) {
    add(a.from);
    add(a.to);
  }
  for (const b of loadBands) {
    for (const p of b.along) {
      add(p);
      add({ x: p.x, y: p.y + b.height });
    }
  }
  const bounds =
    xs.length > 0
      ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
      : { x0: 0, x1: 0, y0: 0, y1: 0 };

  const frame: VizFrame = {
    members,
    joints: vizJoints,
    ...(settings.showPanelPoints !== false
      ? {
          panelPoints: model.nodes
            .filter((n) => n.point !== undefined)
            .map((n) => ({ node: n.id, at: nodeAt(n.id, true), number: n.point! })),
        }
      : {}),
    supports,
    arrows,
    loadBands,
    legend: view.rows ? mode.legend(run, view.viewId) : null,
    exaggeration,
    maxDeflection: fullMax * lf,
    bounds,
  };
  if (view.message) frame.message = view.message;
  if (progressive) {
    // The progressive analysis supersedes the single worst joint: its first event is the failure.
    const seq = view.viewId === 'envelope' ? progressive.envelope : progressive.byCombo[view.viewId];
    failure = undefined;
    if (seq && seq.events.length > 0) {
      frame.failures = { events: seq.events, status: seq.status };
      const first = seq.events[0]!;
      if (first.kind === 'joint' && first.node !== undefined) {
        failure = { node: first.node, members: [...first.members], atLoadFactor: first.atLoadFactor };
      }
    }
  }
  if (failure) frame.failure = failure;
  return frame;
}

/** Colour of segment i: the largest value over its two end points (and over all candidate combinations). */
function segmentBand(
  mode: VizMode,
  scale: number,
  lf: number,
  A: number,
  S: number,
  candidates: MemberSamples[],
  i: number,
): ColorBand {
  let best: VizSample = { axial: 0, fa: 0, fb: 0 };
  let bestValue = -1;
  for (const c of candidates) {
    for (const j of [i, i + 1]) {
      const N = c.N[j]! * lf;
      const sample: VizSample = { axial: N, fa: N / A, fb: (Math.abs(c.M[j]!) * lf) / S };
      const v = Math.abs(mode.value(sample));
      if (v > bestValue) {
        bestValue = v;
        best = sample;
      }
    }
  }
  return mode.colorFor(best, scale);
}
