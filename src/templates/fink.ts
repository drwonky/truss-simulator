import { baseEnvelope, baseNodes, commonParams, defineTemplate, num, pct, topChordLines } from './common';

/**
 * Fink ("W") truss: the common residential truss. Four webs forming a W by default; the web count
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
        'Number of web members. Odd numbers add a vertical post in the middle, from the peak to the bottom chord. The panel point positions below apply to 4 or 5 webs; other counts space the panel points evenly.',
      unit: 'count',
      default: 4,
      minimum: 3,
      maximum: 9,
      step: 1,
    },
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
    const n = num(p, 'webs');
    const envelope = baseEnvelope({
      span: num(p, 'span'),
      pitch: num(p, 'pitch'),
      overhang: o.overhang,
      heelHeight: num(p, 'heelHeight'),
    });
    const post = n % 2 === 1;
    const k = Math.floor(n / 2);
    if (k === 2) {
      // The classic W, at the adjustable panel points (plus a center post for 5 webs).
      const pp = num(p, 'panelPoint');
      const tp = num(p, 'topPanelPoint');
      return {
        envelope,
        dsl: [
          ...baseNodes(o),
          `tcL = onChord(topLeft, ${pct(tp)})`,
          `tcR = onChord(topRight, ${pct(tp)})`,
          `bcL = onChord(bottom, ${pct(pp)})`,
          `bcR = onChord(bottom, ${pct(100 - pp)})`,
          ...(post ? ['bmid = onChord(bottom, 50%)'] : []),
          ...topChordLines(o, ['tcL'], ['tcR']),
          `chord BC: ${['heelL', 'bcL', ...(post ? ['bmid'] : []), 'bcR', 'heelR'].join(' - ')}`,
          'web W1: tcL - bcL',
          'web W2: bcL - peak',
          'web W3: peak - bcR',
          'web W4: bcR - tcR',
          ...(post ? ['web W5: peak - bmid'] : []),
        ],
      };
    }
    // Zig-zag points per half, from the heel: index i is on the top chord when i is even. They are
    // spread evenly across the half span; the last one is the peak or the bottom chord middle.
    const endsAtPeak = k % 2 === 0;
    const left: string[] = [];
    const right: string[] = [];
    const nodes: string[] = [];
    for (let i = 0; i < k; i++) {
      const f = ((i + 1) / (k + 1)) * 100; // percent of the half span
      if (i % 2 === 0) {
        nodes.push(`tL${i} = onChord(topLeft, ${pct(f)})`, `tR${i} = onChord(topRight, ${pct(f)})`);
        left.push(`tL${i}`);
        right.push(`tR${i}`);
      } else {
        nodes.push(`bL${i} = onChord(bottom, ${pct(f / 2)})`, `bR${i} = onChord(bottom, ${pct(100 - f / 2)})`);
        left.push(`bL${i}`);
        right.push(`bR${i}`);
      }
    }
    const needMid = !endsAtPeak || post;
    if (needMid) nodes.push('bmid = onChord(bottom, 50%)');
    left.push(endsAtPeak ? 'peak' : 'bmid');
    right.push(endsAtPeak ? 'peak' : 'bmid');
    const webs: string[] = [];
    for (let i = 0; i < k; i++) webs.push(`web W${i + 1}: ${left[i]} - ${left[i + 1]}`);
    for (let i = k - 1; i >= 0; i--) webs.push(`web W${2 * k - i}: ${right[i + 1]} - ${right[i]}`);
    if (post) webs.push(`web W${n}: peak - bmid`);
    const leftTop = left.filter((x) => x.startsWith('tL'));
    const rightTop = right.filter((x) => x.startsWith('tR')).reverse();
    const bottomLeft = left.filter((x) => x.startsWith('bL'));
    const bottomRight = right.filter((x) => x.startsWith('bR')).reverse();
    return {
      envelope,
      dsl: [
        ...baseNodes(o),
        ...nodes,
        ...topChordLines(o, leftTop, rightTop),
        `chord BC: ${['heelL', ...bottomLeft, ...(needMid ? ['bmid'] : []), ...bottomRight, 'heelR'].join(' - ')}`,
        ...webs,
      ],
    };
  },
});
