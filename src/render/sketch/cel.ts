/**
 * Cel shading for boards: flat tones with hard edges (base, a shadow band along one edge, a narrow
 * highlight band along the other) plus diagonal pencil hatching in the shadow band.
 */
import type { DrawCommand, Pt, SketchStyle } from '@/viz/types';
import type { Board } from './board';
import { darken, lighten, mix } from './color';
import type { Rng } from './rng';

export interface CelTones {
  shadow: string;
  base: string;
  highlight: string;
}

/** Three flat tones from one band colour: shadow is pulled toward the pencil ink, highlight toward paper. */
export function celTones(base: string, ink: string, paper = '#fffdf6'): CelTones {
  return {
    shadow: mix(darken(base, 0.1), ink, 0.34),
    base,
    highlight: mix(lighten(base, 0.18), paper, 0.35),
  };
}

export interface CelOptions {
  /** Base draw layer; sub-layers are added in 0.001 steps (fill, shadow, highlight, hatch). */
  layer?: number;
  /** Shadow band width as a fraction of the board depth. Default 0.34. */
  shadowFrac?: number;
  /** Highlight band: distance from the lit edge, then width, as fractions of the depth. */
  highlightInset?: number;
  highlightFrac?: number;
  /** Hatch direction in screen space (radians, y down). Default -0.9 (up to the right). */
  hatchAngle?: number;
  hatchWidth?: number;
  hatchAlpha?: number;
  /** Direction toward the light in screen space (y down); shadow falls on the far side. */
  light?: Pt;
}

const DEFAULT_LIGHT: Pt = { x: -0.35, y: -1 };

/** Which side ('left' = normal (-dy, dx)) of a board is the shadow side given a light direction. */
export function shadowSide(board: Board, light: Pt = DEFAULT_LIGHT): 'left' | 'right' {
  // mean left-normal pointing from the centre line to the left edge
  let nx = 0;
  let ny = 0;
  for (let i = 0; i < board.left.length; i++) {
    nx += board.left[i]!.x - board.right[i]!.x;
    ny += board.left[i]!.y - board.right[i]!.y;
  }
  // the left side faces the light when its normal points toward it
  return nx * light.x + ny * light.y > 0 ? 'right' : 'left';
}

/** Line segments (a, b) of infinite lines `p . n = c` that lie inside `polygon` (even-odd rule). */
function lineSpans(polygon: Pt[], dir: Pt, nrm: Pt, c: number): Array<[number, number]> {
  const us: number[] = [];
  const m = polygon.length;
  for (let i = 0; i < m; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % m]!;
    const ca = a.x * nrm.x + a.y * nrm.y - c;
    const cb = b.x * nrm.x + b.y * nrm.y - c;
    if ((ca <= 0 && cb > 0) || (ca > 0 && cb <= 0)) {
      const t = ca / (ca - cb);
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      us.push(x * dir.x + y * dir.y);
    }
  }
  us.sort((p, q) => p - q);
  const spans: Array<[number, number]> = [];
  for (let i = 0; i + 1 < us.length; i += 2) spans.push([us[i]!, us[i + 1]!]);
  return spans;
}

export interface HatchOptions {
  angle?: number;
  /** Shrink each line away from the polygon edge by up to this much (world units). Default 0.25. */
  inset?: number;
  /** Skip hatch lines shorter than this. Default 0.4. */
  minLength?: number;
}

/**
 * Parallel hatch lines clipped to `polygon`. Lines sit on a world-aligned grid (so hatching is
 * continuous between neighbouring shapes); each is pulled in from the boundary by a random amount,
 * so every returned segment lies inside the polygon.
 */
export function hatchPolygon(
  polygon: Pt[],
  spacing: number,
  rng: Rng,
  options: HatchOptions = {},
): Array<[Pt, Pt]> {
  if (polygon.length < 3 || spacing <= 0) return [];
  const angle = options.angle ?? -0.9;
  const inset = options.inset ?? 0.25;
  const minLen = options.minLength ?? 0.4;
  const dir = { x: Math.cos(angle), y: Math.sin(angle) };
  const nrm = { x: -dir.y, y: dir.x };
  let cmin = Infinity;
  let cmax = -Infinity;
  for (const p of polygon) {
    const c = p.x * nrm.x + p.y * nrm.y;
    cmin = Math.min(cmin, c);
    cmax = Math.max(cmax, c);
  }
  if (!Number.isFinite(cmin) || !Number.isFinite(cmax)) return [];
  const out: Array<[Pt, Pt]> = [];
  const first = Math.ceil(cmin / spacing);
  const last = Math.floor(cmax / spacing);
  if (last - first > 4000) return [];
  for (let k = first; k <= last; k++) {
    const c = k * spacing + rng.range(-0.12, 0.12) * spacing;
    if (c < cmin || c > cmax) continue;
    for (const [u0, u1] of lineSpans(polygon, dir, nrm, c)) {
      const a = u0 + inset * rng.range(0.4, 1);
      const b = u1 - inset * rng.range(0.4, 1);
      if (b - a < minLen) continue;
      out.push([
        { x: nrm.x * c + dir.x * a, y: nrm.y * c + dir.y * a },
        { x: nrm.x * c + dir.x * b, y: nrm.y * c + dir.y * b },
      ]);
    }
  }
  return out;
}

export interface ShadedBoard {
  commands: DrawCommand[];
  /** The shadow-band polygons that were hatched (for tests / reuse). */
  shadowBands: Pt[][];
}

function lerpPt(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** Polygon between the edge `e` and the line `t` of the way toward the opposite edge `o` (points paired by index). */
function band(e: Pt[], o: Pt[], t0: number, t1: number, i: number, j: number): Pt[] {
  const near: Pt[] = [];
  const far: Pt[] = [];
  for (let k = i; k <= j; k++) {
    near.push(lerpPt(e[k]!, o[k]!, t0));
    far.push(lerpPt(e[k]!, o[k]!, t1));
  }
  return [...near, ...far.reverse()];
}

/**
 * Cel-shade a board. `segmentColors[i]` is the base colour of centreline segment i (the last one is
 * repeated if fewer are given); consecutive segments with the same colour are shaded as one run.
 */
export function shadeBoard(
  board: Board,
  segmentColors: string[],
  style: SketchStyle,
  rng: Rng,
  options: CelOptions = {},
): ShadedBoard {
  const layer = options.layer ?? 0;
  const shadowFrac = options.shadowFrac ?? 0.34;
  const hlInset = options.highlightInset ?? 0.1;
  const hlFrac = options.highlightFrac ?? 0.11;
  const nSeg = board.left.length - 1;
  const commands: DrawCommand[] = [];
  const shadowBands: Pt[][] = [];
  if (nSeg < 1 || segmentColors.length === 0) return { commands, shadowBands };

  const side = shadowSide(board, options.light);
  const shadowEdge = side === 'left' ? board.left : board.right;
  const litEdge = side === 'left' ? board.right : board.left;

  const colorOf = (i: number): string => segmentColors[Math.min(i, segmentColors.length - 1)]!;
  const runs: Array<{ i: number; j: number; color: string }> = [];
  for (let i = 0; i < nSeg; i++) {
    const c = colorOf(i);
    const lastRun = runs[runs.length - 1];
    if (lastRun && lastRun.color === c) lastRun.j = i + 1;
    else runs.push({ i, j: i + 1, color: c });
  }

  const ring = (i: number, j: number): Pt[] => [
    ...board.left.slice(i, j + 1),
    ...board.right.slice(i, j + 1).reverse(),
  ];

  if (runs.length > 1) {
    // underlay so hairline seams between runs never show the paper
    commands.push({
      kind: 'fill',
      polygon: board.polygon,
      color: celTones(runs[0]!.color, style.ink).base,
      alpha: 1,
      layer,
    });
  }
  for (const run of runs) {
    const tones = celTones(run.color, style.ink, style.paper);
    commands.push({ kind: 'fill', polygon: ring(run.i, run.j), color: tones.base, alpha: 1, layer });
    const shadow = band(shadowEdge, litEdge, 0, shadowFrac, run.i, run.j);
    commands.push({ kind: 'fill', polygon: shadow, color: tones.shadow, alpha: 1, layer: layer + 0.001 });
    commands.push({
      kind: 'fill',
      polygon: band(litEdge, shadowEdge, hlInset, hlInset + hlFrac, run.i, run.j),
      color: tones.highlight,
      alpha: 1,
      layer: layer + 0.002,
    });
    shadowBands.push(shadow);
    for (const [a, b] of hatchPolygon(shadow, style.hatchSpacing, rng, {
      angle: options.hatchAngle,
      inset: 0.2,
    })) {
      commands.push({
        kind: 'stroke',
        points: [a, b],
        width: options.hatchWidth ?? 0.16,
        color: style.ink,
        alpha: options.hatchAlpha ?? 0.55,
        layer: layer + 0.003,
      });
    }
  }
  return { commands, shadowBands };
}
