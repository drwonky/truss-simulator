import { numberTruss } from '@/model/numbering';
import { DiagnosticError } from '@/model/diagnostics';
import {
  buildEnvelope,
  buildTruss,
  parseDslOrThrow,
  type Envelope,
  type EnvelopeParams,
  type SupportDef,
  type TrussDefinition,
} from '@/geometry';
import { lumberChoices } from '@/data/lumberLabel';
import { getSection } from '@/data';
import { SECTION_IDS } from '@/model/validate';
import type { SectionId } from '@/model/types';
import { formatLength, formatPitch, riseToAngle, trimNumber } from '@/units';
import { resolveParams } from './schema';
import {
  TemplateParamError,
  type NumberParamSpec,
  type ParamSchema,
  type ParamSpec,
  type Template,
  type TemplateParams,
} from './types';

/* ------------------------------------------------------------------ */
/* Shared parameters                                                   */
/* ------------------------------------------------------------------ */

const sectionEnum = SECTION_IDS as readonly string[];
const LUMBER = lumberChoices();

/** Parameters every template shares: the envelope basics and member sections. */
export function commonParams(overrides: {
  span?: Partial<NumberParamSpec>;
  pitch?: Partial<NumberParamSpec>;
  heelHeight?: Partial<NumberParamSpec>;
  overhangRight?: Partial<NumberParamSpec>;
  omit?: string[];
} = {}): Record<string, ParamSpec> {
  const all: Record<string, ParamSpec> = {
    span: {
      type: 'number',
      title: 'Span',
      description: 'Out to out of the bearing walls, measured at the bottom edge of the bottom chord',
      unit: 'length',
      default: 336,
      minimum: 96,
      maximum: 960,
      step: 6,
      ...overrides.span,
    },
    pitch: {
      type: 'number',
      title: 'Top chord pitch',
      description: 'Roof pitch (rise per 12 of run)',
      unit: 'pitch',
      default: riseToAngle(6),
      minimum: riseToAngle(2),
      maximum: riseToAngle(16),
      step: 0.005,
      ...overrides.pitch,
    },
    overhang: {
      type: 'number',
      title: 'Overhang',
      description: 'Horizontal overhang beyond each bearing, measured from the outside face of the wall (the left one when the right differs)',
      unit: 'length',
      default: 24,
      minimum: 0,
      maximum: 96,
      step: 1,
    },
    separateOverhangs: {
      type: 'boolean',
      title: 'Different overhang on the right',
      description: 'Untick for the same overhang at both ends',
      default: false,
    },
    overhangRight: {
      type: 'number',
      title: 'Overhang, right',
      description: 'Horizontal overhang beyond the right bearing (0 for none)',
      unit: 'length',
      default: 24,
      minimum: 0,
      maximum: 96,
      step: 1,
      visibleWhen: { param: 'separateOverhangs', equals: true },
      ...overrides.overhangRight,
    },
    heelHeight: {
      type: 'number',
      title: 'Heel height',
      description:
        'Vertical distance at the outside face of the wall from the bottom of the bottom chord to the top of the top chord (never less than the bottom chord depth, and raised automatically if the chords need more; raise it for an energy heel)',
      unit: 'length',
      default: 3.5,
      minimum: 0,
      maximum: 48,
      step: 0.5,
      ...overrides.heelHeight,
    },
    bearingWidth: {
      type: 'number',
      title: 'Bearing (wall plate) width',
      description:
        'Width of the wall plate the truss sits on (3.5 in for a 2x4 wall, 5.5 in for a 2x6 wall). The reaction acts at its centre, half this width inside the outside face of the wall, and the bearing check uses it',
      unit: 'length',
      default: 3.5,
      minimum: 1.5,
      maximum: 12,
      step: 0.5,
    },
    spacing: {
      type: 'number',
      title: 'Truss spacing',
      description: 'On center; converts area loads to line loads',
      unit: 'length',
      default: 24,
      minimum: 12,
      maximum: 48,
      step: 1,
    },
    topChordSection: {
      type: 'string',
      title: 'Size',
      group: 'Top chord',
      enum: sectionEnum,
      default: '2x4',
    },
    topChordLumber: {
      type: 'string',
      title: 'Species / grade',
      group: 'Top chord',
      enum: LUMBER.ids,
      enumLabels: LUMBER.labels,
      default: 'spf-no2',
    },
    bottomChordSection: {
      type: 'string',
      title: 'Size',
      group: 'Bottom chord',
      enum: sectionEnum,
      default: '2x4',
    },
    bottomChordLumber: {
      type: 'string',
      title: 'Species / grade',
      group: 'Bottom chord',
      enum: LUMBER.ids,
      enumLabels: LUMBER.labels,
      default: 'spf-no2',
    },
    webSection: {
      type: 'string',
      title: 'Size',
      group: 'Webs',
      enum: sectionEnum,
      default: '2x4',
    },
    webLumber: {
      type: 'string',
      title: 'Species / grade',
      group: 'Webs',
      enum: LUMBER.ids,
      enumLabels: LUMBER.labels,
      default: 'spf-no2',
    },
  };
  for (const k of overrides.omit ?? []) delete all[k];
  return all;
}

/* ------------------------------------------------------------------ */
/* Node-language text helpers                                          */
/* ------------------------------------------------------------------ */

/** A length as node-language text, precise to a billionth of an inch. */
export const L = (inches: number): string => formatLength(inches, { decimals: 9 });
/** A percentage as node-language text (precise enough that 100/3 % lands within 1e-10 of a third). */
export const pct = (value: number): string => `${trimNumber(value, 12)}%`;

/** Left and right overhang of a template's parameters (the right one follows the left unless "different overhang on the right" is ticked). */
export function overhangs(p: TemplateParams): { overhang: number; overhangRight: number } {
  const left = p.overhang as number;
  return { overhang: left, overhangRight: p.separateOverhangs === true ? (p.overhangRight as number) : left };
}

export interface CommonValues {
  span: number;
  overhang: number;
  heelHeight: number;
}

/** The three key-point definitions every template starts with, plus overhang tails when present. */
export function baseNodes(p: { overhang: number; overhangRight?: number }): string[] {
  return [
    'heelL = support(left)',
    'heelR = support(right)',
    'peak = apex',
    ...(p.overhang > 0 ? ['tailL = onChord(tailLeft, 100%)'] : []),
    ...((p.overhangRight ?? p.overhang) > 0 ? ['tailR = onChord(tailRight, 100%)'] : []),
  ];
}

/**
 * Top chord lines for a symmetric gable. `leftMid` are the nodes between heelL and peak (ordered
 * from the heel); `rightMid` the nodes between peak and heelR (ordered from the peak).
 */
export function topChordLines(p: { overhang: number; overhangRight?: number }, leftMid: string[], rightMid: string[]): string[] {
  const tailL = p.overhang > 0;
  const tailR = (p.overhangRight ?? p.overhang) > 0;
  return [
    `chord TCL: ${[...(tailL ? ['tailL'] : []), 'heelL', ...leftMid, 'peak'].join(' - ')}`,
    `chord TCR: ${['peak', ...rightMid, 'heelR', ...(tailR ? ['tailR'] : [])].join(' - ')}`,
  ];
}

/** Envelope for the common case: one pitch, symmetric overhangs, flat bottom chord. */
export function baseEnvelope(p: { span: number; pitch: number; overhang: number; overhangRight?: number; heelHeight: number }): EnvelopeParams {
  return {
    span: p.span,
    leftPitch: p.pitch,
    leftOverhang: p.overhang,
    rightOverhang: p.overhangRight ?? p.overhang,
    heelHeight: p.heelHeight,
  };
}

/** Actual (dressed) depth of a section in the plane of the truss, inches: 3.5 for a 2x4. */
export const sectionDepth = (section: string): number => getSection(section).d;

let centreLine = false;

/**
 * Run `fn` with templates building the legacy CENTRE-LINE envelope (heel joints at x = 0 and x = span, the
 * supports on them, no chord depths). The truss-industry convention is the default; this exists for hand
 * calculations that assume the reaction at the heel (the analysis tests) and for comparing the two.
 */
export function withCentreLineConvention<T>(fn: () => T): T {
  const before = centreLine;
  centreLine = true;
  try {
    return fn();
  } finally {
    centreLine = before;
  }
}

/**
 * Put the envelope in the truss-industry convention (see geometry/envelope.ts): the chord depths
 * of the template's top and bottom chord sections and the bearing (wall plate) width. Anything the
 * template already set explicitly is kept.
 */
export function completeEnvelope(env: EnvelopeParams, p: TemplateParams): EnvelopeParams {
  if (centreLine) return env;
  return {
    topChordDepth: sectionDepth(p.topChordSection as string),
    bottomChordDepth: sectionDepth(p.bottomChordSection as string),
    bearingWidth: typeof p.bearingWidth === 'number' ? p.bearingWidth : 3.5,
    ...env,
  };
}

/** Heights of the chord working lines at a horizontal distance x from the left outside wall face. */
export interface ChordHeights {
  span: number;
  top(x: number): number;
  bottom(x: number): number;
}

const heightOn = (poly: readonly { x: number; y: number }[], x: number): number => {
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1]!;
    const b = poly[i]!;
    if (x <= b.x + 1e-9 || i === poly.length - 1) return b.x === a.x ? b.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
  }
  return poly[0]?.y ?? 0;
};

/**
 * Chord heights of a gable envelope. Web panel points are placed by their horizontal distance from the
 * outside face of the wall (a percentage of the half span, as the truss drawings dimension them), at the
 * height of the working line there.
 */
export function chordHeights(env: Envelope): ChordHeights {
  const left = env.chords.topLeft ?? [];
  const right = [...(env.chords.topRight ?? [])].reverse();
  const bottom = env.chords.bottom ?? [];
  return {
    span: env.span,
    top: (x) => heightOn(x <= env.peakX ? left : right, x),
    bottom: (x) => heightOn(bottom, x),
  };
}

/** Node-language `at(...)` text for a point on the top or bottom working line at horizontal position x. */
export const atTop = (h: ChordHeights, x: number): string => `at(x=${L(x)}, y=${L(h.top(x))})`;
export const atBottom = (h: ChordHeights, x: number): string => `at(x=${L(x)}, y=${L(h.bottom(x))})`;

/** The envelope a template's parameters produce, for templates that place nodes by coordinates. */
export function envelopeOf(env: EnvelopeParams, p: TemplateParams): Envelope {
  try {
    return buildEnvelope(completeEnvelope(env, p));
  } catch (e) {
    throw new TemplateParamError(e instanceof Error ? e.message : String(e));
  }
}

/* ------------------------------------------------------------------ */
/* Template factory                                                    */
/* ------------------------------------------------------------------ */

export interface TemplateSpec {
  id: string;
  name: string;
  description: string;
  properties: Record<string, ParamSpec>;
  /** Check combinations of parameters; throw TemplateParamError with a helpful message. */
  validate?(p: TemplateParams): void;
  /** See Template.normalize; defaults to the identity. */
  normalize?(next: TemplateParams, prev?: Partial<TemplateParams>): TemplateParams;
  /** Produce the envelope, node-language text and (optionally) non-default supports. */
  define(p: TemplateParams): { envelope: EnvelopeParams; dsl: string[]; supports?: SupportDef[]; title?: string };
}

export const num = (p: TemplateParams, key: string): number => p[key] as number;

/** Build a Template from a spec. Every template is defined through the node language. */
export function defineTemplate(spec: TemplateSpec): Template {
  const paramSchema: ParamSchema = { type: 'object', properties: spec.properties };

  const definition = (input: Partial<TemplateParams> = {}): TrussDefinition => {
    const p = resolveParams(paramSchema, input);
    spec.validate?.(p);
    let defined: ReturnType<TemplateSpec['define']>;
    try {
      defined = spec.define(p);
    } catch (e) {
      // define() may build the envelope to place nodes (envelopeOf): name the template in the message.
      if (e instanceof TemplateParamError && e.param === undefined && !e.message.startsWith(`${spec.name}:`)) {
        throw new TemplateParamError(`${spec.name}: ${e.message}`);
      }
      throw e;
    }
    const { dsl, supports, title } = defined;
    const envelope = completeEnvelope(defined.envelope, p);
    const program = parseDslOrThrow(dsl.join('\n'));
    const label =
      title ??
      `${spec.name} ${formatLength(num(p, 'span'))}${'pitch' in p ? ` ${formatPitch(num(p, 'pitch'))}` : ''}`;
    return {
      name: label,
      envelope,
      nodes: program.nodes,
      members: program.members,
      ...(supports ? { supports } : {}),
      defaults: {
        spacing: num(p, 'spacing'),
        topChordSection: p.topChordSection as SectionId,
        bottomChordSection: p.bottomChordSection as SectionId,
        webSection: p.webSection as SectionId,
        topChordLumber: p.topChordLumber as string,
        bottomChordLumber: p.bottomChordLumber as string,
        webLumber: p.webLumber as string,
        bearingWidth: typeof p.bearingWidth === 'number' ? p.bearingWidth : 3.5,
      },
    };
  };

  return {
    id: spec.id,
    name: spec.name,
    description: spec.description,
    paramSchema,
    definition,
    normalize: (next, prev) => (spec.normalize ? spec.normalize({ ...next }, prev) : { ...next }),
    build(input = {}) {
      const def = definition(input);
      try {
        return numberTruss(buildTruss(def).model);
      } catch (e) {
        if (e instanceof DiagnosticError) throw new TemplateParamError(`${spec.name}: ${e.message}`);
        throw e;
      }
    },
  };
}
