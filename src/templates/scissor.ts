import { commonParams, defineTemplate, num, pct, topChordLines, baseEnvelope, baseNodes } from './common';
import { riseToAngle } from '@/units';

/** Scissor: a sloped bottom chord (vaulted ceiling) meeting at a central apex. */
export const scissor = defineTemplate({
  id: 'scissor',
  name: 'Scissor',
  description: 'Bottom chords slope up to the middle for a vaulted ceiling. Fink-style webs plus a center post.',
  properties: {
    ...commonParams({ pitch: { default: riseToAngle(7), minimum: riseToAngle(3) } }),
    bottomPitch: {
      type: 'number',
      title: 'Bottom chord pitch',
      description: 'Pitch of the bottom chords (must be flatter than the top chords)',
      unit: 'pitch',
      default: riseToAngle(3),
      minimum: riseToAngle(0.5),
      maximum: riseToAngle(10),
      step: 0.005,
    },
    panelPoint: {
      type: 'number',
      title: 'Panel point',
      description: 'Position of the web panel points along each half of the top and bottom chords, as a percentage',
      unit: 'percent',
      default: 50,
      minimum: 30,
      maximum: 70,
      step: 1,
    },
  },
  define: (p) => {
    const o = { overhang: num(p, 'overhang') };
    const pp = num(p, 'panelPoint');
    return {
      envelope: {
        ...baseEnvelope({
          span: num(p, 'span'),
          pitch: num(p, 'pitch'),
          overhang: o.overhang,
          heelHeight: num(p, 'heelHeight'),
        }),
        bottomPitch: num(p, 'bottomPitch'),
      },
      dsl: [
        ...baseNodes(o),
        'bcMid = onChord(bottom, 50%)',
        `tcL = onChord(topLeft, ${pct(pp)})`,
        `tcR = onChord(topRight, ${pct(pp)})`,
        `bcL = onChord(bottom, ${pct(pp / 2)})`,
        `bcR = onChord(bottom, ${pct(100 - pp / 2)})`,
        ...topChordLines(o, ['tcL'], ['tcR']),
        'chord BC: heelL - bcL - bcMid - bcR - heelR',
        'web W1: tcL - bcL',
        'web W2: bcL - peak',
        'web CP: peak - bcMid',
        'web W3: peak - bcR',
        'web W4: bcR - tcR',
      ],
    };
  },
});
