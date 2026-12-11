import { chordHeights, commonParams, defineTemplate, envelopeOf, num, baseEnvelope, baseNodes, overhangs } from './common';
import { gablePointLayout, gableWebLines, normalizePoints, resolvePoints, webPointParams } from './webs';
import { riseToAngle } from '@/units';
import { TemplateParamError } from './types';

const layout = gablePointLayout(
  5,
  'Standard layout: the classic W for 4 or 5 webs, evenly spaced panel points otherwise. Untick to position each web panel point yourself.',
);

/**
 * Scissor: a sloped bottom chord (vaulted ceiling) meeting at a central apex. Webs zig-zag between
 * the top chords and the sloped bottom chords exactly as in a Fink (see webs.ts); an odd count adds
 * the traditional center post from the peak to the bottom chord apex.
 */
export const scissor = defineTemplate({
  id: 'scissor',
  name: 'Scissor',
  description:
    'Bottom chords slope up to the middle for a vaulted ceiling. Angled Fink-style webs (five by default, with the traditional center post); choose the web count and positions.',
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
    webs: {
      type: 'integer',
      title: 'Webs',
      description:
        'Number of web members, zig-zagging between the top and the sloped bottom chords. Must be odd (3, 5, 7 or 9): the vertical center post from the peak to the bottom chord apex is what keeps the kinked bottom chord rigid.',
      unit: 'count',
      default: 5,
      minimum: 3,
      maximum: 9,
      step: 2,
    },
    ...webPointParams(layout),
  },
  normalize: normalizePoints(layout),
  validate: (p) => {
    if (num(p, 'webs') % 2 === 0) {
      throw new TemplateParamError('Scissor needs an odd number of webs (the center post braces the vaulted bottom chord)', 'webs');
    }
  },
  define: (p) => {
    const o = overhangs(p);
    const n = num(p, 'webs');
    const f = resolvePoints(layout, p, Math.floor(n / 2));
    const envelope = {
      ...baseEnvelope({
        span: num(p, 'span'),
        pitch: num(p, 'pitch'),
        overhang: o.overhang,
        overhangRight: o.overhangRight,
        heelHeight: num(p, 'heelHeight'),
      }),
      bottomPitch: num(p, 'bottomPitch'),
    };
    return { envelope, dsl: [...baseNodes(o), ...gableWebLines(o, n, f, chordHeights(envelopeOf(envelope, p)), true)] };
  },
});
