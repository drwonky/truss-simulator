import { formatAngle, formatPitch, parseAngle, parsePitch } from './angle';
import { UnitParseError } from './errors';
import { formatLength, parseLength } from './length';
import {
  formatForce,
  formatLinearLoad,
  formatPressure,
  formatStress,
  parseForce,
  parseLinearLoad,
  parsePressure,
  parseStress,
} from './loads';
import { Cursor, normalizeQuotes, readValue, trimNumber } from './number';
import { DEFAULT_UNIT_SYSTEM, type UnitSystem } from './types';

/**
 * Semantic kind of a number, used by parameter schemas so a form can pick the right parser and
 * formatter. Internal representation per kind:
 * length = inches, pitch/angle = radians, force = lb, pressure = psf, linearLoad = plf,
 * stress = psi, percent = the percent number (33.3 for "33.3%"), count/none = the plain number.
 */
export type UnitKind =
  | 'length'
  | 'pitch'
  | 'angle'
  | 'force'
  | 'pressure'
  | 'linearLoad'
  | 'stress'
  | 'percent'
  | 'count'
  | 'none';

/** Parse "33.3%" or "33.3" into the percent number 33.3. */
export function parsePercent(input: string): number {
  const text = normalizeQuotes(input).trim();
  if (text === '') throw new UnitParseError('Empty percentage', input, 0);
  const c: Cursor = new Cursor(text, input);
  let sign = 1;
  if (c.peek() === '-') {
    sign = -1;
    c.pos++;
  } else if (c.peek() === '+') {
    c.pos++;
  }
  c.skipWs();
  const v = readValue(c);
  if (v === null) c.fail(`Expected a number but found "${c.peek() || 'end of text'}"`);
  c.skipWs();
  c.match(/%/);
  c.skipWs();
  if (!c.done) c.fail(`Unexpected "${c.text.slice(c.pos)}" after percentage`);
  return sign * v;
}

export function formatPercent(percent: number, decimals = 2): string {
  return `${trimNumber(percent, decimals)}%`;
}

/** Parse text according to a unit kind. Throws UnitParseError. */
export function parseQuantity(kind: UnitKind, input: string): number {
  switch (kind) {
    case 'length':
      return parseLength(input);
    case 'pitch':
      return parsePitch(input);
    case 'angle':
      return parseAngle(input);
    case 'force':
      return parseForce(input);
    case 'pressure':
      return parsePressure(input);
    case 'linearLoad':
      return parseLinearLoad(input);
    case 'stress':
      return parseStress(input);
    case 'percent':
      return parsePercent(input);
    case 'count':
    case 'none': {
      const n = Number(input.trim());
      if (input.trim() === '' || !Number.isFinite(n)) {
        throw new UnitParseError(`Expected a number but found "${input.trim()}"`, input, 0);
      }
      return n;
    }
  }
}

/** Format a value of the given kind for display. */
export function formatQuantity(kind: UnitKind, value: number, system: UnitSystem = DEFAULT_UNIT_SYSTEM): string {
  switch (kind) {
    case 'length':
      return formatLength(value, { system });
    case 'pitch':
      return formatPitch(value, { system });
    case 'angle':
      return formatAngle(value, 2);
    case 'force':
      return formatForce(value, system);
    case 'pressure':
      return formatPressure(value, system);
    case 'linearLoad':
      return formatLinearLoad(value, system);
    case 'stress':
      return formatStress(value, system);
    case 'percent':
      return formatPercent(value);
    case 'count':
    case 'none':
      return trimNumber(value, 6);
  }
}
