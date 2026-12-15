/** Number and length formatting shared by the report sections (plain text, imperial). */
import { formatLength, trimNumber, withThousands } from '@/units';

/** Integer with thousands separators: 12345.6 -> "12,346". */
export const n0 = (v: number): string => (Number.isFinite(v) ? withThousands(trimNumber(v, 0)) : v > 0 ? 'inf' : '-inf');
/** Fixed decimals with thousands separators. */
export const nd = (v: number, d: number): string => (Number.isFinite(v) ? withThousands(v.toFixed(d)) : v > 0 ? 'inf' : '-inf');
export const n1 = (v: number): string => nd(v, 1);
export const n2 = (v: number): string => nd(v, 2);
export const n3 = (v: number): string => nd(v, 3);
/** Ratio as a two-decimal number (a stress or capacity index). */
export const ratio = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : 'inf');
/** Percent of capacity. */
export const pct = (v: number): string => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : 'inf');
/** Pass / fail word used in every check table. */
export const okText = (ok: boolean): string => (ok ? 'OK' : 'FAILS');
/** Signed number with explicit plus: 12 -> "+12", -4 -> "-4". */
export const signed = (v: number, d = 0): string => (v > 0 ? `+${nd(v, d)}` : nd(v, d));

/** Inches as feet-inches to the sixteenth: 150.5 -> 12'-6 1/2". */
export const ftIn = (inches: number): string => formatLength(inches);
/** Inches as decimal inches: 150.5 -> 150.50". */
export const inch = (inches: number, d = 2): string => `${nd(inches, d)}"`;
/** Degrees from radians. */
export const deg = (rad: number, d = 1): string => `${nd((rad * 180) / Math.PI, d)}°`;
/** Rise per 12 from a slope angle in radians, e.g. "6.00/12". */
export const riseOver12 = (rad: number): string => `${nd(Math.tan(rad) * 12, 2)}/12`;
/** ISO date (yyyy-mm-dd) in the local time zone. */
export function isoDate(d: Date): string {
  const p = (v: number): string => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
