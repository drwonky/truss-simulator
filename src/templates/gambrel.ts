import { formatLength, formatPitch, riseToAngle } from '@/units';
import type { EnvelopeParams } from '@/geometry';
import { baseNodes, commonParams, chordHeights, defineTemplate, envelopeOf, num, overhangs } from './common';
import { breakPointParams, breakWebLines, normalizeBreakPoints, resolveBreakPoints } from './breakWebs';
import { TemplateParamError } from './types';

const MAX_POINTS = 2;
/** Angled zig-zag webs per half: the two knee posts are not counted; an odd count adds a center post. */
const zigzags = (webs: number): number => Math.floor((webs - 2) / 2);
/** The lower pitch must beat the upper one by at least this much rise per 12 of run. */
const MIN_RISE_DIFFERENCE = 1;

/**
 * Gambrel truss: a steep lower slope and a flat upper slope on each side (the barn roof), with a
 * vertical knee post under each break that frames the loft.
 *
 * Web layout: the two knee posts (break straight down to the bottom chord) plus, per half,
 * m = floor((webs - 2) / 2) angled webs zig-zagging toward the peak. The zig-zag starts at the foot
 * of the knee post on the bottom chord when m is odd and at the break on the top chord when m is
 * even, so it always ends at the peak. m = 1: the classic diagonal from the post foot to the peak;
 * m = 2: a W between the break and the peak. An odd web count adds a vertical center post.
 */
export const gambrel = defineTemplate({
  id: 'gambrel',
  name: 'Gambrel',
  description:
    'Barn-style gambrel: a steep lower slope and a flat upper slope, with a vertical knee post under each break framing the loft. Angled webs run from the knee posts to the peak; choose the web count (the knee posts count as two). An odd number adds a center post.',
  properties: {
    ...commonParams({ omit: ['pitch'], overhangRight: { default: 0, maximum: 36 } }),
    // The overhang follows the steep lower slope, so it drops far below the bearing: none by default.
    overhang: {
      type: 'number',
      title: 'Overhang',
      description: 'Horizontal overhang beyond each bearing, along the steep lower slope, so the tips drop well below the bearing',
      unit: 'length',
      default: 0,
      minimum: 0,
      maximum: 36,
      step: 1,
    },
    lowerPitch: {
      type: 'number',
      title: 'Lower pitch',
      description: 'Steep pitch from the bearing to the break (about 60 degrees, 21/12, is classic)',
      unit: 'pitch',
      default: riseToAngle(21),
      minimum: riseToAngle(12),
      maximum: riseToAngle(30),
      step: 0.005,
    },
    upperPitch: {
      type: 'number',
      title: 'Upper pitch',
      description: 'Flat pitch from the break to the peak (about 30 degrees, 7/12, is classic)',
      unit: 'pitch',
      default: riseToAngle(7),
      minimum: riseToAngle(3),
      maximum: riseToAngle(12),
      step: 0.005,
    },
    breakPosition: {
      type: 'number',
      title: 'Break position',
      description:
        'Where the pitch changes (and the knee posts stand), as a percentage of the horizontal run from bearing to peak',
      unit: 'percent',
      default: 35,
      minimum: 20,
      maximum: 60,
      step: 1,
    },
    webs: {
      type: 'integer',
      title: 'Webs',
      description:
        'Number of web members including the two vertical knee posts. The rest are angled and zig-zag from the knee posts to the peak; odd numbers add a vertical post in the middle, from the peak to the bottom chord.',
      unit: 'count',
      default: 6,
      minimum: 4,
      maximum: 9,
      step: 1,
    },
    ...breakPointParams({
      maxPoints: MAX_POINTS,
      websFor: (i) => 2 * i + 4,
      autoDescription:
        'Standard layout: panel points evenly spaced from the knee posts to the peak. Untick to position each web panel point yourself.',
    }),
  },
  normalize: normalizeBreakPoints({ maxPoints: MAX_POINTS, zigzags, fixedIdx: () => 0, defaultWebs: 6 }),
  validate: (p) => {
    const lower = Math.tan(num(p, 'lowerPitch')) * 12;
    const upper = Math.tan(num(p, 'upperPitch')) * 12;
    if (lower < upper + MIN_RISE_DIFFERENCE) {
      throw new TemplateParamError(
        `Gambrel: the lower pitch (${formatPitch(num(p, 'lowerPitch'))}) must be steeper than the upper pitch (${formatPitch(num(p, 'upperPitch'))}) by at least ${MIN_RISE_DIFFERENCE} in 12; for a flatter lower slope (low-slope Florida roof) use the Dual-pitch truss`,
        'lowerPitch',
      );
    }
  },
  define: (p) => {
    const o = overhangs(p);
    const span = num(p, 'span');
    const lower = num(p, 'lowerPitch');
    const upper = num(p, 'upperPitch');
    const bp = num(p, 'breakPosition');
    const heelHeight = num(p, 'heelHeight');
    const n = num(p, 'webs');
    const m = zigzags(n);
    const f = resolveBreakPoints(p, bp, m, 0);
    const envelope: EnvelopeParams = {
      span,
      leftPitch: lower,
      rightPitch: lower,
      leftBreaks: [{ at: { fraction: bp / 100 }, pitch: upper }],
      rightBreaks: [{ at: { fraction: bp / 100 }, pitch: upper }],
      leftOverhang: o.overhang,
      rightOverhang: o.overhangRight,
      heelHeight,
    };
    return {
      title: `Gambrel ${formatLength(span)} ${formatPitch(lower)} / ${formatPitch(upper)}`,
      envelope,
      dsl: [
        ...baseNodes(o),
        ...breakWebLines({
          span,
          overhang: o.overhang,
          overhangRight: o.overhangRight,
          heights: chordHeights(envelopeOf(envelope, p)),
          breakPct: bp,
          m,
          startTop: m % 2 === 0,
          fixedIdx: 0,
          kneePost: true,
          centerPost: n % 2 === 1,
          f,
        }),
      ],
    };
  },
});
