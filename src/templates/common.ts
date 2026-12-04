import { numberTruss } from '@/model/numbering';
import { DiagnosticError } from '@/model/diagnostics';
import {
  buildTruss,
  parseDslOrThrow,
  type EnvelopeParams,
  type SupportDef,
  type TrussDefinition,
} from '@/geometry';
import { lumberChoices } from '@/data/lumberLabel';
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
  omit?: string[];
} = {}): Record<string, ParamSpec> {
  const all: Record<string, ParamSpec> = {
    span: {
      type: 'number',
      title: 'Span',
      description: 'Bearing to bearing',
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
      description: 'Horizontal overhang beyond each bearing',
      unit: 'length',
      default: 24,
      minimum: 0,
      maximum: 96,
      step: 1,
    },
    heelHeight: {
      type: 'number',
      title: 'Heel height',
      description: 'Vertical depth at the bearing (raise it for an energy heel)',
      unit: 'length',
      default: 3.5,
      minimum: 0,
      maximum: 48,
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

export interface CommonValues {
  span: number;
  overhang: number;
  heelHeight: number;
}

/** The three key-point definitions every template starts with, plus overhang tails when present. */
export function baseNodes(p: { overhang: number }): string[] {
  return [
    'heelL = support(left)',
    'heelR = support(right)',
    'peak = apex',
    ...(p.overhang > 0 ? ['tailL = onChord(tailLeft, 100%)', 'tailR = onChord(tailRight, 100%)'] : []),
  ];
}

/**
 * Top chord lines for a symmetric gable. `leftMid` are the nodes between heelL and peak (ordered
 * from the heel); `rightMid` the nodes between peak and heelR (ordered from the peak).
 */
export function topChordLines(p: { overhang: number }, leftMid: string[], rightMid: string[]): string[] {
  const tail = p.overhang > 0;
  return [
    `chord TCL: ${[...(tail ? ['tailL'] : []), 'heelL', ...leftMid, 'peak'].join(' - ')}`,
    `chord TCR: ${['peak', ...rightMid, 'heelR', ...(tail ? ['tailR'] : [])].join(' - ')}`,
  ];
}

/** Envelope for the common case: one pitch, symmetric overhangs, flat bottom chord. */
export function baseEnvelope(p: { span: number; pitch: number; overhang: number; heelHeight: number }): EnvelopeParams {
  return {
    span: p.span,
    leftPitch: p.pitch,
    leftOverhang: p.overhang,
    rightOverhang: p.overhang,
    heelHeight: p.heelHeight,
  };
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
    const { envelope, dsl, supports, title } = spec.define(p);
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
