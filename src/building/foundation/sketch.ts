/**
 * Simple SVG sketches of the foundation: a plan of the footings and a section of a typical strip footing,
 * pad and grade beam with the bars and the anchor. Plain lines on paper colours, like the walls sketch.
 */
import { trimNumber } from '@/units';
import { layoutRebar, type RebarFooting } from './rebarLayout';
import { sideView, type SideStyle } from './rebarSide';
import { pilasterText, type FootingDesign, type FoundationInput, type FoundationResult } from './types';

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
    const halfW = f.width / 2;
    const halfL = f.kind === 'spread' || f.kind === 'pier' ? f.length / 2 : f.width / 2;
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
    const pier = result.footings.find((d) => d.id === f.id)?.pier;
    if (pier) {
      const r = (pier.footing === 'straight' ? pier.diameter : pier.footingSize) / 2;
      if (pier.footing === 'pad') svg.append(rect(X(f.x0 - r), Y(f.y0 + r), 2 * r * scale, 2 * r * scale, fill));
      else svg.append(node('circle', { cx: X(f.x0), cy: Y(f.y0), r: Math.max(1.5, r * scale), fill, stroke: INK, 'stroke-width': 1.1 }));
      svg.append(node('circle', { cx: X(f.x0), cy: Y(f.y0), r: Math.max(1.5, (pier.diameter / 2) * scale), fill: CONCRETE2, stroke: INK, 'stroke-width': 0.8 }));
    } else if (f.kind === 'spread') {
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
      // Pilasters: the local thickening of the stem under a steel post.
      for (const q of f.pilasters ?? []) svg.append(rect(X(q.x - q.sx / 2), Y(q.y + q.sy / 2), q.sx * scale, q.sy * scale, CONCRETE2));
    }
  }
  // Label: one text per footing near its centre (grade beams and strips at the middle).
  for (const d of result.footings) {
    const f = d.shape;
    const cx = (f.x0 + f.x1) / 2;
    const cy = (f.y0 + f.y1) / 2;
    const lab = d.kind === 'spread' || d.kind === 'pier' ? `${trimNumber(f.width, 0)}` : `${d.kind === 'strip' ? 'strip' : 'footing'} ${trimNumber(f.width, 0)} in`;
    const isPt = d.kind === 'spread' || d.kind === 'pier';
    svg.append(text(X(cx) + (isPt ? 0 : 8), Y(cy) + (isPt ? -f.length * scale * 0.5 - 3 : 0), lab, { 'font-size': 10, 'text-anchor': isPt ? 'middle' : 'start' }));
  }
  svg.append(text(pad, 16, `Plan, footing sizes in inches (centre lines dashed).`, { 'font-size': 11 }));
  return svg;
}

/** Section of one footing: concrete, bars as dots / lines, anchor, grade line, dimensions. */
export function sectionSketch(f: FootingDesign, input: FoundationInput): SVGSVGElement {
  if (f.kind === 'pier' && f.pier) return pierSection(f, f.pier, input);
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
  {
    const slabTop = botY - d.thickness * scale;
    svg.append(rect(cx - slabW / 2, slabTop, slabW, d.thickness * scale, CONCRETE));
    svg.append(rect(cx - stemW / 2, topY, stemW, slabTop - topY, CONCRETE2));
  }
  // Bars, from the rebar layout (the same bars the 3D view draws), cut across the footing: bars running along the footing as dots, bars across as lines, one stirrup as a loop.
  {
    const rf = layoutRebar([f]).footings[0];
    const hI = f.kind === 'spread' ? 0 : 1; // the local coordinate across the page
    const dI = 1 - hI; // the coordinate along the view direction
    const px = (h: number): number => cx + h * scale;
    // z = 0 is the top of the concrete of a continuous footing; the top of the slab for a strip or a pad (their stem or pedestal is above).
    const zero = f.kind === 'grade-beam' ? topY : botY - d.thickness * scale;
    const py = (z: number): number => zero - z * scale;
    const stirrups = rf?.bars.filter((b) => b.role === 'stirrup') ?? [];
    const mid = rf ? rf.frame.length / 2 : 0;
    const oneStirrup = stirrups.reduce<(typeof stirrups)[number] | undefined>((a, b) => (!a || Math.abs(b.local[0]![0] - mid) < Math.abs(a.local[0]![0] - mid) ? b : a), undefined);
    const seen = new Set<string>();
    for (const b of rf?.bars ?? []) {
      if (b.role === 'anchor') continue;
      if (b.role === 'stirrup') {
        if (b !== oneStirrup) continue;
        svg.append(node('polygon', { points: b.local.map((p) => `${px(p[hI]!)},${py(p[2])}`).join(' '), fill: 'none', stroke: STEEL, 'stroke-width': 1.2 }));
        continue;
      }
      if (b.role === 'dowel') {
        const p = b.local[1]!;
        svg.append(node('circle', { cx: px(p[hI]!), cy: py(p[2] + 2), r: Math.max(2, (b.diameter / 2) * scale), fill: STEEL, stroke: INK, 'stroke-width': 0.6, 'stroke-dasharray': '1.5 1' }));
        continue;
      }
      const hs = b.local.map((p) => p[hI]!);
      const ds = b.local.map((p) => p[dI]!);
      const spanH = Math.max(...hs) - Math.min(...hs);
      const spanD = Math.max(...ds) - Math.min(...ds);
      if (spanD > 2 * spanH && spanD > 6) {
        const k = `${b.mark}:${px(hs[0]!).toFixed(1)}:${py(b.local[0]![2]).toFixed(1)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        svg.append(node('circle', { cx: px(hs[0]!), cy: py(b.local[0]![2]), r: Math.max(2.2, (b.diameter / 2) * scale), fill: STEEL, stroke: INK, 'stroke-width': 0.6 }));
      } else {
        const k = `${b.mark}:${b.local.map((p) => `${px(p[hI]!).toFixed(1)},${py(p[2]).toFixed(1)}`).join(' ')}`;
        if (seen.has(k)) continue;
        seen.add(k);
        svg.append(node('polyline', { points: b.local.map((p) => `${px(p[hI]!)},${py(p[2])}`).join(' '), fill: 'none', stroke: STEEL, 'stroke-width': Math.max(1.6, b.diameter * scale) }));
      }
    }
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
  svg.append(text(dimX + 4, botY - (d.thickness * scale) / 2 + 4, `${inch(d.thickness)} slab`, { 'font-size': 10 }));
  svg.append(text(14, 18, f.label, { 'font-weight': 'bold' }));
  svg.append(text(14, 34, f.reinforcement, { 'font-size': 10 }));
  svg.append(text(14, 48, `bottom ${inch(d.bottomBelowGrade)} below grade (frost ${inch(input.frostDepth)})`, { 'font-size': 10 }));
  if (f.pilasters?.length) svg.append(text(14, 62, `stem ${inch(d.stemWidth)}; ${pilasterText(f)}`, { 'font-size': 10 }));
  return svg;
}

const SIDE_STROKE: Record<SideStyle, { color: string; width: number; dash?: string }> = {
  concrete: { color: INK, width: 1.2 },
  break: { color: INK, width: 1 },
  bar: { color: STEEL, width: 2.4 },
  lap: { color: '#3d5266', width: 2.4 },
  stirrup: { color: '#8a5a2b', width: 1 },
  dowel: { color: '#2f6f4f', width: 1.8 },
  anchor: { color: ACCENT, width: 2.6 },
  post: { color: INK, width: 1.4, dash: '3 2' },
  dim: { color: INK, width: 0.7 },
  pilaster: { color: INK, width: 0.9, dash: '4 3' },
};

/**
 * Side view along a continuous footing or strip (the stem, the slab, the bars as lines with their laps, every stirrup at its place, the dowels, posts
 * and anchor rods, dimensioned), drawn from the rebar layout, the same bars the 3D view draws.
 */
export function sideSketch(rf: RebarFooting): SVGSVGElement {
  const W = 640;
  const view = sideView(rf);
  const svg = svgRoot(W, 200, `Side view of ${rf.label}`);
  if (!view) return svg;
  const b = view.bounds;
  const scale = (W - 24) / Math.max(1, b.x1 - b.x0);
  const H = Math.min(520, Math.max(140, (b.z1 - b.z0) * scale + 56));
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const X = (x: number): number => 12 + (x - b.x0) * scale;
  const Y = (z: number): number => 34 + (b.z1 - z) * scale;
  for (const l of view.lines) {
    const s = SIDE_STROKE[l.style];
    svg.append(line(X(l.x0), Y(l.z0), X(l.x1), Y(l.z1), { stroke: s.color, 'stroke-width': s.width, ...(s.dash ? { 'stroke-dasharray': s.dash } : {}) }));
  }
  for (const d of view.dots) svg.append(node('circle', { cx: X(d.x), cy: Y(d.z), r: Math.max(1.6, d.r * scale), fill: STEEL, stroke: INK, 'stroke-width': 0.4 }));
  for (const t of view.texts) {
    const anchor = t.align === 'center' ? 'middle' : t.align === 'right' ? 'end' : 'start';
    svg.append(text(X(t.x), Y(t.z), t.text, { 'font-size': t.style === 'label' ? 10 : 9, 'text-anchor': anchor, ...(t.style === 'dim' ? { fill: '#5a544a' } : {}) }));
  }
  svg.append(text(14, 16, `Side view: ${rf.label}`, { 'font-weight': 'bold' }));
  svg.append(text(14, 28, `${trimNumber(rf.frame.length / 12, 1)} ft long; stirrups, dowels and laps as the schedule places them`, { 'font-size': 10 }));
  return svg;
}

/** Section of a tube pier: elevation (form, footing, vertical bars, ties, anchor) and the circle with the bars and ties. */
function pierSection(f: FootingDesign, p: NonNullable<FootingDesign['pier']>, input: FoundationInput): SVGSVGElement {
  const W = 520;
  const H = 360;
  const svg = svgRoot(W, H, `Section of ${f.label}`);
  const d = f.dims;
  const total = d.totalDepth;
  const scale = Math.min(200 / Math.max(total + 10, 1), 130 / Math.max(f.kind === 'pier' ? Math.max(p.diameter, p.footingSize) : 1, 1), 6);
  const cx = 150;
  const grade = 70 + (input.reveal + 6) * scale;
  const topY = grade - input.reveal * scale;
  const botY = topY + total * scale;
  svg.append(rect(10, grade, 260, botY - grade + 30, SOIL, { stroke: 'none' }));
  svg.append(line(10, grade, 270, grade, { 'stroke-dasharray': '5 3', 'stroke-width': 1 }));
  svg.append(text(14, grade - 4, 'grade', { 'font-size': 10 }));
  const dw = p.diameter * scale;
  if (p.footing !== 'straight') {
    const fw = p.footingSize * scale;
    const fh = d.thickness * scale;
    if (p.footing === 'bell') svg.append(node('ellipse', { cx, cy: botY - fh / 2, rx: fw / 2, ry: fh / 2, fill: CONCRETE, stroke: INK, 'stroke-width': 1.1 }));
    else svg.append(rect(cx - fw / 2, botY - fh, fw, fh, CONCRETE));
    svg.append(rect(cx - dw / 2, topY, dw, botY - fh - topY + 1, CONCRETE2));
  } else svg.append(rect(cx - dw / 2, topY, dw, botY - topY, CONCRETE2));
  // Tube outline (dashed) and bars.
  svg.append(rect(cx - dw / 2 - 2, topY, dw + 4, botY - topY - (p.footing === 'straight' ? 0 : d.thickness * scale), 'none', { 'stroke-dasharray': '3 2', stroke: '#8a6a3b', 'stroke-width': 1.4 }));
  const cover = 1.5 * scale;
  if (!p.plain) {
    const barX = [cx - dw / 2 + cover + 4, cx + dw / 2 - cover - 4];
    const bot = p.footing === 'straight' ? botY - 3 * scale : botY - 3 * scale;
    for (const x of barX) {
      svg.append(line(x, topY + cover, x, bot, { stroke: STEEL, 'stroke-width': 2.2 }));
      if (p.footing !== 'straight') svg.append(line(x, bot, x + (x < cx ? -1 : 1) * 8, bot, { stroke: STEEL, 'stroke-width': 2.2 }));
    }
    // Ties: closer over the top zone.
    let y = topY + cover + 2;
    const zoneEnd = topY + p.ties.zone * scale;
    while (y < botY - (p.footing === 'straight' ? 3 * scale : d.thickness * scale) - 2) {
      svg.append(line(cx - dw / 2 + cover, y, cx + dw / 2 - cover, y, { stroke: ACCENT, 'stroke-width': 1 }));
      y += Math.max(2.5, (y < zoneEnd ? p.ties.spacingTop : p.ties.spacingBelow) * scale);
    }
  }
  const embed = Math.min(f.embedment, total - 3);
  svg.append(line(cx, topY - 16, cx, topY + embed * scale, { stroke: ACCENT, 'stroke-width': 3 }));
  svg.append(text(cx + 8, topY - 8, `anchor ${inch(f.embedment)} embed`, { fill: ACCENT, 'font-size': 10 }));
  svg.append(text(14, 18, f.label, { 'font-weight': 'bold' }));
  svg.append(text(14, 34, `${inch(p.diameter)} form, ${p.footing === 'straight' ? 'straight pier' : p.footing === 'pad' ? 'on a square pad' : 'on a bell footing'}${p.plain ? ', plain concrete' : ''}`, { 'font-size': 10 }));
  svg.append(text(14, 48, `bottom ${inch(d.bottomBelowGrade)} below grade (frost ${inch(input.frostDepth)})`, { 'font-size': 10 }));
  const dimX = cx + Math.max(dw, p.footing === 'straight' ? 0 : p.footingSize * scale) / 2 + 14;
  svg.append(line(dimX, topY, dimX, botY));
  svg.append(text(dimX + 4, (topY + botY) / 2, `${inch(total)} total`, { 'font-size': 10 }));
  // The circle: form, ties, bars, anchor.
  const R = Math.min(80, 6.5 * p.diameter);
  const ox = 400;
  const oy = 170;
  const k = R / (p.diameter / 2);
  svg.append(node('circle', { cx: ox, cy: oy, r: R, fill: CONCRETE2, stroke: '#8a6a3b', 'stroke-width': 1.6, 'stroke-dasharray': '4 2' }));
  if (!p.plain) {
    const tieR = (p.diameter / 2 - p.coverIn) * k;
    svg.append(node('circle', { cx: ox, cy: oy, r: tieR, fill: 'none', stroke: ACCENT, 'stroke-width': 1.4 }));
    const barR = (p.diameter / 2 - p.coverIn - (p.ties.size === 4 ? 0.5 : 0.375) - (p.bars.size ? p.bars.size / 16 : 0.25)) * k;
    for (let i = 0; i < p.bars.count; i++) {
      const a = (2 * Math.PI * i) / p.bars.count - Math.PI / 2;
      svg.append(node('circle', { cx: ox + barR * Math.cos(a), cy: oy + barR * Math.sin(a), r: Math.max(2.5, (p.bars.size / 16) * k), fill: STEEL, stroke: INK, 'stroke-width': 0.6 }));
    }
  }
  svg.append(node('circle', { cx: ox, cy: oy, r: Math.max(3, 0.3 * k), fill: ACCENT, stroke: INK, 'stroke-width': 0.6 }));
  svg.append(text(ox, oy + R + 18, p.plain ? `${inch(p.diameter)} plain concrete` : `${p.bars.count} #${p.bars.size}, #${p.ties.size} ties, ${trimNumber(p.coverIn, 1)} in cover`, { 'text-anchor': 'middle', 'font-size': 10 }));
  svg.append(text(ox, oy - R - 8, 'Section through the pier', { 'text-anchor': 'middle', 'font-size': 10 }));
  return svg;
}
