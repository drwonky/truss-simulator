import { UnitParseError } from './errors';

/** Format a number with at most `decimals` decimals, trimming trailing zeros ("-0" becomes "0"). */
export function trimNumber(value: number, decimals: number): string {
  const s = value.toFixed(decimals);
  const trimmed = s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  return trimmed === '-0' || trimmed === '' ? '0' : trimmed;
}

/** Group digits with commas: 1234567.5 -> "1,234,567.5". */
export function withThousands(text: string): string {
  const m = /^(-?)(\d+)(\..*)?$/.exec(text);
  if (!m) return text;
  const int = (m[2] ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${m[1] ?? ''}${int}${m[3] ?? ''}`;
}

const chars = (...codes: number[]): RegExp => new RegExp(`[${String.fromCharCode(...codes)}]`, 'g');
const SINGLE_PRIMES = chars(0x2032, 0x2019, 0x2018);
const DOUBLE_PRIMES = chars(0x2033, 0x201d, 0x201c);
const MINUS = chars(0x2212);
const NBSP = chars(0x00a0);

/** Map typographic quotes/primes, the Unicode minus and non-breaking spaces to their ASCII forms. */
export function normalizeQuotes(s: string): string {
  return s.replace(SINGLE_PRIMES, "'").replace(DOUBLE_PRIMES, '"').replace(MINUS, '-').replace(NBSP, ' ');
}

/** Minimal cursor over a string used by the quantity parsers. */
export class Cursor {
  pos = 0;
  constructor(readonly text: string, readonly original: string = text) {}

  get done(): boolean {
    return this.pos >= this.text.length;
  }

  skipWs(): void {
    while (this.pos < this.text.length && /\s/.test(this.text[this.pos] as string)) this.pos++;
  }

  peek(): string {
    return this.text[this.pos] ?? '';
  }

  /** Try a sticky regex at the current position; advance and return the match, or null. */
  match(re: RegExp): RegExpExecArray | null {
    const sticky = new RegExp(re.source, re.flags.includes('y') ? re.flags : re.flags + 'y');
    sticky.lastIndex = this.pos;
    const m = sticky.exec(this.text);
    if (m) this.pos += m[0].length;
    return m;
  }

  fail(message: string): never {
    throw new UnitParseError(message, this.original, this.pos);
  }
}

const NUM = String.raw`(?:\d+(?:\.\d*)?|\.\d+)`;

/**
 * Read an unsigned numeric value at the cursor: a decimal ("6.5"), a fraction ("1/2") or a mixed
 * number ("6 1/2"). Returns null if no number is present.
 */
export function readValue(c: Cursor): number | null {
  const mixed = c.match(/(\d+)[ \t]+(\d+)[ \t]*\/[ \t]*(\d+)(?![\d.])/);
  if (mixed) return mixedValue(c, mixed);
  const frac = c.match(/(\d+)[ \t]*\/[ \t]*(\d+)(?![\d.])/);
  if (frac) {
    const den = Number(frac[2]);
    if (den === 0) c.fail('Denominator of a fraction cannot be zero');
    return Number(frac[1]) / den;
  }
  const num = c.match(new RegExp(NUM));
  if (num) return Number(num[0]);
  return null;
}

function mixedValue(c: Cursor, m: RegExpExecArray): number {
  const den = Number(m[3]);
  if (den === 0) c.fail('Denominator of a fraction cannot be zero');
  return Number(m[1]) + Number(m[2]) / den;
}

export function checkFinite(c: Cursor, value: number): number {
  if (!Number.isFinite(value)) c.fail('Number is too large');
  return value;
}
