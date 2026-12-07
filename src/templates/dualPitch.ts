import { formatLength, formatPitch, riseToAngle } from '@/units';
import type { EnvelopeParams } from '@/geometry';
import { baseNodes, commonParams, chordHeights, defineTemplate, envelopeOf, num, overhangs } from './common';
import {
  breakPointParams,
  breakWebLines,
  normalizeBreakPoints,
  resolveBreakPoints,
} from './breakWebs';
import { TemplateParamError } from './types';

const MAX_POINTS = 3;
/** Web zig-zags per half: floor(webs / 2); an odd count adds a vertical center post. */
const zigzags = (webs: number): number => Math.floor(webs / 2);
/**
 * Which zig-zag node sits at the break. Normally the first (on the top chord). With an odd number
 * of zig-zags and no center post the zig-zag would end below the peak and leave it unbraced, so it
 * starts on the bottom chord just before the break instead (webs = 6: "/ \\ /" up to the peak).
 */
const fixedIdx = (webs: number): 0 | 1 => (zigzags(webs) % 2 === 1 && webs % 2 === 0 ? 1 : 0);
/** The upper pitch must beat the lower one by at least this much rise per 12 of run. */
const MIN_RISE_DIFFERENCE = 0.25;
/** Least depth (inches) between the chords at the break: the flat lower slope can make the heel end very shallow. */
const MIN_BREAK_DEPTH = 2;

/**
 * Dual-pitch truss for a low-slope "Florida" (cracker / hut style) roof: a flatter lower slope over
 * the eave or porch, flaring out to a steeper upper slope above the break (a bell-cast profile).
 *
 * Web layout: each half has m = floor(webs / 2) angled webs zig-zagging from the break on the top
 * chord toward the middle (top, bottom, top, ...), like a Fink. The break is always a web panel
 * point. With m even the zig-zag ends at the peak; with m odd it ends at the middle of the bottom
 * chord. An odd web count adds a vertical center post (peak to bottom chord).
 */
export const dualPitch = defineTemplate({
  id: 'dual-pitch',
  name: 'Dual-pitch',
  description:
    'Low-slope Florida (cracker / hut style) roof: a flatter lower slope over the eave that flares into a steeper upper slope (bell-cast), with a break at about a third of the run. Fink-style angled webs start at the break; choose the web count. An odd number adds a center post.',
  properties: {
    ...commonParams({ omit: ['pitch'] }),
    lowerPitch: {
      type: 'number',
      title: 'Lower pitch',
      description: 'Flatter pitch from the bearing to the break (eave / porch slope)',
      unit: 'pitch',
      default: riseToAngle(3),
      minimum: riseToAngle(1),
      maximum: riseToAngle(8),
      step: 0.005,
    },
    upperPitch: {
      type: 'number',
      title: 'Upper pitch',
      description: 'Steeper pitch from the break to the peak',
      unit: 'pitch',
      default: riseToAngle(6),
      minimum: riseToAngle(2),
      maximum: riseToAngle(12),
      step: 0.005,
    },
    breakPosition: {
      type: 'number',
      title: 'Break position',
      description: 'Where the pitch changes, as a percentage of the horizontal run from bearing to peak',
      unit: 'percent',
      default: 35,
      minimum: 15,
      maximum: 70,
      step: 1,
    },
    webs: {
      type: 'integer',
      title: 'Webs',
      description:
        'Number of web members. They zig-zag at an angle from the break toward the middle; odd numbers add a vertical post in the middle, from the peak to the bottom chord.',
      unit: 'count',
      default: 4,
      minimum: 3,
      maximum: 9,
      step: 1,
    },
    ...breakPointParams({
      maxPoints: MAX_POINTS,
      websFor: (i) => 2 * i + 2,
      autoDescription:
        'Standard layout: panel points evenly spaced from the break to the peak. Untick to position each web panel point yourself.',
    }),
  },
  normalize: normalizeBreakPoints({ maxPoints: MAX_POINTS, zigzags, fixedIdx, defaultWebs: 4 }),
  validate: (p) => {
    const lower = Math.tan(num(p, 'lowerPitch')) * 12;
    const upper = Math.tan(num(p, 'upperPitch')) * 12;
    if (upper < lower + MIN_RISE_DIFFERENCE) {
      throw new TemplateParamError(
        `Dual-pitch: the lower pitch (${formatPitch(num(p, 'lowerPitch'))}) must be flatter than the upper pitch (${formatPitch(num(p, 'upperPitch'))}) by at least ${MIN_RISE_DIFFERENCE} in 12; for a steep lower slope and a flat upper slope use the Gambrel truss`,
        'lowerPitch',
      );
    }
    const depth = Math.tan(num(p, 'lowerPitch')) * (num(p, 'breakPosition') / 100) * (num(p, 'span') / 2);
    if (depth < MIN_BREAK_DEPTH) {
      throw new TemplateParamError(
        `Dual-pitch: the top chord is only ${formatLength(depth)} above the bottom chord at the break (at least ${formatLength(MIN_BREAK_DEPTH)} is needed); raise the lower pitch or move the break toward the middle`,
        'breakPosition',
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
    const f = resolveBreakPoints(p, bp, m, fixedIdx(n));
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
      title: `Dual-pitch ${formatLength(span)} ${formatPitch(lower)} / ${formatPitch(upper)}`,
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
          startTop: fixedIdx(n) === 0,
          fixedIdx: fixedIdx(n),
          kneePost: false,
          centerPost: n % 2 === 1,
          f,
        }),
      ],
    };
  },
});
