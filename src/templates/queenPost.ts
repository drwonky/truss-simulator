import { baseEnvelope, baseNodes, commonParams, defineTemplate, num, pct, topChordLines, overhangs } from './common';

/** Queen post: two vertical posts joined at the top by a horizontal strut. */
export const queenPost = defineTemplate({
  id: 'queen-post',
  name: 'Queen post',
  description:
    'Two vertical posts under the top chords joined by a horizontal strut, with optional cross bracing that keeps the middle panel from racking.',
  properties: {
    ...commonParams(),
    postPosition: {
      type: 'number',
      title: 'Post position',
      description: 'Distance of each post from its bearing, as a percentage of the span',
      unit: 'percent',
      default: 100 / 3,
      minimum: 20,
      maximum: 45,
      step: 1,
    },
    crossBracing: {
      type: 'boolean',
      title: 'Cross bracing',
      description: 'Add two crossing diagonals in the middle panel (post bottom to opposite post top) so it cannot rack',
      default: true,
    },
  },
  define: (p) => {
    const o = overhangs(p);
    const pp = num(p, 'postPosition');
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
        `bcL = onChord(bottom, ${pct(pp)})`,
        `bcR = onChord(bottom, ${pct(100 - pp)})`,
        'tcL = intersect(ray(bcL, 90°), chord(topLeft))',
        'tcR = intersect(ray(bcR, 90°), chord(topRight))',
        ...topChordLines(o, ['tcL'], ['tcR']),
        'chord BC: heelL - bcL - bcR - heelR',
        'web PL: bcL - tcL',
        'web PR: bcR - tcR',
        'web ST: tcL - tcR',
        ...(p.crossBracing ? ['web DL: bcL - tcR', 'web DR: bcR - tcL'] : []),
      ],
    };
  },
});
