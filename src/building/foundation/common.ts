/** Shared helpers of the footing designs: derived context, checks, bar takeoff, sliding and connector lookup. */
import type { BaseReactionLine, BaseReactionPoint, FoundationConnector, SeismicDesignCategory } from '../contract';
import { FY, IN3_PER_CUYD, bar } from './codes';
import type { FootingMinimums } from './codes2';
import type { BarGroup, FoundationCheck, FoundationInput } from './types';

export interface Ctx {
  input: FoundationInput;
  fc: number;
  fy: number;
  /** Allowable soil bearing, psf. */
  qa: number;
  sdc: SeismicDesignCategory;
  sds: number;
  /** The footing minimums that apply (IRC or ACI). */
  min: FootingMinimums;
}

export function makeCtx(input: FoundationInput, sdc: SeismicDesignCategory, sds: number, min: FootingMinimums): Ctx {
  return { input, fc: input.fc, fy: FY, qa: input.soilBearing, sdc, sds, min };
}

/** SDC D, E or F: the seismic detailing of IBC 1905.6.2 and ACI 318-19 18.13 applies. */
export const highSeismic = (ctx: Ctx): boolean => ctx.sdc === 'D' || ctx.sdc === 'E' || ctx.sdc === 'F';
/** SDC C through F: plain concrete is limited by IBC 1905.6.2. */
export const seismicC = (ctx: Ctx): boolean => ctx.sdc !== 'A' && ctx.sdc !== 'B';

/** A check; ratio is demand / capacity, with a zero capacity counted as infinite when there is demand. */
export function check(id: string, name: string, section: string, demand: number, capacity: number, unit: string, combo = '', note?: string): FoundationCheck {
  const ratio = capacity > 0 ? demand / capacity : demand > 1e-9 ? Infinity : 0;
  const c: FoundationCheck = { id, name, section, demand, capacity, unit, ratio, combo, ok: ratio <= 1 + 1e-9 };
  if (note) c.note = note;
  return c;
}

/** A requirement stated as a minimum: required against provided. */
export const minimum = (id: string, name: string, section: string, required: number, provided: number, unit: string, note?: string): FoundationCheck => ({
  ...check(id, name, section, required, provided, unit, '', note),
  isMinimum: true,
});

export function barGroup(mark: string, role: string, size: number, count: number, lengthIn: number, spacing = 0): BarGroup {
  return { mark, role, size, count, lengthIn, spacing, weightLb: (count * lengthIn * bar(size).lbPerFt) / 12 };
}

export const barLabel = (size: number): string => `#${size}`;

/** Splice allowance for bars longer than the 20 ft stock length: Class B lap 1.3 ld (ACI 318-19 25.5.2.1) per splice. */
export function spliceAllowance(lengthIn: number, ld: number): number {
  const splices = Math.max(0, Math.ceil(lengthIn / 240) - 1);
  return splices * 1.3 * ld;
}

export const cuYd = (in3: number): number => in3 / IN3_PER_CUYD;

export function maxRatio(checks: FoundationCheck[]): number {
  return checks.reduce((m, c) => (c.isMinimum && c.ok ? m : Math.max(m, Number.isFinite(c.ratio) ? c.ratio : 1e6)), 0);
}

/** Distance from a plan point to a segment, in. */
export function distanceToSegment(px: number, py: number, line: Pick<BaseReactionLine, 'x0' | 'y0' | 'x1' | 'y1'>): number {
  const dx = line.x1 - line.x0;
  const dy = line.y1 - line.y0;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - line.x0) * dx + (py - line.y0) * dy) / len2)) : 0;
  return Math.hypot(px - (line.x0 + t * dx), py - (line.y0 + t * dy));
}

export const lineLength = (l: Pick<BaseReactionLine, 'x0' | 'y0' | 'x1' | 'y1'>): number => Math.hypot(l.x1 - l.x0, l.y1 - l.y0);

/** The largest embedment and footprint of the connectors at the given ids (anchor bolts default to 7 in, IRC R403.1.6). */
export function connectorNeeds(connectors: FoundationConnector[], ids: string[]): { embedment: number; footprint: { width: number; length: number }; labels: string[]; edge: number } {
  const mine = connectors.filter((c) => ids.includes(c.at));
  let embedment = 0;
  let width = 0;
  let length = 0;
  let edge = 0;
  for (const c of mine) {
    if (c.kind === 'base-plate') edge = Math.max(edge, c.edge ?? 0);
    embedment = Math.max(embedment, c.embedment);
    width = Math.max(width, c.footprint.width);
    length = Math.max(length, c.footprint.length);
  }
  return { embedment: mine.length ? embedment : 7, footprint: { width, length }, labels: mine.map((c) => c.label), edge };
}

/** Position of a point's footing frame along with the line it belongs to, when it is within `tol` in of a line. */
export function lineOfPoint(p: Pick<BaseReactionPoint, 'x' | 'y'>, lines: BaseReactionLine[], tol = 18): BaseReactionLine | undefined {
  let best: BaseReactionLine | undefined;
  let bestD = tol;
  for (const l of lines) {
    const d = distanceToSegment(p.x, p.y, l);
    if (d <= bestD) {
      best = l;
      bestD = d;
    }
  }
  return best;
}

export interface SlidingInput {
  /** Vertical load on the soil under the footing (down), lb, with the dead load factor already applied to the weights. */
  n: number;
  /** Contact area, in2. */
  area: number;
  /** Width of the face the passive pressure acts on, in. */
  faceWidth: number;
  /** Depth of the footing bottom and of the top of the slab below grade, in. */
  bottomDepth: number;
  topDepth: number;
}

/** Sliding resistance, lb (IBC 2024 1806.3): friction, or cohesion limited to half the dead load, plus the passive (lateral bearing) pressure on the footing face. */
export function slidingResistance(input: FoundationInput, s: SlidingInput): number {
  const n = Math.max(0, s.n);
  const friction = input.friction * n;
  const cohesion = Math.min((input.cohesion * s.area) / 144, 0.5 * n);
  const z1 = s.topDepth / 12;
  const z2 = s.bottomDepth / 12;
  const passive = 0.5 * input.passivePsfPerFt * (z2 * z2 - z1 * z1) * (s.faceWidth / 12);
  return friction + cohesion + passive;
}

/** Plain-language names of the checks that can set a size, by check id. */
export const CHECK_PHRASE: Record<string, string> = {
  bearing: 'soil bearing',
  overturning: 'overturning',
  uplift: 'uplift',
  sliding: 'sliding',
  punching: 'two-way (punching) shear',
  shear: 'one-way shear',
  flexure: 'flexure',
  'min-steel': 'minimum steel',
  devlen: 'bar development',
  'eff-depth': 'effective depth',
  'base-bearing': 'bearing of the post base on the concrete',
  'projection-max': 'projection not more than the thickness',
  'pier-dowel': 'development of the pier bars into the footing',
  'pier-lateral': 'lateral embedment of the pier',
  'pier-column': 'the pier as a column',
  'pier-uplift-bars': 'uplift in the pier bars',
  'end-bearing': 'soil bearing on the end of the pier',
  'anchor-edge': 'edge distance of the anchors',
  'rod-clearance': 'clearance between the anchor and the pier bars',
  'transverse-flexure': 'flexure across the footing',
  'beam-flexure': 'flexure along the footing',
  'beam-shear': 'shear along the footing',
};

/** The check that kept a smaller size from passing: the failing check with the largest ratio, in words ('' when none failed). */
export function limitingCheck(checks: FoundationCheck[]): string {
  let best: FoundationCheck | undefined;
  for (const c of checks) {
    if (c.ok || c.isMinimum) continue;
    if (!best || c.ratio > best.ratio) best = c;
  }
  return best ? (CHECK_PHRASE[best.id] ?? best.name.toLowerCase()) : '';
}
