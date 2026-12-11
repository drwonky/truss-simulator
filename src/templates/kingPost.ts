import { baseEnvelope, baseNodes, commonParams, defineTemplate, num, topChordLines, overhangs } from './common';

/** King post: one vertical post from the peak to the middle of the bottom chord. Short spans. */
export const kingPost = defineTemplate({
  id: 'king-post',
  name: 'King post',
  description: 'A single vertical post from the peak to mid-span. Suited to short spans (under about 20 ft).',
  properties: commonParams({ span: { default: 192, maximum: 360 } }),
  define: (p) => {
    const o = overhangs(p);
    return {
      envelope: baseEnvelope({
        span: num(p, 'span'),
        pitch: num(p, 'pitch'),
        overhang: o.overhang,
        overhangRight: o.overhangRight,
        heelHeight: num(p, 'heelHeight'),
      }),
      dsl: [
        ...baseNodes(o),
        'bcMid = onChord(bottom, 50%)',
        ...topChordLines(o, [], []),
        // The bottom chord is written as one chain; the builder splits it at bcMid.
        'chord BC: heelL - heelR',
        'web KP: bcMid - peak',
      ],
    };
  },
});
