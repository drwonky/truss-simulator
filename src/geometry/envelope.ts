import type { Point } from '@/model/types';
import { dist, distanceToPolyline, intersectLines, offsetPolyline, pointInPolygon, sub } from './vec';

/**
 * Envelope: the outline of a truss built from a few parameters (span, pitches, pitch breaks,
 * heel height, overhangs). It produces NAMED KEY POINTS and CHORD POLYLINES that the node
 * language (see ./dsl) refers to.
 *
 * Coordinates (inches): x to the right, y up. x = 0 is the OUTSIDE FACE of the left bearing wall,
 * x = span the outside face of the right one (span is out to out of the bearings, the industry
 * convention); y = 0 is the bearing level, the bottom edge of the bottom chord.
 *
 * Two conventions, chosen by whether the chord depths are given:
 *
 *  - Truss-industry ("edge") convention, when `topChordDepth` is given (every template does):
 *    the top edge of the top chord and the bottom edge of the bottom chord define the outline, so
 *    `heelHeight` is the vertical distance at the outside face from the bottom of the bottom
 *    chord to the top of the top chord. The member centre lines (working lines) are the edges
 *    offset by half the member depth (perpendicular). Everything named below is a working point on
 *    those centre lines: the heel (heelL/heelR) is where the top and bottom centre lines meet, the
 *    peak where the two top centre lines meet. It is usually a little OUTSIDE the wall face (a
 *    raised heel puts it further out), so the reaction does not act there but at the centre of the
 *    bearing (bearingL/bearingR: on the bottom chord centre line, bearingWidth / 2 inside the
 *    outside face). The bottom chord stub between the heel and the bearing carries the shear.
 *  - Legacy centre-line convention (no depths): the envelope IS the working-line outline, the heel
 *    joints sit at x = 0 and x = span at y = heelHeight, and the bearings are at the heels.
 *
 * Pitches are radians (rise = tan(pitch) per unit of run). Overhangs are horizontal and extend the
 * top chord beyond the heel along the pitch of the first segment.
 */

export class GeometryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeometryError';
  }
}

export interface PitchBreak {
  /** Where the pitch changes: a fraction (0..1) of that side's run, or a horizontal distance (inches) from the bearing. */
  at: { fraction: number } | { distance: number };
  /** Pitch (radians) of the segment AFTER the break, toward the peak. */
  pitch: number;
}

export interface EnvelopeParams {
  /** Bearing to bearing, inches. */
  span: number;
  /** Pitch of the first top chord segment at the left bearing (radians). For mono trusses: THE pitch. */
  leftPitch: number;
  /** Pitch at the right bearing. Default: same as leftPitch. Ignored when `peak` is given (it is solved) and for mono. */
  rightPitch?: number;
  /** Extra pitch segments on the left, ordered from the bearing toward the peak. */
  leftBreaks?: PitchBreak[];
  rightBreaks?: PitchBreak[];
  /** Asymmetric peak: x from the left bearing (inches) or a fraction of the span. Default: where the two sides meet. */
  peak?: { x: number } | { fraction: number };
  /** Bottom chord pitch for scissor/vaulted trusses (radians, 0 = flat). Default 0. */
  bottomPitch?: number;
  /**
   * Edge convention: vertical distance at the outside face of the wall from the bottom of the
   * bottom chord to the top of the top chord (the industry "heel height"). Legacy convention: from
   * the bearing level to the heel working point. Inches. Default 3.5.
   */
  heelHeight?: number;
  /**
   * Depth (in the plane of the truss) of the top chord, inches. Giving it selects the edge
   * convention (see above). The depth is that of the section next to the heel; a different
   * section elsewhere does not move the working lines.
   */
  topChordDepth?: number;
  /** Depth of the bottom chord, inches (edge convention). 0 = no bottom chord (A-frame): the heel sits on the top chord at the bearing centre. Default 0. */
  bottomChordDepth?: number;
  /** Width of the wall plate under the truss, inches; the reaction acts at its centre (edge convention). Default 0. */
  bearingWidth?: number;
  /** Horizontal overhang beyond each bearing, inches. Default 0. */
  leftOverhang?: number;
  rightOverhang?: number;
  /**
   * Mono-pitch (shed) truss: the top chord rises from the low end to the high end, where a
   * vertical end post closes the truss. Uses leftPitch/leftBreaks for the slope and the overhang
   * of the LOW end only.
   */
  mono?: 'highLeft' | 'highRight';
}

export interface Envelope {
  params: EnvelopeParams;
  span: number;
  heelHeight: number;
  /** True for the edge (truss-industry) convention, see the file header. */
  edge: boolean;
  topChordDepth: number;
  bottomChordDepth: number;
  bearingWidth: number;
  /** Peak (apex) position. */
  peakX: number;
  peakY: number;
  /** Resolved pitch of the first top chord segment on each side (radians). */
  leftPitch: number;
  rightPitch: number;
  /**
   * Named key points: heelL, heelR (working points), bearingL, bearingR (reaction points: the
   * bearing centre on the bottom chord; the same point as the heel in the legacy convention and
   * where no bottom chord stub exists), peak; tailL / tailR (overhang tips, only when overhang > 0);
   * bottomApex (scissor only); breakL1, breakL2, ... and breakR1, ... (pitch breaks, numbered from
   * the bearing toward the peak).
   */
  points: Record<string, Point>;
  /**
   * Named chord polylines, each starting at its first-named end:
   *  bottom     heelL -> [bottomApex] -> heelR
   *  topLeft    heelL -> [breakL1 ...] -> peak       (overhang NOT included)
   *  topRight   heelR -> [breakR1 ...] -> peak
   *  tailLeft   heelL -> tailL     (only with overhang)
   *  tailRight  heelR -> tailR
   *  post       heelHigh -> peak   (mono only: the vertical end post)
   * Mono trusses have only one of topLeft/topRight: the one starting at the low heel.
   */
  chords: Record<string, Point[]>;
  /** Closed outline of the truss body (without overhang tails), counter-clockwise. */
  outline: Point[];
  warnings: string[];
}

/** Minimum depth (inches) between top and bottom chord working lines inside the span. */
export const MIN_DEPTH = 1;
const MAX_PITCH = (89 * Math.PI) / 180;

interface Seg {
  x0: number;
  x1: number;
  slope: number;
}

function checkPitch(name: string, v: number, allowZero: boolean): void {
  if (!Number.isFinite(v)) throw new GeometryError(`${name} must be a finite angle in radians`);
  if (v < 0 || (v === 0 && !allowZero) || v > MAX_PITCH) {
    throw new GeometryError(
      `${name} must be between ${allowZero ? '0' : 'just above 0'} and 89 degrees (got ${((v * 180) / Math.PI).toFixed(2)} degrees)`,
    );
  }
}

/** Break distances (inches from the bearing), validated or, when lenient, with out-of-range ones dropped. */
function resolveBreaks(
  breaks: readonly PitchBreak[],
  run: number,
  side: string,
  strict: boolean,
): { d: number; slope: number }[] {
  const items = breaks.map((b, i) => {
    checkPitch(`${side} pitch break ${i + 1} pitch`, b.pitch, false);
    const d = 'fraction' in b.at ? b.at.fraction * run : b.at.distance;
    if (!Number.isFinite(d)) throw new GeometryError(`${side} pitch break ${i + 1} has no valid position`);
    if ('fraction' in b.at && (b.at.fraction <= 0 || b.at.fraction >= 1)) {
      throw new GeometryError(`${side} pitch break ${i + 1}: fraction of run must be between 0 and 1 (got ${b.at.fraction})`);
    }
    return { d, slope: Math.tan(b.pitch) };
  });
  items.sort((a, b) => a.d - b.d);
  const kept: { d: number; slope: number }[] = [];
  for (const [i, it] of items.entries()) {
    if (it.d <= 1e-9) throw new GeometryError(`${side} pitch break ${i + 1} must be beyond the bearing (distance > 0)`);
    if (it.d >= run - 1e-9) {
      if (strict) {
        throw new GeometryError(
          `${side} pitch break at ${it.d.toFixed(2)}" is not inside the ${run.toFixed(2)}" run from the bearing to the peak`,
        );
      }
      continue;
    }
    const prev = kept[kept.length - 1];
    if (prev && it.d - prev.d <= 1e-9) throw new GeometryError(`${side} has two pitch breaks at the same position`);
    kept.push(it);
  }
  return kept;
}

function profile(run: number, firstSlope: number, breaks: { d: number; slope: number }[]): Seg[] {
  const segs: Seg[] = [];
  let x = 0;
  let slope = firstSlope;
  for (const b of breaks) {
    segs.push({ x0: x, x1: b.d, slope });
    x = b.d;
    slope = b.slope;
  }
  segs.push({ x0: x, x1: run, slope });
  return segs;
}

const totalRise = (segs: Seg[]): number => segs.reduce((acc, s) => acc + (s.x1 - s.x0) * s.slope, 0);

/** Vertices (relative to the bearing, y relative to heel) of a profile. */
function profilePoints(segs: Seg[]): { x: number; y: number }[] {
  const pts = [{ x: 0, y: 0 }];
  let y = 0;
  for (const s of segs) {
    y += (s.x1 - s.x0) * s.slope;
    pts.push({ x: s.x1, y });
  }
  return pts;
}

function yAt(poly: readonly Point[], x: number): number {
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1] as Point;
    const b = poly[i] as Point;
    if (x >= a.x - 1e-9 && x <= b.x + 1e-9) {
      return b.x === a.x ? Math.max(a.y, b.y) : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    }
  }
  const last = poly[poly.length - 1] as Point;
  return last.y;
}

const sameBreaks = (a: readonly PitchBreak[], b: readonly PitchBreak[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

function solvePeakX(
  span: number,
  sL: number,
  sR: number,
  bL: readonly PitchBreak[],
  bR: readonly PitchBreak[],
): number {
  if (bL.length === 0 && bR.length === 0) return (span * sR) / (sL + sR);
  if (sL === sR && sameBreaks(bL, bR)) return span / 2;
  const diff = (x: number): number =>
    totalRise(profile(x, sL, resolveBreaks(bL, x, 'left', false))) -
    totalRise(profile(span - x, sR, resolveBreaks(bR, span - x, 'right', false)));
  let lo = 0;
  let hi = span;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (diff(mid) < 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const mirrorPoint = (p: Point, span: number): Point => ({ x: span - p.x, y: p.y });

function swapSide(name: string): string {
  if (name === 'topLeft') return 'topRight';
  if (name === 'topRight') return 'topLeft';
  if (name === 'tailLeft') return 'tailRight';
  if (name === 'tailRight') return 'tailLeft';
  return name.replace(/^(heel|tail|break|bearing)(L|R)/, (_m, a: string, s: string) => `${a}${s === 'L' ? 'R' : 'L'}`);
}

/** Build an envelope. Throws GeometryError with a readable message for invalid parameters. */
export function buildEnvelope(params: EnvelopeParams): Envelope {
  const { span } = params;
  if (!Number.isFinite(span) || span <= 0) throw new GeometryError('span must be a positive number of inches');
  const h = params.heelHeight ?? 3.5;
  if (!Number.isFinite(h) || h < 0) throw new GeometryError('heelHeight cannot be negative');
  const bottomPitch = params.bottomPitch ?? 0;
  checkPitch('bottomPitch', bottomPitch, true);
  checkPitch('leftPitch', params.leftPitch, false);
  const oLeft = params.leftOverhang ?? 0;
  const oRight = params.rightOverhang ?? 0;
  if (!Number.isFinite(oLeft) || oLeft < 0 || !Number.isFinite(oRight) || oRight < 0) {
    throw new GeometryError('overhangs cannot be negative');
  }

  const edge = resolveEdge(params);
  const env = params.mono
    ? buildMono(params, span, h, bottomPitch, oLeft, oRight, edge)
    : buildGable(params, span, h, bottomPitch, oLeft, oRight, edge);
  checkClearance(env);
  return env;
}

interface Edge {
  /** Top and bottom chord depth, inches; half of each is the offset of the working line from the edge. */
  dt: number;
  db: number;
  /** Bearing (wall plate) width, inches. */
  bw: number;
}

/** The chord depths of the edge convention, or null for the legacy centre-line convention. */
function resolveEdge(params: EnvelopeParams): Edge | null {
  if (params.topChordDepth === undefined) return null;
  const dt = params.topChordDepth;
  const db = params.bottomChordDepth ?? 0;
  const bw = params.bearingWidth ?? 0;
  if (!Number.isFinite(dt) || dt <= 0) throw new GeometryError('topChordDepth must be a positive number of inches');
  if (!Number.isFinite(db) || db < 0) throw new GeometryError('bottomChordDepth cannot be negative');
  if (!Number.isFinite(bw) || bw < 0) throw new GeometryError('bearingWidth cannot be negative');
  return { dt, db, bw };
}

/** An overhang must leave at least this much tail (inches) beyond the heel working point. */
const MIN_TAIL = 1;

/** Bearings closer than this (inches) to the heel working point are merged into it. */
const MERGE_TOL = 0.05;

interface HeelResult {
  heel: Point;
  bearing: Point;
  /**
   * When the heel would fall beyond the bearing centre (the heel height is too small for the chord
   * depths), how far (inches) the top chord must be raised for it to land on the bearing centre.
   */
  raise?: number;
}

/**
 * The heel working point and the bearing point at one end, from the offset top and bottom
 * centre lines (each given by two points on it, the first near the end) and the distance `in` of
 * the bearing centre from the outside face (measured along x, positive inward; `dir` = +1 at the
 * left end, -1 at the right end, so x = face + dir * in).
 */
function heelAt(
  topA: Point,
  topB: Point,
  botA: Point | null,
  botB: Point | null,
  face: number,
  bw: number,
  dir: 1 | -1,
  side: string,
): HeelResult {
  const xb = face + (dir * bw) / 2;
  const onLine = (a: Point, b: Point, x: number): Point =>
    ({ x, y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) });
  if (!botA || !botB) {
    // No bottom chord (A-frame): the heel is on the top chord at the bearing centre.
    const p = onLine(topA, topB, xb);
    return { heel: p, bearing: { ...p } };
  }
  const hit = intersectLines(topA, sub(topB, topA), botA, sub(botB, botA));
  if (!hit) throw new GeometryError(`The ${side} top and bottom chords are parallel; they never meet at a heel`);
  const heel = hit.point;
  // How far the heel working point lies inside the bearing centre (positive: wrong, the bearing would be beyond the heel).
  const beyond = dir * (heel.x - xb);
  if (beyond > MERGE_TOL) {
    // Raising the top chord by d moves the meeting point outward by d / (difference of the inward slopes).
    const slopeTop = (topB.y - topA.y) / Math.abs(topB.x - topA.x);
    const slopeBot = (botB.y - botA.y) / Math.abs(botB.x - botA.x);
    return { heel, bearing: { ...heel }, raise: beyond * (slopeTop - slopeBot) };
  }
  if (beyond > -MERGE_TOL) return { heel, bearing: { ...heel } };
  return { heel, bearing: onLine(botA, botB, xb) };
}

function finish(
  params: EnvelopeParams,
  span: number,
  h: number,
  extra: Pick<Envelope, 'peakX' | 'peakY' | 'leftPitch' | 'rightPitch' | 'points' | 'chords' | 'warnings'>,
  edge: Edge | null,
): Envelope {
  const { chords, points } = extra;
  const bottom = chords.bottom as Point[];
  const left = chords.topLeft;
  const right = chords.topRight;
  let top: Point[];
  if (left && right) top = [...left, ...[...right].reverse().slice(1)];
  else if (left) top = [...left, points.heelR as Point];
  else top = [points.heelL as Point, ...[...(right as Point[])].reverse()];
  const outline = [...top, ...[...bottom].reverse().slice(1, -1)];
  return {
    params,
    span,
    heelHeight: h,
    edge: edge !== null,
    topChordDepth: edge?.dt ?? 0,
    bottomChordDepth: edge?.db ?? 0,
    bearingWidth: edge?.bw ?? 0,
    outline,
    ...extra,
  };
}

function buildGable(
  params: EnvelopeParams,
  span: number,
  h: number,
  bottomPitch: number,
  oLeft: number,
  oRight: number,
  edge: Edge | null,
): Envelope {
  const rightPitch = params.rightPitch ?? params.leftPitch;
  checkPitch('rightPitch', rightPitch, false);
  const sL = Math.tan(params.leftPitch);
  let sR = Math.tan(rightPitch);
  const bL = params.leftBreaks ?? [];
  const bR = params.rightBreaks ?? [];

  let peakX: number;
  if (params.peak) {
    peakX = 'x' in params.peak ? params.peak.x : params.peak.fraction * span;
    if (!Number.isFinite(peakX) || peakX <= 0 || peakX >= span) {
      throw new GeometryError('peak must lie strictly between the two bearings');
    }
  } else {
    peakX = solvePeakX(span, sL, sR, bL, bR);
    if (!(peakX > 1e-6 && peakX < span - 1e-6)) {
      throw new GeometryError('The left and right top chords do not meet inside the span; check the pitches');
    }
  }

  const leftBreaks = resolveBreaks(bL, peakX, 'left', true);
  const leftSegs = profile(peakX, sL, leftBreaks);
  const rise = totalRise(leftSegs);
  const rightRun = span - peakX;

  const rightBreaks = resolveBreaks(bR, rightRun, 'right', true);
  if (params.peak) {
    // The right side is derived so that it meets the peak: solve the first segment's slope.
    const first = rightBreaks[0];
    if (!first) {
      sR = rise / rightRun;
    } else {
      const rest = profile(rightRun, 0, rightBreaks).slice(1).reduce((acc, s) => acc + (s.x1 - s.x0) * s.slope, 0);
      sR = (rise - rest) / first.d;
      if (!(sR > 0)) {
        throw new GeometryError(
          'With a fixed peak location the right-hand pitch breaks are too steep to reach the peak; lower them or move the peak',
        );
      }
    }
    if (!(sR > 0)) throw new GeometryError('The right top chord cannot reach the peak');
    if (sR > Math.tan(MAX_PITCH)) throw new GeometryError('The right top chord would be steeper than 89 degrees');
  }
  const rightSegs = profile(rightRun, sR, rightBreaks);

  const warnings: string[] = [];
  if (edge) {
    return buildGableEdge(params, span, h, bottomPitch, oLeft, oRight, edge, { peakX, leftSegs, rightSegs, rise, sR });
  }
  const heelL: Point = { x: 0, y: h };
  const heelR: Point = { x: span, y: h };
  const peak: Point = { x: peakX, y: h + rise };
  const points: Record<string, Point> = { heelL, heelR, bearingL: { ...heelL }, bearingR: { ...heelR }, peak };
  const topLeft: Point[] = [heelL];
  const topRight: Point[] = [heelR];
  profilePoints(leftSegs).slice(1, -1).forEach((p, i) => {
    const pt = { x: p.x, y: h + p.y };
    points[`breakL${i + 1}`] = pt;
    topLeft.push(pt);
  });
  profilePoints(rightSegs).slice(1, -1).forEach((p, i) => {
    const pt = { x: span - p.x, y: h + p.y };
    points[`breakR${i + 1}`] = pt;
    topRight.push(pt);
  });
  topLeft.push(peak);
  topRight.push(peak);

  const bottom: Point[] = [heelL];
  if (bottomPitch > 0) {
    const apex = { x: span / 2, y: h + (span / 2) * Math.tan(bottomPitch) };
    points.bottomApex = apex;
    bottom.push(apex);
  }
  bottom.push(heelR);

  const chords: Record<string, Point[]> = { bottom, topLeft, topRight };
  if (oLeft > 0) {
    const tail = { x: -oLeft, y: h - oLeft * sL };
    points.tailL = tail;
    chords.tailLeft = [heelL, tail];
  }
  if (oRight > 0) {
    const tail = { x: span + oRight, y: h - oRight * sR };
    points.tailR = tail;
    chords.tailRight = [heelR, tail];
  }

  return finish(params, span, h, {
    peakX,
    peakY: peak.y,
    leftPitch: params.leftPitch,
    rightPitch: Math.atan(sR),
    points,
    chords,
    warnings,
  }, null);
}

interface SolvedGable {
  peakX: number;
  leftSegs: Seg[];
  rightSegs: Seg[];
  rise: number;
  sR: number;
}

/**
 * Gable in the edge convention: offset the top and bottom edge polylines to their centre lines,
 * then find the heels. The heel height is raised, if need be, until the heel working points are
 * no further in than the bearing centres (a shallower heel does not fit the chord depths).
 */
function buildGableEdge(
  params: EnvelopeParams,
  span: number,
  h: number,
  bottomPitch: number,
  oLeft: number,
  oRight: number,
  edge: Edge,
  g: SolvedGable,
): Envelope {
  let height = Math.max(h, edge.db);
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = gableEdgeAt(params, span, height, bottomPitch, oLeft, oRight, edge, g);
    if (!('raise' in r)) return r;
    height += r.raise + 1e-9;
  }
  throw new GeometryError('The heel cannot be fitted to these chord depths and this bearing width');
}

function gableEdgeAt(
  params: EnvelopeParams,
  span: number,
  h: number,
  bottomPitch: number,
  oLeft: number,
  oRight: number,
  edge: Edge,
  g: SolvedGable,
): Envelope | { raise: number } {
  const { dt, db, bw } = edge;
  // Top edge, left to right: the heel corner at the outside face, the pitch breaks, the peak.
  const leftEdge = profilePoints(g.leftSegs).map((p) => ({ x: p.x, y: h + p.y }));
  const rightEdge = profilePoints(g.rightSegs).map((p) => ({ x: span - p.x, y: h + p.y })); // heel -> peak
  const topEdge: Point[] = [...leftEdge, ...[...rightEdge].reverse().slice(1)];
  const topC = offsetPolyline(topEdge, dt / 2, 'right');
  const nL = leftEdge.length; // topC[nL - 1] is the peak
  const apexEdge: Point = { x: span / 2, y: (span / 2) * Math.tan(bottomPitch) };
  const botEdge: Point[] = bottomPitch > 0 ? [{ x: 0, y: 0 }, apexEdge, { x: span, y: 0 }] : [{ x: 0, y: 0 }, { x: span, y: 0 }];
  const hasBottom = db > 0;
  const botC = hasBottom ? offsetPolyline(botEdge, db / 2, 'left') : botEdge;

  const last = topC.length - 1;
  const left = heelAt(topC[0]!, topC[1]!, hasBottom ? botC[0]! : null, hasBottom ? botC[1]! : null, 0, bw, 1, 'left');
  const right = heelAt(
    topC[last]!,
    topC[last - 1]!,
    hasBottom ? botC[botC.length - 1]! : null,
    hasBottom ? botC[botC.length - 2]! : null,
    span,
    bw,
    -1,
    'right',
  );
  const raise = Math.max(left.raise ?? 0, right.raise ?? 0);
  if (raise > 0) return { raise };
  const heelL = left.heel;
  const heelR = right.heel;
  const peak = topC[nL - 1] as Point;
  const points: Record<string, Point> = { heelL, heelR, bearingL: left.bearing, bearingR: right.bearing, peak };
  const topLeft: Point[] = [heelL];
  const topRight: Point[] = [heelR];
  for (let i = 1; i < nL - 1; i++) {
    points[`breakL${i}`] = topC[i] as Point;
    topLeft.push(topC[i] as Point);
  }
  for (let j = 1; j < rightEdge.length - 1; j++) {
    const pt = topC[last - j] as Point;
    points[`breakR${j}`] = pt;
    topRight.push(pt);
  }
  topLeft.push(peak);
  topRight.push(peak);

  const bottom: Point[] = [heelL];
  if (bottomPitch > 0) {
    const apex = botC[1] as Point;
    points.bottomApex = apex;
    bottom.push(apex);
  }
  bottom.push(heelR);

  const chords: Record<string, Point[]> = { bottom, topLeft, topRight };
  const slopeL = Math.tan(params.leftPitch);
  const slopeR = g.sR;
  if (oLeft > 0) {
    if (oLeft <= -heelL.x + MIN_TAIL) {
      throw new GeometryError(
        `The left overhang (${oLeft.toFixed(2)}") must be longer than ${Math.max(0, -heelL.x + MIN_TAIL).toFixed(2)}", the distance the heel working point lies outside the wall face (plus a tail of at least ${MIN_TAIL}"); lengthen the overhang or lower the heel`,
      );
    }
    const tail = { x: -oLeft, y: heelL.y - (heelL.x + oLeft) * slopeL };
    points.tailL = tail;
    chords.tailLeft = [heelL, tail];
  }
  if (oRight > 0) {
    if (oRight <= heelR.x - span + MIN_TAIL) {
      throw new GeometryError(
        `The right overhang (${oRight.toFixed(2)}") must be longer than ${Math.max(0, heelR.x - span + MIN_TAIL).toFixed(2)}", the distance the heel working point lies outside the wall face (plus a tail of at least ${MIN_TAIL}"); lengthen the overhang or lower the heel`,
      );
    }
    const tail = { x: span + oRight, y: heelR.y - (span + oRight - heelR.x) * slopeR };
    points.tailR = tail;
    chords.tailRight = [heelR, tail];
  }

  return finish(params, span, h, {
    peakX: peak.x,
    peakY: peak.y,
    leftPitch: params.leftPitch,
    rightPitch: Math.atan(g.sR),
    points,
    chords,
    warnings: [],
  }, edge);
}

function buildMono(
  params: EnvelopeParams,
  span: number,
  h: number,
  bottomPitch: number,
  oLeft: number,
  oRight: number,
  edge: Edge | null,
): Envelope {
  const highLeft = params.mono === 'highLeft';
  // Build as "high end on the right", then mirror for highLeft.
  const lowOverhang = highLeft ? oRight : oLeft;
  const highOverhang = highLeft ? oLeft : oRight;
  const warnings: string[] = [];
  if (highOverhang > 0) warnings.push('Overhang at the high end of a mono-pitch truss is ignored');
  if (params.rightPitch !== undefined || params.peak || (params.rightBreaks?.length ?? 0) > 0) {
    warnings.push('rightPitch, rightBreaks and peak are ignored for mono-pitch trusses');
  }

  const s1 = Math.tan(params.leftPitch);
  const breaks = resolveBreaks(params.leftBreaks ?? [], span, 'slope', true);
  const segs = profile(span, s1, breaks);
  const rise = totalRise(segs);

  let points: Record<string, Point>;
  let chords: Record<string, Point[]>;
  let peak: Point;
  if (edge) {
    // Edge convention. The vertical end post is centred over the bearing at the high end, so its
    // outer face is at the wall face for a post as wide as the plate; its working line is at
    // x = span - bearingWidth / 2, where the bottom and top centre lines end.
    const { dt, db, bw } = edge;
    const xp = span - bw / 2;
    const hasBottom = db > 0;
    const botEdge: Point[] = [{ x: 0, y: 0 }, { x: span, y: span * Math.tan(bottomPitch) }];
    const botC = hasBottom ? offsetPolyline(botEdge, db / 2, 'left') : botEdge;
    const yBot = (x: number): number => botC[0]!.y + ((botC[1]!.y - botC[0]!.y) * (x - botC[0]!.x)) / (botC[1]!.x - botC[0]!.x);
    // Raise the heel height, if need be, until the heel is no further in than the bearing centre.
    h = Math.max(h, db);
    let topFull: Point[] = [];
    let left!: HeelResult;
    for (let attempt = 0; attempt < 4; attempt++) {
      const topEdge = profilePoints(segs).map((p) => ({ x: p.x, y: h + p.y }));
      topFull = offsetPolyline(topEdge, dt / 2, 'right');
      left = heelAt(topFull[0]!, topFull[1]!, hasBottom ? botC[0]! : null, hasBottom ? botC[1]! : null, 0, bw, 1, 'low');
      if (left.raise === undefined) break;
      h += left.raise + 1e-9;
    }
    // The top centre line from the heel, cut off at the post.
    const topC: Point[] = [left.heel];
    for (let i = 1; i < topFull.length; i++) {
      const a = topFull[i - 1] as Point;
      const b = topFull[i] as Point;
      if (b.x >= xp - 1e-9) {
        topC.push({ x: xp, y: a.y + ((b.y - a.y) * (xp - a.x)) / (b.x - a.x) });
        break;
      }
      topC.push(b);
    }
    peak = topC[topC.length - 1] as Point;
    const heelR: Point = { x: xp, y: yBot(xp) };
    const heelL = left.heel;
    points = { heelL, heelR, bearingL: left.bearing, bearingR: { ...heelR }, peak };
    const topLeft: Point[] = [heelL];
    for (let i = 1; i < topC.length - 1; i++) {
      points[`breakL${i}`] = topC[i] as Point;
      topLeft.push(topC[i] as Point);
    }
    topLeft.push(peak);
    chords = { bottom: [heelL, heelR], topLeft, post: [heelR, peak] };
    if (lowOverhang > 0) {
      if (lowOverhang <= -heelL.x + MIN_TAIL) {
        throw new GeometryError(
          `The overhang (${lowOverhang.toFixed(2)}") must be longer than ${Math.max(0, -heelL.x + MIN_TAIL).toFixed(2)}", the distance the heel working point lies outside the wall face (plus a tail of at least ${MIN_TAIL}"); lengthen the overhang or lower the heel`,
        );
      }
      const tail = { x: -lowOverhang, y: heelL.y - (heelL.x + lowOverhang) * s1 };
      points.tailL = tail;
      chords.tailLeft = [heelL, tail];
    }
    if (peak.y - heelR.y < MIN_DEPTH) {
      throw new GeometryError('The top chord is not above the bottom chord at the high end; steepen the pitch or lower the bottom pitch');
    }
  } else {
    const heelL: Point = { x: 0, y: h };
    const heelR: Point = { x: span, y: h + span * Math.tan(bottomPitch) };
    peak = { x: span, y: h + rise };
    if (peak.y - heelR.y < MIN_DEPTH) {
      throw new GeometryError('The top chord is not above the bottom chord at the high end; steepen the pitch or lower the bottom pitch');
    }
    points = { heelL, heelR, bearingL: { ...heelL }, bearingR: { ...heelR }, peak };
    const topLeft: Point[] = [heelL];
    profilePoints(segs).slice(1, -1).forEach((p, i) => {
      const pt = { x: p.x, y: h + p.y };
      points[`breakL${i + 1}`] = pt;
      topLeft.push(pt);
    });
    topLeft.push(peak);
    chords = { bottom: [heelL, heelR], topLeft, post: [heelR, peak] };
    if (lowOverhang > 0) {
      const tail = { x: -lowOverhang, y: h - lowOverhang * s1 };
      points.tailL = tail;
      chords.tailLeft = [heelL, tail];
    }
  }

  let leftPitch = params.leftPitch;
  let rightPitch = params.leftPitch;
  let out = { points, chords };
  let peakX = peak.x;
  if (highLeft) {
    const mp: Record<string, Point> = {};
    for (const [k, p] of Object.entries(points)) mp[swapSide(k)] = mirrorPoint(p, span);
    const mc: Record<string, Point[]> = {};
    for (const [k, poly] of Object.entries(chords)) {
      const mirrored = poly.map((p) => mirrorPoint(p, span));
      // bottom keeps left-to-right order; every other chord keeps its start at the heel.
      mc[swapSide(k)] = k === 'bottom' ? mirrored.reverse() : mirrored;
    }
    out = { points: mp, chords: mc };
    peakX = span - peak.x;
    leftPitch = params.leftPitch;
  } else {
    rightPitch = params.leftPitch;
  }
  return finish(params, span, h, {
    peakX,
    peakY: peak.y,
    leftPitch,
    rightPitch,
    points: out.points,
    chords: out.chords,
    warnings,
  }, edge);
}

function checkClearance(env: Envelope): void {
  const { chords, span } = env;
  const bottom = chords.bottom as Point[];
  let top: Point[];
  if (chords.topLeft && chords.topRight) top = [...chords.topLeft, ...[...chords.topRight].reverse().slice(1)];
  else if (chords.topLeft) top = chords.topLeft;
  else top = [...(chords.topRight as Point[])].reverse();
  const xs = new Set<number>();
  for (const p of [...bottom, ...top]) xs.add(p.x);
  // The heel vertices are where the two chords meet (depth 0): not a clearance problem.
  const heels = [env.points.heelL, env.points.heelR].filter((p): p is Point => p !== undefined).map((p) => p.x);
  for (const x of xs) {
    if (x <= 1e-9 || x >= span - 1e-9) continue;
    if (heels.some((hx) => Math.abs(hx - x) < 1e-9)) continue;
    const depth = yAt(top, x) - yAt(bottom, x);
    if (depth < MIN_DEPTH) {
      throw new GeometryError(
        `The bottom chord is only ${depth.toFixed(2)}" below the top chord at x = ${x.toFixed(2)}"; reduce bottomPitch or increase the top pitch`,
      );
    }
  }
}

/** True if `p` lies inside the truss body or on an overhang tail (within `tol` inches). */
export function isInsideEnvelope(env: Envelope, p: Point, tol = 1e-3): boolean {
  if (pointInPolygon(env.outline, p, tol)) return true;
  for (const name of ['tailLeft', 'tailRight']) {
    const poly = env.chords[name];
    if (poly && distanceToPolyline(poly, p) <= tol) return true;
  }
  return false;
}

/** Names of the chords of an envelope that make up the top chord line (including tails). */
export function topChordNames(env: Envelope): string[] {
  return ['topLeft', 'topRight', 'tailLeft', 'tailRight'].filter((n) => env.chords[n] !== undefined);
}

/** Straight-line length of the top chord from heel to peak on the given chord (convenience). */
export function chordLength(env: Envelope, name: string): number {
  const poly = env.chords[name];
  if (!poly) throw new GeometryError(`Unknown chord "${name}"`);
  let total = 0;
  for (let i = 1; i < poly.length; i++) total += dist(poly[i - 1] as Point, poly[i] as Point);
  return total;
}
