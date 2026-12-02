import { riseToAngle } from '@/units';
import { commonParams, defineTemplate, num, pct } from './common';

/** Mono-pitch (shed): single slope, a vertical end post at the high end. */
export const mono = defineTemplate({
  id: 'mono',
  name: 'Mono',
  description: 'A single-slope (shed) truss for lean-tos and additions, with a vertical post at the high end.',
  properties: {
    ...commonParams({ span: { default: 192, minimum: 48, maximum: 480 }, pitch: { default: riseToAngle(4), minimum: riseToAngle(1), maximum: riseToAngle(12) } }),
    highEnd: {
      type: 'string',
      title: 'High end',
      enum: ['right', 'left'],
      enumLabels: ['Right', 'Left'],
      default: 'right',
    },
    panels: {
      type: 'integer',
      title: 'Panels',
      description: 'Number of panels along the bottom chord',
      unit: 'count',
      default: 4,
      minimum: 2,
      maximum: 12,
      step: 1,
    },
  },
  define: (p) => {
    const highRight = p.highEnd === 'right';
    const n = num(p, 'panels');
    const overhang = num(p, 'overhang');
    const top = highRight ? 'topLeft' : 'topRight';
    const tail = highRight ? 'tailL' : 'tailR';
    const tailChord = highRight ? 'tailLeft' : 'tailRight';
    const low = highRight ? 'heelL' : 'heelR';
    const high = highRight ? 'heelR' : 'heelL';
    // Interior bottom nodes b1..b(n-1) counted from the LOW end.
    const nodes: string[] = [];
    for (let i = 1; i < n; i++) {
      const fromLeft = highRight ? (i / n) * 100 : 100 - (i / n) * 100;
      nodes.push(`b${i} = onChord(bottom, ${pct(fromLeft)})`);
      nodes.push(`t${i} = intersect(ray(b${i}, 90°), chord(${top}))`);
    }
    const b = (i: number): string => (i === 0 ? low : i === n ? high : `b${i}`);
    const t = (i: number): string => (i === 0 ? low : i === n ? 'peak' : `t${i}`);
    const webs: string[] = [];
    for (let i = 1; i < n; i++) webs.push(`web V${i}: b${i} - t${i}`);
    webs.push(`web EP: ${high} - peak`);
    for (let i = 2; i <= n; i++) webs.push(`web D${i}: ${b(i - 1)} - ${t(i)}`);
    const lowToHigh = Array.from({ length: n - 1 }, (_, i) => `b${i + 1}`);
    const bottomLeftToRight = highRight ? lowToHigh : [...lowToHigh].reverse();
    const topMid = Array.from({ length: n - 1 }, (_, i) => `t${i + 1}`);
    return {
      envelope: {
        span: num(p, 'span'),
        leftPitch: num(p, 'pitch'),
        leftOverhang: highRight ? overhang : 0,
        rightOverhang: highRight ? 0 : overhang,
        heelHeight: num(p, 'heelHeight'),
        mono: highRight ? 'highRight' : 'highLeft',
      },
      dsl: [
        'heelL = support(left)',
        'heelR = support(right)',
        'peak = apex',
        ...(overhang > 0 ? [`${tail} = onChord(${tailChord}, 100%)`] : []),
        ...nodes,
        `chord TC: ${[...(overhang > 0 ? [tail] : []), low, ...topMid, 'peak'].join(' - ')}`,
        `chord BC: ${['heelL', ...bottomLeftToRight, 'heelR'].join(' - ')}`,
        ...webs,
      ],
    };
  },
});
