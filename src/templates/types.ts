import type { TrussDefinition } from '@/geometry';
import type { TrussModel } from '@/model/types';
import type { UnitKind } from '@/units';

/** Parameter values are plain JSON. Internal units: lengths in inches, pitches in radians, percents as 0..100. */
export type ParamValue = number | string | boolean;
export type TemplateParams = Record<string, ParamValue>;

interface ParamBase {
  /** Label for the generated form. */
  title: string;
  description?: string;
  /** Show this field only while another numeric parameter is within [min, max] (forms only). */
  visibleWhen?: { param: string; min?: number; max?: number };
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
