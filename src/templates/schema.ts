import { TemplateParamError, type ParamSchema, type ParamSpec, type TemplateParams } from './types';

/** Default value of every parameter. */
export function defaultParams(schema: ParamSchema): TemplateParams {
  return Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, v.default]));
}

/** Check one value against its spec; returns the (possibly coerced) value or throws. */
function checkValue(key: string, spec: ParamSpec, value: unknown): number | string | boolean {
  switch (spec.type) {
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TemplateParamError(`${spec.title} must be a number`, key);
      }
      if (spec.type === 'integer' && !Number.isInteger(value)) {
        throw new TemplateParamError(`${spec.title} must be a whole number`, key);
      }
      if (spec.minimum !== undefined && value < spec.minimum - 1e-9) {
        throw new TemplateParamError(`${spec.title} must be at least ${spec.minimum} (got ${value})`, key);
      }
      if (spec.maximum !== undefined && value > spec.maximum + 1e-9) {
        throw new TemplateParamError(`${spec.title} must be at most ${spec.maximum} (got ${value})`, key);
      }
      return value;
    }
    case 'string':
      if (typeof value !== 'string' || !spec.enum.includes(value)) {
        throw new TemplateParamError(`${spec.title} must be one of ${spec.enum.join(', ')} (got ${JSON.stringify(value)})`, key);
      }
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') throw new TemplateParamError(`${spec.title} must be true or false`, key);
      return value;
  }
}

/**
 * Older saved parameter sets: `chordSection` (one size for both chords) maps to
 * `topChordSection` and `bottomChordSection` when the schema has them (explicit values win).
 */
export function migrateParams(schema: ParamSchema, input: Partial<TemplateParams>): Partial<TemplateParams> {
  if (!('chordSection' in input) || 'chordSection' in schema.properties) return input;
  const { chordSection, ...rest } = input;
  const out: Partial<TemplateParams> = { ...rest };
  for (const k of ['topChordSection', 'bottomChordSection']) {
    if (k in schema.properties && out[k] === undefined) out[k] = chordSection;
  }
  return out;
}

/**
 * Fill in defaults and validate against the schema. Unknown keys and out-of-range values throw
 * TemplateParamError (with the offending key in `.param`).
 */
export function resolveParams(schema: ParamSchema, rawInput: Partial<TemplateParams> = {}): TemplateParams {
  const input = migrateParams(schema, rawInput);
  for (const key of Object.keys(input)) {
    if (!(key in schema.properties)) {
      throw new TemplateParamError(`Unknown parameter "${key}"; known parameters: ${Object.keys(schema.properties).join(', ')}`, key);
    }
  }
  const out: TemplateParams = {};
  for (const [key, spec] of Object.entries(schema.properties)) {
    const v = input[key];
    out[key] = checkValue(key, spec, v === undefined ? spec.default : v);
  }
  return out;
}
