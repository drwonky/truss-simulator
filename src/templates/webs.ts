import { TemplateParamError, type ParamSpec, type TemplateParams } from './types';
import { atBottom, atTop, num, topChordLines, type ChordHeights } from './common';

/**
 * Shared web layout logic: angled zig-zag webs between a top and a bottom chord, with web panel
 * points that are automatic by default and can be positioned by hand (Fink, Scissor, Mono).
 */

/** Closest two web panel points may be, and how near the ends, in % of the measuring length. */
export const MIN_GAP = 5;

export interface PointLayout {
  /** Number of position parameters (point1..pointN). */
  maxPoints: number;
  /** Number of panel points the build uses for a given web count. */
  count(webs: number): number;
  /** Smallest web count at which point `i` (1-based) exists. */
  websFor(i: number): number;
  /** Automatic positions for `k` panel points, % of the measuring length. */
  auto(k: number): number[];
  /** Form label for point `i`. */
  title(i: number): string;
  /** Form help for each point. */
  description: string;
  /** Help for the automatic checkbox. */
  autoDescription: string;
  /** "the half span" / "the run" (error text). */
  of: string;
  /** "the heel" / "the low heel" (error text). */
  from: string;
  defaultWebs: number;
}

export const pointKey = (i: number): string => `point${i}`;

/** Position parameters for the web panel points, plus the automatic-positions checkbox. */
export function webPointParams(l: PointLayout): Record<string, ParamSpec> {
  const out: Record<string, ParamSpec> = {
    autoPoints: { type: 'boolean', title: 'Automatic web positions', description: l.autoDescription, default: true },
  };
  for (let i = 1; i <= l.maxPoints; i++) {
    out[pointKey(i)] = {
      type: 'number',
      title: l.title(i),
      description: l.description,
      unit: 'percent',
      default: 0,
      minimum: 0,
      maximum: 95,
      step: 1,
      visibleWhen: { param: 'webs', min: l.websFor(i) },
      enabledWhen: { param: 'autoPoints', equals: false },
    };
  }
  return out;
}

/**
 * Show the positions the build uses: the standard layout while automatic or when the web count
 * changes; otherwise any unset (0) point becomes its standard value. Points beyond the count are 0.
 */
export function normalizePoints(l: PointLayout) {
  return (next: TemplateParams, prev?: Partial<TemplateParams>): TemplateParams => {
    const k = l.count(Number(next.webs ?? l.defaultWebs));
    const auto = l.auto(k);
    const reset = next.autoPoints !== false || (prev !== undefined && prev.webs !== next.webs);
    for (let i = 1; i <= l.maxPoints; i++) {
      const key = pointKey(i);
      if (i > k) next[key] = 0;
      else if (reset || !(Number(next[key]) > 0)) next[key] = auto[i - 1]!;
    }
    return next;
  };
}

/** Panel point positions: the user's value (0 = automatic), validated for order and spacing. */
export function resolvePoints(l: PointLayout, p: TemplateParams, k: number): number[] {
  const auto = l.auto(k);
  if (p.autoPoints !== false) return auto;
  const f = auto.map((a, i) => {
    const v = num(p, pointKey(i + 1));
    return v > 0 ? v : a;
  });
  for (let i = 0; i < f.length; i++) {
    const lo = i === 0 ? MIN_GAP : f[i - 1]! + MIN_GAP;
    if (f[i]! < lo - 1e-9) {
      throw new TemplateParamError(
        i === 0
          ? `Web point 1 must be at least ${MIN_GAP}% from ${l.from}`
          : `Web point ${i + 1} must be at least ${MIN_GAP}% beyond web point ${i}`,
        pointKey(i + 1),
      );
    }
  }
  if (f[f.length - 1]! > 100 - MIN_GAP + 1e-9) {
    throw new TemplateParamError(
      `Web point ${f.length} must be at most ${100 - MIN_GAP}% of ${l.of}`,
      pointKey(f.length),
    );
  }
  return f;
}

/** Automatic gable positions for `k` panel points per half: the classic W for 2, else even spacing. */
export function gableAutoPoints(k: number): number[] {
  if (k === 2) return [50, 200 / 3];
  return Array.from({ length: k }, (_, i) => ((i + 1) / (k + 1)) * 100);
}

/**
 * Node-language lines (after baseNodes) for a symmetric gable with `n` zig-zag webs between the top
 * chords and the bottom chord ("bottom", flat or vaulted). Each half has k = floor(n / 2) webs from
 * a top chord point toward the middle; an odd count adds a post peak - bmid. `f` are the k panel
 * points in % of the half span from the heel. `bendAtMid` keeps the middle bottom chord node (the
 * apex of a vaulted bottom chord) even when no web touches it.
 */
export function gableWebLines(o: { overhang: number; overhangRight?: number }, n: number, f: number[], h: ChordHeights, bendAtMid = false): string[] {
  const half = h.span / 2;
  const xs = (i: number): number => (f[i]! / 100) * half; // from the outside face of the left wall
  const post = n % 2 === 1;
  const midNode = post || bendAtMid;
  const k = Math.floor(n / 2);
  if (k === 2) {
    // The classic W (plus a center post for 5 webs).
    return [
      `tcL = ${atTop(h, xs(0))}`,
      `tcR = ${atTop(h, h.span - xs(0))}`,
      `bcL = ${atBottom(h, xs(1))}`,
      `bcR = ${atBottom(h, h.span - xs(1))}`,
      ...(midNode ? ['bmid = onChord(bottom, 50%)'] : []),
      ...topChordLines(o, ['tcL'], ['tcR']),
      `chord BC: ${['heelL', 'bcL', ...(midNode ? ['bmid'] : []), 'bcR', 'heelR'].join(' - ')}`,
      'web W1: tcL - bcL',
      'web W2: bcL - peak',
      'web W3: peak - bcR',
      'web W4: bcR - tcR',
      ...(post ? ['web W5: peak - bmid'] : []),
    ];
  }
  // Zig-zag points per half, from the heel. Normally index i is on the top chord when i is even and
  // the last web ends at the peak (k even) or at the middle of the bottom chord (k odd). An odd k
  // without a center post (6 webs) would leave the peak held only by the top chords (a mechanism),
  // so there the zig-zag starts on the bottom chord and ends at the peak instead.
  const bottomFirst = k % 2 === 1 && !midNode;
  const endsAtPeak = k % 2 === 0 || bottomFirst;
  const isTop = (i: number): boolean => (i % 2 === 0) !== bottomFirst;
  const left: string[] = [];
  const right: string[] = [];
  const nodes: string[] = [];
  for (let i = 0; i < k; i++) {
    if (isTop(i)) {
      nodes.push(`tL${i} = ${atTop(h, xs(i))}`, `tR${i} = ${atTop(h, h.span - xs(i))}`);
      left.push(`tL${i}`);
      right.push(`tR${i}`);
    } else {
      nodes.push(`bL${i} = ${atBottom(h, xs(i))}`, `bR${i} = ${atBottom(h, h.span - xs(i))}`);
      left.push(`bL${i}`);
      right.push(`bR${i}`);
    }
  }
  const needMid = !endsAtPeak || midNode;
  if (needMid) nodes.push('bmid = onChord(bottom, 50%)');
  left.push(endsAtPeak ? 'peak' : 'bmid');
  right.push(endsAtPeak ? 'peak' : 'bmid');
  const webs: string[] = [];
  for (let i = 0; i < k; i++) webs.push(`web W${i + 1}: ${left[i]} - ${left[i + 1]}`);
  for (let i = k - 1; i >= 0; i--) webs.push(`web W${2 * k - i}: ${right[i + 1]} - ${right[i]}`);
  if (post) webs.push(`web W${n}: peak - bmid`);
  const leftTop = left.filter((x) => x.startsWith('tL'));
  const rightTop = right.filter((x) => x.startsWith('tR')).reverse();
  const bottomLeft = left.filter((x) => x.startsWith('bL'));
  const bottomRight = right.filter((x) => x.startsWith('bR')).reverse();
  return [
    ...nodes,
    ...topChordLines(o, leftTop, rightTop),
    `chord BC: ${['heelL', ...bottomLeft, ...(needMid ? ['bmid'] : []), ...bottomRight, 'heelR'].join(' - ')}`,
    ...webs,
  ];
}

/** The layout both gable templates (Fink, Scissor) share; only default web count and wording differ. */
export function gablePointLayout(defaultWebs: number, autoDescription: string): PointLayout {
  return {
    maxPoints: 4,
    count: (webs) => Math.floor(webs / 2),
    websFor: (i) => 2 * i,
    auto: gableAutoPoints,
    title: (i) => `Web point ${i}`,
    description:
      'Horizontal position from the heel, as a percentage of the half span. Points must be in order from the heel toward the middle; they alternate between the top and bottom chord (starting on the top chord, except with 6 webs).',
    autoDescription,
    of: 'the half span',
    from: 'the heel',
    defaultWebs,
  };
}
