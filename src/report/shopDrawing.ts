/**
 * The shop drawing: sheets a fabricator can build the truss from, as DrawCommands in page points
 * (Letter landscape, y down, so the PDF code and the SVG preview draw them as they are).
 *
 *  1. Assembly elevation: the dimensioned elevation of drawing.ts to a standard ratio scale, with a
 *     callout per piece (id, name, long point, the saw angle at each end), pitch triangles, the
 *     included angle at heel and peak, the heel height at the outside face of the wall, the overall
 *     height and the panel point numbers.
 *  2. Tables: key dimensions, panel point coordinates (from the left outside wall face, height above
 *     the bearing level), the piece schedule with the cut at each end, member angles to horizontal
 *     and the included angles at the joints.
 *  3. Piece details: each distinct piece (identical pieces and mirror images combined with a
 *     quantity) laid flat with its long point, short point, centerline length, depth, both end cuts
 *     (saw angle from square, angle on the piece, face lengths, which edge holds the long point) and
 *     the layout marks of the panel points along it. A spliced steel chord also gets the splice
 *     position, its two cut segments with their bars and a splice detail (SteelSplice of the report).
 *  4. Steel only, after the tables: the cutting plan, one row per stock bar (report.data.steel.bars).
 *
 * Every number is the cut list's (CutPiece from cuts.ts) or measured on its outline (shopGeometry.ts);
 * nothing is cut again here.
 */
import { getSection } from '@/data';
import { lumberLabel, memberSizeLabel } from '@/data/lumberLabel';
import { getSteelGrade, isSteelSection, parseSteelSection } from '@/steel';
import type { TrussMember, TrussModel } from '@/model/types';
import type { DrawCommand, Pt } from '@/viz/types';
import type { CutEnd, CutPiece } from './cuts';
import { keyDimensions, steelBarText, type KeyDims } from './data';
import { engineeringDrawing, type DrawingContext } from './drawing';
import { ftIn, nd } from './format';
import {
  FACE_WORD,
  groupPieces,
  jointAngles,
  leftWallFace,
  localPieces,
  memberAngles,
  panelPoints,
  type LocalPiece,
  type PieceGroup,
} from './shopGeometry';
import { Canvas, CONTENT, ACCENT, BOARD, DIM, GREEN, INK, MUTED, PAGE_H, PAGE_W, RULE, drawTableBand, frameAndTitle, niceScale, simpleTable, wrapText, type Flow, type TableSpec } from './shopCanvas';
import { obstaclesOf, placeLabels, textWidth, type LabelRequest } from './shopLabels';
import { woodSpliceStockText } from './woodSplices';
import type { Report, ReportData, SteelSplice, WoodSplice } from './types';

const RAD = 180 / Math.PI;

export interface ShopInput {
  truss: TrussModel;
  cutList: CutPiece[];
  /** Steel nesting and splices of the report (bars, splice plates and checks); null or absent for wood. */
  steel?: ReportData['steel'];
  /** Actual depth of a member in the plane of the truss, in. */
  depthOf: (memberId: string) => number;
  meta: { templateName: string; templateId: string; date: string; appName: string; appVersion: string };
}

/** A number or name written on a sheet, with the piece it belongs to, so it can be checked against the cut list. */
export interface ShopLabel {
  pieceId: string | null;
  kind: 'splice' | 'segment' | 'bar' | 'callout' | 'long' | 'short' | 'centerline' | 'depth' | 'cut' | 'pitch' | 'joint' | 'mark';
  text: string;
}

export interface ShopSheet {
  id: 'assembly' | 'tables' | 'cutting-plan' | 'pieces';
  title: string;
  scale: string;
  /** Commands in page points: x right, y down, 792 x 612. */
  commands: DrawCommand[];
  labels: ShopLabel[];
}

export interface ShopDrawing {
  width: number;
  height: number;
  sheets: ShopSheet[];
  /** Distinct pieces (identical pieces and mirror images combined), in sheet order. */
  groups: PieceGroup[];
}

export function shopInputFromReport(report: Report): ShopInput {
  const { truss, cutList, run, steel } = report.data;
  return {
    truss,
    cutList,
    steel,
    depthOf: (id) => run.ctx.members[id]?.d ?? 3.5,
    meta: { templateName: report.meta.templateName, templateId: report.meta.templateId, date: report.meta.date, appName: report.meta.appName, appVersion: report.meta.appVersion },
  };
}

/** File name of the shop drawing download: truss-shop-drawing-fink-2026-12-04.pdf */
export function shopFileName(report: Report): string {
  const slug = report.meta.templateId.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  return `truss-shop-drawing-${slug}-${report.meta.date}.pdf`;
}

/* ------------------------------------------------------------------ */
/* Text                                                                 */
/* ------------------------------------------------------------------ */

const ROLE_NAME: Record<TrussMember['role'], string> = { topChord: 'Top chord', bottomChord: 'Bottom chord', web: 'Web' };
export const angText = (a: number): string => `${nd(a, 1)}°`;

/** "C1-2 to C3-4" for a chord run, the member name for a single member. */
export function pieceName(p: CutPiece): string {
  return p.memberNames.length <= 1 ? (p.memberNames[0] ?? p.id) : `${p.memberNames[0]} to ${p.memberNames[p.memberNames.length - 1]}`;
}

/** "26.6 deg (long: lower)", "33.8 + 56.2 (long: upper)", "square". */
export function cutText(e: CutEnd): string {
  const ang = e.angles.filter((a) => a > 0.05);
  if (ang.length === 0) return 'square';
  return `${ang.map(angText).join(' + ')}${e.longFace ? ` (long: ${e.longFace})` : ''}`;
}

/** Angles of an end, short: "26.6°", "33.8°+56.2°", "sq". */
const endShort = (e: CutEnd): string => {
  const ang = e.angles.filter((a) => a > 0.05);
  return ang.length === 0 ? 'sq' : ang.map(angText).join('+');
};

function materialFull(p: CutPiece): string {
  if (isSteelSection(p.section)) {
    const s = parseSteelSection(p.section);
    return `${memberSizeLabel(p.section, p.lumber)}  (${ftIn(s.H)} x ${ftIn(s.B)} tube, ${nd(s.t, 3)} in nominal wall), ASTM ${getSteelGrade(p.lumber).label}`;
  }
  const sec = getSection(p.section);
  return `${p.section}  ${lumberLabel(p.lumber)}  (${ftIn(sec.b)} x ${ftIn(sec.d)} actual)`;
}

/** The Stock column. Steel with a cutting plan: the bar text of the cut list (steelBarText), including both segments of a spliced piece. */
function stockText(p: CutPiece, steel?: ReportData['steel']): string {
  if (p.woodSplice) return woodSpliceStockText(p.woodSplice);
  if (p.steel && steel) {
    const t = steelBarText(p, steel.bars, steel.stockFt);
    if (t) return t;
  }
  const limit = p.steel ? 24 : 20;
  return p.stockFt !== null ? `${p.stockFt} ft` : `over ${limit} ft: splice or special order`;
}

const RED = '#b3261e';

const spliceOf = (steel: ReportData['steel'] | undefined, p: CutPiece): SteelSplice | undefined => steel?.splices.find((x) => x.pieceId === p.id);

/** Pieces group together only when their splices are at the same place (mirrored for a mirrored piece). */
function spliceCompatible(a: LocalPiece, b: LocalPiece, relation: PieceGroup['members'][number]['relation']): boolean {
  const sa = a.piece.steel?.splice ?? a.piece.woodSplice;
  const sb = b.piece.steel?.splice ?? b.piece.woodSplice;
  if (!sa && !sb) return true;
  if (!sa || !sb) return false;
  const reversed = relation === 'turned' || relation === 'mirror';
  return Math.abs((reversed ? a.length - sa.at : sa.at) - sb.at) < 0.07;
}

/* ------------------------------------------------------------------ */
/* Assembly elevation                                                   */
/* ------------------------------------------------------------------ */

function toPage(cmds: readonly DrawCommand[], s: number, ox: number, oy: number): DrawCommand[] {
  const m = (p: Pt): Pt => ({ x: ox + p.x * s, y: oy + p.y * s });
  return cmds.map((c): DrawCommand => {
    if (c.kind === 'stroke') return { ...c, points: c.points.map(m), width: c.width * s };
    if (c.kind === 'fill') return { ...c, polygon: c.polygon.map(m) };
    return { ...c, at: m(c.at), size: c.size * s };
  });
}

function angleBetween(truss: TrussModel, nodeId: string, a: TrussMember, b: TrussMember): number {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const n = node.get(nodeId)!;
  const dir = (m: TrussMember): number => {
    const o = node.get(m.start === nodeId ? m.end : m.start)!;
    return Math.atan2(o.y - n.y, o.x - n.x) * RAD;
  };
  const g = Math.abs(dir(a) - dir(b)) % 360;
  return Math.min(g, 360 - g);
}

function assemblySheet(input: ShopInput, locals: LocalPiece[], kd: KeyDims): ShopSheet {
  const { truss, cutList, depthOf } = input;
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const labels: ShopLabel[] = [];
  const overallHeight = Math.max(...cutList.flatMap((p) => p.outline.map((q) => q.y)));

  const overlay = (ctx: DrawingContext): void => {
    const { T, P } = ctx;
    const out = ctx.commands;
    const textAt = (at: Pt, s: string, size: number, color: string, align: 'left' | 'center' | 'right' = 'center'): void => {
      out.push({ kind: 'text', at, text: s, size, color, align, rotation: 0, layer: 97 });
    };

    /* Pitch triangles: one for every distinct chord slope, on the member with the longest run. */
    const seen = new Set<string>();
    const chords = truss.members
      .filter((m) => m.role !== 'web')
      .map((m) => {
        const a = node.get(m.start)!;
        const b = node.get(m.end)!;
        const [l, r] = a.x <= b.x ? [a, b] : [b, a];
        return { m, l, r, dx: r.x - l.x, ang: Math.atan2(Math.abs(r.y - l.y), r.x - l.x) * RAD };
      })
      .filter((c) => c.dx > 1e-6 && c.ang > 0.5)
      .sort((p, q) => q.dx - p.dx);
    for (const c of chords) {
      const key = `${c.m.role}${c.ang.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const run = Math.min(7 * T, c.dx * 0.5);
      if (run < 2.5 * T) continue;
      const len = Math.hypot(c.r.x - c.l.x, c.r.y - c.l.y);
      const t = { x: (c.r.x - c.l.x) / len, y: (c.r.y - c.l.y) / len };
      const up = c.m.role === 'topChord';
      const n = up ? { x: -t.y, y: t.x } : { x: t.y, y: -t.x };
      const off = depthOf(c.m.id) / 2 + 0.9 * T;
      const mid = { x: (c.l.x + c.r.x) / 2 + n.x * off, y: (c.l.y + c.r.y) / 2 + n.y * off };
      const half = run / 2 / t.x;
      const A = { x: mid.x - t.x * half, y: mid.y - t.y * half };
      const C = { x: mid.x + t.x * half, y: mid.y + t.y * half };
      const lowerLeft = A.y <= C.y;
      const B = up ? { x: lowerLeft ? A.x : C.x, y: Math.max(A.y, C.y) } : { x: lowerLeft ? C.x : A.x, y: Math.min(A.y, C.y) };
      ctx.stroke([P(A.x, A.y), P(B.x, B.y), P(C.x, C.y), P(A.x, A.y)], ctx.LW * 1.1, ACCENT, 62);
      const horizEnd = Math.abs(A.y - B.y) < 1e-9 ? A : C;
      const vertEnd = horizEnd === A ? C : A;
      const rise = (Math.abs(c.r.y - c.l.y) / c.dx) * 12;
      const riseText = nd(rise, 2);
      const sz = T * 0.62;
      const wp = P((B.x + horizEnd.x) / 2, B.y + (up ? 1 : -1) * T * 0.7);
      textAt(wp, '12', sz, ACCENT);
      const left = B.x <= Math.min(A.x, C.x) + 1e-9;
      textAt(P(B.x + (left ? -1 : 1) * T * 0.3, (B.y + vertEnd.y) / 2), riseText, sz, ACCENT, left ? 'right' : 'left');
      const G = { x: (A.x + B.x + C.x) / 3, y: (A.y + B.y + C.y) / 3 };
      const V = horizEnd;
      const angle = angText(c.ang);
      textAt(P(G.x + (V.x - G.x) * 0.5, G.y + (V.y - G.y) * 0.5), angle, sz * 0.8, ACCENT);
      labels.push({ pieceId: null, kind: 'pitch', text: `${riseText}/12 ${angle}` });
    }

    /* Callouts. */
    const boards = locals.map((lp) => lp.piece.outline.map((p) => P(p.x, p.y)));
    const all = boards.flat();
    const region = {
      x0: Math.min(...all.map((p) => p.x)) - 1.5 * T,
      x1: Math.max(...all.map((p) => p.x)) + 1.5 * T,
      y0: Math.min(...all.map((p) => p.y)) - 2.2 * T,
      y1: Math.max(...all.map((p) => p.y)) + 2.2 * T,
    };
    const size = T * 0.66;
    const requests: LabelRequest[] = [];
    const meta: { id: string; pieceId: string | null; kind: ShopLabel['kind'] }[] = [];

    // Included angle at the heel and at the peak.
    const peakY = Math.max(...truss.nodes.map((n) => n.y));
    const cx = truss.nodes.reduce((s, n) => s + n.x, 0) / truss.nodes.length;
    for (const nd0 of truss.nodes) {
      const here = truss.members.filter((m) => m.start === nd0.id || m.end === nd0.id);
      const other = (m: TrussMember): { x: number; y: number } => node.get(m.start === nd0.id ? m.end : m.start)!;
      let text: string | null = null;
      if (truss.joints.some((j) => j.isHeel && j.node === nd0.id)) {
        const inward = Math.sign(cx - nd0.x) || 1;
        const tc = here.find((m) => m.role === 'topChord' && Math.sign(other(m).x - nd0.x) === inward);
        const bc = here.find((m) => m.role === 'bottomChord' && Math.sign(other(m).x - nd0.x) === inward);
        if (tc && bc) text = `Heel ${angText(angleBetween(truss, nd0.id, tc, bc))}`;
      } else if (Math.abs(nd0.y - peakY) < 1e-6) {
        const tcs = here.filter((m) => m.role === 'topChord');
        if (tcs.length === 2) text = `Peak ${angText(angleBetween(truss, nd0.id, tcs[0]!, tcs[1]!))}`;
      }
      if (!text) continue;
      const at = P(nd0.x, nd0.y);
      requests.push({ id: `joint:${nd0.id}`, variants: [[text]], size, target: { a: at, b: at } });
      meta.push({ id: `joint:${nd0.id}`, pieceId: null, kind: 'joint' });
    }

    // One callout per piece: webs first (short ones are the hardest to fit), then chords.
    const order = [...locals].sort((a, b) => (a.piece.role === 'web' ? 0 : 1) - (b.piece.role === 'web' ? 0 : 1) || a.piece.centerline - b.piece.centerline);
    const segOf = (lp: LocalPiece): { a: Pt; b: Pt } => {
      const f = lp.frame;
      const S = f.origin;
      const len = lp.workEnd - lp.workStart;
      return { a: P(S.x, S.y), b: P(S.x + f.axis.x * len, S.y + f.axis.y * len) };
    };
    const segs = new Map(locals.map((lp) => [lp, segOf(lp)]));
    for (const lp of order) {
      const p = lp.piece;
      const head = `${p.id}  ${pieceName(p)}`;
      const sp = p.steel?.splice ?? p.woodSplice;
      const spliced = sp ? [`spliced ${ftIn(sp.at)} from L`] : [];
      const full = [head, ftIn(p.longPoint), `L ${endShort(p.start)}   R ${endShort(p.end)}`, ...spliced];
      requests.push({
        id: p.id,
        variants: [full, [head, ftIn(p.longPoint), ...spliced], [head, ftIn(p.longPoint)], [`${p.id}  ${ftIn(p.longPoint)}`]],
        size,
        target: segs.get(lp)!,
        outline: boards[locals.indexOf(lp)]!,
        others: locals.filter((o) => o !== lp).map((o) => segs.get(o)!),
      });
      meta.push({ id: p.id, pieceId: p.id, kind: 'callout' });
    }

    const placements = placeLabels(requests, obstaclesOf(out), { region, step: T * 0.5, margin: T * 0.25, boards });
    placements.forEach((pl, i) => {
      const rq = requests[i]!;
      const mt = meta[i]!;
      if (!pl) {
        // No free spot: write the id on the member itself, on a patch.
        const a = rq.target.a;
        const b = rq.target.b;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const txt = rq.variants[rq.variants.length - 1]![0]!;
        const w = textWidth(txt, size);
        out.push({ kind: 'fill', polygon: [{ x: mid.x - w / 2, y: mid.y - size * 0.7 }, { x: mid.x + w / 2, y: mid.y - size * 0.7 }, { x: mid.x + w / 2, y: mid.y + size * 0.7 }, { x: mid.x - w / 2, y: mid.y + size * 0.7 }], color: '#ffffff', alpha: 1, layer: 96 });
        textAt(mid, txt, size, GREEN);
        labels.push({ pieceId: mt.pieceId, kind: mt.kind, text: txt });
        return;
      }
      if (pl.leader) {
        out.push({ kind: 'stroke', points: pl.leader, width: ctx.LW * 0.9, color: mt.kind === 'joint' ? ACCENT : GREEN, alpha: 1, layer: 96 });
        // A dot where the leader meets the member.
        const e = pl.leader[1];
        const r = ctx.LW * 2.6;
        out.push({ kind: 'fill', polygon: Array.from({ length: 10 }, (_, k) => ({ x: e.x + r * Math.cos((k / 10) * 2 * Math.PI), y: e.y + r * Math.sin((k / 10) * 2 * Math.PI) })), color: mt.kind === 'joint' ? ACCENT : GREEN, alpha: 1, layer: 97 });
      }
      for (const l of pl.lines) textAt(l.at, l.text, size, mt.kind === 'joint' ? ACCENT : GREEN, 'left');
      labels.push({ pieceId: mt.pieceId, kind: mt.kind, text: pl.lines.map((l) => l.text).join(' | ') });
    });
  };

  const eng = engineeringDrawing(truss, depthOf, cutList, { shop: { heelHeight: kd.heelEdge, wallFace: leftWallFace(truss), overallHeight }, extra: overlay });

  // Fit to the sheet at a standard ratio.
  const notesH = 24;
  const box = { x0: CONTENT.x0, y0: CONTENT.y0, x1: CONTENT.x1, y1: CONTENT.y1 - notesH };
  const bw = Math.max(eng.bounds.x1 - eng.bounds.x0, 1e-6);
  const bh = Math.max(eng.bounds.y1 - eng.bounds.y0, 1e-6);
  const sc = niceScale(Math.min((box.x1 - box.x0 - 8) / bw, (box.y1 - box.y0 - 8) / bh));
  const ox = (box.x0 + box.x1) / 2 - ((eng.bounds.x0 + eng.bounds.x1) / 2) * sc.s;
  const oy = (box.y0 + box.y1) / 2 - ((eng.bounds.y0 + eng.bounds.y1) / 2) * sc.s;
  const cmds = toPage(eng.commands, sc.s, ox, oy);

  const c = new Canvas();
  c.commands.push(...cmds);
  const notes = [
    'Callouts: piece id and name, long point (board length to cut from), then the saw angle from square at the left (L) and right (R) end; "sq" is a square cut, two angles are a double cut. Piece sheets give each cut in full.',
    ...(cutList.some((p) => p.woodSplice) ? ['SPLICE mark (red): a chord longer than the largest stock board is cut in two with a square butt joint and spliced with plates or bolted scabs; the callout gives the splice position from the left long point. The piece sheet has the segments, the splice and its bolt or plate layout.'] : []),
    ...(cutList.some((p) => p.steel?.splice) ? ['SPLICE mark (red): a steel chord longer than the stock bar is cut in two and joined with a weld splice; the callout gives the splice position from the left long point. The piece sheet has the plates and welds.'] : []),
    'Pitch triangles: rise per 12 of run, and the angle to horizontal. Heel height is at the outside face of the wall, bottom of the bottom chord to top of the top chord. Panel point coordinates, member angles and joint angles are in the tables.',
  ];
  let ny = box.y1 + 6;
  for (const n of notes) {
    for (const line of wrapText(n, CONTENT.x1 - CONTENT.x0, 5.8)) {
      c.text(CONTENT.x0, ny, line, 5.8, MUTED, 'left', 0, 85);
      ny += 7;
    }
  }
  return { id: 'assembly', title: 'Assembly elevation', scale: sc.text, commands: c.commands, labels };
}

/* ------------------------------------------------------------------ */
/* Tables                                                               */
/* ------------------------------------------------------------------ */

function tablesSheets(input: ShopInput, locals: LocalPiece[], kd: KeyDims, overallHeight: number): ShopSheet[] {
  const { truss, cutList } = input;
  const sheets: { canvas: Canvas; labels: ShopLabel[] }[] = [];
  const next = (): Flow => {
    const canvas = new Canvas();
    sheets.push({ canvas, labels: [] });
    return { canvas, y: CONTENT.y0 };
  };
  let flow = next();

  const keyRows: string[][] = [
    ['Span, out to out of the wall faces', kd.span !== null ? ftIn(kd.span) : 'n/a'],
    ['Overall length, tip to tip', ftIn(kd.overall)],
    ['Overhang, left / right', `${ftIn(kd.overhangL)} / ${ftIn(kd.overhangR)}`],
    ...(kd.heelEdge !== null ? [['Heel height, outside face of the wall', ftIn(kd.heelEdge)]] : []),
    ['Heel working point height', ftIn(kd.heel)],
    ['Rise, heel to peak (working points)', ftIn(kd.rise)],
    ['Overall height, top of the boards', ftIn(overallHeight)],
    ['Pitch', kd.pitches.join(', ') || 'n/a'],
  ];
  const pp = panelPoints(truss);
  flow = drawTableBand(flow, [
    { title: 'Key dimensions', columns: [{ label: 'Dimension' }, { label: 'Value', align: 'right' }], rows: keyRows },
    {
      title: 'Panel points',
      columns: [{ label: 'Pt' }, { label: 'From left wall face (X)', align: 'right' }, { label: 'Above bearing level (Y)', align: 'right' }, { label: 'Where' }],
      rows: pp.map((r) => [String(r.point), ftIn(r.x), ftIn(r.y), r.role]),
      note: 'Panel points are the working points (member centerlines meet). X is measured from the outside face of the left wall (the left bearing centre less half the bearing width); Y is the height above the bearing level, the bottom of the bottom chord at the heel.',
    },
  ], next);

  const rows = cutList.map((p) => [p.id, pieceName(p), memberSizeLabel(p.section, p.lumber), ftIn(p.longPoint), ftIn(p.shortPoint), ftIn(p.centerline), cutText(p.start), cutText(p.end), angText(locals.find((l) => l.piece.id === p.id)!.slopeDeg), stockText(p, input.steel)]);
  for (const p of cutList) {
    const sp = p.woodSplice;
    if (!sp) continue;
    for (const sc of sp.scabs) rows.push([sc.id, `scab of ${p.id}`, `${p.section}  ${lumberLabel(p.lumber)}`, ftIn(sc.length), ftIn(sc.length), '', 'square', 'square', '', sc.shared ? `${sc.stockFt} ft, both scabs of ${p.id}` : `${sc.stockFt} ft`]);
  }
  flow = drawTableBand(flow, [{
    title: 'Piece schedule (one truss)',
    columns: [{ label: 'Piece' }, { label: 'Member' }, { label: 'Material' }, { label: 'Long point', align: 'right' }, { label: 'Short point', align: 'right' }, { label: 'Centerline', align: 'right' }, { label: 'Left end cut' }, { label: 'Right end cut' }, { label: 'To horizontal', align: 'right' }, { label: 'Stock' }],
    rows,
    note: 'Long point = board length to cut from (rounded up to 1/16 in); short point = between the innermost corners of the end cuts; centerline = working point to working point. Cuts are saw angles from square (0 is square); "long: upper" is the edge that holds the long point; two angles are a double cut (the face cut first, then the miter against the neighbouring web).',
  }], next);

  const memberOf = new Map<string, string>();
  for (const p of cutList) for (const n of p.memberNames) memberOf.set(n, p.id);
  const ma = memberAngles(truss);
  const ja = jointAngles(truss);
  const memberTable: TableSpec = {
    title: 'Member angles',
    columns: [{ label: 'Member' }, { label: 'Piece' }, { label: 'To horizontal', align: 'right' }, { label: 'Rise per 12', align: 'right' }, { label: 'Centerline', align: 'right' }],
    rows: ma.map((m) => [m.name, memberOf.get(m.name) ?? '', angText(m.degrees), m.riseOver12 === null ? 'vertical' : nd(m.riseOver12, 2), ftIn(m.length)]),
  };
  const jointTable: TableSpec = {
    title: 'Included angles at the joints',
    columns: [{ label: 'Pt' }, { label: 'Where' }, { label: 'Between' }, { label: 'Angle', align: 'right' }],
    rows: ja.map((j) => [String(j.point), j.role, `${j.between[0]} and ${j.between[1]}`, angText(j.degrees)]),
    note: 'Included angle between the centerlines of neighbouring members at a panel point (inside the truss). Members that run straight through a point, and the angle on the outside of the roof, are not listed.',
  };
  flow = drawTableBand(flow, [memberTable, jointTable], next);
  void flow;
  return sheets.map((s, i) => ({ id: 'tables', title: i === 0 ? 'Dimensions and piece schedule' : 'Dimensions and piece schedule (continued)', scale: 'n/a', commands: s.canvas.commands, labels: s.labels }));
}

/* ------------------------------------------------------------------ */
/* Steel cutting plan                                                   */
/* ------------------------------------------------------------------ */

/** One row per stock bar from report.data.steel.bars: the pieces and segments in cut order, the length used and the drop. Steel only. */
function cuttingPlanSheets(input: ShopInput): ShopSheet[] {
  const steel = input.steel;
  if (!steel || steel.bars.length === 0) return [];
  const sheets: { canvas: Canvas; labels: ShopLabel[] }[] = [];
  const next = (): Flow => {
    const canvas = new Canvas();
    sheets.push({ canvas, labels: [] });
    return { canvas, y: CONTENT.y0 };
  };
  const rows = steel.bars.map((b) => [
    String(b.bar),
    b.tube,
    b.oversize ? `${nd(b.stockIn / 12, 2)} ft (over-length)` : `${b.stockFt} ft`,
    b.pieceIds.map((id, i) => `${id} ${b.pieceNames[i] ?? ''} ${ftIn(b.pieceLengths[i]!)}`).join('  |  '),
    ftIn(b.usedIn),
    ftIn(b.dropIn),
  ]);
  const spl = steel.splices.map((x) => `${x.pieceId} = ${x.segments.map((g) => `${g.id} (${ftIn(g.length)}, Bar ${g.bar})`).join(' + ')}, welded at ${ftIn(x.at)} from the left long point`);
  drawTableBand(next(), [{
    title: 'Cutting plan for one truss: the pieces cut from each bar',
    columns: [{ label: 'Bar', align: 'right' }, { label: 'Tube' }, { label: 'Stock' }, { label: 'Pieces and segments in cut order (long point)' }, { label: 'Used incl. kerf', align: 'right' }, { label: 'Drop', align: 'right' }],
    rows,
    note: `Cut the longest piece first. Used = the long points plus ${nd(steel.kerfIn, 3)} in of saw kerf between consecutive cuts; drop = the offcut left on the bar.${spl.length ? ` Spliced pieces: ${spl.join('; ')}.` : ''}`,
  }], next);
  for (const b of steel.bars) for (const [i, id] of b.pieceIds.entries()) sheets[0]!.labels.push({ pieceId: id, kind: 'bar', text: `Bar ${b.bar} ${id} ${ftIn(b.pieceLengths[i]!)}` });
  return sheets.map((x, i) => ({ id: 'cutting-plan', title: i === 0 ? 'Steel cutting plan' : 'Steel cutting plan (continued)', scale: 'n/a', commands: x.canvas.commands, labels: x.labels }));
}

/* ------------------------------------------------------------------ */
/* Piece details                                                        */
/* ------------------------------------------------------------------ */

function endBlock(lp: LocalPiece, side: 'left' | 'right'): string[] {
  const p = lp.piece;
  const e = side === 'left' ? p.start : p.end;
  const faces = side === 'left' ? lp.left : lp.right;
  const pt = side === 'left' ? p.startPoint : p.endPoint;
  const out = [`${side === 'left' ? 'LEFT' : 'RIGHT'} END, panel point ${pt}`];
  if (faces.length === 0) return out;
  if (faces.length === 1) {
    const f = faces[0]!;
    if (f.sawAngle < 0.05) {
      out.push(`Square cut, ${ftIn(f.length)} across`, `Measured on the piece: ${angText(f.angleA)}`);
    } else {
      const longIsA = side === 'left' ? f.a.x <= f.b.x : f.a.x >= f.b.x;
      out.push(
        `Saw ${angText(f.sawAngle)} from square. Cut face ${ftIn(f.length)}${f.against ? ` (against ${f.against})` : ''}`,
        `Measured on the piece: ${angText(longIsA ? f.angleA : f.angleB)} at the long point, ${angText(longIsA ? f.angleB : f.angleA)} at the short point`,
      );
    }
  } else {
    faces.forEach((f, i) => {
      const corner = f.aCorner && !f.bCorner ? f.angleA : f.bCorner && !f.aCorner ? f.angleB : f.angleA;
      out.push(`Cut ${i + 1}${i === 0 ? ' (upper)' : i === faces.length - 1 ? ' (lower)' : ''}: saw ${angText(f.sawAngle)} from square, face ${ftIn(f.length)}, ${angText(corner)} on the piece${f.against ? `, against ${f.against}` : ''}`);
    });
    // Each point where two neighbouring cut faces meet (the lower end of one face).
    for (let i = 0; i + 1 < faces.length; i++) out.push(`Point between ${faces.length === 2 ? 'the cuts' : `cuts ${i + 1} and ${i + 2}`}: ${angText(faces[i]!.angleB)}`);
  }
  if (e.longFace) out.push(`Long point on the ${FACE_WORD[e.longFace]}`);
  return out;
}

const RELATION_NOTE: Record<Exclude<PieceGroup['members'][number]['relation'], 'same'>, string> = {
  turned: 'identical, turned end for end',
  mirror: 'opposite hand, the mirror image',
  flipped: 'opposite hand, turned over',
};

/** Polygon clipped to x <= xmax (keep 'low') or x >= xmin (keep 'high'). */
function clipX(poly: Pt[], at: number, keep: 'low' | 'high'): Pt[] {
  const inside = (p: Pt): boolean => (keep === 'low' ? p.x <= at + 1e-9 : p.x >= at - 1e-9);
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) {
      const t = (at - a.x) / (b.x - a.x);
      out.push({ x: at, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/**
 * One end of a piece: an enlarged view of the end (with the saw angle written at each cut face, a dashed line
 * square to the board through the long point, long point filled and short point open) and the text of the cut.
 * `x` is the left edge of the column, `width` its width; returns the height used.
 */
function endRow(c: Canvas, x: number, y: number, lp: LocalPiece, side: 'left' | 'right', width: number, labels: ShopLabel[]): number {
  const p = lp.piece;
  const faces = side === 'left' ? lp.left : lp.right;
  const zone = side === 'left' ? lp.shortLeft : lp.length - lp.shortRight;
  const winIn = Math.min(lp.length, Math.max(p.depth * 2.2, zone * 1.4 + p.depth * 0.6));
  const sc = niceScale(Math.min(38 / p.depth, 110 / winIn, 24));
  const s2 = sc.s;
  const labelRoom = 24;
  const boxW = winIn * s2 + labelRoom;
  const hb = p.depth * s2;
  const detailH = 12 + hb + 4;
  const yc = y + 11 + hb / 2;
  // Window along the board and where it sits on the page.
  const u0 = side === 'left' ? 0 : lp.length - winIn;
  const bx = side === 'left' ? x + labelRoom : x + width - boxW;
  const X = (u: number): number => bx + (u - u0) * s2;
  const Y = (v: number): number => yc - v * s2;
  const clipAt = side === 'left' ? winIn : lp.length - winIn;
  const poly = clipX(lp.outline, clipAt, side === 'left' ? 'low' : 'high');
  const pts = poly.map((q) => ({ x: X(q.x), y: Y(q.y) }));
  c.polygon(pts, BOARD, null, 0, 40);
  for (let i = 0; i < pts.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (Math.abs(a.x - clipAt) < 1e-6 && Math.abs(b.x - clipAt) < 1e-6) continue; // the break, not an edge of the board
    c.line(pts[i]!.x, pts[i]!.y, pts[(i + 1) % pts.length]!.x, pts[(i + 1) % pts.length]!.y, 0.9, INK, 41);
  }
  c.dashed(X(clipAt), yc - hb / 2 - 2, X(clipAt), yc + hb / 2 + 2, 0.4, MUTED, 41, 1.5, 1.5);
  const ext = side === 'left' ? Math.min(...lp.outline.map((q) => q.x)) : Math.max(...lp.outline.map((q) => q.x));
  c.dashed(X(ext), yc - hb / 2 - 4, X(ext), yc + hb / 2 + 4, 0.4, MUTED, 42);
  for (const q of poly) {
    if (Math.abs(q.x - ext) < 1e-6) c.circle(X(q.x), Y(q.y), 1.6, ACCENT, null, 0, 70);
    else if (Math.abs(q.x - (side === 'left' ? lp.shortLeft : lp.shortRight)) < 1e-4) c.circle(X(q.x), Y(q.y), 1.6, '#ffffff', ACCENT, 0.6, 70);
  }
  for (const f of faces) {
    const m = { x: (f.a.x + f.b.x) / 2, y: (f.a.y + f.b.y) / 2 };
    const t = angText(f.sawAngle);
    if (side === 'left') c.text(X(m.x) - 4, Y(m.y), t, 6.2, GREEN, 'right', 0, 85);
    else c.text(X(m.x) + 4, Y(m.y), t, 6.2, GREEN, 'left', 0, 85);
  }
  c.text(bx - (side === 'left' ? labelRoom : 0), y + 4, `${side === 'left' ? 'Left' : 'Right'} end, view at ${sc.text}`, 5.5, MUTED, 'left', 0, 85);

  // The text of the cut, beside the view.
  const lines = endBlock(lp, side);
  labels.push({ pieceId: p.id, kind: 'cut', text: lines.join(' | ') });
  const tw = width - boxW - 8;
  const wrapped = lines.flatMap((l, i) => wrapText(l, tw, 6.2).map((t2, k) => ({ t: t2, head: i === 0, k })));
  const tx = side === 'left' ? x + boxW + 8 : x + width - boxW - 8;
  wrapped.forEach((l, i) => c.text(tx, y + 8 + i * 7.6, l.t, 6.2, l.head ? INK : GREEN, side === 'left' ? 'left' : 'right', 0, 85));
  return Math.max(detailH, wrapped.length * 7.6 + 6);
}

/**
 * Small detail of a weld splice from the report's SteelSplice (nothing recomputed): the joint seen from the side
 * with the side plate and the edge bar, the cross-section with the three plates, and the plate and weld text.
 * Returns the height used.
 */
function spliceDetail(c: Canvas, x0: number, y: number, p: CutPiece, sp: SteelSplice, labels: ShopLabel[]): number {
  const { H, B, t } = parseSteelSection(p.section);
  const tp = sp.thickness;
  const faceBottom = p.role === 'bottomChord';
  const s = Math.min(150 / (sp.plateLength * 1.4), 40 / Math.max(H, B), 14);
  const top = y + 17;
  const yc = top + (H * s) / 2 + 2;
  c.text(x0, y + 4, `Weld splice detail (not to scale), ${sp.tube}`, 7, ACCENT, 'left', 0, 85);
  // Side view.
  const win = sp.plateLength * 1.4;
  const xa = x0 + 4;
  const xj = xa + (win * s) / 2;
  const tube = [{ x: xa, y: yc - (H * s) / 2 }, { x: xa + win * s, y: yc - (H * s) / 2 }, { x: xa + win * s, y: yc + (H * s) / 2 }, { x: xa, y: yc + (H * s) / 2 }];
  c.polygon(tube, BOARD, INK, 0.8, 40);
  const px0 = xj - (sp.plateLength * s) / 2;
  const sd = (sp.sidePlateDepth * s) / 2;
  c.polygon([{ x: px0, y: yc - sd }, { x: px0 + sp.plateLength * s, y: yc - sd }, { x: px0 + sp.plateLength * s, y: yc + sd }, { x: px0, y: yc + sd }], '#d9d2bd', GREEN, 0.7, 50);
  const eth = Math.max(tp * s, 1.2);
  const ey = faceBottom ? yc + (H * s) / 2 : yc - (H * s) / 2 - eth;
  c.rect(px0, ey, sp.plateLength * s, eth, GREEN, null, 0.5, 52);
  c.line(xj, yc - (H * s) / 2 - 4, xj, yc + (H * s) / 2 + 4, 1.2, RED, 55);
  c.hdim(px0, px0 + sp.plateLength * s, yc + (H * s) / 2 + 12, `plate ${nd(sp.plateLength, 2)} in`, 6);
  // Cross-section.
  const xs = xa + win * s + 40;
  const cx = xs + (B * s) / 2;
  c.polygon([{ x: xs, y: yc - (H * s) / 2 }, { x: xs + B * s, y: yc - (H * s) / 2 }, { x: xs + B * s, y: yc + (H * s) / 2 }, { x: xs, y: yc + (H * s) / 2 }], BOARD, INK, 0.8, 40);
  c.polygon([{ x: xs + t * s, y: yc - (H / 2 - t) * s }, { x: xs + (B - t) * s, y: yc - (H / 2 - t) * s }, { x: xs + (B - t) * s, y: yc + (H / 2 - t) * s }, { x: xs + t * s, y: yc + (H / 2 - t) * s }], '#ffffff', INK, 0.5, 41);
  const tw = Math.max(tp * s, 1.2);
  c.rect(xs - tw, yc - sd, tw, 2 * sd, GREEN, null, 0.5, 52);
  c.rect(xs + B * s, yc - sd, tw, 2 * sd, GREEN, null, 0.5, 52);
  const ew = (sp.edgeBarWidth * s) / 2;
  c.rect(cx - ew, faceBottom ? yc + (H * s) / 2 : yc - (H * s) / 2 - tw, 2 * ew, tw, GREEN, null, 0.5, 52);
  c.text(cx, yc + (H * s) / 2 + (faceBottom ? 14 : 8), 'Section', 5.5, MUTED, 'center', 0, 85);
  c.text(xa, top - 2, 'Side', 5.5, MUTED, 'left', 0, 85);

  const face = faceBottom ? 'bottom face' : 'top face';
  const f3 = (v: number): string => nd(v, 3);
  const lines = [
    ...sp.plates.map((pl) => `${pl.qty} x ${pl.label}: ${f3(pl.thickness)} x ${f3(pl.width)} x ${f3(pl.length)} in (${sp.plateGrade})`),
    `Edge bar on the ${face} (away from the webs)`,
    `Side plates: one on each side face, centred on the joint`,
    `Fillet weld ${f3(sp.weldSize)} in E70XX, ${f3(sp.weldLength)} in per side of the joint (both long edges and the free end of each plate); not on the joint line`,
    `Butt the two segments square at the joint; the plates carry the load. Check: ${sp.ok ? 'passes' : 'fails'}, ratio ${nd(sp.ratio, 2)}`,
  ];
  const tx = xs + B * s + 36;
  let ty = top + 2;
  lines.forEach((l, i) => {
    for (const w of wrapText(l, CONTENT.x1 - tx, 6.4)) {
      c.text(tx, ty + 3, w, 6.4, i < sp.plates.length ? INK : GREEN, 'left', 0, 85);
      ty += 7.6;
    }
  });
  labels.push({ pieceId: p.id, kind: 'splice', text: lines.join(' | ') });
  return Math.max(yc + (H * s) / 2 + 22, ty) - y;
}

/**
 * Small detail of a wood chord splice from the report's WoodSplice (nothing recomputed): the joint seen from the side with the plate
 * or the scab and its bolt pattern (spacings, end and edge distances), the cross-section, and the text. Returns the height used.
 */
function woodSpliceDetail(c: Canvas, x0: number, y: number, p: CutPiece, sp: WoodSplice, labels: ShopLabel[]): number {
  const g = sp.geometry;
  const sec = getSection(p.section);
  const d = sec.d;
  const b = sec.b;
  const L = g.length;
  const s = Math.min(150 / (L * 1.4), 40 / d, 14);
  const top = y + 17;
  const yc = top + (d * s) / 2 + 2;
  const f3 = (v: number): string => nd(v, 3);
  c.text(x0, y + 4, `${g.type === 'plate' ? 'Metal plate splice' : 'Scab splice'} detail (not to scale), ${p.section} ${lumberLabel(p.lumber)}`, 7, ACCENT, 'left', 0, 85);
  const win = L * 1.4;
  const xa = x0 + 4;
  const xj = xa + (win * s) / 2;
  c.polygon([{ x: xa, y: yc - (d * s) / 2 }, { x: xa + win * s, y: yc - (d * s) / 2 }, { x: xa + win * s, y: yc + (d * s) / 2 }, { x: xa, y: yc + (d * s) / 2 }], BOARD, INK, 0.8, 40);
  c.text(xa, top - 2, 'Side', 5.5, MUTED, 'left', 0, 85);
  const dimY = yc + (d * s) / 2 + 10;
  if (g.type === 'plate') {
    c.rect(xj - (L * s) / 2, yc - (g.width * s) / 2, L * s, g.width * s, '#d9d2bd', GREEN, 0.7, 50);
  } else {
    c.rect(xj - (L * s) / 2, yc - (d * s) / 2, L * s, d * s, '#d9d2bd', GREEN, 0.7, 50);
    const r = Math.max(((g.D + 1 / 16) * s) / 2, 1.1);
    for (let k = 0; k < g.cols; k++) {
      for (let q = 0; q < g.rows; q++) {
        const dx = g.endDistance + k * g.boltSpacing;
        const dy = (q - (g.rows - 1) / 2) * g.rowSpacing;
        for (const sign of [-1, 1]) c.circle(xj + sign * dx * s, yc + dy * s, r, '#ffffff', INK, 0.6, 56);
      }
    }
    // Distances along the right half of the joint (the pattern is symmetric about it).
    const pts = [0, g.endDistance, ...Array.from({ length: g.cols - 1 }, (_, k) => g.endDistance + (k + 1) * g.boltSpacing), L / 2];
    for (let i = 0; i + 1 < pts.length; i++) c.hdim(xj + pts[i]! * s, xj + pts[i + 1]! * s, dimY, f3(pts[i + 1]! - pts[i]!), 5.4);
  }
  c.line(xj, yc - (d * s) / 2 - 4, xj, yc + (d * s) / 2 + 4, 1.2, RED, 55);
  c.hdim(xj - (L * s) / 2, xj + (L * s) / 2, dimY + 10, `${g.type === 'plate' ? 'plate' : 'scab'} ${nd(L, 2)} in`, 6);
  // Cross-section.
  const xs = xa + win * s + 40;
  const cx = xs + (b * s) / 2;
  c.polygon([{ x: xs, y: yc - (d * s) / 2 }, { x: xs + b * s, y: yc - (d * s) / 2 }, { x: xs + b * s, y: yc + (d * s) / 2 }, { x: xs, y: yc + (d * s) / 2 }], BOARD, INK, 0.8, 40);
  const tw = Math.max((g.type === 'plate' ? 0.04 : b) * s, 1.2);
  const hh = g.type === 'plate' ? g.width : d;
  c.rect(xs - tw, yc - (hh * s) / 2, tw, hh * s, '#d9d2bd', GREEN, 0.5, 52);
  c.rect(xs + b * s, yc - (hh * s) / 2, tw, hh * s, '#d9d2bd', GREEN, 0.5, 52);
  if (g.type === 'scab') for (let q = 0; q < g.rows; q++) c.line(xs - tw - 2, yc + (q - (g.rows - 1) / 2) * g.rowSpacing * s, xs + b * s + tw + 2, yc + (q - (g.rows - 1) / 2) * g.rowSpacing * s, 0.9, INK, 56);
  c.text(cx, yc + (d * s) / 2 + 8, 'Section', 5.5, MUTED, 'center', 0, 85);

  const lines: string[] =
    g.type === 'plate'
      ? [
          `2 x ${g.product} plate ${f3(g.width)} x ${f3(g.length)} in, one on each face, centred on the joint, plate axis along the chord`,
          `Press the teeth in full; the plate covers both segments by ${f3(g.length / 2)} in each`,
        ]
      : [
          `2 x scab ${p.section} ${lumberLabel(p.lumber)}, ${f3(g.length)} in long, one on each face, centred on the joint`,
          `${g.bolts} x ${f3(g.D)} in A307 bolts x ${f3(g.boltLength)} in with nut and 2 washers; ${f3(g.D + 1 / 16)} in holes through both scabs and the chord; ${g.rows} row${g.rows > 1 ? 's' : ''} x ${g.cols} per side of the joint`,
          `Spacing ${f3(g.boltSpacing)} in in the row, ${g.rows > 1 ? `${f3(g.rowSpacing)} in between rows, ` : ''}edge distance ${f3(g.edgeDistance)} in; end distance ${f3(g.endDistance)} in from the joint to the first bolt and ${f3(g.scabEndDistance)} in from the last bolt to the end of the scab`,
        ];
  lines.push(`Butt the two segments square at the joint. Check: ${sp.ok ? 'passes' : 'fails'}, ratio ${nd(sp.ratio, 2)} (${sp.governing})`);
  const tx = xs + b * s + 36;
  let ty = top + 2;
  lines.forEach((l, i) => {
    for (const w of wrapText(l, CONTENT.x1 - tx, 6.4)) {
      c.text(tx, ty + 3, w, 6.4, i === 0 ? INK : GREEN, 'left', 0, 85);
      ty += 7.6;
    }
  });
  labels.push({ pieceId: p.id, kind: 'splice', text: lines.join(' | ') });
  return Math.max(dimY + 18, ty) - y;
}

/** Draw one distinct piece in a cell starting at (x0, y0); returns the height used. */
function drawPiece(c: Canvas, x0: number, y0: number, g: PieceGroup, labels: ShopLabel[], steel?: ReportData['steel']): number {
  const lp = g.rep;
  const p = lp.piece;
  const CW = CONTENT.x1 - CONTENT.x0;
  const sc = niceScale(Math.min((CW - 110) / Math.max(lp.length, 1), 44 / p.depth, 20));
  const s = sc.s;
  const qty = g.members.length;
  let y = y0;

  const ids = g.members.map((m) => m.local.piece.id).join(', ');
  c.text(x0, y + 5, `${ids}   ${ROLE_NAME[p.role]}   ${pieceName(p)}${qty > 1 ? `   (quantity ${qty})` : ''}`, 8.5, INK, 'left', 0, 85);
  c.text(x0 + CW, y + 5, `Scale ${sc.text}`, 6.5, MUTED, 'right', 0, 85);
  y += 12;
  c.text(x0, y + 3.5, materialFull(p), 6.5, MUTED, 'left', 0, 85);
  y += 8.5;
  const info = [
    `Long point ${ftIn(p.longPoint)}`,
    `Short point ${ftIn(p.shortPoint)}`,
    `Centerline ${ftIn(p.centerline)}`,
    `Depth ${ftIn(p.depth)}`,
    `Angle to horizontal ${angText(lp.slopeDeg)}`,
    ...(spliceOf(steel, p) || p.woodSplice ? [p.woodSplice ? 'Stock: spliced, boards below' : 'Stock: spliced, bars below'] : [`Stock ${stockText(p, steel)}`]),
    ...(p.steel ? [`Weight ${nd(p.steel.weightLb, 1)} lb`] : []),
  ].join('     ');
  c.text(x0, y + 3.5, info, 6.8, INK, 'left', 0, 85);
  y += 8.5;
  if (qty > 1) {
    const fromRight = (r: PieceGroup['members'][number]['relation']): boolean => r === 'turned' || r === 'mirror';
    const parts = g.members
      .slice(1)
      .map((m) => (m.relation === 'same' ? `${m.local.piece.id} identical` : `${m.local.piece.id} ${RELATION_NOTE[m.relation]}${p.role !== 'web' && fromRight(m.relation) ? ' (measure its layout marks from its right long point)' : ''}`));
    for (const line of wrapText(`Quantity ${qty}: ${parts.join('; ')}.`, CW, 6.5)) {
      c.text(x0, y + 3.5, line, 6.5, ACCENT, 'left', 0, 85);
      y += 8;
    }
  }
  if (p.steel && steel && qty > 1 && !spliceOf(steel, p)) {
    const bars = g.members.map((m) => `${m.local.piece.id}: ${stockText(m.local.piece, steel)}`).join('; ');
    for (const line of wrapText(`Bars: ${bars}.`, CW, 6.5)) {
      c.text(x0, y + 3.5, line, 6.5, MUTED, 'left', 0, 85);
      y += 8;
    }
  }
  y += 3;

  // End cuts: an enlarged view of each end with its text.
  const left = endRow(c, x0, y, lp, 'left', CW / 2 - 6, labels);
  const right = endRow(c, x0 + CW / 2 + 6, y, lp, 'right', CW / 2 - 6, labels);
  y += Math.max(left, right) + 4;

  // Geometry in page points: u along the board, v up.
  const bx = x0 + CW / 2 - (lp.length * s) / 2;
  const X = (u: number): number => bx + u * s;
  const hb = p.depth * s;
  const isChord = p.role !== 'web';

  // Layout marks above the board (chords): a chain of working points measured from the left long point.
  let chainH = 0;
  const markLabels = lp.marks.map((m) => ({ x: X(m.u), text: `pt ${m.point}  ${ftIn(m.u)}`, u: m.u }));
  const rows: { right: number }[] = [];
  const level = markLabels.map((m) => {
    const w = textWidth(m.text, 6);
    let k = rows.findIndex((r) => r.right < m.x - w / 2 - 3);
    if (k < 0) {
      rows.push({ right: -Infinity });
      k = rows.length - 1;
    }
    rows[k]!.right = m.x + w / 2;
    return k;
  });
  if (isChord && lp.marks.length > 0) chainH = 8 + rows.length * 7.4;
  const chainY = y + chainH - 3;
  if (isChord && lp.marks.length > 0) {
    c.line(X(lp.marks[0]!.u), chainY, X(lp.marks[lp.marks.length - 1]!.u), chainY, 0.5, DIM, 60);
    lp.marks.forEach((m, i) => {
      const rowY = chainY - 5 - level[i]! * 7.4;
      c.line(X(m.u), chainY + 3, X(m.u), rowY + 3, 0.4, DIM, 59);
      c.tick(X(m.u), chainY, DIM);
      c.text(X(m.u), rowY, markLabels[i]!.text, 6, DIM, 'center', 0, 85);
      labels.push({ pieceId: p.id, kind: 'mark', text: markLabels[i]!.text });
    });
  }
  y += chainH;

  const boardTop = y + 2;
  const yb = boardTop + hb / 2;
  const Y = (v: number): number => yb - v * s;
  const poly = lp.outline.map((q) => ({ x: X(q.x), y: Y(q.y) }));
  c.polygon(poly, BOARD, INK, 0.9, 40);
  c.line(X(lp.workStart), Y(0), X(lp.workEnd), Y(0), 0.35, MUTED, 45);
  for (const m of lp.marks) {
    c.line(X(m.u) - 2, Y(0), X(m.u) + 2, Y(0), 0.7, ACCENT, 46);
    c.line(X(m.u), Y(0) - 2, X(m.u), Y(0) + 2, 0.7, ACCENT, 46);
  }
  // Long points (filled) and short points (open).
  const minX = Math.min(...lp.outline.map((q) => q.x));
  const maxX = Math.max(...lp.outline.map((q) => q.x));
  for (const q of lp.outline) {
    if (Math.abs(q.x - minX) < 1e-6 || Math.abs(q.x - maxX) < 1e-6) c.circle(X(q.x), Y(q.y), 1.7, ACCENT, null, 0, 70);
    else if (Math.abs(q.x - lp.shortLeft) < 1e-4 || Math.abs(q.x - lp.shortRight) < 1e-4) c.circle(X(q.x), Y(q.y), 1.7, '#ffffff', ACCENT, 0.6, 70);
  }
  const bottom = boardTop + hb;

  // Dimension lines under the board: centerline, short point, long point.
  const dimY = (k: number): number => bottom + 11 + k * 12;
  const vertexAt = (u: number): Pt => lp.outline.reduce((best, q) => (Math.abs(q.x - u) < Math.abs(best.x - u) - 1e-9 || (Math.abs(Math.abs(q.x - u) - Math.abs(best.x - u)) < 1e-9 && q.y < best.y) ? q : best), lp.outline[0]!);
  const dim = (k: number, u1: number, u2: number, label: string, kind: ShopLabel['kind'], from1: number, from2: number): void => {
    const yy = dimY(k);
    c.line(X(u1), from1, X(u1), yy + 3, 0.4, DIM, 58);
    c.line(X(u2), from2, X(u2), yy + 3, 0.4, DIM, 58);
    c.hdim(X(u1), X(u2), yy, label, 6.6);
    labels.push({ pieceId: p.id, kind, text: label });
  };
  dim(0, lp.workStart, lp.workEnd, `Centerline ${ftIn(p.centerline)}`, 'centerline', Y(0) + 2, Y(0) + 2);
  const sL = vertexAt(lp.shortLeft);
  const sR = vertexAt(lp.shortRight);
  dim(1, lp.shortLeft, lp.shortRight, `Short point ${ftIn(p.shortPoint)}`, 'short', Y(sL.y) + 1, Y(sR.y) + 1);
  const lL = vertexAt(minX);
  const lR = vertexAt(maxX);
  dim(2, minX, maxX, `Long point ${ftIn(p.longPoint)}`, 'long', Y(lL.y) + 1, Y(lR.y) + 1);

  // Depth, at the right end.
  const edgeRight = (v: number): number => Math.max(...lp.outline.filter((q) => Math.abs(q.y - v) < 1e-6).map((q) => q.x));
  const xd = X(maxX) + 14;
  const yTop = Y(p.depth / 2);
  const yBot = Y(-p.depth / 2);
  c.line(X(edgeRight(p.depth / 2 - 1e-7 > 0 ? p.depth / 2 : 0)), yTop, xd + 2, yTop, 0.4, DIM, 58);
  c.line(X(edgeRight(-p.depth / 2)), yBot, xd + 2, yBot, 0.4, DIM, 58);
  c.line(xd, yTop, xd, yBot, 0.5, DIM, 60);
  c.tick(xd, yTop);
  c.tick(xd, yBot);
  c.text(xd + 4, (yTop + yBot) / 2, `Depth ${ftIn(p.depth)}`, 6.4, DIM, 'left', 0, 85);
  labels.push({ pieceId: p.id, kind: 'depth', text: `Depth ${ftIn(p.depth)}` });

  let lastDim = 2;
  const ssp = spliceOf(steel, p);
  const wsp = p.woodSplice;
  const sp = ssp ? { at: ssp.at, segments: ssp.segments.map((x) => ({ id: x.id, length: x.length, where: `Bar ${x.bar}` })) } : wsp ? { at: wsp.at, segments: wsp.segments.map((x) => ({ id: x.id, length: x.length, where: `${x.stockFt} ft board` })) } : undefined;
  if (sp) {
    // The splice joint on the board, its distance from the left long point, and the two cut segments with their bars.
    const xs = X(minX + sp.at);
    c.line(xs, Y(p.depth / 2) - 3, xs, Y(-p.depth / 2) + 3, 1.6, RED, 72);
    c.text(xs, Y(p.depth / 2) - 7, 'SPLICE', 6, RED, 'center', 0, 85);
    const at = `Splice at ${ftIn(sp.at)} from the left long point`;
    c.line(xs, Y(-p.depth / 2) + 1, xs, dimY(3) + 3, 0.4, DIM, 58);
    c.line(X(minX), Y(lL.y) + 1, X(minX), dimY(3) + 3, 0.4, DIM, 58);
    c.hdim(X(minX), xs, dimY(3), at, 6.6, RED);
    labels.push({ pieceId: p.id, kind: 'splice', text: at });
    const [sa, sb] = sp.segments;
    const segDim = (k: number, u1: number, u2: number, tag: string, seg: { id: string; length: number; where: string }): void => {
      const text = `${tag} ${seg.id} ${ftIn(seg.length)} cut, ${seg.where}`;
      c.line(X(u1), Y(-p.depth / 2) + 1, X(u1), dimY(k) + 3, 0.4, DIM, 58);
      c.line(X(u2), Y(-p.depth / 2) + 1, X(u2), dimY(k) + 3, 0.4, DIM, 58);
      c.hdim(X(u1), X(u2), dimY(k), text, 6.6);
      labels.push({ pieceId: p.id, kind: 'segment', text });
    };
    segDim(4, minX, minX + sp.at, 'a', sa!);
    segDim(5, minX + sp.at, maxX, 'b', sb!);
    lastDim = 5;
  }
  y = dimY(lastDim) + 8;
  if (sp) {
    // Members of the group: every one has its own segments and bars.
    const rows = g.members.map((m) => {
      const q = spliceOf(steel, m.local.piece);
      const w = m.local.piece.woodSplice;
      const segs = q ? q.segments.map((x) => ({ id: x.id, length: x.length, where: `Bar ${x.bar}` })) : w ? w.segments.map((x) => ({ id: x.id, length: x.length, where: `${x.stockFt} ft board` })) : null;
      const at = q?.at ?? w?.at ?? 0;
      return segs ? `${m.local.piece.id}: a ${segs[0]!.id} ${ftIn(segs[0]!.length)} (${segs[0]!.where}), b ${segs[1]!.id} ${ftIn(segs[1]!.length)} (${segs[1]!.where}), splice ${ftIn(at)} from its left long point` : '';
    }).filter((t) => t);
    if (qty > 1) for (const line of wrapText(`Cut segments: ${rows.join('; ')}.`, CW, 6.5)) {
      c.text(x0, y + 3.5, line, 6.5, ACCENT, 'left', 0, 85);
      y += 8;
    }
    y += (ssp ? spliceDetail(c, x0, y + 2, p, ssp, labels) : woodSpliceDetail(c, x0, y + 2, p, wsp!, labels)) + 2;
  }

  // Layout marks table (chords).
  if (isChord && lp.marks.some((m) => m.others.length > 0 || m.bearing)) {
    const spec: TableSpec = {
      title: 'Layout marks: panel points along this piece, from the left long point',
      columns: [{ label: 'Pt' }, { label: 'Meets here' }, { label: 'Working point', align: 'right' }, { label: 'Lands on this piece (from - to)' }],
      rows: lp.marks.map((m) => [
        String(m.point),
        [...m.others.map((o) => `${o.name} (${o.pieceId})`), ...(m.bearing ? ['bearing'] : [])].join(', ') || 'end of piece',
        ftIn(m.u),
        m.others.map((o) => (o.footLo !== null && o.footHi !== null ? `${ftIn(o.footLo)} - ${ftIn(o.footHi)}` : 'at the end')).join('; ') || '',
      ]),
    };
    y += simpleTable(c, x0, y, spec, 6.2, CW * 0.8);
    for (const r of spec.rows) labels.push({ pieceId: p.id, kind: 'mark', text: r.join(' | ') });
  }
  c.line(x0, y + 4, x0 + CW, y + 4, 0.4, RULE, 35);
  return y + 10 - y0;
}

function pieceSheets(groups: PieceGroup[], steel?: ReportData['steel']): ShopSheet[] {
  const sheets: { canvas: Canvas; labels: ShopLabel[]; y: number }[] = [];
  for (const g of groups) {
    const h = drawPiece(new Canvas(), CONTENT.x0, 0, g, [], steel);
    // First sheet with room for it (a short piece fills the space a long one left), else a new sheet.
    let sh = sheets.find((x) => x.y + h <= CONTENT.y1);
    if (!sh) {
      sh = { canvas: new Canvas(), labels: [], y: CONTENT.y0 };
      sheets.push(sh);
    }
    drawPiece(sh.canvas, CONTENT.x0, sh.y, g, sh.labels, steel);
    sh.y += h;
  }
  return sheets.map((s) => ({ id: 'pieces', title: 'Piece details', scale: 'as noted', commands: s.canvas.commands, labels: s.labels }));
}

/* ------------------------------------------------------------------ */
/* The drawing                                                          */
/* ------------------------------------------------------------------ */

export function buildShopDrawing(input: ShopInput): ShopDrawing {
  const { truss, cutList } = input;
  const locals = localPieces(truss, cutList);
  const kd = keyDimensions(truss);
  const overallHeight = cutList.length ? Math.max(...cutList.flatMap((p) => p.outline.map((q) => q.y))) : 0;
  const groups = groupPieces(locals, spliceCompatible);
  const sheets: ShopSheet[] = cutList.length === 0 ? [] : [assemblySheet(input, locals, kd), ...tablesSheets(input, locals, kd, overallHeight), ...cuttingPlanSheets(input), ...pieceSheets(groups, input.steel)];

  // Frame and title block on every sheet.
  const pitches = [...new Set(memberAngles(truss).filter((m) => m.role === 'topChord' && m.riseOver12 !== null && m.riseOver12 > 0.01).map((m) => nd(m.riseOver12!, 2)))].map((r) => `${r}/12`);
  const materials = [...new Set(cutList.map((p) => memberSizeLabel(p.section, p.lumber)))];
  const trussText = `${input.meta.templateName} truss${kd.span !== null ? `, ${ftIn(kd.span)} span` : ''}${pitches.length ? `, ${pitches.join(' / ')}` : ''}`;
  const materialText = materials.length > 2 ? `${materials.slice(0, 2).join(', ')} and ${materials.length - 2} more` : materials.join(', ');
  sheets.forEach((sh, i) => {
    const c = new Canvas();
    frameAndTitle(c, { truss: trussText, material: materialText, sheet: sh.title, scale: sh.scale === 'n/a' ? '-' : sh.scale, date: input.meta.date, n: i + 1, of: sheets.length, program: `${input.meta.appName} ${input.meta.appVersion}` });
    sh.commands.push(...c.commands);
  });
  return { width: PAGE_W, height: PAGE_H, sheets, groups };
}
