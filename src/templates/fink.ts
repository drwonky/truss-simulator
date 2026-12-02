import { baseEnvelope, baseNodes, commonParams, defineTemplate, num, pct, topChordLines } from './common';

/** Fink ("W") truss: the common residential truss. Four webs forming a W. */
export const fink = defineTemplate({
  id: 'fink',
  name: 'Fink',
  description: 'The common residential "W" truss: panel points a third of the way along each chord, with four webs.',
  properties: {
    ...commonParams(),
    panelPoint: {
      type: 'number',
      title: 'Panel point',
      description: 'Position of the web panel points along each top chord and from each end of the bottom chord, as a percentage',
      unit: 'percent',
      default: 100 / 3,
      minimum: 20,
      maximum: 48,
      step: 1,
    },
  },
  define: (p) => {
    const o = { overhang: num(p, 'overhang') };
    const pp = num(p, 'panelPoint');
    return {
      envelope: baseEnvelope({
        span: num(p, 'span'),
        pitch: num(p, 'pitch'),
        overhang: o.overhang,
        heelHeight: num(p, 'heelHeight'),
      }),
      dsl: [
        ...baseNodes(o),
        `tcL = onChord(topLeft, ${pct(pp)})`,
        `tcR = onChord(topRight, ${pct(pp)})`,
        `bcL = onChord(bottom, ${pct(pp)})`,
        `bcR = onChord(bottom, ${pct(100 - pp)})`,
        ...topChordLines(o, ['tcL'], ['tcR']),
        'chord BC: heelL - bcL - bcR - heelR',
        'web W1: tcL - bcL',
        'web W2: bcL - peak',
        'web W3: peak - bcR',
        'web W4: bcR - tcR',
      ],
    };
  },
});
