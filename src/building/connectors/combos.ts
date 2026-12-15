/**
 * ASCE 7-22 load combinations for the building-level loads of the contract (D, L, Lr, S, W, E), for connectors:
 *  - ASD, section 2.4.1: used for the Simpson catalog connectors (allowable loads), 0.6W and 0.7E, with the
 *    uplift combinations 0.6D + 0.6W and 0.6D + 0.7E;
 *  - strength, section 2.3.1: used for the ACI 318 anchor and AISC base plate checks (phi Rn >= Ru).
 * Vertical earthquake effect Ev = 0.2 SDS D (12.4.2.2) is carried in the D coefficient: ASD (1 + 0.14 SDS) D and
 * (0.6 - 0.14 SDS) D with 0.7E; strength (1.2 + 0.2 SDS) D and (0.9 - 0.2 SDS) D with E. E is the horizontal
 * seismic effect Eh (Emh = Omega0 QE where the system requires it, already in the reaction).
 * W is the nominal wind (ASD 0.6W, strength 1.0W).
 * The reactions have fz positive up, so uplift is positive fz.
 */
import type { BuildingLoadType, LoadVector, LoadsByType } from '../contract';

export interface LoadCombo {
  name: string;
  factors: Partial<Record<BuildingLoadType, number>>;
  /** Wood load duration factor CD of the shortest duration load in the combination (NDS Table 2.3.2). */
  cd: number;
  hasW: boolean;
  hasE: boolean;
}

const combo = (name: string, factors: LoadCombo['factors'], cd: number): LoadCombo => ({ name, factors, cd, hasW: (factors.W ?? 0) !== 0, hasE: (factors.E ?? 0) !== 0 });

/** ASCE 7-22 2.4.1 basic ASD combinations (the 0.75 combinations included). */
export function asdCombos(sds = 0): LoadCombo[] {
  const evP = 1 + 0.14 * sds;
  const evN = 0.6 - 0.14 * sds;
  const evP75 = 1 + 0.105 * sds;
  return [
    combo('D', { D: 1 }, 0.9),
    combo('D + L', { D: 1, L: 1 }, 1.0),
    combo('D + Lr', { D: 1, Lr: 1 }, 1.25),
    combo('D + S', { D: 1, S: 1 }, 1.15),
    combo('D + 0.75L + 0.75Lr', { D: 1, L: 0.75, Lr: 0.75 }, 1.25),
    combo('D + 0.75L + 0.75S', { D: 1, L: 0.75, S: 0.75 }, 1.15),
    combo('D + 0.6W', { D: 1, W: 0.6 }, 1.6),
    combo('D + 0.75(0.6W) + 0.75L + 0.75Lr', { D: 1, W: 0.45, L: 0.75, Lr: 0.75 }, 1.6),
    combo('D + 0.75(0.6W) + 0.75L + 0.75S', { D: 1, W: 0.45, L: 0.75, S: 0.75 }, 1.6),
    combo('0.6D + 0.6W', { D: 0.6, W: 0.6 }, 1.6),
    combo(sds > 0 ? '(1 + 0.14 SDS) D + 0.7E' : 'D + 0.7E', { D: evP, E: 0.7 }, 1.6),
    combo(sds > 0 ? '(1 + 0.105 SDS) D + 0.525E + 0.75L + 0.75S' : 'D + 0.75(0.7E) + 0.75L + 0.75S', { D: evP75, E: 0.525, L: 0.75, S: 0.75 }, 1.6),
    combo(sds > 0 ? '(0.6 - 0.14 SDS) D + 0.7E' : '0.6D + 0.7E', { D: evN, E: 0.7 }, 1.6),
  ];
}

/** ASCE 7-22 2.3.1 basic strength combinations. */
export function strengthCombos(sds = 0): LoadCombo[] {
  const evP = 1.2 + 0.2 * sds;
  const evN = 0.9 - 0.2 * sds;
  return [
    combo('1.4D', { D: 1.4 }, 0.9),
    combo('1.2D + 1.6L + 0.5Lr', { D: 1.2, L: 1.6, Lr: 0.5 }, 1),
    combo('1.2D + 1.6L + 0.5S', { D: 1.2, L: 1.6, S: 0.5 }, 1),
    combo('1.2D + 1.6Lr + 0.5W', { D: 1.2, Lr: 1.6, W: 0.5 }, 1.6),
    combo('1.2D + 1.6S + 0.5W', { D: 1.2, S: 1.6, W: 0.5 }, 1.6),
    combo('1.2D + W + L + 0.5Lr', { D: 1.2, W: 1, L: 1, Lr: 0.5 }, 1.6),
    combo('1.2D + W + L + 0.5S', { D: 1.2, W: 1, L: 1, S: 0.5 }, 1.6),
    combo('0.9D + W', { D: 0.9, W: 1 }, 1.6),
    combo(sds > 0 ? '(1.2 + 0.2 SDS) D + E + L + 0.2S' : '1.2D + E + L + 0.2S', { D: evP, E: 1, L: 1, S: 0.2 }, 1.6),
    combo(sds > 0 ? '(0.9 - 0.2 SDS) D + E' : '0.9D + E', { D: evN, E: 1 }, 1.6),
  ];
}

const ZERO: LoadVector = { fx: 0, fy: 0, fz: 0 };

/** Vector sum of the loads of a reaction for a combination. */
export function combine(loads: LoadsByType, c: LoadCombo): LoadVector {
  let fx = 0;
  let fy = 0;
  let fz = 0;
  for (const [type, factor] of Object.entries(c.factors) as [BuildingLoadType, number][]) {
    const v = loads[type] ?? ZERO;
    fx += factor * v.fx;
    fy += factor * v.fy;
    fz += factor * v.fz;
  }
  return { fx, fy, fz };
}

export interface ComboDemand {
  combo: LoadCombo;
  /** Combined vector, lb (or plf). */
  v: LoadVector;
  /** Uplift (positive up), lb. */
  uplift: number;
  /** Download (positive down), lb. */
  down: number;
  /** Horizontal resultant, lb. */
  shear: number;
}

/** Demand of every combination for each set of loads (the reaction and its sign-reversed twin). */
export function comboDemands(sets: LoadsByType[], combos: LoadCombo[]): ComboDemand[] {
  const out: ComboDemand[] = [];
  for (const set of sets) {
    for (const c of combos) {
      const v = combine(set, c);
      out.push({ combo: c, v, uplift: Math.max(0, v.fz), down: Math.max(0, -v.fz), shear: Math.hypot(v.fx, v.fy) });
    }
  }
  return out;
}
