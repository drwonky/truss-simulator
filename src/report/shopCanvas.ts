/**
 * Page-space drawing helpers for the shop drawing: a Letter landscape sheet in points (y down) that
 * collects DrawCommands, text tables that paginate, the sheet frame with its title block, and the
 * ratio scales a drawing is snapped to. Pure; the PDF code and the SVG preview draw the commands.
 */
import type { DrawCommand, Pt } from '@/viz/types';
import { textWidth } from './shopLabels';

export const PAGE_W = 792;
export const PAGE_H = 612;
export const FRAME = { x0: 36, y0: 40, x1: 756, y1: 566 };
export const TITLE_H = 40;
/** Where a sheet's drawing or tables go: inside the frame, above the title block. */
export const CONTENT = { x0: 42, y0: 46, x1: 750, y1: FRAME.y1 - TITLE_H - 6 };

export const INK = '#22201c';
export const MUTED = '#6b665a';
export const DIM = '#1b4f8a';
export const ACCENT = '#7a2d12';
export const GREEN = '#0b5a2a';
export const RULE = '#cfc6ad';
export const BOARD = '#efe7d2';
export const HEAD_BG = '#e4dcc4';

/** Standard drawing ratios (1:N); a drawing is snapped to the next smaller scale so it is a true ratio. */
export const NICE_RATIOS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30, 36, 40, 48, 60, 72, 80, 96, 120, 144, 192, 240, 288, 360, 480];

/** The largest standard scale with at most `maxPtPerIn` points per inch of the real thing: 1:N is 72/N pt per inch. */
export function niceScale(maxPtPerIn: number): { n: number; s: number; text: string } {
  const n = NICE_RATIOS.find((r) => 72 / r <= maxPtPerIn + 1e-9) ?? NICE_RATIOS[NICE_RATIOS.length - 1]!;
  return { n, s: 72 / n, text: `1:${n}` };
}

/** Collects commands in page points. */
export class Canvas {
  readonly commands: DrawCommand[] = [];

  line(x1: number, y1: number, x2: number, y2: number, width = 0.5, color = INK, layer = 50): void {
    this.commands.push({ kind: 'stroke', points: [{ x: x1, y: y1 }, { x: x2, y: y2 }], width, color, alpha: 1, layer });
  }

  /** A dashed line, made of short strokes. */
  dashed(x1: number, y1: number, x2: number, y2: number, width = 0.4, color = MUTED, layer = 50, on = 2.5, off = 2): void {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 1e-6) return;
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    for (let d = 0; d < len; d += on + off) {
      const e = Math.min(d + on, len);
      this.line(x1 + ux * d, y1 + uy * d, x1 + ux * e, y1 + uy * e, width, color, layer);
    }
  }

  path(points: Pt[], width = 0.5, color = INK, layer = 50): void {
    this.commands.push({ kind: 'stroke', points, width, color, alpha: 1, layer });
  }

  polygon(pts: Pt[], fill: string | null, stroke: string | null, width = 0.6, layer = 40): void {
    if (fill) this.commands.push({ kind: 'fill', polygon: pts, color: fill, alpha: 1, layer });
    if (stroke) this.commands.push({ kind: 'stroke', points: [...pts, pts[0]!], width, color: stroke, alpha: 1, layer: layer + 0.5 });
  }

  rect(x: number, y: number, w: number, h: number, fill: string | null, stroke: string | null, width = 0.6, layer = 30): void {
    this.polygon([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], fill, stroke, width, layer);
  }

  circle(x: number, y: number, r: number, fill: string | null, stroke: string | null, width = 0.6, layer = 60): void {
    const pts: Pt[] = [];
    for (let i = 0; i < 16; i++) pts.push({ x: x + r * Math.cos((i / 16) * 2 * Math.PI), y: y + r * Math.sin((i / 16) * 2 * Math.PI) });
    this.polygon(pts, fill, stroke, width, layer);
  }

  /** `y` is the vertical middle of the text. */
  text(x: number, y: number, s: string, size = 6.5, color = INK, align: 'left' | 'center' | 'right' = 'left', rotation = 0, layer = 80): void {
    this.commands.push({ kind: 'text', at: { x, y }, text: s, size, color, align, rotation, layer });
  }

  /** Architectural slash at a dimension line end. */
  tick(x: number, y: number, color = DIM, size = 2.2): void {
    this.line(x - size, y + size, x + size, y - size, 0.7, color, 61);
  }

  /** Horizontal dimension: line from x1 to x2 at y with ticks and a centred label above it. Extension lines are the caller's. */
  hdim(x1: number, x2: number, y: number, label: string, size = 6.5, color = DIM): void {
    this.line(x1, y, x2, y, 0.5, color, 60);
    this.tick(x1, y, color);
    this.tick(x2, y, color);
    const w = textWidth(label, size);
    if (x2 - x1 >= w + 4) this.text((x1 + x2) / 2, y - size * 0.7, label, size, color, 'center', 0, 85);
    else this.text(x2 + 3, y - size * 0.7, label, size, color, 'left', 0, 85);
  }
}

/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

export interface TableColumn {
  label: string;
  align?: 'left' | 'right' | 'center';
}

export interface TableSpec {
  title?: string;
  columns: TableColumn[];
  rows: string[][];
  note?: string;
}

const PAD = 3;

/** Column widths for a table at a font size: natural widths, shrunk in proportion when they exceed `maxWidth`; the size drops first. */
export function tableLayout(t: TableSpec, maxWidth: number, size = 6.5): { widths: number[]; size: number } {
  for (let sz = size; sz >= 4.8; sz -= 0.35) {
    const nat = t.columns.map((c, j) => Math.max(textWidth(c.label, sz), ...t.rows.map((r) => textWidth(r[j] ?? '', sz))) + 2 * PAD);
    const total = nat.reduce((a, v) => a + v, 0);
    if (total <= maxWidth) return { widths: nat, size: sz };
  }
  const sz = 4.8;
  const nat = t.columns.map((c, j) => Math.max(textWidth(c.label, sz), ...t.rows.map((r) => textWidth(r[j] ?? '', sz))) + 2 * PAD);
  const total = nat.reduce((a, v) => a + v, 0);
  return { widths: nat.map((w) => (w * maxWidth) / total), size: sz };
}

/** A cursor that lays blocks out down a sheet and starts a new sheet when one does not fit. */
export interface Flow {
  canvas: Canvas;
  y: number;
}

/**
 * Draw one or two tables side by side (a "band") with the header repeated on every sheet they continue on.
 * `next()` starts a new sheet and returns its flow. Returns the flow to carry on with.
 */
export function drawTableBand(flow: Flow, tables: TableSpec[], next: () => Flow, size = 6.5): Flow {
  const gap = 14;
  const width = (CONTENT.x1 - CONTENT.x0 - gap * (tables.length - 1)) / tables.length;
  const maxWidth = tables.length === 1 ? CONTENT.x1 - CONTENT.x0 : width;
  const first = tables.map((t) => tableLayout(t, maxWidth, size));
  const common = Math.min(...first.map((l) => l.size));
  const lay = tables.map((t) => tableLayout(t, maxWidth, common));
  const rowH = (i: number): number => lay[i]!.size * 1.38 + 1.5;
  const titleH = 12;
  const rows = Math.max(...tables.map((t) => t.rows.length));
  const startX = (i: number): number => CONTENT.x0 + i * (width + gap);

  const header = (f: Flow, cont: boolean, from = 0): void => {
    tables.forEach((t, i) => {
      if (cont && t.rows.length <= from) return;
      let y = f.y;
      if (t.title) {
        f.canvas.text(startX(i), y + 5, t.title + (cont ? ' (continued)' : ''), 8, ACCENT, 'left', 0, 85);
        y += titleH;
      }
      const tw = lay[i]!.widths.reduce((a, v) => a + v, 0);
      f.canvas.rect(startX(i), y, tw, rowH(i), HEAD_BG, null, 0.5, 30);
      let x = startX(i);
      t.columns.forEach((c, j) => {
        const w = lay[i]!.widths[j]!;
        const tx = c.align === 'right' ? x + w - PAD : c.align === 'center' ? x + w / 2 : x + PAD;
        f.canvas.text(tx, y + rowH(i) / 2, c.label, lay[i]!.size, INK, c.align ?? 'left', 0, 85);
        x += w;
      });
    });
    const hasTitle = tables.some((t) => t.title);
    f.y += (hasTitle ? titleH : 0) + rowH(0);
  };

  let f = flow;
  const need = (hasTitle: boolean): number => (hasTitle ? titleH : 0) + rowH(0) * 3;
  if (f.y + need(tables.some((t) => t.title)) > CONTENT.y1) f = next();
  header(f, false);
  for (let r = 0; r < rows; r++) {
    if (f.y + rowH(0) > CONTENT.y1) {
      f = next();
      header(f, true, r);
    }
    tables.forEach((t, i) => {
      const row = t.rows[r];
      if (!row) return;
      const tw = lay[i]!.widths.reduce((a, v) => a + v, 0);
      if (r % 2 === 1) f.canvas.rect(startX(i), f.y, tw, rowH(i), '#f8f5ec', null, 0.5, 29);
      f.canvas.line(startX(i), f.y + rowH(i), startX(i) + tw, f.y + rowH(i), 0.3, RULE, 31);
      let x = startX(i);
      t.columns.forEach((c, j) => {
        const w = lay[i]!.widths[j]!;
        const tx = c.align === 'right' ? x + w - PAD : c.align === 'center' ? x + w / 2 : x + PAD;
        f.canvas.text(tx, f.y + rowH(i) / 2, row[j] ?? '', lay[i]!.size, INK, c.align ?? 'left', 0, 85);
        x += w;
      });
    });
    f.y += rowH(0);
  }
  f.y += 4;
  for (const t of tables) {
    if (!t.note) continue;
    // Notes under the band, wrapped at the content width.
    for (const line of wrapText(t.note, CONTENT.x1 - CONTENT.x0, 6)) {
      if (f.y + 8 > CONTENT.y1) f = next();
      f.canvas.text(CONTENT.x0, f.y + 4, line, 6, MUTED, 'left', 0, 85);
      f.y += 7.6;
    }
  }
  f.y += 6;
  return f;
}

/** Greedy word wrap by measured width. */
export function wrapText(text: string, width: number, size: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const cand = line ? `${line} ${word}` : word;
    if (line && textWidth(cand, size) > width) {
      out.push(line);
      line = word;
    } else line = cand;
  }
  if (line) out.push(line);
  return out;
}

/* ------------------------------------------------------------------ */
/* Frame and title block                                                */
/* ------------------------------------------------------------------ */

export interface TitleBlock {
  truss: string;
  material: string;
  sheet: string;
  scale: string;
  date: string;
  n: number;
  of: number;
  program: string;
}

/** Sheet border and the title block along the bottom: truss, material, sheet, scale, date, sheet n of m. */
export function frameAndTitle(c: Canvas, t: TitleBlock): void {
  const { x0, y0, x1, y1 } = FRAME;
  c.rect(x0, y0, x1 - x0, y1 - y0, null, INK, 1.2, 2);
  const top = y1 - TITLE_H;
  c.line(x0, top, x1, top, 1.0, INK, 3);
  const w = x1 - x0;
  const cells: { k: string; v: string; w: number }[] = [
    { k: 'TRUSS', v: t.truss, w: 0.26 },
    { k: 'MATERIAL', v: t.material, w: 0.24 },
    { k: 'SHEET', v: t.sheet, w: 0.2 },
    { k: 'SCALE', v: t.scale, w: 0.08 },
    { k: 'DATE', v: t.date, w: 0.1 },
    { k: 'SHEET NO.', v: `${t.n} of ${t.of}`, w: 0.12 },
  ];
  let x = x0;
  cells.forEach((cell, i) => {
    const cw = cell.w * w;
    if (i > 0) c.line(x, top, x, y1, 0.6, INK, 3);
    c.text(x + 4, top + 7, cell.k, 5.2, MUTED, 'left', 0, 85);
    const lines = wrapText(cell.v, cw - 8, 7.6).slice(0, 2);
    lines.forEach((l, k) => c.text(x + 4, top + 19 + k * 9.5, l, 7.6, INK, 'left', 0, 85));
    x += cw;
  });
  c.text(x0 + 2, y1 + 5, `${t.program}.  Educational tool: not a sealed engineering design. Dimensions are inches and feet, to 1/16 in; angles to 0.1 degree.`, 5.2, MUTED, 'left', 0, 85);
}

/** A small table at (x, y), no pagination (the layout marks under a piece). Returns its height. */
export function simpleTable(c: Canvas, x: number, y: number, t: TableSpec, size = 6.2, maxWidth = 560): number {
  const { widths, size: sz } = tableLayout(t, maxWidth, size);
  const rowH = sz * 1.45 + 1.5;
  const tw = widths.reduce((a, v) => a + v, 0);
  let yy = y;
  if (t.title) {
    c.text(x, yy + 4, t.title, 6.6, ACCENT, 'left', 0, 85);
    yy += 9;
  }
  c.rect(x, yy, tw, rowH, HEAD_BG, null, 0.5, 30);
  const cells = (row: string[], at: number): void => {
    let cx = x;
    t.columns.forEach((col, j) => {
      const w = widths[j]!;
      const tx = col.align === 'right' ? cx + w - PAD : col.align === 'center' ? cx + w / 2 : cx + PAD;
      c.text(tx, at + rowH / 2, row[j] ?? '', sz, INK, col.align ?? 'left', 0, 85);
      cx += w;
    });
  };
  cells(t.columns.map((col) => col.label), yy);
  yy += rowH;
  t.rows.forEach((row, i) => {
    if (i % 2 === 1) c.rect(x, yy, tw, rowH, '#f8f5ec', null, 0.5, 29);
    c.line(x, yy + rowH, x + tw, yy + rowH, 0.3, RULE, 31);
    cells(row, yy);
    yy += rowH;
  });
  return yy - y;
}
