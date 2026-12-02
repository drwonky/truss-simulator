import {
  LB_PER_KIP,
  N_PER_LB,
  PLF_PER_KNPM,
  PSF_PER_KPA,
  PSF_PER_PSI,
  PSI_PER_MPA,
} from './constants';
import { Cursor, normalizeQuotes, readValue, trimNumber, withThousands } from './number';
import { UnitParseError, tryParse, type ParseResult } from './errors';
import { DEFAULT_UNIT_SYSTEM, type UnitSystem } from './types';

/**
 * Parse "<number> <unit>" where the unit is looked up (case-insensitively, whitespace removed) in
 * `units`. A bare number uses `bareUnit`. Returns the value converted by the unit's factor.
 */
function parseWithUnits(
  input: string,
  what: string,
  units: Record<string, number>,
  bareUnit: string,
): number {
  const text = normalizeQuotes(input).trim();
  if (text === '') throw new UnitParseError(`Empty ${what}`, input, 0);
  const c: Cursor = new Cursor(text, input);
  let sign = 1;
  if (c.peek() === '-') {
    sign = -1;
    c.pos++;
  } else if (c.peek() === '+') {
    c.pos++;
  }
  c.skipWs();
  const thousands = c.match(/\d{1,3}(?:,\d{3})+(?:\.\d*)?/);
  const value = thousands ? Number(thousands[0].replace(/,/g, '')) : readValue(c);
  if (value === null) c.fail(`Expected a number but found "${c.peek() || 'end of text'}"`);
  c.skipWs();
  const unitText = c.text.slice(c.pos).replace(/\s+/g, '').replace(/²/g, '2').toLowerCase();
  const key = unitText === '' ? bareUnit : unitText;
  const factor = units[key];
  if (factor === undefined) {
    throw new UnitParseError(
      `Unknown ${what} unit "${c.text.slice(c.pos).trim()}"; expected one of ${Object.keys(units)
        .filter((k) => !k.includes('^'))
        .slice(0, 8)
        .join(', ')}`,
      input,
      c.pos,
    );
  }
  return sign * value * factor;
}

/* ------------------------------------------------------------------ */
/* Force: internal pounds                                              */
/* ------------------------------------------------------------------ */

const FORCE_UNITS: Record<string, number> = {
  lb: 1,
  lbs: 1,
  lbf: 1,
  '#': 1,
  pound: 1,
  pounds: 1,
  k: LB_PER_KIP,
  kip: LB_PER_KIP,
  kips: LB_PER_KIP,
  n: 1 / N_PER_LB,
  kn: 1000 / N_PER_LB,
};

/** Parse a force into pounds: "1200 lb", "1.2 kip", "5kN", "100 N". Bare number = pounds. */
export function parseForce(input: string): number {
  return parseWithUnits(input, 'force', FORCE_UNITS, 'lb');
}
export const tryParseForce = (input: string): ParseResult<number> => tryParse(() => parseForce(input));

export function formatForce(pounds: number, system: UnitSystem = DEFAULT_UNIT_SYSTEM): string {
  if (system === 'metric') {
    const n = pounds * N_PER_LB;
    return Math.abs(n) >= 1000
      ? `${withThousands(trimNumber(n / 1000, 2))} kN`
      : `${withThousands(trimNumber(n, 1))} N`;
  }
  return Math.abs(pounds) >= 10000
    ? `${withThousands(trimNumber(pounds / LB_PER_KIP, 2))} kip`
    : `${withThousands(trimNumber(pounds, 1))} lb`;
}

/* ------------------------------------------------------------------ */
/* Area load / pressure: internal psf                                  */
/* ------------------------------------------------------------------ */

const PRESSURE_UNITS: Record<string, number> = {
  psf: 1,
  'lb/ft2': 1,
  'lb/ft^2': 1,
  'lbf/ft2': 1,
  psi: PSF_PER_PSI,
  'lb/in2': PSF_PER_PSI,
  'lb/in^2': PSF_PER_PSI,
  kpa: PSF_PER_KPA,
  pa: PSF_PER_KPA / 1000,
  'kn/m2': PSF_PER_KPA,
  'kn/m^2': PSF_PER_KPA,
  'n/m2': PSF_PER_KPA / 1000,
  'n/m^2': PSF_PER_KPA / 1000,
};

/** Parse an area load into psf: "30 psf", "0.2 psi", "1.44 kPa". Bare number = psf. */
export function parsePressure(input: string): number {
  return parseWithUnits(input, 'pressure', PRESSURE_UNITS, 'psf');
}
export const tryParsePressure = (input: string): ParseResult<number> => tryParse(() => parsePressure(input));

export function formatPressure(psf: number, system: UnitSystem = DEFAULT_UNIT_SYSTEM): string {
  return system === 'metric'
    ? `${trimNumber(psf / PSF_PER_KPA, 2)} kPa`
    : `${withThousands(trimNumber(psf, 2))} psf`;
}

/* ------------------------------------------------------------------ */
/* Line load: internal plf                                             */
/* ------------------------------------------------------------------ */

const LINE_UNITS: Record<string, number> = {
  plf: 1,
  'lb/ft': 1,
  'lbf/ft': 1,
  pli: 12,
  'lb/in': 12,
  'kn/m': PLF_PER_KNPM,
  'n/m': PLF_PER_KNPM / 1000,
};

/** Parse a line load into plf: "120 plf", "10 lb/in", "1.75 kN/m". Bare number = plf. */
export function parseLinearLoad(input: string): number {
  return parseWithUnits(input, 'line load', LINE_UNITS, 'plf');
}
export const tryParseLinearLoad = (input: string): ParseResult<number> => tryParse(() => parseLinearLoad(input));

export function formatLinearLoad(plf: number, system: UnitSystem = DEFAULT_UNIT_SYSTEM): string {
  return system === 'metric'
    ? `${trimNumber(plf / PLF_PER_KNPM, 3)} kN/m`
    : `${withThousands(trimNumber(plf, 2))} plf`;
}

/* ------------------------------------------------------------------ */
/* Stress: internal psi                                                */
/* ------------------------------------------------------------------ */

const STRESS_UNITS: Record<string, number> = {
  psi: 1,
  'lb/in2': 1,
  'lb/in^2': 1,
  ksi: 1000,
  psf: 1 / PSF_PER_PSI,
  mpa: PSI_PER_MPA,
  kpa: PSI_PER_MPA / 1000,
  pa: PSI_PER_MPA / 1e6,
  'n/mm2': PSI_PER_MPA,
  'n/mm^2': PSI_PER_MPA,
};

/** Parse a stress into psi: "1,350 psi", "1.35 ksi", "9.3 MPa". Bare number = psi. */
export function parseStress(input: string): number {
  return parseWithUnits(input, 'stress', STRESS_UNITS, 'psi');
}
export const tryParseStress = (input: string): ParseResult<number> => tryParse(() => parseStress(input));

export function formatStress(psi: number, system: UnitSystem = DEFAULT_UNIT_SYSTEM): string {
  return system === 'metric'
    ? `${trimNumber(psi / PSI_PER_MPA, 2)} MPa`
    : `${withThousands(trimNumber(psi, 1))} psi`;
}
