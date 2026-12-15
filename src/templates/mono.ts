import { riseToAngle } from '@/units';
import type { EnvelopeParams } from '@/geometry';
import { atBottom, atTop, chordHeights, commonParams, defineTemplate, envelopeOf, num } from './common';
import { normalizePoints, resolvePoints, webPointParams, type PointLayout } from './webs';

/**
 * Automatic web panel points for a mono, in % of the run from the LOW heel. The last web ends at the
 * high heel, so n webs have n interior points plus that end; even spacing, except that when the
 * first point is on the top chord (odd n) the first gap is wider so the first web is not too flat.
 */
function monoAuto(k: number): number[] {
  const weights = [k % 2 === 1 ? 1.5 : 1, ...Array.from({ length: k }, () => 1)];
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  return weights.slice(0, k).map((w) => (acc += w) / total * 100);
}

/** Web panel points for a mono: one per web, in % of the run from the LOW heel. */
const layout: PointLayout = {
  maxPoints: 9,
  count: (webs) => webs,
  websFor: (i) => i,
  auto: monoAuto,
  title: (i) => `Web point ${i}`,
  description:
    'Horizontal position from the low heel, as a percentage of the run. Points must be in order from the low end toward the high end; they alternate between the top and bottom chord.',
  autoDescription: 'Standard layout: evenly spaced web panel points. Untick to position each web panel point yourself.',
  of: 'the run',
  from: 'the low heel',
  defaultWebs: 5,
};

/**
 * Mono-pitch (shed): single slope, a vertical end post at the high end.
 *
 * Web layout for `n` webs: they zig-zag up the truss from the low end and always end at the high
 * heel, where the vertical end post (high heel to peak) closes the pattern, so no chord stub is left
 * unloaded. For odd n the first panel point is on the top chord (heel, top chord and first web form
 * a triangle, like a Fink); for even n it is on the bottom chord.
 */
export const mono = defineTemplate({
  id: 'mono',
  name: 'Mono',
  description:
    'A single-slope (shed) truss for lean-tos and additions: angled zig-zag webs and a vertical post at the high end.',
  properties: {
    ...commonParams({ omit: ['separateOverhangs', 'overhangRight'], span: { default: 192, minimum: 48, maximum: 480 }, pitch: { default: riseToAngle(4), minimum: riseToAngle(1), maximum: riseToAngle(12) } }),
    highEnd: {
      type: 'string',
      title: 'High end',
      enum: ['right', 'left'],
      enumLabels: ['Right', 'Left'],
      default: 'right',
    },
    webs: {
      type: 'integer',
      title: 'Webs',
      description:
        'Number of angled web members between the chords (not counting the vertical end post at the high end). Each web panel point can be positioned below.',
      unit: 'count',
      default: 5,
      minimum: 2,
      maximum: 9,
      step: 1,
    },
    ...webPointParams(layout),
  },
  normalize: normalizePoints(layout),
  define: (p) => {
    const highRight = p.highEnd === 'right';
    const n = num(p, 'webs');
    const f = resolvePoints(layout, p, n);
    const overhang = num(p, 'overhang');
    const span = num(p, 'span');
    const envelope: EnvelopeParams = {
      span,
      leftPitch: num(p, 'pitch'),
      leftOverhang: highRight ? overhang : 0,
      rightOverhang: highRight ? 0 : overhang,
      heelHeight: num(p, 'heelHeight'),
      mono: highRight ? 'highRight' : 'highLeft',
    };
    const env = envelopeOf(envelope, p);
    const ascending = (poly: readonly { x: number; y: number }[] = []) => [...poly].sort((a, b) => a.x - b.x);
    const topPoly = ascending(env.chords.topLeft ?? env.chords.topRight);
    const heights = chordHeights({ ...env, chords: { topLeft: topPoly, bottom: ascending(env.chords.bottom) }, peakX: Infinity });
    const tail = highRight ? 'tailL' : 'tailR';
    const tailChord = highRight ? 'tailLeft' : 'tailRight';
    const low = highRight ? 'heelL' : 'heelR';
    const high = highRight ? 'heelR' : 'heelL';
    // Panel points 1..n alternate between the chords, the first on the top chord when n is odd, so
    // that point n + 1 (the high heel) is on the bottom chord. Positions: % of the run from the low end.
    const firstTop = n % 2 === 1;
    const isTop = (i: number): boolean => (i % 2 === 1) === firstTop;
    // Panel points sit at f % of the span from the outside face of the low wall, on the chord working lines.
    const xAt = (i: number): number => (highRight ? (f[i - 1]! / 100) * span : span - (f[i - 1]! / 100) * span);
    const nodes: string[] = [];
    const lowToHighBottom: string[] = [];
    const lowToHighTop: string[] = [];
    const id = (i: number): string => (i === n + 1 ? high : isTop(i) ? `t${i}` : `b${i}`);
    for (let i = 1; i <= n; i++) {
      if (isTop(i)) {
        // the top chord starts at the low heel
        nodes.push(`t${i} = ${atTop(heights, xAt(i))}`);
        lowToHighTop.push(`t${i}`);
      } else {
        // the bottom chord runs left to right, so measure from the left end
        nodes.push(`b${i} = ${atBottom(heights, xAt(i))}`);
        lowToHighBottom.push(`b${i}`);
      }
    }
    const webs: string[] = [];
    for (let i = 1; i <= n; i++) webs.push(`web W${i}: ${id(i)} - ${id(i + 1)}`);
    webs.push(`web EP: ${high} - peak`);
    const bottomLeftToRight = highRight ? lowToHighBottom : [...lowToHighBottom].reverse();
    return {
      envelope,
      dsl: [
        'heelL = support(left)',
        'heelR = support(right)',
        'peak = apex',
        ...(overhang > 0 ? [`${tail} = onChord(${tailChord}, 100%)`] : []),
        ...nodes,
        `chord TC: ${[...(overhang > 0 ? [tail] : []), low, ...lowToHighTop, 'peak'].join(' - ')}`,
        `chord BC: ${['heelL', ...bottomLeftToRight, 'heelR'].join(' - ')}`,
        ...webs,
      ],
    };
  },
});
