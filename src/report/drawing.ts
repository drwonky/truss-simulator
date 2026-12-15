/**
 * Dimensioned engineering drawing of a truss as DrawCommands (world coordinates: inches, y DOWN,
 * the same contract as the sketch renderer, so the PDF code draws both the same way).
 *
 * What it shows: every member as a board outline with its name (C1-2, W3-7) along the member,
 * panel point numbers in circles, bearing symbols, and dimension chains: the horizontal distance
 * between panel points along the top chord (above) and the bottom chord (below), the overhangs,
 * bearing to bearing span and overall length, and on the right the heel height, rise and overall
 * height. Pure; no DOM.
 */
import type { DrawCommand, Pt } from '@/viz/types';
import type { TrussModel, TrussNode } from '@/model/types';
import { boardOutline } from '@/render/sketch/board';
import type { CutPiece } from './cuts';
import { ftIn } from './format';

export interface DrawingBounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface DrawingResult {
  commands: DrawCommand[];
  /** Bounds of everything drawn (world coordinates, y down). */
  bounds: DrawingBounds;
}

const INK = '#22201c';
const DIM = '#1b4f8a';
const CHORD_FILL = '#efe7d2';
const WEB_FILL = '#faf6ea';
const CHAR = 0.56;

/** Bounds of a command list; text is estimated from its size and length. */
export function boundsOf(commands: readonly DrawCommand[]): DrawingBounds {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  const add = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  };
  for (const c of commands) {
    if (c.kind === 'stroke') for (const p of c.points) add(p.x, p.y);
    else if (c.kind === 'fill') for (const p of c.polygon) add(p.x, p.y);
    else {
      const w = c.text.length * c.size * CHAR;
      const left = c.align === 'left' ? 0 : c.align === 'right' ? -w : -w / 2;
      const cos = Math.cos(c.rotation);
      const sin = Math.sin(c.rotation);
      for (const [u, v] of [[left, -c.size / 2], [left + w, c.size / 2]] as const) add(c.at.x + u * cos - v * sin, c.at.y + u * sin + v * cos);
    }
  }
  if (!Number.isFinite(x0)) return { x0: 0, x1: 1, y0: 0, y1: 1 };
  return { x0, x1, y0, y1 };
}

/** Drawing helpers handed to `EngineeringOptions.extra`: the same scale (T, LW, R) and the same model (y up) to world (y down) mapping the drawing uses. */
export interface DrawingContext {
  commands: DrawCommand[];
  /** Text height, line width and panel point circle radius of this drawing, in. */
  T: number;
  LW: number;
  R: number;
  minX: number;
  maxX: number;
  /** Largest member depth, in. */
  depthMax: number;
  /** Model (x, y up) to world (x, y down). */
  P(x: number, y: number): Pt;
  line(ax: number, ay: number, bx: number, by: number, width?: number, color?: string, layer?: number): void;
  stroke(pts: Pt[], width?: number, color?: string, layer?: number): void;
  fill(poly: Pt[], color: string, layer: number): void;
  text(x: number, y: number, s: string, size?: number, color?: string, rotation?: number, align?: 'left' | 'center' | 'right', layer?: number): void;
}

export interface EngineeringOptions {
  /**
   * Shop drawing: the right-hand vertical chain ends at the top edge of the boards (`overallHeight`, the true overall
   * height) instead of the peak working point, and a chain at the left gives the heel height at the outside face of the
   * wall (`heelHeight`, null when the truss has no heel). Both are captioned.
   */
  shop?: { heelHeight: number | null; wallFace: number; overallHeight: number };
  /** Called after everything else is drawn, to add annotations that need the drawing's scale. */
  extra?: (ctx: DrawingContext) => void;
}

export function engineeringDrawing(truss: TrussModel, depthOf: (memberId: string) => number, pieces: readonly CutPiece[] = [], options: EngineeringOptions = {}): DrawingResult {
  const cmds: DrawCommand[] = [];
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  if (truss.nodes.length === 0 || truss.members.length === 0) return { commands: cmds, bounds: { x0: 0, x1: 1, y0: 0, y1: 1 } };

  const xs = truss.nodes.map((n) => n.x);
  const ys = truss.nodes.map((n) => n.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const W = Math.max(maxX - minX, 24);
  const H = Math.max(...ys) - Math.min(...ys);
  // Sizes follow the truss so the drawing looks the same whatever the span.
  const T = Math.max(W, 2 * H) * 0.0165; // text height, inches
  const LW = Math.max(W, 2 * H) * 0.0013; // line width
  const R = T * 0.95; // panel point circle radius

  // Model (y up) -> world (y down).
  const P = (x: number, y: number): Pt => ({ x, y: -y });
  const stroke = (pts: Pt[], width = LW, color = INK, layer = 60): void => {
    cmds.push({ kind: 'stroke', points: pts, width, color, alpha: 1, layer });
  };
  const line = (ax: number, ay: number, bx: number, by: number, width = LW, color = INK, layer = 60): void =>
    stroke([P(ax, ay), P(bx, by)], width, color, layer);
  const fill = (poly: Pt[], color: string, layer: number): void => {
    cmds.push({ kind: 'fill', polygon: poly, color, alpha: 1, layer });
  };
  const text = (x: number, y: number, s: string, size = T, color = INK, rotation = 0, align: 'left' | 'center' | 'right' = 'center', layer = 100): void => {
    cmds.push({ kind: 'text', at: P(x, y), text: s, size, color, align, rotation, layer });
  };

  const depthMax = Math.max(...truss.members.map((m) => depthOf(m.id)));
  const topNodes = new Set<string>();
  const bottomNodes = new Set<string>();
  for (const m of truss.members) {
    if (m.role === 'topChord') [m.start, m.end].forEach((n) => topNodes.add(n));
    if (m.role === 'bottomChord') [m.start, m.end].forEach((n) => bottomNodes.add(n));
  }

  /* Boards: webs first, then chords on top, each filled so a chord hides the webs' ends. */
  const order = { web: 0, bottomChord: 1, topChord: 2 } as const;
  const members = [...truss.members].sort((a, b) => order[a.role] - order[b.role]);
  // Boards are drawn as the trimmed outlines of the cut list (so the drawing and the cut list agree);
  // members not in a piece fall back to the plain centerline rectangle.
  const pieceOf = new Map<string, CutPiece>();
  for (const p of pieces) for (const id of p.memberIds) pieceOf.set(id, p);
  const drawn = new Set<CutPiece>();
  members.forEach((m, i) => {
    const a = node.get(m.start);
    const b = node.get(m.end);
    if (!a || !b) return;
    const piece = pieceOf.get(m.id);
    if (piece && drawn.has(piece)) return;
    if (piece) drawn.add(piece);
    const poly = piece ? piece.outline.map((p) => P(p.x, p.y)) : boardOutline([P(a.x, a.y), P(b.x, b.y)], depthOf(m.id))?.polygon;
    if (!poly) return;
    fill(poly, m.role === 'web' ? WEB_FILL : CHORD_FILL, 40 + i * 0.01);
    stroke([...poly, poly[0]!], LW * 1.2, INK, 40 + i * 0.01 + 0.005);
  });
  // Member names along the members (rotated to read left to right), on a white patch so the board does not run through them.
  for (const m of truss.members) {
    const a = node.get(m.start);
    const b = node.get(m.end);
    if (!a || !b || !m.name) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const size = T * 0.78;
    const width = m.name.length * size * CHAR;
    const short = len < width * 3;
    let rot = Math.atan2(-(b.y - a.y), b.x - a.x);
    if (rot > Math.PI / 2) rot -= Math.PI;
    if (rot <= -Math.PI / 2) rot += Math.PI;
    let cx = (a.x + b.x) / 2;
    let cy = (a.y + b.y) / 2;
    if (short) {
      // Too short for the name to sit on the board: write it beside the member, on the lower side.
      let nx = -(b.y - a.y) / len;
      let ny = (b.x - a.x) / len;
      if (ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      const off = depthOf(m.id) / 2 + size * 0.9;
      cx += nx * off;
      cy += ny * off;
    }
    // The patch in screen coordinates, rotated by `rot` (screen, clockwise) about its centre.
    const hw = width / 2 + size * 0.25;
    const hh = size * 0.62;
    const c = Math.cos(rot);
    const sn = Math.sin(rot);
    const centre = P(cx, cy);
    const patch = ([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] as const).map(([u, v]) => ({ x: centre.x + u * c - v * sn, y: centre.y + u * sn + v * c }));
    if (!short) fill(patch, '#ffffff', 89);
    text(cx, cy, m.name, size, '#4a3f27', rot, 'center', 90);
  }

  /* Bearings. */
  const supportH = T * 2.2;
  for (const s of truss.supports) {
    const n = node.get(s.node);
    if (!n) continue;
    const d = Math.max(...truss.members.filter((m) => m.role === 'bottomChord' && (m.start === s.node || m.end === s.node)).map((m) => depthOf(m.id)), depthMax * 0.5);
    const top = n.y - d / 2;
    const half = supportH * 0.6;
    fill([P(n.x, top), P(n.x - half, top - supportH), P(n.x + half, top - supportH)], '#ffffff', 70);
    stroke([P(n.x, top), P(n.x - half, top - supportH), P(n.x + half, top - supportH), P(n.x, top)], LW * 1.3, INK, 71);
    if (s.type === 'roller') line(n.x - half * 1.3, top - supportH - T * 0.5, n.x + half * 1.3, top - supportH - T * 0.5, LW * 1.3, INK, 71);
    else line(n.x - half * 1.3, top - supportH, n.x + half * 1.3, top - supportH, LW * 1.3, INK, 71);
  }

  /* Panel point numbers. */
  const topY = Math.max(...ys) + depthMax;
  const botY = Math.min(...ys) - depthMax / 2;
  const bubble = (x: number, y: number, label: string): void => {
    const pts: Pt[] = [];
    for (let i = 0; i <= 24; i++) pts.push(P(x + R * Math.cos((i / 24) * 2 * Math.PI), y + R * Math.sin((i / 24) * 2 * Math.PI)));
    fill(pts.slice(0, 24), '#ffffff', 92);
    stroke(pts, LW, '#7a2d12', 93);
    text(x, y, label, T * 0.82, '#7a2d12', 0, 'center', 95);
  };
  for (const n of truss.nodes as TrussNode[]) {
    if (n.point === undefined) continue;
    const up = topNodes.has(n.id);
    const gap = R * 0.6;
    // Above the roof line for nodes on the top chord (the board there is about depthMax/cos tall), below the bottom chord otherwise.
    const y = up ? n.y + depthMax * 0.8 + R + gap : n.y - depthMax / 2 - R - gap;
    if (!up && truss.supports.some((s) => s.node === n.id)) continue;
    bubble(n.x, y, String(n.point));
  }
  // Bearing nodes sit on top-chord nodes too (the heel), so they are numbered above; a bottom-only support is numbered at its side.
  for (const s of truss.supports) {
    const n = node.get(s.node);
    if (n && !topNodes.has(n.id) && n.point !== undefined) bubble(n.x + supportH, n.y + depthMax * 0.8 + R, String(n.point));
  }

  /* Dimension chains. */
  const arrow = (x: number, y: number, vertical: boolean): void => {
    // 45 degree architectural tick.
    const t = T * 0.5;
    if (vertical) line(x - t, y - t, x + t, y + t, LW * 1.6, DIM, 61);
    else line(x - t, y - t, x + t, y + t, LW * 1.6, DIM, 61);
  };
  /** Horizontal chain: dimension line at height y, between successive x values; extension lines run from each feature's (x, fromY) to y. */
  const hChain = (items: { x: number; fromY: number }[], y: number, dir: 1 | -1, labelPrefix = ''): void => {
    const pts = [...items].sort((a, b) => a.x - b.x);
    const uniq = pts.filter((p, i) => i === 0 || Math.abs(p.x - pts[i - 1]!.x) > 0.01);
    for (const p of uniq) {
      line(p.x, p.fromY + dir * T * 0.5, p.x, y + dir * T * 0.9, LW * 0.8, DIM, 58);
    }
    for (let i = 0; i + 1 < uniq.length; i++) {
      const a = uniq[i]!.x;
      const b = uniq[i + 1]!.x;
      line(a, y, b, y, LW, DIM, 60);
      const label = ftIn(b - a);
      const fits = (b - a) > label.length * T * 0.78 * CHAR * 1.1;
      if (fits) text((a + b) / 2, y + dir * T * 0.75, labelPrefix + label, T * 0.78, DIM, 0, 'center', 96);
      else text((a + b) / 2 + T * 0.12, y + dir * (T * 0.4 + (label.length * T * 0.78 * CHAR) / 2), label, T * 0.78, DIM, -Math.PI / 2, 'center', 96);
    }
    for (const p of uniq) arrow(p.x, y, false);
  };
  /** Vertical chain at x, between successive y values. */
  const vChain = (items: { y: number; fromX: number }[], x: number, dir: 1 | -1): void => {
    const pts = [...items].sort((a, b) => a.y - b.y);
    const uniq = pts.filter((p, i) => i === 0 || Math.abs(p.y - pts[i - 1]!.y) > 0.01);
    for (const p of uniq) line(p.fromX + dir * T * 0.5, p.y, x + dir * T * 0.9, p.y, LW * 0.8, DIM, 58);
    for (let i = 0; i + 1 < uniq.length; i++) {
      const a = uniq[i]!.y;
      const b = uniq[i + 1]!.y;
      line(x, a, x, b, LW, DIM, 60);
      const label = ftIn(b - a);
      const size = T * 0.78;
      if (b - a > label.length * size * CHAR * 1.2) text(x + dir * T * 0.75, (a + b) / 2, label, size, DIM, -Math.PI / 2, 'center', 96);
      else text(x + dir * T * 0.85, (a + b) / 2, label, size, DIM, 0, dir > 0 ? 'left' : 'right', 96);
    }
    for (const p of uniq) arrow(p.y === undefined ? x : x, p.y, true);
  };

  const levelGap = T * 3.2;
  const bottomItems = truss.nodes.filter((n) => bottomNodes.has(n.id) || truss.supports.some((s) => s.node === n.id)).map((n) => ({ x: n.x, fromY: n.y - depthMax / 2 - (truss.supports.some((s) => s.node === n.id) ? supportH : 0) }));
  const topItems = truss.nodes.filter((n) => topNodes.has(n.id)).map((n) => ({ x: n.x, fromY: n.y + depthMax * 0.8 + 2 * R + R * 0.6 }));
  // The span is out to out of the bearing walls: the outside faces are half a bearing width beyond the outermost supports.
  const faces = truss.supports
    .map((s) => ({ x: node.get(s.node)?.x, bw: s.bearingWidth }))
    .filter((f): f is { x: number; bw: number } => f.x !== undefined)
    .sort((a, b) => a.x - b.x);
  const supportXs = faces.length >= 2 ? [faces[0]!.x - faces[0]!.bw / 2, faces[faces.length - 1]!.x + faces[faces.length - 1]!.bw / 2] : faces.map((f) => f.x);

  const level1 = botY - supportH - T * 4.2;
  hChain(bottomItems, level1, -1);
  const level2 = level1 - levelGap;
  if (supportXs.length >= 2) {
    const first = supportXs[0]!;
    const last = supportXs[supportXs.length - 1]!;
    const chain = [{ x: minX, fromY: level1 }, { x: first, fromY: level1 }, { x: last, fromY: level1 }, { x: maxX, fromY: level1 }];
    hChain(chain, level2, -1);
    const level3 = level2 - levelGap;
    hChain([{ x: minX, fromY: level2 }, { x: maxX, fromY: level2 }], level3, -1);
    text((minX + maxX) / 2, level3 - T * 1.7, 'Overall length, tip to tip; span is bearing to bearing', T * 0.7, DIM, 0, 'center', 96);
  } else {
    hChain([{ x: minX, fromY: level1 }, { x: maxX, fromY: level1 }], level2, -1);
  }
  const topLevel = topY + T * 4.2;
  hChain(topItems, topLevel, 1);

  // Vertical dimensions on the right: bearing level 0 (bottom of the bottom chord) to the heel working point, rise (heel to peak), overall.
  const peak = truss.nodes.reduce((a, n) => (n.y > a.y ? n : a), truss.nodes[0]!);
  const supportNodes = truss.supports.map((s) => node.get(s.node)).filter((n): n is TrussNode => n !== undefined);
  const heelNodes = truss.joints.filter((j) => j.isHeel).map((j) => node.get(j.node)).filter((n): n is TrussNode => n !== undefined);
  const heelY = heelNodes.length > 0 ? Math.min(...heelNodes.map((n) => n.y)) : supportNodes.length > 0 ? Math.min(...supportNodes.map((n) => n.y)) : Math.min(...ys);
  const vx = maxX + T * 4.5;
  const vItems: { y: number; fromX: number }[] = [{ y: 0, fromX: maxX }, { y: heelY, fromX: maxX }, { y: peak.y, fromX: maxX }];
  vChain(vItems, vx, 1);
  const shop = options.shop;
  const overallTop = shop ? shop.overallHeight : peak.y;
  vChain([{ y: 0, fromX: vx }, { y: overallTop, fromX: vx }], vx + levelGap, 1);
  // Bearing level line.
  line(minX - T * 2, 0, maxX + T * 2, 0, LW * 0.7, '#9a9486', 20);
  if (shop) {
    text(vx + levelGap, overallTop + T * 1.6, 'Overall height', T * 0.7, DIM, 0, 'center', 96);
    if (shop.heelHeight !== null) {
      const hx = minX - T * 4.5;
      vChain([{ y: 0, fromX: shop.wallFace }, { y: shop.heelHeight, fromX: shop.wallFace }], hx, -1);
      text(hx, -T * 1.8, 'Heel height', T * 0.7, DIM, 0, 'center', 96);
    }
  }
  // Splices of chords longer than the stock (steel weld splices, wood plates or scabs): a bar across the chord at the joint and a label.
  for (const p of pieces) {
    const sp = p.steel?.splice ?? p.woodSplice;
    if (!sp) continue;
    const nx = -sp.dir.y;
    const ny = sp.dir.x;
    const h = depthMax * 0.9;
    line(sp.point.x - nx * h, sp.point.y - ny * h, sp.point.x + nx * h, sp.point.y + ny * h, LW * 2.5, '#b3261e', 90);
    text(sp.point.x + nx * (h + T * 0.8), sp.point.y + ny * (h + T * 0.8), `SPLICE ${p.id}`, T * 0.7, '#b3261e', 0, 'center', 100);
  }
  options.extra?.({ commands: cmds, T, LW, R, minX, maxX, depthMax, P, line, stroke, fill, text });

  return { commands: cmds, bounds: boundsOf(cmds) };
}
