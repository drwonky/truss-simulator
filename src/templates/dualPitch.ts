import { riseToAngle } from '@/units';
import { commonParams, defineTemplate, num, pct, topChordLines } from './common';

/** Dual-pitch (pitch break): a steeper or flatter lower slope that changes pitch part way up. */
export const dualPitch = defineTemplate({
  id: 'dual-pitch',
  name: 'Dual-pitch',
  description: 'Two pitches on each side with a break part way up (gambrel-like). Webs drop from the break points to the bottom chord.',
  properties: {
    ...commonParams({ omit: ['pitch'] }),
    lowerPitch: {
      type: 'number',
      title: 'Lower pitch',
      description: 'Pitch from the bearing to the break',
      unit: 'pitch',
      default: riseToAngle(12),
      minimum: riseToAngle(2),
      maximum: riseToAngle(24),
      step: 0.005,
    },
    upperPitch: {
      type: 'number',
      title: 'Upper pitch',
      description: 'Pitch from the break to the peak',
      unit: 'pitch',
      default: riseToAngle(6),
      minimum: riseToAngle(1),
      maximum: riseToAngle(24),
      step: 0.005,
    },
    breakPosition: {
      type: 'number',
      title: 'Break position',
      description: 'Where the pitch changes, as a percentage of the horizontal run from bearing to peak',
      unit: 'percent',
      default: 40,
      minimum: 15,
      maximum: 85,
      step: 1,
    },
  },
  define: (p) => {
    const o = { overhang: num(p, 'overhang') };
    const span = num(p, 'span');
    const lower = num(p, 'lowerPitch');
    const upper = num(p, 'upperPitch');
    const bp = num(p, 'breakPosition');
    // Panel points sit directly under the breaks: bp% of the half-span from each bearing.
    return {
      envelope: {
        span,
        leftPitch: lower,
        rightPitch: lower,
        leftBreaks: [{ at: { fraction: bp / 100 }, pitch: upper }],
        rightBreaks: [{ at: { fraction: bp / 100 }, pitch: upper }],
        leftOverhang: o.overhang,
        rightOverhang: o.overhang,
        heelHeight: num(p, 'heelHeight'),
      },
      dsl: [
        'heelL = support(left)',
        'heelR = support(right)',
        'peak = apex',
        ...(o.overhang > 0 ? ['tailL = onChord(tailLeft, 100%)', 'tailR = onChord(tailRight, 100%)'] : []),
        `bcL = onChord(bottom, ${pct(bp / 2)})`,
        `bcR = onChord(bottom, ${pct(100 - bp / 2)})`,
        'brL = intersect(ray(bcL, 90°), chord(topLeft))',
        'brR = intersect(ray(bcR, 90°), chord(topRight))',
        ...topChordLines(o, ['brL'], ['brR']),
        'chord BC: heelL - bcL - bcR - heelR',
        'web V1: brL - bcL',
        'web D1: bcL - peak',
        'web D2: peak - bcR',
        'web V2: bcR - brR',
      ],
    };
  },
});
