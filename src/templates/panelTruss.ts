import { baseEnvelope, baseNodes, commonParams, defineTemplate, num, pct, topChordLines, overhangs } from './common';
import type { ParamSpec, Template } from './types';
import { TemplateParamError } from './types';

/**
 * Howe and Pratt share one layout: equal panels along the bottom chord, a vertical web at every
 * interior panel point, and a diagonal in each panel except the end ones. They differ only in
 * which way the diagonals lean: Howe diagonals slope DOWN toward the bearings (in compression
 * under gravity), Pratt diagonals slope DOWN toward the center (in tension).
 */
function panelTemplate(kind: 'howe' | 'pratt'): Template {
  const panels: ParamSpec = {
    type: 'integer',
    title: 'Panels',
    description: 'Number of panels along the bottom chord (even)',
    unit: 'count',
    default: 6,
    minimum: 4,
    maximum: 16,
    step: 2,
  };
  return defineTemplate({
    id: kind,
    name: kind === 'howe' ? 'Howe' : 'Pratt',
    description:
      kind === 'howe'
        ? 'Vertical webs with diagonals leaning toward the bearings (diagonals in compression, verticals in tension). Heavier loads.'
        : 'Vertical webs with diagonals leaning toward the center (diagonals in tension, verticals in compression).',
    properties: { ...commonParams(), panels },
    validate: (p) => {
      if (num(p, 'panels') % 2 !== 0) throw new TemplateParamError('Panels must be an even number', 'panels');
    },
    define: (p) => {
      const o = overhangs(p);
      const n = num(p, 'panels');
      const k = n / 2;
      // t(i): top node above bottom node b(i); the middle one is the peak itself.
      const t = (i: number): string => (i === k ? 'peak' : `t${i}`);
      const b = (i: number): string => (i === 0 ? 'heelL' : i === n ? 'heelR' : `b${i}`);
      const nodes: string[] = [];
      for (let i = 1; i < n; i++) nodes.push(`b${i} = onChord(bottom, ${pct((i / n) * 100)})`);
      for (let i = 1; i < n; i++) {
        if (i === k) continue;
        nodes.push(`t${i} = intersect(ray(b${i}, 90°), chord(${i < k ? 'topLeft' : 'topRight'}))`);
      }
      const webs: string[] = [];
      for (let i = 1; i < n; i++) webs.push(`web V${i}: ${b(i)} - ${t(i)}`);
      for (let i = 2; i <= k; i++) {
        // left half panel i spans bottom nodes i-1..i and top nodes i-1..i
        const left = kind === 'howe' ? [b(i - 1), t(i)] : [t(i - 1), b(i)];
        webs.push(`web D${i}: ${left.join(' - ')}`);
        const j = n - i; // mirror panel
        const right = kind === 'howe' ? [b(j + 1), t(j)] : [t(j + 1), b(j)];
        webs.push(`web D${n - i + 1}: ${right.join(' - ')}`);
      }
      const leftTop = Array.from({ length: k - 1 }, (_, i) => `t${i + 1}`);
      const rightTop = Array.from({ length: k - 1 }, (_, i) => `t${k + 1 + i}`);
      const bottom = Array.from({ length: n - 1 }, (_, i) => `b${i + 1}`);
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
          ...topChordLines(o, leftTop, rightTop),
          `chord BC: ${['heelL', ...bottom, 'heelR'].join(' - ')}`,
          ...webs,
        ],
      };
    },
  });
}

export const howe = panelTemplate('howe');
export const pratt = panelTemplate('pratt');
