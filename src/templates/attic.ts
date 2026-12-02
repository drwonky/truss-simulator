import { riseToAngle } from '@/units';
import { L, baseEnvelope, baseNodes, commonParams, defineTemplate, num, pct, topChordLines } from './common';
import { TemplateParamError, type ParamSpec } from './types';
import { SECTION_IDS } from '@/model/validate';

/** Attic (room-in-attic): a floor (the bottom chord) and a room formed by two knee-wall posts and a ceiling joist. */
export const attic = defineTemplate({
  id: 'attic',
  name: 'Attic',
  description:
    'Room-in-attic truss: the bottom chord is the floor, two vertical posts and a ceiling joist frame the room. Needs a steep pitch.',
  properties: {
    ...commonParams({ pitch: { default: riseToAngle(12), minimum: riseToAngle(8), maximum: riseToAngle(16) } }),
    roomWidth: {
      type: 'number',
      title: 'Room width',
      description: 'Clear width of the attic room, centered in the span',
      unit: 'length',
      default: 144,
      minimum: 48,
      maximum: 480,
      step: 6,
    },
    roomHeight: {
      type: 'number',
      title: 'Room height',
      description: 'Floor to ceiling joist',
      unit: 'length',
      default: 72,
      minimum: 48,
      maximum: 120,
      step: 6,
    },
    floorSection: {
      type: 'string',
      title: 'Floor (bottom chord) lumber',
      enum: SECTION_IDS as readonly string[],
      default: '2x8',
    } satisfies ParamSpec,
  },
  validate: (p) => {
    const span = num(p, 'span');
    const room = num(p, 'roomWidth');
    const xL = (span - room) / 2;
    if (xL < 24) {
      throw new TemplateParamError(
        `Room width ${L(room)} leaves less than 2'-0" on each side of a ${L(span)} span; use at most ${L(span - 48)}`,
        'roomWidth',
      );
    }
    const edge = Math.tan(num(p, 'pitch')) * xL;
    if (num(p, 'roomHeight') > edge - 6) {
      throw new TemplateParamError(
        `Room height ${L(num(p, 'roomHeight'))} does not fit under the top chords at the room edge (${L(Math.max(0, edge - 6))} available); steepen the pitch, narrow the room or lower the ceiling`,
        'roomHeight',
      );
    }
  },
  define: (p) => {
    const o = { overhang: num(p, 'overhang') };
    const span = num(p, 'span');
    const xL = (span - num(p, 'roomWidth')) / 2;
    const h = num(p, 'heelHeight');
    const ceilingY = h + num(p, 'roomHeight');
    const f = (xL / span) * 100;
    return {
      envelope: baseEnvelope({ span, pitch: num(p, 'pitch'), overhang: o.overhang, heelHeight: h }),
      dsl: [
        ...baseNodes(o),
        `bcL = onChord(bottom, ${pct(f)})`,
        `bcR = onChord(bottom, ${pct(100 - f)})`,
        'tcL = intersect(ray(bcL, 90°), chord(topLeft))',
        'tcR = intersect(ray(bcR, 90°), chord(topRight))',
        `cL = at(x=${L(xL)}, y=${L(ceilingY)})`,
        `cR = at(x=${L(span - xL)}, y=${L(ceilingY)})`,
        ...topChordLines(o, ['tcL'], ['tcR']),
        `chord BC: heelL - bcL - bcR - heelR section=${p.floorSection as string}`,
        'web PL1: bcL - cL',
        'web PL2: cL - tcL',
        'web PR1: bcR - cR',
        'web PR2: cR - tcR',
        'web CJ: cL - cR',
        'web DL: cL - peak',
        'web DR: cR - peak',
        'web SL: heelL - cL',
        'web SR: heelR - cR',
      ],
    };
  },
});
