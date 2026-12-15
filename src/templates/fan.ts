import { baseEnvelope, baseNodes, commonParams, defineTemplate, num, pct, topChordLines, overhangs } from './common';

/** Fan truss: webs radiate ("fan") from one bottom chord node on each side to the top chord. */
export const fan = defineTemplate({
  id: 'fan',
  name: 'Fan',
  description: 'Webs fan out from one bottom chord panel point on each side to the top chord panel points and the peak.',
  properties: {
    ...commonParams(),
    fanWebs: {
      type: 'integer',
      title: 'Fan webs',
      description: 'Number of webs fanning out on each side (including the one to the peak)',
      unit: 'count',
      default: 3,
      minimum: 2,
      maximum: 6,
      step: 1,
    },
    fanPoint: {
      type: 'number',
      title: 'Fan point',
      description: 'Position of the fan node on the bottom chord, from each bearing, as a percentage of the span',
      unit: 'percent',
      default: 100 / 3,
      minimum: 20,
      maximum: 45,
      step: 1,
    },
  },
  define: (p) => {
    const o = overhangs(p);
    const m = num(p, 'fanWebs') - 1; // top chord panel points per side (the last web goes to the peak)
    const fp = num(p, 'fanPoint');
    const nodes: string[] = [`bcL = onChord(bottom, ${pct(fp)})`, `bcR = onChord(bottom, ${pct(100 - fp)})`];
    const left: string[] = [];
    const right: string[] = [];
    const webs: string[] = [];
    for (let j = 1; j <= m; j++) {
      nodes.push(`tcL${j} = onChord(topLeft, ${pct((j / (m + 1)) * 100)})`);
      nodes.push(`tcR${j} = onChord(topRight, ${pct((j / (m + 1)) * 100)})`);
      left.push(`tcL${j}`);
      right.unshift(`tcR${j}`);
      webs.push(`web FL${j}: bcL - tcL${j}`);
      webs.push(`web FR${j}: bcR - tcR${j}`);
    }
    webs.push(`web FL${m + 1}: bcL - peak`, `web FR${m + 1}: bcR - peak`);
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
        ...nodes,
        ...topChordLines(o, left, right),
        'chord BC: heelL - bcL - bcR - heelR',
        ...webs,
      ],
    };
  },
});
