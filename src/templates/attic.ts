import { riseToAngle } from '@/units';
import { L, atBottom, memberDepth, roleSpec, isSteel, baseEnvelope, baseNodes, chordHeights, commonParams, defineTemplate, envelopeOf, num, topChordLines, overhangs } from './common';
import { TemplateParamError, type ParamSpec } from './types';
import { SECTION_IDS } from '@/model/validate';

/** Attic (room-in-attic): a floor (the bottom chord) and a room formed by two knee-wall posts and a ceiling joist. */
export const attic = defineTemplate({
  id: 'attic',
  name: 'Attic',
  description:
    'Room-in-attic truss: the bottom chord is the floor, two vertical posts and a ceiling joist frame the room. Needs a steep pitch.',
  properties: {
    ...commonParams({
      pitch: { default: riseToAngle(12), minimum: riseToAngle(8), maximum: riseToAngle(16) },
      // The default floor is a 2x8, and the heel cannot be shallower than the bottom chord.
      heelHeight: { default: 7.25 },
    }),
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
      visibleWhen: { param: 'material', equals: 'wood' },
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
    const o = overhangs(p);
    const span = num(p, 'span');
    const xL = (span - num(p, 'roomWidth')) / 2;
    const h = num(p, 'heelHeight');
    const envelope = {
      ...baseEnvelope({ span, pitch: num(p, 'pitch'), overhang: o.overhang, overhangRight: o.overhangRight, heelHeight: h }),
      // The floor joist (bottom chord) can be a different size from the other bottom chords.
      bottomChordDepth: memberDepth(isSteel(p) ? roleSpec(p, 'bottomChord').section : (p.floorSection as string)),
    };
    // The room height is measured up from the centre line of the floor (the bottom chord).
    const env = envelopeOf(envelope, p);
    const heights = chordHeights(env);
    const floorY = env.points.bearingL!.y;
    const ceilingY = floorY + num(p, 'roomHeight');
    // The top chord centre line at the room edge, not the simple pitch estimate of validate(), sets what fits.
    const available = heights.top(xL) - floorY;
    if (num(p, 'roomHeight') > available - 6) {
      throw new TemplateParamError(
        `Room height ${L(num(p, 'roomHeight'))} does not fit under the top chords at the room edge (${L(Math.max(0, available - 6))} available); steepen the pitch, narrow the room or lower the ceiling`,
        'roomHeight',
      );
    }
    return {
      envelope,
      dsl: [
        ...baseNodes(o),
        `bcL = ${atBottom(heights, xL)}`,
        `bcR = ${atBottom(heights, span - xL)}`,
        'tcL = intersect(ray(bcL, 90°), chord(topLeft))',
        'tcR = intersect(ray(bcR, 90°), chord(topRight))',
        `cL = at(x=${L(xL)}, y=${L(ceilingY)})`,
        `cR = at(x=${L(span - xL)}, y=${L(ceilingY)})`,
        ...topChordLines(o, ['tcL'], ['tcR']),
        isSteel(p) ? 'chord BC: heelL - bcL - bcR - heelR' : `chord BC: heelL - bcL - bcR - heelR section=${p.floorSection as string}`,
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
