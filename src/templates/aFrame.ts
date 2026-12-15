import { riseToAngle } from '@/units';
import type { ParamSpec } from './types';
import { baseEnvelope, baseNodes, commonParams, defineTemplate, num, pct, topChordLines, overhangs } from './common';

/** A condition no collar height can meet: hides the field in forms. */
const NEVER = { param: 'collarHeight', min: 1000 };

const base = commonParams({
  span: { default: 192, minimum: 96, maximum: 480 },
  pitch: { default: riseToAngle(12), minimum: riseToAngle(6), maximum: riseToAngle(24) },
});

/**
 * A-frame: two rafters meeting at the ridge, joined by a horizontal collar tie, with no ceiling tie
 * (bottom chord).
 *
 * The rafters are one continuous top chord each, running through the collar joint, so they carry
 * bending (a rafter pinned at the collar would be a mechanism). The collar tie is a web: pinned at
 * both ends, so it only ever carries axial force. Without a ceiling tie the heels push outward, so
 * both supports are pins (horizontal restraint) and the walls (or ties below the template) must
 * resist that thrust.
 */
export const aFrame = defineTemplate({
  id: 'a-frame',
  name: 'A-frame',
  description:
    'Two rafters meeting at the ridge, joined by a horizontal collar tie, with no ceiling tie. The rafters are continuous and carry bending; the collar tie (web lumber) holds the rafters together and sits at the chosen height above the plate (upper third per IRC R802.4.6). With no bottom chord the heels thrust outward: both supports are pinned, and the walls or ties below must resist that thrust.',
  properties: {
    ...base,
    // There is no bottom chord: keep the fields (every template has the six lumber fields) but hide them.
    bottomChordSection: { ...base.bottomChordSection, title: 'Size (not used)', visibleWhen: NEVER } as ParamSpec,
    bottomChordLumber: { ...base.bottomChordLumber, title: 'Species / grade (not used)', visibleWhen: NEVER } as ParamSpec,
    bottomChordSteelSize: { ...base.bottomChordSteelSize, visibleWhen: NEVER } as ParamSpec,
    bottomChordSteelWall: { ...base.bottomChordSteelWall, visibleWhen: NEVER } as ParamSpec,
    bottomChordSteelFlat: { ...base.bottomChordSteelFlat, visibleWhen: NEVER } as ParamSpec,
    bottomChordSteelGrade: { ...base.bottomChordSteelGrade, visibleWhen: NEVER } as ParamSpec,
    steelBraceBottom: { ...base.steelBraceBottom, visibleWhen: NEVER } as ParamSpec,
    topChordSection: { ...base.topChordSection, title: 'Rafter size', default: '2x8' } as ParamSpec,
    topChordLumber: { ...base.topChordLumber, title: 'Rafter species / grade' } as ParamSpec,
    webSection: { ...base.webSection, title: 'Collar tie size' } as ParamSpec,
    webLumber: { ...base.webLumber, title: 'Collar tie species / grade' } as ParamSpec,
    slidingHeel: {
      type: 'boolean',
      title: 'One heel free to slide',
      description:
        'Unchecked: both heels are pinned, so the walls fully resist the outward thrust and the collar tie acts as a strut (compression). Checked: the right heel is a roller (free to move horizontally), so there is no thrust on the walls, the collar tie goes into tension and the rafters carry much more bending. The real structure lies between the two cases.',
      default: false,
    },
    collarHeight: {
      type: 'number',
      title: 'Collar tie height',
      description:
        'Height of the collar tie above the heel, as a percentage of the rafter height from heel to ridge (the upper third, about 67% or more, per IRC R802.4.6). Lower ties stiffen the rafters but shorten the headroom.',
      unit: 'percent',
      default: 67,
      minimum: 50,
      maximum: 85,
      step: 1,
    },
  },
  define: (p) => {
    const o = overhangs(p);
    return {
      // No bottom chord: the rafter's working line meets the bearing centre (see geometry/envelope.ts).
      envelope: {
        ...baseEnvelope({
          span: num(p, 'span'),
          pitch: num(p, 'pitch'),
          overhang: o.overhang,
          overhangRight: o.overhangRight,
          heelHeight: num(p, 'heelHeight'),
        }),
        bottomChordDepth: 0,
      },
      dsl: [
        ...baseNodes(o),
        `cL = onChord(topLeft, ${pct(num(p, 'collarHeight'))})`,
        `cR = onChord(topRight, ${pct(num(p, 'collarHeight'))})`,
        ...topChordLines(o, ['cL'], ['cR']),
        'web CT: cL - cR',
      ],
      // Both heels restrain horizontal movement: without a ceiling tie they thrust outward.
      // With one heel free to slide there is no thrust: the right heel is a roller.
      supports: [
        { node: 'heelL', type: 'pin' },
        { node: 'heelR', type: p.slidingHeel === true ? 'roller' : 'pin' },
      ],
    };
  },
});
