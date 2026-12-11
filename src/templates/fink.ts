import { baseEnvelope, baseNodes, chordHeights, commonParams, defineTemplate, envelopeOf, num, overhangs } from './common';
import { gablePointLayout, gableWebLines, normalizePoints, resolvePoints, webPointParams } from './webs';

const layout = gablePointLayout(
  4,
  'Standard layout: the classic W for 4 or 5 webs, evenly spaced panel points otherwise. Untick to position each web panel point yourself.',
);

/** Fink ("W") truss: the common residential truss. Four webs forming a W by default; the web count
 * can be raised for longer spans (double Fink and friends).
 *
 * Web layout for `n` webs: each half has k = floor(n / 2) webs zig-zagging from a top chord panel
 * point toward the middle (top, bottom, top, ...). With k even the zig-zag ends at the peak (the
 * halves meet there, like the W); with k odd it ends at the middle of the bottom chord. An odd
 * count adds a vertical post in the very middle, from the peak to the bottom chord.
 * 4 webs = Fink, 5 = Fink with a center post, 6 = double W, 7 = double W with a post, 8 = double Fink.
 */
export const fink = defineTemplate({
  id: 'fink',
  name: 'Fink',
  description:
    'The common residential "W" truss: four webs by default (bottom chord panel points at the third points, top chord panel points at mid-slope). Choose more webs for longer spans; an odd number adds a center post.',
  properties: {
    ...commonParams(),
    webs: {
      type: 'integer',
      title: 'Webs',
      description:
        'Number of web members. Odd numbers add a vertical post in the middle, from the peak to the bottom chord. Each web panel point on the chords can be positioned below.',
      unit: 'count',
      default: 4,
      minimum: 3,
      maximum: 9,
      step: 1,
    },
    ...webPointParams(layout),
  },
  normalize: normalizePoints(layout),
  define: (p) => {
    const o = overhangs(p);
    const n = num(p, 'webs');
    const envelope = baseEnvelope({
      span: num(p, 'span'),
      pitch: num(p, 'pitch'),
      overhang: o.overhang,
      overhangRight: o.overhangRight,
      heelHeight: num(p, 'heelHeight'),
    });
    const f = resolvePoints(layout, p, Math.floor(n / 2));
    return { envelope, dsl: [...baseNodes(o), ...gableWebLines(o, n, f, chordHeights(envelopeOf(envelope, p)))] };
  },
});
