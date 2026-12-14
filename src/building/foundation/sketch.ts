/**
 * Simple SVG sketches of the foundation: a plan of the footings and a section of a typical strip footing,
 * pad and grade beam with the bars and the anchor. Plain lines on paper colours, like the walls sketch.
 */
import { trimNumber } from '@/units';
import type { FootingDesign, FoundationInput, FoundationResult } from './types';

const NS = 'http://www.w3.org/2000/svg';
const INK = '#2b2723';
const CONCRETE = '#d8d4c8';
const CONCRETE2 = '#c4bfae';
const SOIL = '#e9dcc0';
const STEEL = '#6d7480';
const PAPER = '#fffdf6';
const ACCENT = '#b5541c';

type Attrs = Record<string, string | number>;
function node<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}
const rect = (x: number, y: number, w: number, h: number, fill: string, extra: Attrs = {}): SVGRectElement =>
  node('rect', { x, y, width: Math.max(0, w), height: Math.max(0, h), fill, stroke: INK, 'stroke-width': 1.1, ...extra });
const line = (x1: number, y1: number, x2: number, y2: number, extra: Attrs = {}): SVGLineElement => node('line', { x1, y1, x2, y2, stroke: INK, 'stroke-width': 1.1, ...extra });
const text = (x: number, y: number, t: string, extra: Attrs = {}): SVGTextElement => node('text', { x, y, 'font-size': 11, 'font-family': 'system-ui, sans-serif', fill: INK, ...extra }, t);
const inch = (v: number): string => `${trimNumber(v, 1)} in`;

function svgRoot(w: number, h: number, label: string): SVGSVGElement {
  const svg = node('svg', { viewBox: `0 0 ${w} ${h}`, width: '100%', role: 'img', 'aria-label': label, style: 'max-width:640px;height:auto;background:' + PAPER });
  return svg;
}

/** Plan of every footing, to scale, with the post / wall layout. */
export function planSketch(result: FoundationResult): SVGSVGElement {
  const W = 620;
  const H = 420;
  const svg = svgRoot(W, H, 'Plan of the footings');
  const shapes = result.shapes;
  if (!shapes.length) {
    svg.append(text(20, 30, 'No footings'));
    return svg;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const f of shapes) {
    const halfW = f.kind === 'spread' ? f.width / 2 : f.width / 2;
    const halfL = f.kind === 'spread' ? f.length / 2 : f.width / 2;
    minX = Math.min(minX, f.x0 - halfW, f.x1 - halfW);
    maxX = Math.max(maxX, f.x0 + halfW, f.x1 + halfW);
    minY = Math.min(minY, f.y0 - halfL, f.y1 - halfL);
    maxY = Math.max(maxY, f.y0 + halfL, f.y1 + halfL);
  }
  const pad = 40;
  const scale = Math.min((W - 2 * pad) / Math.max(1, maxX - minX), (H - 2 * pad) / Math.max(1, maxY - minY));
  const X = (x: number): number => pad + (x - minX) * scale;
  // y up the page is plan y: front gable (y = 0) at the bottom.
  const Y = (y: number): number => H - pad - (y - minY) * scale;
  const ok = new Map(result.footings.map((f) => [f.id, f.ok]));
  for (const f of shapes) {
    const fill = ok.get(f.id) === false ? '#f2b8a8' : CONCRETE;
    if (f.kind === 'spread') {
      svg.append(rect(X(f.x0 - f.width / 2), Y(f.y0 + f.length / 2), f.width * scale, f.length * scale, fill));
      svg.append(rect(X(f.x0) - 3, Y(f.y0) - 3, 6, 6, STEEL, { 'stroke-width': 0.6 }));
    } else {
      const dx = f.x1 - f.x0;
      const dy = f.y1 - f.y0;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * (f.width / 2);
      const ny = (dx / len) * (f.width / 2);
      const pts = [
        [f.x0 + nx, f.y0 + ny],
        [f.x1 + nx, f.y1 + ny],
        [f.x1 - nx, f.y1 - ny],
        [f.x0 - nx, f.y0 - ny],
      ];
      svg.append(node('polygon', { points: pts.map(([x, y]) => `${X(x!)},${Y(y!)}`).join(' '), fill, stroke: INK, 'stroke-width': 1.1 }));
      svg.append(line(X(f.x0), Y(f.y0), X(f.x1), Y(f.y1), { 'stroke-dasharray': '6 3', stroke: ACCENT, 'stroke-width': 1 }));
    }
  }
  // Label: one text per footing near its centre (grade beams and strips at the middle).
  for (const d of result.footings) {
    const f = d.shape;
    const cx = (f.x0 + f.x1) / 2;
    const cy = (f.y0 + f.y1) / 2;
    const lab = d.kind === 'spread' ? `${trimNumber(f.width, 0)}` : `${d.kind === 'strip' ? 'strip' : 'beam'} ${trimNumber(f.width, 0)} in`;
    svg.append(text(X(cx) + (d.kind === 'spread' ? 0 : 8), Y(cy) + (d.kind === 'spread' ? -f.length * scale * 0.5 - 3 : 0), lab, { 'font-size': 10, 'text-anchor': d.kind === 'spread' ? 'middle' : 'start' }));
  }
  svg.append(text(pad, 16, `Plan, footing sizes in inches (centre lines dashed). Scale 1 : ${trimNumber(1 / scale, 0)}`, { 'font-size': 11 }));
  return svg;
}

/** Section of one footing: concrete, bars as dots / lines, anchor, grade line, dimensions. */
export function sectionSketch(f: FootingDesign, input: FoundationInput): SVGSVGElement {
  const W = 420;
  const H = 360;
  const svg = svgRoot(W, H, `Section of ${f.label}`);
  const d = f.dims;
  const totalDepth = d.totalDepth;
  const wide = f.kind === 'spread' ? d.width : f.kind === 'grade-beam' ? d.width : d.width;
  const scale = Math.min(190 / Math.max(wide, 1), 230 / Math.max(totalDepth + 14, 1), 6);
  const cx = W / 2;
  const grade = 60 + (input.reveal + 10) * scale; // y of grade line
  const topY = grade - input.reveal * scale;
  const botY = topY + totalDepth * scale;
  // Soil.
  svg.append(rect(10, grade, W - 20, botY - grade + 30, SOIL, { stroke: 'none' }));
  svg.append(line(10, grade, W - 10, grade, { 'stroke-dasharray': '5 3', 'stroke-width': 1 }));
  svg.append(text(14, grade - 4, 'grade', { 'font-size': 10 }));
  const stemW = d.stemWidth * scale;
  const slabW = d.width * scale;
  if (f.kind === 'grade-beam') {
    svg.append(rect(cx - slabW / 2, topY, slabW, totalDepth * scale, CONCRETE));
  } else {
    const slabTop = botY - d.thickness * scale;
    svg.append(rect(cx - slabW / 2, slabTop, slabW, d.thickness * scale, CONCRETE));
    svg.append(rect(cx - stemW / 2, topY, stemW, slabTop - topY, CONCRETE2));
  }
  // Bars.
  const cover = 3 * scale;
  if (f.kind === 'strip') {
    const n = f.bars[0]?.count ?? 2;
    const y = botY - cover - 3;
    for (let i = 0; i < n; i++) {
      const top = d.thickness > 8 && i % 2 === 1;
      const x = cx - slabW / 2 + cover + 3 + ((slabW - 2 * cover - 6) * (n === 1 ? 0.5 : Math.floor(i / 2) / Math.max(1, Math.ceil(n / 2) - 1)));
      svg.append(node('circle', { cx: x, cy: top ? botY - d.thickness * scale + cover + 3 : y - 5, r: 3.2, fill: STEEL, stroke: INK, 'stroke-width': 0.6 }));
    }
    if (!f.plain) svg.append(line(cx - slabW / 2 + cover, y + 2, cx + slabW / 2 - cover, y + 2, { stroke: STEEL, 'stroke-width': 2.4 }));
  } else if (f.kind === 'spread') {
    const y = botY - cover - 2;
    svg.append(line(cx - slabW / 2 + cover, y, cx + slabW / 2 - cover, y, { stroke: STEEL, 'stroke-width': 2.6 }));
    const n = Math.min(8, f.bars[0] ? Math.round(f.bars[0].count / 2) : 4);
    for (let i = 0; i < n; i++) {
      const x = cx - slabW / 2 + cover + 3 + ((slabW - 2 * cover - 6) * i) / Math.max(1, n - 1);
      svg.append(node('circle', { cx: x, cy: y - 5, r: 2.6, fill: STEEL, stroke: INK, 'stroke-width': 0.6 }));
    }
  } else {
    const n = f.bars[0]?.count ?? 2;
    for (const y of [botY - cover - 6, topY + cover + 6]) {
      for (let i = 0; i < n; i++) {
        const x = cx - slabW / 2 + cover + 6 + ((slabW - 2 * cover - 12) * i) / Math.max(1, n - 1);
        svg.append(node('circle', { cx: x, cy: y, r: 3.4, fill: STEEL, stroke: INK, 'stroke-width': 0.6 }));
      }
    }
    svg.append(node('rect', { x: cx - slabW / 2 + cover, y: topY + cover, width: slabW - 2 * cover, height: totalDepth * scale - 2 * cover, fill: 'none', stroke: STEEL, 'stroke-width': 1.2 }));
  }
  // Anchor: bolt from the top down by the embedment, with a hook.
  const embed = Math.min(f.embedment, totalDepth - 3);
  const ax = cx;
  svg.append(line(ax, topY - 16, ax, topY + embed * scale, { stroke: ACCENT, 'stroke-width': 3 }));
  svg.append(line(ax, topY + embed * scale, ax + 10, topY + embed * scale, { stroke: ACCENT, 'stroke-width': 3 }));
  svg.append(text(ax + 8, topY - 8, `anchor ${inch(f.embedment)} embed`, { fill: ACCENT, 'font-size': 10 }));
  // Dimensions.
  const dimY = botY + 18;
  svg.append(line(cx - slabW / 2, dimY, cx + slabW / 2, dimY));
  svg.append(text(cx, dimY + 13, `${inch(d.width)} wide`, { 'text-anchor': 'middle' }));
  const dimX = cx + slabW / 2 + 14;
  svg.append(line(dimX, topY, dimX, botY));
  svg.append(text(dimX + 4, (topY + botY) / 2, `${inch(d.totalDepth)} total`, { 'font-size': 10 }));
  if (f.kind !== 'grade-beam') svg.append(text(dimX + 4, botY - (d.thickness * scale) / 2 + 4, `${inch(d.thickness)} slab`, { 'font-size': 10 }));
  svg.append(text(14, 18, f.label, { 'font-weight': 'bold' }));
  svg.append(text(14, 34, f.reinforcement, { 'font-size': 10 }));
  svg.append(text(14, 48, `bottom ${inch(d.bottomBelowGrade)} below grade (frost ${inch(input.frostDepth)})`, { 'font-size': 10 }));
  return svg;
}
