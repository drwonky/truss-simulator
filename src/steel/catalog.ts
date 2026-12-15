/**
 * The HSS catalog the template form offers: nominal sizes, wall thicknesses (gauge and fractional), and
 * the section ids used on truss members.
 *
 * Section id: `HSS{H}x{B}x{t}` with H the depth in the truss plane, B the width out of the plane and t the
 * nominal wall, all in inches ("HSS3x2x0.12"). A member's `lumber` field holds the steel grade id.
 */
import { getSteelGrade } from './grades';
import { hssSection, type HssSection } from './section';

export interface SteelSize {
  /** Form value: 'short x long' nominal outside dimensions in inches ('2x3', '1.5x1.5'). */
  id: string;
  label: string;
  /** Short and long side, in. */
  short: number;
  long: number;
}

const SIZE_LIST: [number, number][] = [
  [1, 1],
  [1, 2],
  [1.5, 1.5],
  [2, 2],
  [2, 3],
  [2, 4],
  [2, 6],
  [3, 3],
  [3, 4],
  [3, 5],
  [4, 4],
  [4, 6],
  [4, 8],
  [6, 6],
  [6, 8],
];

const fraction = (v: number): string => {
  if (v === 1.5) return '1-1/2';
  return String(v);
};

export const STEEL_SIZES: readonly SteelSize[] = SIZE_LIST.map(([s, l]) => ({
  id: `${s}x${l}`,
  label: `${fraction(s)} x ${fraction(l)} in`,
  short: s,
  long: l,
}));

export interface SteelWall {
  /** Form value: the nominal thickness in inches as text. */
  id: string;
  /** Nominal wall, in. */
  t: number;
  label: string;
}

export const STEEL_WALLS: readonly SteelWall[] = [
  { id: '0.065', t: 0.065, label: '16 ga (0.065 in)' },
  { id: '0.083', t: 0.083, label: '14 ga (0.083 in)' },
  { id: '0.095', t: 0.095, label: '13 ga (0.095 in)' },
  { id: '0.105', t: 0.105, label: '12 ga (0.105 in)' },
  { id: '0.12', t: 0.12, label: '11 ga (0.120 in)' },
  { id: '0.125', t: 0.125, label: '1/8 in (0.125)' },
  { id: '0.1875', t: 0.1875, label: '3/16 in (0.1875)' },
  { id: '0.25', t: 0.25, label: '1/4 in (0.250)' },
  { id: '0.3125', t: 0.3125, label: '5/16 in (0.3125)' },
  { id: '0.375', t: 0.375, label: '3/8 in (0.375)' },
  { id: '0.5', t: 0.5, label: '1/2 in (0.500)' },
];

/** The thickest wall a tube of this short side is made with (about a quarter-width: t / B <= 1/8). */
export const MAX_WALL_RATIO = 1 / 8;
/** The thinnest wall: the long side over t at most this (keeps walls out of the very slender range). */
export const MAX_SLENDER_LONG = 70;

/** Wall thicknesses (form values) that make sense for a size: thick enough not to be foil, thin enough to be a real tube. */
export function wallsForSize(sizeId: string): SteelWall[] {
  const s = STEEL_SIZES.find((x) => x.id === sizeId);
  if (!s) return [...STEEL_WALLS];
  return STEEL_WALLS.filter((w) => w.t <= s.short * MAX_WALL_RATIO + 1e-9 && s.long / w.t <= MAX_SLENDER_LONG + 1e-9);
}

/** The offered wall nearest to `wallId` for the size (used when a size change leaves the wall unavailable). */
export function nearestWall(sizeId: string, wallId: string): string {
  const list = wallsForSize(sizeId);
  const want = Number(wallId);
  if (list.length === 0) return wallId;
  return list.reduce((a, b) => (Math.abs(b.t - want) < Math.abs(a.t - want) ? b : a)).id;
}

export const num = (v: number): string => String(Math.round(v * 1e6) / 1e6);

/** Section id for a member: H in the plane of the truss, B out of it. */
export function steelSectionId(H: number, B: number, tNom: number): string {
  return `HSS${num(H)}x${num(B)}x${num(tNom)}`;
}

/** Section id from the form values (size 'short x long', wall); the long side goes in the truss plane unless `rotated`. */
export function steelSectionFromForm(sizeId: string, wallId: string, rotated = false): string {
  const s = STEEL_SIZES.find((x) => x.id === sizeId);
  if (!s) throw new Error(`Unknown steel size "${sizeId}"`);
  const t = Number(wallId);
  return rotated ? steelSectionId(s.short, s.long, t) : steelSectionId(s.long, s.short, t);
}

const ID_RE = /^HSS(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)x(\d*\.?\d+)$/;

export function isSteelSection(id: string): boolean {
  return ID_RE.test(id);
}

export function parseSteelSection(id: string): { H: number; B: number; t: number } {
  const m = ID_RE.exec(id);
  if (!m) throw new Error(`"${id}" is not a steel section id (HSS{H}x{B}x{t})`);
  return { H: Number(m[1]), B: Number(m[2]), t: Number(m[3]) };
}

const gaugeOf = (t: number): string | null => {
  const hit = STEEL_WALLS.find((w) => Math.abs(w.t - t) < 1e-6);
  if (!hit) return null;
  const m = /^(\d+) ga/.exec(hit.label);
  return m ? `${m[1]}ga` : null;
};

const FRAC: [number, string][] = [
  [0.125, '1/8'],
  [0.1875, '3/16'],
  [0.25, '1/4'],
  [0.3125, '5/16'],
  [0.375, '3/8'],
  [0.5, '1/2'],
];

/** "2x3x11ga" / "4x4x1/4" for a section id (short side first, as the form shows it). */
export function steelSizeText(id: string): string {
  const { H, B, t } = parseSteelSection(id);
  const gauge = gaugeOf(t);
  const frac = FRAC.find(([v]) => Math.abs(v - t) < 1e-6)?.[1];
  const tt = gauge ?? frac ?? num(t);
  const dims = [H, B].sort((a, b) => a - b).map(fraction);
  return `${dims.join('x')}x${tt}`;
}

/** Label of a member's steel: "HSS 2x3x11ga A500C" (with the grade id of the member's `lumber` field). */
export function steelLabel(id: string, gradeId: string): string {
  return `HSS ${steelSizeText(id)} ${steelGradeShort(gradeId)}`;
}

export function steelGradeShort(gradeId: string): string {
  switch (gradeId) {
    case 'a500c':
      return 'A500C';
    case 'a500b':
      return 'A500B';
    case 'a36':
      return 'A36';
    case 'a1085':
      return 'A1085';
    case 'a513':
      return 'A513';
    default:
      return gradeId;
  }
}

/** Section properties of a steel section id and grade id. */
export function steelProperties(id: string, gradeId: string): HssSection {
  const { H, B, t } = parseSteelSection(id);
  return hssSection(H, B, t, getSteelGrade(gradeId).tdesFactor);
}
