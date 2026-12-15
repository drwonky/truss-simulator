/**
 * Simple SVG elevation of the designed wall: studs under a double top plate, or posts under a
 * beam, with the trusses above, and for post and beam a section at a post showing how the beam
 * is connected (sandwich with bolts, saddle notch, or T-cap). Plain lines on paper colors.
 */
import type { WallDesign } from '@/design/walls';
import { beamName, inchesText } from '@/design/walls';
import { trimNumber } from '@/units';

const NS = 'http://www.w3.org/2000/svg';
const INK = '#2b2723';
const WOOD = '#e7d3a6';
const WOOD2 = '#d9bd84';
const STEEL = '#6d7480';
const PAPER = '#fffdf6';

type Attrs = Record<string, string | number>;

function node<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

const rect = (x: number, y: number, w: number, h: number, fill: string, extra: Attrs = {}): SVGRectElement =>
  node('rect', { x, y, width: Math.max(0, w), height: Math.max(0, h), fill, stroke: INK, 'stroke-width': 1.2, 'stroke-linejoin': 'round', ...extra });
const line = (x1: number, y1: number, x2: number, y2: number, extra: Attrs = {}): SVGLineElement =>
  node('line', { x1, y1, x2, y2, stroke: INK, 'stroke-width': 1.2, 'stroke-linecap': 'round', ...extra });
const label = (x: number, y: number, t: string, extra: Attrs = {}): SVGTextElement =>
  node('text', { x, y, 'font-size': 11, 'font-family': 'system-ui, sans-serif', fill: INK, ...extra }, t);

/** Truss ends above a wall: small triangles on the plate line, one per truss. */
function trussesAbove(g: SVGGElement, xs: number[], yBase: number, size: number): void {
  for (const x of xs) {
    g.append(node('path', { d: `M ${x - size} ${yBase} L ${x} ${yBase - size * 1.1} L ${x + size} ${yBase} Z`, fill: 'none', stroke: INK, 'stroke-width': 1, 'stroke-dasharray': '3 2' }));
    g.append(rect(x - 2, yBase - 5, 4, 5, '#c9a46a', { 'stroke-width': 1 }));
  }
}

function studElevation(d: WallDesign, svg: SVGSVGElement): void {
  const st = d.stud!;
  const load = st.load;
  const input = st.input;
  const scale = Math.min(1.8, 190 / input.height);
  const bays = Math.max(3, Math.min(8, Math.floor(500 / (input.spacing * scale))));
  const span = input.spacing * bays;
  const x0 = 30;
  const yTop = 70;
  const H = input.height * scale;
  const t = Math.max(2, 1.5 * scale);
  const g = node('g');
  // plates
  g.append(rect(x0, yTop, span * scale + t, 2 * t, WOOD2));
  g.append(rect(x0, yTop + 2 * t, span * scale + t, 0, WOOD2));
  g.append(rect(x0, yTop + H - t, span * scale + t, t, WOOD2));
  for (let i = 0; i <= bays; i++) {
    const x = x0 + i * input.spacing * scale;
    g.append(rect(x, yTop + 2 * t, t, H - 3 * t, WOOD));
  }
  const trussXs: number[] = [];
  for (let x = load.spacing * 0.5; x <= span + 1e-6; x += load.spacing) trussXs.push(x0 + x * scale + t / 2);
  trussesAbove(g, trussXs, yTop, 12);
  g.append(label(x0, yTop + H + 16, `${st.chosen.size} studs at ${trimNumber(input.spacing, 1)} in o.c., trusses at ${inchesText(load.spacing)} in o.c.`));
  g.append(label(x0, yTop + H + 30, `Double top plate, single bottom plate, wall ${inchesText(input.height)} in high`, { fill: '#6b665a' }));
  g.append(label(x0, 20, `${load.name}: ${Math.round(load.governing.plf)} plf, ${Math.round(load.governing.reaction)} lb per truss`, { 'font-weight': 600 }));
  svg.append(g);
  svg.setAttribute('viewBox', `0 0 600 ${Math.ceil(yTop + H + 44)}`);
}

/** Cross-section at a post, looking along the beam. */
function connectionSection(d: WallDesign, ox: number, oy: number, scale: number): SVGGElement {
  const pb = d.postBeam!;
  const a = (pb.recommended ?? null)?.assembly ?? pb.posts[0] ?? null;
  const g = node('g');
  if (!a) return g;
  const { beam, post } = a;
  const style = pb.input.connection;
  const side = beam.b / 2;
  const cx = ox + 95;
  const yBeamTop = oy + 30;
  const dpx = beam.d * scale;
  const t = post.t * scale;
  const postBottom = yBeamTop + dpx + 60;
  const detail = a.detail;
  const bolt = (y: number, x1: number, x2: number): void => {
    g.append(line(x1, y, x2, y, { 'stroke-width': 2.2 }));
  };
  if (style === 'sandwich' && detail.kind === 'sandwich') {
    g.append(rect(cx - t / 2, yBeamTop, t, postBottom - yBeamTop, WOOD));
    g.append(rect(cx - t / 2 - side * scale, yBeamTop, side * scale, dpx, WOOD2));
    g.append(rect(cx + t / 2, yBeamTop, side * scale, dpx, WOOD2));
    const b2 = detail.bolts;
    for (let i = 0; i < b2.rows; i++) {
      bolt(yBeamTop + (b2.spacing.top + i * b2.spacing.row) * scale, cx - t / 2 - side * scale - 3, cx + t / 2 + side * scale + 3);
    }
    g.append(label(ox + 4, postBottom + 18, `${b2.n} x ${inchesText(b2.D)} in bolts (${b2.columns} x ${b2.rows})`, { 'font-size': 10 }));
    g.append(label(ox + 4, postBottom + 31, `spacing ${inchesText(b2.spacing.row)} in, ${inchesText(b2.spacing.top)} in from the top`, { 'font-size': 10, fill: '#6b665a' }));
  } else if (style === 'saddle' && detail.kind === 'saddle') {
    const net = Math.max(0, post.t - 2 * detail.notch) * scale;
    const yShoulder = yBeamTop + dpx;
    g.append(rect(cx - t / 2, yShoulder, t, postBottom - yShoulder, WOOD));
    g.append(rect(cx - net / 2, yBeamTop, net, dpx, WOOD));
    g.append(rect(cx - net / 2 - side * scale, yBeamTop, side * scale, dpx, WOOD2));
    g.append(rect(cx + net / 2, yBeamTop, side * scale, dpx, WOOD2));
    const bolts = detail.bolts;
    for (let i = 0; i < Math.max(1, bolts.n); i++) bolt(yBeamTop + (4 + i * 4) * bolts.D * scale, cx - net / 2 - side * scale - 3, cx + net / 2 + side * scale + 3);
    g.append(label(ox + 4, postBottom + 18, `${inchesText(detail.notch)} in notches, ${bolts.n} x ${inchesText(bolts.D)} in holding bolts`, { 'font-size': 10 }));
    g.append(label(ox + 4, postBottom + 31, `post net ${inchesText(detail.netThickness)} in between the notches`, { 'font-size': 10, fill: '#6b665a' }));
  } else if (detail.kind === 'top') {
    const bw = beam.b * scale;
    const plate = detail.plate * scale;
    g.append(rect(cx - t / 2, yBeamTop + dpx, t, postBottom - yBeamTop - dpx, WOOD));
    g.append(rect(cx - bw / 2, yBeamTop, bw, dpx, WOOD2));
    const w = Math.max(bw, t);
    g.append(rect(cx - w / 2 - plate, yBeamTop + dpx - 8, plate, 62, STEEL, { 'stroke-width': 0.8 }));
    g.append(rect(cx + w / 2, yBeamTop + dpx - 8, plate, 62, STEEL, { 'stroke-width': 0.8 }));
    bolt(yBeamTop + dpx - 3, cx - w / 2 - plate - 3, cx + w / 2 + plate + 3);
    bolt(yBeamTop + dpx + 24, cx - w / 2 - plate - 3, cx + w / 2 + plate + 3);
    g.append(label(ox + 4, postBottom + 18, `${detail.beamBolts.n} bolts into the beam, ${detail.postBolts.n} into the post`, { 'font-size': 10 }));
    g.append(label(ox + 4, postBottom + 31, `${inchesText(detail.plate)} in steel T-cap plates`, { 'font-size': 10, fill: '#6b665a' }));
  }
  g.append(label(ox + 4, oy + 14, 'Section at a post', { 'font-weight': 600 }));
  return g;
}

function postBeamElevation(d: WallDesign, svg: SVGSVGElement): void {
  const pb = d.postBeam!;
  const input = pb.input;
  const a = pb.recommended?.assembly ?? pb.posts[0];
  const bays = 2;
  const span = input.postSpacing * bays;
  const scale = Math.min(330 / (span + 20), 170 / input.postHeight);
  const x0 = 24;
  const yTop = 78;
  const g = node('g');
  const beamD = a ? a.beam.d : 9.25;
  const dpx = Math.max(6, beamD * scale);
  const post = a?.post;
  const pw = Math.max(5, (post?.w ?? 5.5) * scale);
  const H = input.postHeight * scale;
  g.append(rect(x0, yTop, span * scale + pw, dpx, WOOD2));
  for (let i = 0; i <= bays; i++) {
    const x = x0 + i * input.postSpacing * scale;
    g.append(rect(x, yTop + dpx, pw, H, WOOD));
    if (a && a.detail.kind === 'sandwich') {
      const b = a.detail;
      for (let r = 0; r < b.bolts.rows; r++) for (let c = 0; c < b.bolts.columns; c++) {
        const bx = x + pw / 2 + (c - (b.bolts.columns - 1) / 2) * b.bolts.spacing.col * scale;
        g.append(node('circle', { cx: bx, cy: yTop + (b.bolts.spacing.top + r * b.bolts.spacing.row) * scale, r: 2.2, fill: INK }));
      }
    }
    if (a && a.detail.kind === 'top') g.append(rect(x - 2, yTop - 3, pw + 4, 6, STEEL, { 'stroke-width': 0.8 }));
  }
  const trussXs: number[] = [];
  for (let x = d.selected!.spacing * 0.5; x <= span + 1e-6; x += d.selected!.spacing) trussXs.push(x0 + x * scale + pw / 2);
  trussesAbove(g, trussXs, yTop, 12);
  g.append(label(x0, 18, `${d.selected!.name}: ${Math.round(d.selected!.governing.plf)} plf, ${Math.round(d.selected!.governing.reaction)} lb per truss`, { 'font-weight': 600 }));
  if (a) {
    g.append(label(x0, 34, `${beamName(a.beam, input.connection === 'top' ? 'top' : 'sandwich')}`, { 'font-size': 11 }));
    g.append(label(x0, 48, `on ${a.post.nominal} posts at ${inchesText(input.postSpacing)} in, ${inchesText(input.postHeight)} in high${pb.recommended ? '' : ' (nothing passes)'}`, { 'font-size': 11, fill: '#6b665a' }));
  }
  g.append(label(x0 + 2, yTop + dpx + H + 16, 'Elevation', { 'font-weight': 600 }));
  svg.append(g);
  if (a) svg.append(connectionSection(d, 395, 8, 9));
  svg.setAttribute("viewBox", `0 0 680 ${Math.ceil(Math.max(yTop + dpx + H + 28, 330))}`);
}

/** Sketch of the wall design, or null when there is nothing to draw. */
export function createWallSketch(d: WallDesign): SVGSVGElement | null {
  if (!d.selected || (!d.stud && !d.postBeam)) return null;
  const svg = node('svg', { class: 'ui-wall-sketch', role: 'img', 'aria-label': d.stud ? 'Elevation of the stud wall' : 'Elevation of the posts and beam, and the connection at a post', width: '100%', preserveAspectRatio: 'xMinYMin meet' });
  svg.style.background = PAPER;
  svg.style.border = '1px solid #cfc6ad';
  svg.style.borderRadius = '6px';
  svg.style.maxWidth = '640px';
  if (d.stud) studElevation(d, svg);
  else postBeamElevation(d, svg);
  return svg;
}
