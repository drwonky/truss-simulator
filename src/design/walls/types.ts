/**
 * Shared types of the wall force calculator (src/design/walls): the truss reactions seen from a
 * wall, and the check items every wall design reports. Units: inches, pounds, psi (plf and psf
 * only in the load summary).
 */

/** One load combination as the wall sees it: the reaction of one truss on this wall. */
export interface WallCombo {
  id: string;
  label: string;
  /** NDS load duration factor of the combination (shortest-duration load). */
  CD: number;
  /** Downward reaction of one truss at this bearing, lb (0 when the truss only lifts). */
  reaction: number;
}

/** A combination's reaction expressed as a load on the wall. */
export interface WallGoverning {
  combo: string;
  CD: number;
  /** Reaction of one truss, lb. */
  reaction: number;
  /** Line load on the wall = reaction / truss spacing, lb per ft. */
  plf: number;
}

/** The truss loads on one bearing wall (one support of the truss). */
export interface WallLoad {
  /** Truss support node id. */
  node: string;
  point: number | null;
  /** 'Left wall', 'Right wall', 'Interior wall'. */
  name: string;
  /** Horizontal position of the bearing, in. */
  x: number;
  /** Truss spacing on center, in. */
  spacing: number;
  /** Thickness of the truss bottom chord at the bearing (in): its footprint along the wall. */
  bearingThickness: number;
  combos: WallCombo[];
  /** Reactions of one truss under single load types: dead alone, snow alone, roof live alone (lb; 0 when absent). */
  dead: number;
  snow: number;
  roofLive: number;
  /** Largest live-type reaction on top of the dead load, lb (for deflection). */
  live: number;
  /** Combination that governs the duration-adjusted demand (largest reaction / CD). */
  governing: WallGoverning;
  /** Combination with the largest reaction. */
  max: WallGoverning;
  /** Largest horizontal reaction of one truss over all combinations, lb (outward push on the wall; 0 for trusses with a ceiling tie). */
  thrust: number;
  deadPlf: number;
  snowPlf: number;
  /** Largest uplift of any combination, lb (a hold-down matter, not a wall load). */
  uplift: number;
}

/** One check of a wall design: a demand against a capacity, as a utilization ratio. */
export interface CheckItem {
  id: string;
  label: string;
  /** Demand / capacity of the governing combination (1 = at the limit, over 1 fails). Infinity when it cannot be built. */
  ratio: number;
  /** Combination that governs, when the check depends on the combination. */
  combo?: string;
  /** Plain numbers, e.g. "fc 324 psi against Fc' 540 psi". */
  detail: string;
}

export const OK_TOLERANCE = 1e-9;
export const itemOk = (i: Pick<CheckItem, 'ratio'>): boolean => i.ratio <= 1 + OK_TOLERANCE;

export const worstItem = (items: CheckItem[]): CheckItem =>
  items.reduce((a, b) => (b.ratio > a.ratio ? b : a), items[0]!);

/** Inches as feet-and-fractions text: 11.875 -> "11-7/8". */
export function inchesText(v: number): string {
  const whole = Math.floor(v + 1e-9);
  let sixteenths = Math.round((v - whole) * 16);
  let w = whole;
  if (sixteenths === 16) {
    w += 1;
    sixteenths = 0;
  }
  if (sixteenths === 0) return String(w);
  let num = sixteenths;
  let den = 16;
  while (num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  return w > 0 ? `${w}-${num}/${den}` : `${num}/${den}`;
}

/** Short lowercase names of the check items, for mid-sentence use ("governed by beam bending"). */
const SHORT: Record<string, string> = {
  bending: 'beam bending',
  shear: 'beam shear',
  'deflection-live': 'live load deflection',
  'deflection-total': 'total load deflection',
  'post-column': 'post buckling',
  bolts: 'the bolts',
  'ply-bearing': 'beam bearing on the notch shoulders',
  'shoulder-bearing': 'post end grain at the notch shoulders',
  'post-notch': 'the post net section at the notch',
  'beam-bearing': 'beam bearing on the post',
  'post-end-bearing': 'post end grain under the beam',
  'stud-column': 'stud buckling',
  'stud-bearing': 'stud bearing on the bottom plate',
  'truss-bearing': 'truss bearing on the top plate',
  'plate-bending': 'top plate bending',
  'plate-shear': 'top plate shear',
  'truss-bearing-web': 'the beam web under a truss',
  'post-web': 'the beam web at the post',
  'cap-bearing': 'beam bearing on the cap plate',
};
export const itemShort = (i: Pick<CheckItem, 'id' | 'label'>): string => SHORT[i.id] ?? i.label.toLowerCase();
