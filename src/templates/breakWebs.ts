import { TemplateParamError, type ParamSpec, type TemplateParams } from './types';
import { L, num, pct, topChordLines } from './common';

/**
 * Web layout shared by the two pitch-break trusses (Dual-pitch and Gambrel): a symmetric roof
 * with one break per side, where angled zig-zag webs run between the top chord and the flat bottom
 * chord. The break is always a panel point (the chord bends there, so a web must meet it).
 *
 * Each half has `m` zig-zag webs. Node 0 is fixed by the break position; nodes 1..m-1 are free panel
 * points (positions in % of the half span from the heel, from the break toward the middle); node
 * m is the peak, or the middle of the bottom chord when the zig-zag ends there. Nodes alternate
 * between the top and the bottom chord.
 */

/** Closest two web panel points may be, and how near the middle, in % of the half span. */
export const MIN_GAP = 5;

export const pointKey = (i: number): string => `point${i}`;

export interface BreakWebLayout {
  /** Fixed parameters of the roof shape. */
  span: number;
  heelHeight: number;
  overhang: number;
  /** Tangent of the pitch of the first (lower) and second (upper) top chord segment. */
  lowerSlope: number;
  upperSlope: number;
  /** Break position, % of the half span from the heel. */
  breakPct: number;
  /** Number of zig-zag webs per half. */
  m: number;
  /** Zig-zag node 0 is on the top chord rather than on the bottom chord. */
  startTop: boolean;
  /** Which zig-zag node (0 or 1) is fixed at the break position (above it, or under it for node 0). */
  fixedIdx: 0 | 1;
  /** Vertical knee post from the break straight down to the bottom chord (gambrel). */
  kneePost: boolean;
  /** Vertical center post from the peak to the bottom chord. */
  centerPost: boolean;
  /** Positions of the free nodes (all but the fixed one), % of the half span, from the heel. */
  f: number[];
}

/** Positions (% of the half span) of zig-zag nodes 0..m-1: the free ones evenly spaced around the fixed one. */
export function breakPositions(breakPct: number, m: number, fixedIdx: number, free?: number[]): number[] {
  const out: number[] = [];
  let k = 0;
  for (let i = 0; i < m; i++) {
    if (i === fixedIdx) out.push(breakPct);
    else if (free) out.push(free[k++]!);
    else if (i < fixedIdx) out.push(breakPct / 2);
    else out.push(breakPct + ((100 - breakPct) * (i - fixedIdx)) / (m - fixedIdx));
  }
  return out;
}

/** Automatic positions of the free nodes (all zig-zag nodes but the fixed one), from the heel. */
export function autoBreakPoints(breakPct: number, m: number, fixedIdx: number): number[] {
  return breakPositions(breakPct, m, fixedIdx).filter((_, i) => i !== fixedIdx);
}

/** Position parameters for the free web panel points, plus the automatic-positions checkbox. */
export function breakPointParams(opts: { maxPoints: number; websFor(i: number): number; autoDescription: string }): Record<string, ParamSpec> {
  const out: Record<string, ParamSpec> = {
    autoPoints: { type: 'boolean', title: 'Automatic web positions', description: opts.autoDescription, default: true },
  };
  for (let i = 1; i <= opts.maxPoints; i++) {
    out[pointKey(i)] = {
      type: 'number',
      title: `Web point ${i}`,
      description:
        'Horizontal position from the heel, as a percentage of the half span. Points run from the heel toward the middle (skipping the break, which has its own setting) and alternate between the top and the bottom chord; keep them in order, at least 5% apart.',
      unit: 'percent',
      default: 0,
      minimum: 0,
      maximum: 95,
      step: 1,
      visibleWhen: { param: 'webs', min: opts.websFor(i) },
      enabledWhen: { param: 'autoPoints', equals: false },
    };
  }
  return out;
}

interface Shape {
  maxPoints: number;
  /** Zig-zag webs per half for a web count. */
  zigzags(webs: number): number;
  /** Which zig-zag node sits at the break, for a web count. */
  fixedIdx(webs: number): 0 | 1;
  defaultWebs: number;
}

/**
 * Show the positions the build uses: the standard layout while automatic or when the web count or
 * the break position changes; otherwise any unset (0) point becomes its standard value.
 */
export function normalizeBreakPoints(shape: Shape) {
  return (next: TemplateParams, prev?: Partial<TemplateParams>): TemplateParams => {
    const webs = Number(next.webs ?? shape.defaultWebs);
    const m = shape.zigzags(webs);
    const auto = autoBreakPoints(Number(next.breakPosition), m, shape.fixedIdx(webs));
    const reset =
      next.autoPoints !== false || (prev !== undefined && (prev.webs !== next.webs || prev.breakPosition !== next.breakPosition));
    for (let i = 1; i <= shape.maxPoints; i++) {
      const key = pointKey(i);
      if (i > m - 1) next[key] = 0;
      else if (reset || !(Number(next[key]) > 0)) next[key] = auto[i - 1]!;
    }
    return next;
  };
}

/** The free panel point positions: the user's value (0 = automatic), validated for order and spacing. */
export function resolveBreakPoints(p: TemplateParams, breakPct: number, m: number, fixedIdx: number): number[] {
  const auto = autoBreakPoints(breakPct, m, fixedIdx);
  if (p.autoPoints !== false) return auto;
  const free = auto.map((a, i) => {
    const v = num(p, pointKey(i + 1));
    return v > 0 ? v : a;
  });
  const all = breakPositions(breakPct, m, fixedIdx, free);
  const label = (i: number): string => (i === fixedIdx ? 'the break' : `web point ${i - (i > fixedIdx ? 1 : 0) + 1}`);
  const key = (i: number): string | undefined => (i === fixedIdx ? undefined : pointKey(i - (i > fixedIdx ? 1 : 0) + 1));
  for (let i = 0; i < all.length; i++) {
    const prev = i === 0 ? 0 : all[i - 1]!;
    if (all[i]! < prev + MIN_GAP - 1e-9) {
      const blame = i === fixedIdx ? i - 1 : i; // the break cannot be edited here: blame its neighbour
      const text =
        i === 0
          ? `${cap(label(i))} must be at least ${MIN_GAP}% from the heel`
          : i === fixedIdx
            ? `${cap(label(i - 1))} must be at least ${MIN_GAP}% before the break (${Math.round(breakPct * 10) / 10}% of the half span)`
            : `${cap(label(i))} must be at least ${MIN_GAP}% beyond ${label(i - 1)}`;
      throw new TemplateParamError(text, key(blame) ?? key(i));
    }
  }
  const last = all.length - 1;
  if (last >= 0 && all[last]! > 100 - MIN_GAP + 1e-9) {
    throw new TemplateParamError(`${cap(label(last))} must be at most ${100 - MIN_GAP}% of the half span`, key(last));
  }
  return free;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Node-language lines (after baseNodes) for the top chords, bottom chord and webs. The break is
 * the envelope's own breakL1 / breakR1 key point.
 */
export function breakWebLines(w: BreakWebLayout): string[] {
  const half = w.span / 2;
  const d = (w.breakPct / 100) * half;
  const topY = (x: number): number => w.heelHeight + w.lowerSlope * Math.min(x, d) + w.upperSlope * Math.max(0, x - d);
  const { m } = w;
  const isTop = (i: number): boolean => (w.startTop ? i % 2 === 0 : i % 2 === 1);
  const pos = breakPositions(w.breakPct, m, w.fixedIdx, w.f);
  const endsAtPeak = isTop(m);
  const needMid = !endsAtPeak || w.centerPost;

  const nodes: string[] = [];
  const leftTop = ['breakL1'];
  const rightTop = ['breakR1']; // heel toward the peak
  const leftBottom: string[] = [];
  const rightBottom: string[] = []; // heel toward the middle
  const leftSeq: string[] = []; // zig-zag node names by index
  const rightSeq: string[] = [];
  // The bottom chord node under the break: the foot of the knee post, or the start of the zig-zag.
  const underBreak = !w.startTop || w.kneePost;
  if (underBreak && w.startTop) {
    nodes.push(`bcL = onChord(bottom, ${pct(w.breakPct / 2)})`, `bcR = onChord(bottom, ${pct(100 - w.breakPct / 2)})`);
    leftBottom.push('bcL');
    rightBottom.push('bcR');
  }
  for (let i = 0; i < m; i++) {
    const atBreak = i === w.fixedIdx;
    if (isTop(i)) {
      if (atBreak) {
        leftSeq.push('breakL1');
        rightSeq.push('breakR1');
      } else {
        const xl = (pos[i]! / 100) * half;
        const y = L(topY(xl));
        nodes.push(`tL${i} = at(x=${L(xl)}, y=${y})`, `tR${i} = at(x=${L(w.span - xl)}, y=${y})`);
        leftSeq.push(`tL${i}`);
        rightSeq.push(`tR${i}`);
        leftTop.push(`tL${i}`);
        rightTop.push(`tR${i}`);
      }
    } else if (atBreak) {
      // bcL / bcR, under the break (and the knee post's foot)
      nodes.push(`bcL = onChord(bottom, ${pct(pos[i]! / 2)})`, `bcR = onChord(bottom, ${pct(100 - pos[i]! / 2)})`);
      leftBottom.push('bcL');
      rightBottom.push('bcR');
      leftSeq.push('bcL');
      rightSeq.push('bcR');
    } else {
      nodes.push(`bL${i} = onChord(bottom, ${pct(pos[i]! / 2)})`, `bR${i} = onChord(bottom, ${pct(100 - pos[i]! / 2)})`);
      leftBottom.push(`bL${i}`);
      rightBottom.push(`bR${i}`);
      leftSeq.push(`bL${i}`);
      rightSeq.push(`bR${i}`);
    }
  }
  leftSeq.push(endsAtPeak ? 'peak' : 'bmid');
  rightSeq.push(endsAtPeak ? 'peak' : 'bmid');
  if (needMid) nodes.push('bmid = onChord(bottom, 50%)');

  const webs: string[] = [];
  for (let i = 0; i < m; i++) webs.push(`web W${i + 1}: ${leftSeq[i]} - ${leftSeq[i + 1]}`);
  for (let i = m - 1; i >= 0; i--) webs.push(`web W${2 * m - i}: ${rightSeq[i + 1]} - ${rightSeq[i]}`);
  if (w.centerPost) webs.push(`web W${2 * m + 1}: peak - bmid`);
  if (w.kneePost) webs.push('web KL: breakL1 - bcL', 'web KR: breakR1 - bcR');

  return [
    ...nodes,
    ...topChordLines({ overhang: w.overhang }, leftTop, [...rightTop].reverse()),
    `chord BC: ${['heelL', ...leftBottom, ...(needMid ? ['bmid'] : []), ...[...rightBottom].reverse(), 'heelR'].join(' - ')}`,
    ...webs,
  ];
}
