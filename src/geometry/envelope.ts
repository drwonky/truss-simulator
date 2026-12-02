import type { Point } from '@/model/types';
import { dist, distanceToPolyline, pointInPolygon } from './vec';

/**
 * Envelope: the outline of a truss built from a few parameters (span, pitches, pitch breaks,
 * heel height, overhangs). It produces NAMED KEY POINTS and CHORD POLYLINES that the node
 * language (see ./dsl) refers to.
 *
 * Coordinates (inches): x to the right, y up. The left bearing is at x = 0, the right bearing
 * at x = span. The heel joints (where top and bottom chord working lines meet) are directly
 * above the bearings at y = heelHeight; the bottom chord starts there, and the supports sit at
 * the heel nodes. (A raised "energy" heel is simply a larger heelHeight.)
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
  /** Vertical distance from the bearing level to the heel joint, inches. Default 3.5. */
  heelHeight?: number;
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
  /** Peak (apex) position. */
  peakX: number;
  peakY: number;
  /** Resolved pitch of the first top chord segment on each side (radians). */
  leftPitch: number;
  rightPitch: number;
  /**
   * Named key points: heelL, heelR, peak; tailL / tailR (overhang tips, only when overhang > 0);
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
  return name.replace(/^(heel|tail|break)(L|R)/, (_m, a: string, s: string) => `${a}${s === 'L' ? 'R' : 'L'}`);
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

  const env = params.mono ? buildMono(params, span, h, bottomPitch, oLeft, oRight) : buildGable(params, span, h, bottomPitch, oLeft, oRight);
  checkClearance(env);
  return env;
}

function finish(
  params: EnvelopeParams,
  span: number,
  h: number,
  extra: Pick<Envelope, 'peakX' | 'peakY' | 'leftPitch' | 'rightPitch' | 'points' | 'chords' | 'warnings'>,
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
  return { params, span, heelHeight: h, outline, ...extra };
}

function buildGable(
  params: EnvelopeParams,
  span: number,
  h: number,
  bottomPitch: number,
  oLeft: number,
  oRight: number,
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
  const heelL: Point = { x: 0, y: h };
  const heelR: Point = { x: span, y: h };
  const peak: Point = { x: peakX, y: h + rise };
  const points: Record<string, Point> = { heelL, heelR, peak };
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
  });
}

function buildMono(
  params: EnvelopeParams,
  span: number,
  h: number,
  bottomPitch: number,
  oLeft: number,
  oRight: number,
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

  const heelL: Point = { x: 0, y: h };
  const heelR: Point = { x: span, y: h + span * Math.tan(bottomPitch) };
  const peak: Point = { x: span, y: h + rise };
  if (peak.y - heelR.y < MIN_DEPTH) {
    throw new GeometryError('The top chord is not above the bottom chord at the high end; steepen the pitch or lower the bottom pitch');
  }
  const points: Record<string, Point> = { heelL, heelR, peak };
  const topLeft: Point[] = [heelL];
  profilePoints(segs).slice(1, -1).forEach((p, i) => {
    const pt = { x: p.x, y: h + p.y };
    points[`breakL${i + 1}`] = pt;
    topLeft.push(pt);
  });
  topLeft.push(peak);
  const chords: Record<string, Point[]> = { bottom: [heelL, heelR], topLeft, post: [heelR, peak] };
  if (lowOverhang > 0) {
    const tail = { x: -lowOverhang, y: h - lowOverhang * s1 };
    points.tailL = tail;
    chords.tailLeft = [heelL, tail];
  }

  let leftPitch = params.leftPitch;
  let rightPitch = params.leftPitch;
  let out = { points, chords };
  let peakX = span;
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
    peakX = 0;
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
  });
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
  for (const x of xs) {
    if (x <= 1e-9 || x >= span - 1e-9) continue;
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
