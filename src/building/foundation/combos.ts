/**
 * Load combinations for the foundation: the ASCE 7-22 allowable stress (ASD, section 2.4.1 and 2.4.5) set for
 * soil bearing, uplift, sliding and overturning, and the strength (LRFD, section 2.3.1 and 2.3.6) set for
 * the concrete design. Loads arrive unfactored by ASCE 7 type (see building/contract.ts); W is the wind at
 * strength level (ASD uses 0.6W) and E the seismic effect (ASD uses 0.7E).
 */
import type { BuildingLoadType, LoadVector, LoadsByType } from '../contract';
import type { MomentsByType, PointMoment } from './types';

export interface Combo {
  id: string;
  /** Factor on each load type (D included). */
  terms: Partial<Record<BuildingLoadType, number>>;
}

const T = (id: string, terms: Combo['terms']): Combo => ({ id, terms });

/** ASD combinations; sds adjusts the dead load factor of the seismic combinations (0.2 SDS vertical effect times 0.7). */
export function asdCombos(sds: number): Combo[] {
  return [
    T('D', { D: 1 }),
    T('D + L', { D: 1, L: 1 }),
    T('D + Lr', { D: 1, Lr: 1 }),
    T('D + S', { D: 1, S: 1 }),
    T('D + 0.75L + 0.75Lr', { D: 1, L: 0.75, Lr: 0.75 }),
    T('D + 0.75L + 0.75S', { D: 1, L: 0.75, S: 0.75 }),
    T('D + 0.6W', { D: 1, W: 0.6 }),
    T('D + 0.75L + 0.45W + 0.75Lr', { D: 1, L: 0.75, W: 0.45, Lr: 0.75 }),
    T('D + 0.75L + 0.45W + 0.75S', { D: 1, L: 0.75, W: 0.45, S: 0.75 }),
    // The same without L: the building has no floor live load, and a combination with a load type that is absent is skipped, so these are the roof cases.
    T('D + 0.45W + 0.75Lr', { D: 1, W: 0.45, Lr: 0.75 }),
    T('D + 0.45W + 0.75S', { D: 1, W: 0.45, S: 0.75 }),
    T('(1+0.14SDS)D + 0.7E', { D: 1 + 0.14 * sds, E: 0.7 }),
    T('(1+0.10SDS)D + 0.525E + 0.75L + 0.75S', { D: 1 + 0.1 * sds, E: 0.525, L: 0.75, S: 0.75 }),
    T('(1+0.10SDS)D + 0.525E + 0.75S', { D: 1 + 0.1 * sds, E: 0.525, S: 0.75 }),
    T('0.6D + 0.6W', { D: 0.6, W: 0.6 }),
    T('(0.6-0.14SDS)D + 0.7E', { D: 0.6 - 0.14 * sds, E: 0.7 }),
  ];
}

/** Strength combinations (ASCE 7-22 2.3.1, 2.3.6) for the concrete design. */
export function lrfdCombos(sds: number): Combo[] {
  return [
    T('1.4D', { D: 1.4 }),
    T('1.2D + 1.6L + 0.5Lr', { D: 1.2, L: 1.6, Lr: 0.5 }),
    T('1.2D + 1.6L + 0.5S', { D: 1.2, L: 1.6, S: 0.5 }),
    T('1.2D + 1.6Lr + L', { D: 1.2, Lr: 1.6, L: 1 }),
    T('1.2D + 1.6S + L', { D: 1.2, S: 1.6, L: 1 }),
    // The same without L: the building has no floor live load, and a combination with a load type that is absent is skipped, so without these the roof load (snow, roof live) would never be factored with the dead load.
    T('1.2D + 1.6Lr', { D: 1.2, Lr: 1.6 }),
    T('1.2D + 1.6S', { D: 1.2, S: 1.6 }),
    T('1.2D + W + 0.5Lr', { D: 1.2, W: 1, Lr: 0.5 }),
    T('1.2D + W + 0.5S', { D: 1.2, W: 1, S: 0.5 }),
    T('(1.2+0.2SDS)D + E', { D: 1.2 + 0.2 * sds, E: 1 }),
    T('(1.2+0.2SDS)D + E + 0.2S', { D: 1.2 + 0.2 * sds, E: 1, S: 0.2 }),
    T('1.2D + W + L + 0.5Lr', { D: 1.2, W: 1, L: 1, Lr: 0.5 }),
    T('1.2D + W + L + 0.5S', { D: 1.2, W: 1, L: 1, S: 0.5 }),
    T('(1.2+0.2SDS)D + E + L + 0.2S', { D: 1.2 + 0.2 * sds, E: 1, L: 1, S: 0.2 }),
    T('0.9D + W', { D: 0.9, W: 1 }),
    T('(0.9-0.2SDS)D + E', { D: 0.9 - 0.2 * sds, E: 1 }),
  ];
}

/** A load combination evaluated on one set of loads. fz positive up; dFac is the factor on the dead load in the combination. */
export interface ComboLoad {
  id: string;
  /** Which sign of W / E: 'W/E' as given or 'reversed'. */
  variant: 'as-given' | 'reversed';
  fx: number;
  fy: number;
  fz: number;
  dFac: number;
  hasLateral: boolean;
  /** Moment the base passes to the footing (fixed bases), in-lb, about x and y. */
  mx: number;
  my: number;
}

const ZERO: LoadVector = { fx: 0, fy: 0, fz: 0 };

/** Sum of load sets (e.g. several posts), scaled by `scale` (e.g. a length in ft for plf loads). */
export function sumLoads(sets: LoadsByType[], scale = 1): LoadsByType {
  const out: LoadsByType = {};
  for (const set of sets) {
    for (const [k, v] of Object.entries(set) as [BuildingLoadType, LoadVector][]) {
      const cur = out[k] ?? { ...ZERO };
      out[k] = { fx: cur.fx + v.fx * scale, fy: cur.fy + v.fy * scale, fz: cur.fz + v.fz * scale };
    }
  }
  return out;
}

/** Evaluate every combination that is defined for the load types present, for each sign variant of W and E. */
export function evaluate(combos: Combo[], loads: LoadsByType, reversed?: LoadsByType, moments?: PointMoment): ComboLoad[] {
  const out: ComboLoad[] = [];
  const variants: { v: ComboLoad['variant']; set: LoadsByType; mom: MomentsByType }[] = [{ v: 'as-given', set: loads, mom: moments?.loads ?? {} }];
  if (reversed) variants.push({ v: 'reversed', set: { ...loads, ...reversed }, mom: moments?.reversed ?? moments?.loads ?? {} });
  for (const c of combos) {
    const types = Object.keys(c.terms) as BuildingLoadType[];
    const lateral = types.includes('W') || types.includes('E');
    for (const { v, set, mom } of variants) {
      // Skip a combination when a load type it needs is absent (so D + L is not repeated as D).
      if (types.some((t) => t !== 'D' && !set[t])) continue;
      if (types.includes('D') && !set.D && types.length === 1) continue;
      if (v === 'reversed' && !lateral) continue;
      let fx = 0;
      let fy = 0;
      let fz = 0;
      let mx = 0;
      let my = 0;
      for (const t of types) {
        const f = c.terms[t] ?? 0;
        const m = mom[t];
        if (m) {
          mx += f * m.mx;
          my += f * m.my;
        }
        const l = set[t];
        if (!l) continue;
        fx += f * l.fx;
        fy += f * l.fy;
        fz += f * l.fz;
      }
      out.push({ id: c.id, variant: v, fx, fy, fz, dFac: c.terms.D ?? 0, hasLateral: lateral, mx, my });
    }
  }
  return out;
}

export const comboName = (c: ComboLoad): string => (c.variant === 'reversed' ? `${c.id} (W/E reversed)` : c.id);
