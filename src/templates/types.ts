import type { TrussDefinition } from '@/geometry';
import type { TrussModel } from '@/model/types';
import type { UnitKind } from '@/units';

/** Parameter values are plain JSON. Internal units: lengths in inches, pitches in radians, percents as 0..100. */
export type ParamValue = number | string | boolean;
export type TemplateParams = Record<string, ParamValue>;

/** Another parameter's value is within [min, max] (numbers) or equals `equals`. */
export interface ParamCondition {
  param: string;
  min?: number;
  max?: number;
  equals?: ParamValue;
  /** The other parameter's value is anything but this. */
  notEquals?: ParamValue;
}

interface ParamBase {
  /** Label for the generated form. */
  title: string;
  description?: string;
  /** Section heading the field is listed under in forms (consecutive fields with the same group share one heading). */
  group?: string;
  /** Show this field only while the condition holds (forms only). */
  visibleWhen?: ParamCondition;
  /** Shown but greyed out (read-only) unless the condition holds (forms only). */
  enabledWhen?: ParamCondition;
}

export interface NumberParamSpec extends ParamBase {
  type: 'number' | 'integer';
  /** Semantic unit: tells a form how to parse and format the value (see @/units parseQuantity). */
  unit: UnitKind;
  default: number;
  minimum?: number;
  maximum?: number;
  /** Suggested stepper increment, in the parameter's internal units. */
  step?: number;
}

export interface EnumParamSpec extends ParamBase {
  type: 'string';
  enum: readonly string[];
  /** Optional display labels, parallel to `enum`. */
  enumLabels?: readonly string[];
  default: string;
  /**
   * Forms only: the options offered depend on another parameter (e.g. the wall thicknesses that exist for a
   * tube size). Returns the subset of `enum` to list for the other parameter's current value.
   */
  optionsFor?: { param: string; allowed(value: string): readonly string[] };
}

export interface BooleanParamSpec extends ParamBase {
  type: 'boolean';
  default: boolean;
}

export type ParamSpec = NumberParamSpec | EnumParamSpec | BooleanParamSpec;

/** JSON-schema-like description of a template's parameters; property order is the form order. */
export interface ParamSchema {
  type: 'object';
  properties: Record<string, ParamSpec>;
}

/** A catalog entry (see PLAN 5 and 9.1). Registered in templateRegistry. */
export interface Template {
  id: string;
  name: string;
  description: string;
  paramSchema: ParamSchema;
  /** Build a model. Missing parameters take their defaults; invalid ones throw TemplateParamError. */
  build(params?: Partial<TemplateParams>): TrussModel;
  /** The structured definition behind a build (envelope + node language), for the form and text views. */
  definition(params?: Partial<TemplateParams>): TrussDefinition;
  /**
   * Make parameter values explicit for a form: replace "automatic" placeholders with the values the
   * build actually uses, and reset dependent values when the parameter they depend on changes
   * (`prev` is the previous value set, if any). Returns the full value set.
   */
  normalize(next: TemplateParams, prev?: Partial<TemplateParams>): TemplateParams;
}

export class TemplateParamError extends Error {
  constructor(
    message: string,
    /** The offending parameter, when one is to blame. */
    readonly param?: string,
  ) {
    super(message);
    this.name = 'TemplateParamError';
  }
}
