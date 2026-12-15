/**
 * PDF layout of a Report (src/report/types.ts) with jsPDF: Letter landscape, vector drawings,
 * tables that paginate and repeat their header, page numbers, running header and a contents list.
 * jsPDF is loaded with a dynamic import, so it is only fetched (or, in the single-file build,
 * only initialised) when a report is made.
 *
 * The standard PDF fonts only cover Latin-1, so text goes through `ascii()` first (Greek letters
 * and math symbols get plain-letter stand-ins).
 */
import type { jsPDF } from 'jspdf';
import type { DrawCommand } from '@/viz/types';
import { buildShopDrawing, shopInputFromReport } from './shopDrawing';
import { drawShopSheets } from './shopPdf';
import type { Report, ReportBlock, ReportDrawing, ReportSection, RowStatus } from './types';

type TableBlock = Extract<ReportBlock, { kind: 'table' }>;

const PAGE_W = 792;
const PAGE_H = 612;
const MARGIN = 36;
const TOP = 52;
const BOTTOM = PAGE_H - 44;
const CONTENT_W = PAGE_W - 2 * MARGIN;

const INK = '#22201c';
const MUTED = '#6b665a';
const ACCENT = '#7a2d12';
const RULE = '#cfc6ad';
const HEAD_BG = '#e4dcc4';
const SUB_BG = '#efe9d8';
const ZEBRA = '#f8f5ec';
const FAIL_BG = '#fde8e6';
const FAIL_INK = '#8a1c14';
const OK_INK = '#1f6b3d';

/** Latin-1 safe text. */
export function ascii(text: string): string {
  const map: Record<string, string> = {
    '∞': 'inf', 'θ': 'theta', '≤': '<=', '≥': '>=', '→': '->', '←': '<-', '↔': '<->', '−': '-', '‘': "'", '’': "'", '“': '"', '”': '"',
    '′': "'", '″': '"', '–': '-', '—': '-', '•': '-', '…': '...', 'φ': 'phi', 'λ': 'lambda', '≈': '~', '≠': '!=', '∑': 'sum',
    ' ': ' ',
  };
  let out = '';
  for (const ch of text) {
    const m = map[ch];
    if (m !== undefined) out += m;
    else if (ch.charCodeAt(0) < 256) out += ch;
    else out += '?';
  }
  return out;
}

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  return [parseInt(v.slice(0, 2), 16) || 0, parseInt(v.slice(2, 4), 16) || 0, parseInt(v.slice(4, 6), 16) || 0];
}

/** Layout state: where the next thing goes. */
class Layout {
  y = TOP;
  /** Section title of every page, for the running header. */
  pageTitle: string[] = [''];
  starts = new Map<string, number>();
  constructor(readonly doc: jsPDF, private section: { title: string }) {}

  get page(): number {
    return this.doc.getNumberOfPages();
  }

  setSection(title: string): void {
    this.section.title = title;
    this.pageTitle[this.page - 1] = title;
  }

  newPage(): void {
    this.doc.addPage('letter', 'landscape');
    this.y = TOP;
    this.pageTitle[this.page - 1] = this.section.title;
  }

  ensure(h: number): void {
    if (this.y + h > BOTTOM) this.newPage();
  }
}

function setInk(doc: jsPDF, hex: string): void {
  doc.setTextColor(...rgb(hex));
}

function lineHeight(size: number): number {
  return size * 1.22;
}

/** Wrapped lines of a text at a given width and font. */
function wrap(doc: jsPDF, text: string, width: number): string[] {
  const out: string[] = [];
  for (const part of ascii(text).split('\n')) {
    const lines = doc.splitTextToSize(part, width) as string[];
    out.push(...(lines.length ? lines : ['']));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Blocks                                                              */
/* ------------------------------------------------------------------ */

function drawHeading(L: Layout, text: string, size = 11): void {
  const { doc } = L;
  L.ensure(size * 1.4 + 40);
  L.y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(size);
  setInk(doc, ACCENT);
  doc.text(ascii(text), MARGIN, L.y + size * 0.8);
  L.y += size * 1.5;
}

function drawParagraph(L: Layout, text: string, style: 'normal' | 'note' | 'ok' | 'fail' = 'normal', size = 8.5): void {
  const { doc } = L;
  doc.setFont('helvetica', style === 'note' ? 'italic' : style === 'normal' ? 'normal' : 'bold');
  doc.setFontSize(size);
  const color = style === 'fail' ? FAIL_INK : style === 'ok' ? OK_INK : style === 'note' ? MUTED : INK;
  setInk(doc, color);
  const lh = lineHeight(size);
  const lines = wrap(doc, text, CONTENT_W);
  for (const line of lines) {
    L.ensure(lh);
    doc.text(line, MARGIN, L.y + size * 0.85);
    L.y += lh;
  }
  L.y += 3;
}

function drawList(L: Layout, items: string[], size = 8.5): void {
  const { doc } = L;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(size);
  const lh = lineHeight(size);
  const indent = 10;
  for (const item of items) {
    const lines = wrap(doc, item, CONTENT_W - indent);
    for (const [i, line] of lines.entries()) {
      L.ensure(lh);
      setInk(doc, INK);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(size);
      if (i === 0) doc.text('-', MARGIN + 2, L.y + size * 0.85);
      doc.text(line, MARGIN + indent, L.y + size * 0.85);
      L.y += lh;
    }
    L.y += 1.5;
  }
  L.y += 3;
}

function drawKeyValue(L: Layout, b: Extract<ReportBlock, { kind: 'keyvalue' }>): void {
  const { doc } = L;
  const cols = b.columns ?? 3;
  const cw = CONTENT_W / cols;
  if (b.title) drawHeading(L, b.title, 10);
  for (let i = 0; i < b.items.length; i += cols) {
    const row = b.items.slice(i, i + cols);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const wrapped = row.map((it) => wrap(doc, it.value, cw - 10));
    const labels = row.map((it) => {
      doc.setFontSize(6.8);
      return wrap(doc, it.label, cw - 10);
    });
    const h = Math.max(...wrapped.map((w, j) => w.length * lineHeight(8.5) + labels[j]!.length * lineHeight(6.8))) + 5;
    L.ensure(h);
    row.forEach((_it, j) => {
      const x = MARGIN + j * cw;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      setInk(doc, MUTED);
      labels[j]!.forEach((t, k) => doc.text(t, x, L.y + 6 + k * lineHeight(6.8)));
      const ly = labels[j]!.length * lineHeight(6.8);
      doc.setFontSize(8.5);
      setInk(doc, INK);
      wrapped[j]!.forEach((t, k) => doc.text(t, x, L.y + ly + 7 + k * lineHeight(8.5)));
    });
    L.y += h;
  }
  L.y += 4;
}

interface ColLayout {
  widths: number[];
  size: number;
}

function layoutColumns(doc: jsPDF, b: TableBlock): ColLayout {
  const padX = 3;
  for (const size of [7.2, 6.6, 6, 5.5, 5]) {
    doc.setFontSize(size);
    const nat: number[] = [];
    const min: number[] = [];
    b.columns.forEach((c, j) => {
      doc.setFont('helvetica', 'bold');
      let nw = doc.getTextWidth(ascii(c.label));
      let mw = Math.max(...ascii(c.label).split(/\s+/).map((w) => doc.getTextWidth(w)), 0);
      doc.setFont('helvetica', 'normal');
      for (const row of b.rows) {
        const t = ascii(row[j] ?? '');
        if (t === '') continue;
        nw = Math.max(nw, doc.getTextWidth(t));
        mw = Math.max(mw, ...t.split(/\s+/).map((w) => doc.getTextWidth(w)));
      }
      nat.push(nw + 2 * padX + 1);
      min.push(mw + 2 * padX + 1);
    });
    const totalNat = nat.reduce((a, v) => a + v, 0);
    const totalMin = min.reduce((a, v) => a + v, 0);
    if (totalMin > CONTENT_W && size > 5) continue;
    let widths: number[];
    if (totalNat <= CONTENT_W) {
      // Stretch to the full width, in proportion.
      // (a table with few narrow columns is stretched at most 1.6 times, so it does not spread over the page)
      const target = Math.min(CONTENT_W, totalNat * 1.6);
      const extra = target - totalNat;
      widths = nat.map((w) => w + (extra * w) / totalNat);
    } else {
      // Shrink the columns that have slack (natural over minimum) until it fits.
      const slack = nat.map((w, j) => w - min[j]!);
      const totalSlack = slack.reduce((a, v) => a + v, 0);
      const cut = totalNat - CONTENT_W;
      widths = nat.map((w, j) => (totalSlack > 0 ? w - (cut * slack[j]!) / totalSlack : (w * CONTENT_W) / totalNat));
    }
    return { widths, size };
  }
  const w = CONTENT_W / b.columns.length;
  return { widths: b.columns.map(() => w), size: 5 };
}

function drawTable(L: Layout, b: TableBlock): void {
  const { doc } = L;
  const { widths, size } = layoutColumns(doc, b);
  const padX = 3.5;
  const padY = 2;
  const lh = lineHeight(size);
  const xs: number[] = [];
  widths.reduce((x, w) => (xs.push(x), x + w), MARGIN);
  // A left-aligned column next to a right-aligned one gets extra room, so the two do not run together.
  const padL = b.columns.map((c, j) => padX + ((c.align ?? 'left') === 'left' && b.columns[j - 1]?.align === 'right' ? 5 : 0));

  const cellLines = (text: string, j: number, bold: boolean): string[] => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    return wrap(doc, text, widths[j]! - 2 * padX);
  };
  const headLines = b.columns.map((c, j) => cellLines(c.label, j, true));
  const headH = Math.max(...headLines.map((l) => l.length)) * lh + 2 * padY;
  const titleH = b.title ? 14 : 0;

  const drawHeader = (continued: boolean): void => {
    if (b.title) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      setInk(doc, ACCENT);
      doc.text(ascii(b.title + (continued ? ' (continued)' : '')), MARGIN, L.y + 9);
      L.y += titleH;
    }
    doc.setFillColor(...rgb(HEAD_BG));
    doc.rect(MARGIN, L.y, CONTENT_W, headH, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(size);
    setInk(doc, INK);
    b.columns.forEach((c, j) => {
      const align = c.align ?? 'left';
      const x = align === 'right' ? xs[j]! + widths[j]! - padX : align === 'center' ? xs[j]! + widths[j]! / 2 : xs[j]! + padL[j]!;
      headLines[j]!.forEach((t, k) => doc.text(t, x, L.y + padY + size * 0.85 + k * lh, { align }));
    });
    L.y += headH;
  };

  const prepared = b.rows.map((row, i) => {
    const st: RowStatus = b.status?.[i];
    const bold = st === 'head';
    const lines = st === 'head' ? [wrap(doc, row[0] ?? '', CONTENT_W - 2 * padX)] : row.map((t, j) => cellLines(t, j, false));
    const h = Math.max(1, ...lines.map((l) => l.length)) * lh + 2 * padY;
    return { st, lines, h, bold };
  });

  const first = prepared[0]?.h ?? 0;
  L.ensure(titleH + headH + first + 4);
  drawHeader(false);
  prepared.forEach((r, i) => {
    if (L.y + r.h > BOTTOM) {
      L.newPage();
      drawHeader(true);
    }
    if (r.st === 'fail') {
      doc.setFillColor(...rgb(FAIL_BG));
      doc.rect(MARGIN, L.y, CONTENT_W, r.h, 'F');
    } else if (r.st === 'head') {
      doc.setFillColor(...rgb(SUB_BG));
      doc.rect(MARGIN, L.y, CONTENT_W, r.h, 'F');
    } else if (i % 2 === 1) {
      doc.setFillColor(...rgb(ZEBRA));
      doc.rect(MARGIN, L.y, CONTENT_W, r.h, 'F');
    }
    doc.setFont('helvetica', r.bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    setInk(doc, r.st === 'fail' ? FAIL_INK : INK);
    if (r.st === 'head') {
      r.lines[0]!.forEach((t, k) => doc.text(t, MARGIN + padX, L.y + padY + size * 0.85 + k * lh));
    } else {
      b.columns.forEach((c, j) => {
        const align = c.align ?? 'left';
        const x = align === 'right' ? xs[j]! + widths[j]! - padX : align === 'center' ? xs[j]! + widths[j]! / 2 : xs[j]! + padL[j]!;
        r.lines[j]!.forEach((t, k) => doc.text(t, x, L.y + padY + size * 0.85 + k * lh, { align }));
      });
    }
    doc.setDrawColor(...rgb(RULE));
    doc.setLineWidth(0.3);
    doc.line(MARGIN, L.y + r.h, MARGIN + CONTENT_W, L.y + r.h);
    L.y += r.h;
  });
  L.y += 4;
  if (b.note) drawParagraph(L, b.note, 'note', 7.2);
  else L.y += 4;
}

function drawCalcs(L: Layout, b: Extract<ReportBlock, { kind: 'calcs' }>): void {
  const { doc } = L;
  const gap = 12;
  const cw = (CONTENT_W - gap) / 2;
  const size = 7;
  const lh = size * 1.26;
  const pad = 5;
  const wrapped = b.cards.map((c) => {
    doc.setFont('courier', 'normal');
    doc.setFontSize(size);
    const lines: { text: string; cont: boolean }[] = [];
    c.lines.slice(1).forEach((l) => {
      const parts = wrap(doc, l, cw - 2 * pad - 6);
      parts.forEach((p, i) => lines.push({ text: p, cont: i > 0 }));
    });
    return lines;
  });
  for (let i = 0; i < b.cards.length; i += 2) {
    const pair = [i, i + 1].filter((k) => k < b.cards.length);
    const h = Math.max(...pair.map((k) => wrapped[k]!.length * lh + 20)) + 4;
    L.ensure(h);
    for (const [col, k] of pair.entries()) {
      const card = b.cards[k]!;
      const x = MARGIN + col * (cw + gap);
      doc.setDrawColor(...rgb(card.ok ? RULE : FAIL_INK));
      doc.setLineWidth(0.6);
      doc.setFillColor(...rgb(card.ok ? '#fffdf6' : FAIL_BG));
      doc.rect(x, L.y, cw, h - 4, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      setInk(doc, card.ok ? ACCENT : FAIL_INK);
      doc.text(ascii(card.lines[0] ?? card.title), x + pad, L.y + 11);
      doc.setFont('courier', 'normal');
      doc.setFontSize(size);
      setInk(doc, INK);
      wrapped[k]!.forEach((l, n) => doc.text(l.text, x + pad + (l.cont ? 6 : 0), L.y + 20 + n * lh + size * 0.8));
    }
    L.y += h;
  }
  L.y += 2;
}

/* ------------------------------------------------------------------ */
/* Drawings                                                            */
/* ------------------------------------------------------------------ */

/** Draw a list of DrawCommands (y down, inches) into the box [x, y, w, h] on the current page, scaled to fit and centred. */
export function drawCommandsPdf(doc: jsPDF, d: ReportDrawing, box: { x: number; y: number; w: number; h: number }): void {
  const bw = Math.max(d.bounds.x1 - d.bounds.x0, 1e-6);
  const bh = Math.max(d.bounds.y1 - d.bounds.y0, 1e-6);
  const pad = 4;
  const s = Math.min((box.w - 2 * pad) / bw, (box.h - 2 * pad) / bh);
  const ox = box.x + (box.w - bw * s) / 2 - d.bounds.x0 * s;
  const oy = box.y + (box.h - bh * s) / 2 - d.bounds.y0 * s;
  const px = (v: number): number => ox + v * s;
  const py = (v: number): number => oy + v * s;
  doc.setLineCap('round');
  doc.setLineJoin('round');
  const ordered = d.commands.map((c, i) => ({ c, i })).sort((a, b) => a.c.layer - b.c.layer || a.i - b.i).map((e) => e.c);
  let alpha = 1;
  const setAlpha = (a: number): void => {
    if (Math.abs(a - alpha) < 1e-6) return;
    alpha = a;
    doc.setGState(doc.GState({ opacity: a, 'stroke-opacity': a }));
  };
  for (const c of ordered as DrawCommand[]) {
    if (c.kind === 'stroke') {
      if (c.points.length < 2) continue;
      setAlpha(c.alpha);
      doc.setDrawColor(...rgb(c.color));
      doc.setLineWidth(Math.max(0.12, c.width * s));
      const p0 = c.points[0]!;
      const deltas: [number, number][] = [];
      for (let i = 1; i < c.points.length; i++) deltas.push([(c.points[i]!.x - c.points[i - 1]!.x) * s, (c.points[i]!.y - c.points[i - 1]!.y) * s]);
      doc.lines(deltas, px(p0.x), py(p0.y), [1, 1], 'S', false);
    } else if (c.kind === 'fill') {
      if (c.polygon.length < 3) continue;
      setAlpha(c.alpha);
      doc.setFillColor(...rgb(c.color));
      const p0 = c.polygon[0]!;
      const deltas: [number, number][] = [];
      for (let i = 1; i < c.polygon.length; i++) deltas.push([(c.polygon[i]!.x - c.polygon[i - 1]!.x) * s, (c.polygon[i]!.y - c.polygon[i - 1]!.y) * s]);
      doc.lines(deltas, px(p0.x), py(p0.y), [1, 1], 'F', true);
    } else {
      setAlpha(1);
      const fs = Math.max(3, c.size * s);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(fs);
      doc.setTextColor(...rgb(c.color));
      const text = ascii(c.text);
      const w = doc.getTextWidth(text);
      const shift = c.align === 'left' ? 0 : c.align === 'right' ? -w : -w / 2;
      const cos = Math.cos(c.rotation);
      const sin = Math.sin(c.rotation);
      const down = fs * 0.35;
      // Start point: along the text direction by `shift`, then down by the baseline offset (perpendicular, screen y down).
      const sx = px(c.at.x) + shift * cos + down * -sin;
      const sy = py(c.at.y) + shift * sin + down * cos;
      if (Math.abs(c.rotation) < 1e-6) doc.text(text, sx, sy);
      else doc.text(text, sx, sy, { angle: -(c.rotation * 180) / Math.PI });
    }
  }
  setAlpha(1);
}

function drawDrawingBlock(L: Layout, b: Extract<ReportBlock, { kind: 'drawing' }>, report: Report, maxFrac: number): void {
  const { doc } = L;
  const d = report.drawings[b.id];
  if (!d) return;
  L.ensure(260);
  drawHeading(L, b.title, 10.5);
  const capH = b.caption ? 32 : 0;
  const legendH = d.legend ? 18 : 0;
  const avail = BOTTOM - L.y - capH - legendH - 6;
  const h = Math.min(avail, (BOTTOM - TOP) * maxFrac);
  const box = { x: MARGIN, y: L.y, w: CONTENT_W, h };
  doc.setDrawColor(...rgb(RULE));
  doc.setLineWidth(0.5);
  doc.rect(box.x, box.y, box.w, box.h, 'S');
  drawCommandsPdf(doc, d, box);
  L.y += h + 3;
  if (d.legend) {
    // Colour key.
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    let x = MARGIN;
    setInk(doc, MUTED);
    doc.text(ascii(d.legend.title) + ':', x, L.y + 8);
    x += doc.getTextWidth(ascii(d.legend.title) + ':') + 6;
    for (const band of d.legend.bands) {
      doc.setFillColor(...rgb(band.color));
      doc.rect(x, L.y + 1.5, 9, 8, 'F');
      setInk(doc, INK);
      doc.text(ascii(band.label), x + 12, L.y + 8);
      x += 12 + doc.getTextWidth(ascii(band.label)) + 10;
    }
    L.y += legendH;
  }
  if (b.caption) drawParagraph(L, b.caption, 'note', 7.2);
}

/* ------------------------------------------------------------------ */
/* Document                                                            */
/* ------------------------------------------------------------------ */

function drawBlock(L: Layout, b: ReportBlock, report: Report, drawingFrac: number): void {
  switch (b.kind) {
    case 'heading':
      drawHeading(L, b.text);
      break;
    case 'paragraph':
      drawParagraph(L, b.text, b.style ?? 'normal');
      break;
    case 'keyvalue':
      drawKeyValue(L, b);
      break;
    case 'list':
      drawList(L, b.items);
      break;
    case 'table':
      drawTable(L, b);
      break;
    case 'calcs':
      drawCalcs(L, b);
      break;
    case 'drawing':
      drawDrawingBlock(L, b, report, drawingFrac);
      break;
  }
}

function drawSectionTitle(L: Layout, title: string): void {
  const { doc } = L;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  setInk(doc, INK);
  doc.text(ascii(title), MARGIN, L.y + 14);
  doc.setDrawColor(...rgb(ACCENT));
  doc.setLineWidth(1.2);
  doc.line(MARGIN, L.y + 20, MARGIN + CONTENT_W, L.y + 20);
  L.y += 28;
}

/** Cover: title block, verdict, disclaimer. Returns after the title block (the summary section follows on the same page). */
function drawCover(L: Layout, report: Report): void {
  const { doc } = L;
  const m = report.meta;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(24);
  setInk(doc, INK);
  doc.text(ascii(m.title), MARGIN, L.y + 22);
  L.y += 34;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  setInk(doc, MUTED);
  doc.text(ascii(`${m.appName}, version ${m.appVersion} (build ${m.appCommit}). Generated ${m.date}.`), MARGIN, L.y + 8);
  L.y += 16;
  doc.setDrawColor(...rgb(ACCENT));
  doc.setLineWidth(1.5);
  doc.line(MARGIN, L.y, MARGIN + CONTENT_W, L.y);
  L.y += 10;
  // Title block.
  const cells: [string, string][] = [
    ['Truss', m.templateName],
    ['Date', m.date],
    ['Program', `${m.appName} ${m.appVersion}`],
    ['Build', m.appCommit],
    ['Result', report.summary.ok ? 'All checks pass' : 'Checks FAIL'],
    ['Sealed', 'NOT a sealed engineering design'],
  ];
  const cw = CONTENT_W / cells.length;
  doc.setDrawColor(...rgb(INK));
  doc.setLineWidth(0.8);
  doc.rect(MARGIN, L.y, CONTENT_W, 34, 'S');
  cells.forEach(([k, v], i) => {
    const x = MARGIN + i * cw;
    if (i > 0) doc.line(x, L.y, x, L.y + 34);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    setInk(doc, MUTED);
    doc.text(k.toUpperCase(), x + 4, L.y + 9);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setInk(doc, k === 'Result' && !report.summary.ok ? FAIL_INK : k === 'Sealed' ? FAIL_INK : INK);
    const lines = wrap(doc, v, cw - 8);
    lines.slice(0, 2).forEach((t, n) => doc.text(t, x + 4, L.y + 21 + n * 9));
  });
  L.y += 46;
}

/** Build the PDF of a report. */
export async function buildPdf(report: Report, options: { compress?: boolean } = {}): Promise<Uint8Array> {
  const { jsPDF: JsPDF } = await import('jspdf');
  const doc = new JsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter', compress: options.compress ?? true, floatPrecision: 3 });
  doc.setProperties({
    title: report.meta.title,
    subject: 'Truss design report',
    author: report.meta.appName,
    creator: `${report.meta.appName} ${report.meta.appVersion}`,
    keywords: 'truss, NDS 2024, ASCE 7-22, ANSI/TPI 1',
  });
  const L = new Layout(doc, { title: 'Summary' });

  const [summary, ...rest] = report.sections as [ReportSection, ...ReportSection[]];
  drawCover(L, report);
  for (const b of summary.blocks) drawBlock(L, b, report, 0.6);

  // Contents (filled in at the end: the page numbers are not known yet).
  const shop = buildShopDrawing(shopInputFromReport(report));
  const tocLines = rest.length + 1 + (shop.sheets.length > 0 ? 1 : 0);
  L.ensure(tocLines * 12 + 30);
  const toc = { page: L.page, y: L.y };
  L.y += tocLines * 12 + 22;

  for (const s of rest) {
    L.newPage();
    L.setSection(s.title);
    L.starts.set(s.id, L.page);
    drawSectionTitle(L, s.title);
    for (const b of s.blocks) drawBlock(L, b, report, s.id === 'drawings' ? 0.7 : 0.9);
  }

  // Shop drawing sheets (assembly, tables, piece details), each on a page of its own.
  if (shop.sheets.length > 0) {
    L.newPage();
    L.setSection('Shop drawing');
    L.starts.set('shop', L.page);
    drawShopSheets(doc, shop, drawCommandsPdf, () => L.newPage());
  }

  // Contents list on the cover.
  doc.setPage(toc.page);
  let ty = toc.y;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  setInk(doc, ACCENT);
  doc.text('Contents', MARGIN, ty + 8);
  ty += 20;
  doc.setFontSize(8.5);
  const entries: [string, number][] = [[summary.title, 1], ...rest.map((s): [string, number] => [s.title, L.starts.get(s.id) ?? 1]), ...(shop.sheets.length > 0 ? [['Shop drawing', L.starts.get('shop') ?? 1] as [string, number]] : [])];
  for (const [title, page] of entries) {
    doc.setFont('helvetica', 'normal');
    setInk(doc, INK);
    doc.text(ascii(title), MARGIN, ty + 8);
    doc.text(String(page), MARGIN + 260, ty + 8, { align: 'right' });
    doc.setDrawColor(...rgb(RULE));
    doc.setLineWidth(0.3);
    doc.setLineDashPattern([1, 2], 0);
    const w = doc.getTextWidth(ascii(title));
    doc.line(MARGIN + w + 4, ty + 9, MARGIN + 252 - doc.getTextWidth(String(page)), ty + 9);
    doc.setLineDashPattern([], 0);
    ty += 12;
  }

  // Running header and footer with page numbers.
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    setInk(doc, MUTED);
    if (p > 1) {
      doc.text(ascii(`${report.meta.title}  |  ${L.pageTitle[p - 1] ?? ''}`), MARGIN, 28);
      doc.setDrawColor(...rgb(RULE));
      doc.setLineWidth(0.5);
      doc.line(MARGIN, 34, MARGIN + CONTENT_W, 34);
    }
    doc.setDrawColor(...rgb(RULE));
    doc.setLineWidth(0.5);
    doc.line(MARGIN, PAGE_H - 34, MARGIN + CONTENT_W, PAGE_H - 34);
    doc.text(ascii(`${report.meta.appName} ${report.meta.appVersion}  |  ${report.meta.date}`), MARGIN, PAGE_H - 22);
    doc.text('Educational tool. Not a sealed engineering design.', PAGE_W / 2, PAGE_H - 22, { align: 'center' });
    doc.text(`Page ${p} of ${total}`, MARGIN + CONTENT_W, PAGE_H - 22, { align: 'right' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
