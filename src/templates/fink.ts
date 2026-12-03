import { TemplateParamError, type ParamSpec, type TemplateParams } from './types';
import { baseEnvelope, baseNodes, commonParams, defineTemplate, num, pct, topChordLines } from './common';

const MAX_POINTS = 4;
/** Closest two web panel points may be, and how near the heel / the middle, in % of the half span. */
const MIN_GAP = 5;

function pointKey(i: number): string {
  return `point${i}`;
}

/** Position parameters for the web panel points: 1 = nearest the heel, alternating top / bottom chord. */
function webPointParams(): Record<string, ParamSpec> {
  const out: Record<string, ParamSpec> = {
    autoPoints: {
      type: 'boolean',
      title: 'Automatic web positions',
      description:
        'Standard layout: the classic W for 4 or 5 webs, evenly spaced panel points otherwise. Untick to position each web panel point yourself.',
      default: true,
    },
  };
  for (let i = 1; i <= MAX_POINTS; i++) {
    out[pointKey(i)] = {
      type: 'number',
      title: `Web point ${i} (${i % 2 === 1 ? 'top' : 'bottom'} chord)`,
      description:
        'Horizontal position from the heel, as a percentage of the half span. Points must be in order from the heel toward the middle.',
      unit: 'percent',
      default: 0,
      minimum: 0,
      maximum: 95,
      step: 1,
      visibleWhen: { param: 'webs', min: 2 * i },
      enabledWhen: { param: 'autoPoints', equals: false },
    };
  }
  return out;
}

/** Automatic positions for `k` panel points per half: the classic W for 4 webs, else even spacing. */
export function autoPoints(k: number): number[] {
  if (k === 2) return [50, 200 / 3];
  return Array.from({ length: k }, (_, i) => ((i + 1) / (k + 1)) * 100);
}

/**
 * Show the positions the build uses: the standard layout while automatic or when the web count
 * changes; otherwise any unset (0) point becomes its standard value. Points beyond the count are 0.
 */
function normalizePoints(next: TemplateParams, prev?: Partial<TemplateParams>): TemplateParams {
  const k = Math.floor(Number(next.webs ?? 4) / 2);
  const auto = autoPoints(k);
  const reset = next.autoPoints !== false || (prev !== undefined && prev.webs !== next.webs);
  for (let i = 1; i <= MAX_POINTS; i++) {
    const key = pointKey(i);
    if (i > k) next[key] = 0;
    else if (reset || !(Number(next[key]) > 0)) next[key] = auto[i - 1]!;
  }
  return next;
}

/** Panel point positions (% of half span from the heel): the user's value, or the automatic one. */
function resolvePoints(p: TemplateParams, k: number): number[] {
  const auto = autoPoints(k);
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
          ? `Web point 1 must be at least ${MIN_GAP}% from the heel`
          : `Web point ${i + 1} must be at least ${MIN_GAP}% beyond web point ${i}`,
        pointKey(i + 1),
      );
    }
  }
  if (f[f.length - 1]! > 100 - MIN_GAP + 1e-9) {
    throw new TemplateParamError(
      `Web point ${f.length} must be at most ${100 - MIN_GAP}% of the half span`,
      pointKey(f.length),
    );
  }
  return f;
}

/** Fink ("W") truss: the common residential truss. Four webs forming a W by default; the web count
 * can be raised for longer spans (double Fink and friends).
 *
 * Web layout for `n` webs: each half has k = floor(n / 2) webs zig-zagging from a top chord panel
 * point toward the middle (top, bottom, top, ...). With k even the zig-zag ends at the peak (the
 * halves meet there, like the W); with k odd it ends at the middle of the bottom chord. An odd
 * count adds a vertical post in the very middle, from the peak to the bottom chord.
 * 4 webs = Fink, 5 = Fink with a center post, 6 = double W, 7 = double W with a post, 8 = double Fink.
 */
export const fink = defineTemplate({
  id: 'fink',
  name: 'Fink',
  description:
    'The common residential "W" truss: four webs by default (bottom chord panel points at the third points, top chord panel points at mid-slope). Choose more webs for longer spans; an odd number adds a center post.',
  properties: {
    ...commonParams(),
    webs: {
      type: 'integer',
      title: 'Webs',
      description:
        'Number of web members. Odd numbers add a vertical post in the middle, from the peak to the bottom chord. Each web panel point on the chords can be positioned below.',
      unit: 'count',
      default: 4,
      minimum: 3,
      maximum: 9,
      step: 1,
    },
    ...webPointParams(),
  },
  normalize: normalizePoints,
  define: (p) => {
    const o = { overhang: num(p, 'overhang') };
    const n = num(p, 'webs');
    const envelope = baseEnvelope({
      span: num(p, 'span'),
      pitch: num(p, 'pitch'),
      overhang: o.overhang,
      heelHeight: num(p, 'heelHeight'),
    });
    const post = n % 2 === 1;
    const k = Math.floor(n / 2);
    const f = resolvePoints(p, k);
    if (k === 2) {
      // The classic W (plus a center post for 5 webs).
      return {
        envelope,
        dsl: [
          ...baseNodes(o),
          `tcL = onChord(topLeft, ${pct(f[0]!)})`,
          `tcR = onChord(topRight, ${pct(f[0]!)})`,
          `bcL = onChord(bottom, ${pct(f[1]! / 2)})`,
          `bcR = onChord(bottom, ${pct(100 - f[1]! / 2)})`,
          ...(post ? ['bmid = onChord(bottom, 50%)'] : []),
          ...topChordLines(o, ['tcL'], ['tcR']),
          `chord BC: ${['heelL', 'bcL', ...(post ? ['bmid'] : []), 'bcR', 'heelR'].join(' - ')}`,
          'web W1: tcL - bcL',
          'web W2: bcL - peak',
          'web W3: peak - bcR',
          'web W4: bcR - tcR',
          ...(post ? ['web W5: peak - bmid'] : []),
        ],
      };
    }
    // Zig-zag points per half, from the heel: index i is on the top chord when i is even. The last
    // web ends at the peak or at the middle of the bottom chord.
    const endsAtPeak = k % 2 === 0;
    const left: string[] = [];
    const right: string[] = [];
    const nodes: string[] = [];
    for (let i = 0; i < k; i++) {
      const fi = f[i]!; // percent of the half span, from the heel
      if (i % 2 === 0) {
        nodes.push(`tL${i} = onChord(topLeft, ${pct(fi)})`, `tR${i} = onChord(topRight, ${pct(fi)})`);
        left.push(`tL${i}`);
        right.push(`tR${i}`);
      } else {
        nodes.push(`bL${i} = onChord(bottom, ${pct(fi / 2)})`, `bR${i} = onChord(bottom, ${pct(100 - fi / 2)})`);
        left.push(`bL${i}`);
        right.push(`bR${i}`);
      }
    }
    const needMid = !endsAtPeak || post;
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
    return {
      envelope,
      dsl: [
        ...baseNodes(o),
        ...nodes,
        ...topChordLines(o, leftTop, rightTop),
        `chord BC: ${['heelL', ...bottomLeft, ...(needMid ? ['bmid'] : []), ...bottomRight, 'heelR'].join(' - ')}`,
        ...webs,
      ],
    };
  },
});
