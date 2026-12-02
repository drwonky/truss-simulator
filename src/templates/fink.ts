import { baseEnvelope, baseNodes, commonParams, defineTemplate, num, pct, topChordLines } from './common';

/** Fink ("W") truss: the common residential truss. Four webs forming a W. */
export const fink = defineTemplate({
  id: 'fink',
  name: 'Fink',
  description:
    'The common residential "W" truss: bottom chord panel points at the third points, top chord panel points at mid-slope, four webs.',
  properties: {
    ...commonParams(),
    topPanelPoint: {
      type: 'number',
      title: 'Top chord panel point',
      description: 'Position of the web panel point along each top chord, from the heel, as a percentage',
      unit: 'percent',
      default: 50,
      minimum: 25,
      maximum: 75,
      step: 1,
    },
    panelPoint: {
      type: 'number',
      title: 'Bottom chord panel point',
      description: 'Position of the web panel points from each end of the bottom chord, as a percentage of span',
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
    const tp = num(p, 'topPanelPoint');
    return {
      envelope: baseEnvelope({
        span: num(p, 'span'),
        pitch: num(p, 'pitch'),
        overhang: o.overhang,
        heelHeight: num(p, 'heelHeight'),
      }),
      dsl: [
        ...baseNodes(o),
        `tcL = onChord(topLeft, ${pct(tp)})`,
        `tcR = onChord(topRight, ${pct(tp)})`,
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
