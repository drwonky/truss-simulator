/**
 * Load combinations (PLAN.md section 7): ASCE 7-22 ASD basic combinations, expanded for the load
 * cases actually present, with the NDS load duration factor CD per combination.
 *
 * Wind and seismic combinations are intentionally omitted here: W (and E) enter with the
 * environment phase (PLAN.md section 9), which will add combinations such as
 * D + 0.6W and 0.6D + 0.6W to this set (or a sibling set) without touching the expansion below.
 */
import type { AnalysisLoad, LoadCase, LoadCaseId } from '@/model/types';
import type { CombinationTerm, Combination, ComboSet, CombineLoads } from '@/analysis/types';
import { comboSetRegistry } from '@/core/registries';

export const ASCE7_ASD_ID = 'asce7-22-asd';

/** NDS load duration factors (NDS 2.3.2): permanent 0.9, occupancy 1.0, snow 1.15, roof live/construction 1.25. */
export const CD_DEAD = 0.9;
export const CD_LIVE = 1.0;
export const CD_SNOW = 1.15;
export const CD_ROOF_LIVE = 1.25;

/** CD for the set of case types in a combination; the shortest-duration load governs. */
export function loadDurationFactor(types: readonly LoadCaseId[]): number {
  if (types.includes('Lr')) return CD_ROOF_LIVE;
  if (types.includes('S')) return CD_SNOW;
  if (types.includes('L')) return CD_LIVE;
  return CD_DEAD;
}

function makeCombo(
  terms: CombinationTerm[],
  variants: Partial<Record<LoadCaseId, string>>,
  variantSuffix: string,
): Combination {
  const text = terms
    .map((t) => (t.factor === 1 ? t.type : `${t.factor}${t.type}`))
    .join('+');
  const hasVariant = Object.keys(variants).length > 0;
  return {
    id: text + variantSuffix,
    label: text.replace(/\+/g, ' + ') + variantSuffix,
    terms,
    ...(hasVariant ? { variants } : {}),
    CD: loadDurationFactor(terms.map((t) => t.type)),
  };
}

/** Snow variants available among the cases: the primary case plus any other case of type S. */
function snowVariants(cases: LoadCase[]): { caseId: string; suffix: string }[] {
  const out: { caseId: string; suffix: string }[] = [];
  for (const c of cases) {
    if (c.type !== 'S') continue;
    if (c.id === 'S') out.push({ caseId: c.id, suffix: '' });
    else if (c.id === 'S-unbalL') out.push({ caseId: c.id, suffix: ' (unbal. L)' });
    else if (c.id === 'S-unbalR') out.push({ caseId: c.id, suffix: ' (unbal. R)' });
    else out.push({ caseId: c.id, suffix: ` (${c.id})` });
  }
  return out;
}

/**
 * ASCE 7-22 section 2.4.1 ASD combinations (gravity only):
 *   D;  D + L;  D + (Lr or S);  D + 0.75L + 0.75(Lr or S).
 * Only case types present are used; "Lr or S" expands to separate combinations (Lr, balanced S,
 * and each unbalanced S variant). The 0.75 combination needs L as well as a roof load.
 */
export function expandAsdCombinations(cases: LoadCase[]): Combination[] {
  const has = (t: LoadCaseId): boolean => cases.some((c) => c.type === t);
  const hasD = has('D');
  const hasL = has('L');
  const d: CombinationTerm[] = hasD ? [{ type: 'D', factor: 1 }] : [];

  const out: Combination[] = [];
  if (hasD) out.push(makeCombo(d, {}, ''));
  if (hasL) out.push(makeCombo([...d, { type: 'L', factor: 1 }], {}, ''));

  // Roof alternatives: Lr (single case) and each snow variant.
  const roof: { type: LoadCaseId; variants: Partial<Record<LoadCaseId, string>>; suffix: string }[] = [];
  if (has('Lr')) roof.push({ type: 'Lr', variants: {}, suffix: '' });
  for (const v of snowVariants(cases)) {
    roof.push({ type: 'S', variants: v.caseId === 'S' ? {} : { S: v.caseId }, suffix: v.suffix });
  }

  for (const r of roof) {
    out.push(makeCombo([...d, { type: r.type, factor: 1 }], r.variants, r.suffix));
  }
  if (hasL) {
    for (const r of roof) {
      out.push(
        makeCombo([...d, { type: 'L', factor: 0.75 }, { type: r.type, factor: 0.75 }], r.variants, r.suffix),
      );
    }
  }
  return out;
}

export const asce7AsdComboSet: ComboSet = {
  id: ASCE7_ASD_ID,
  label: 'ASCE 7-22 ASD (gravity)',
  expand: expandAsdCombinations,
};

/** Register the built-in combination sets in comboSetRegistry. Safe to call more than once. */
export function registerComboSets(): void {
  if (!comboSetRegistry.has(asce7AsdComboSet.id)) comboSetRegistry.register(asce7AsdComboSet);
}

function scaleLoad(load: AnalysisLoad, f: number): AnalysisLoad {
  switch (load.kind) {
    case 'nodal':
      return {
        ...load,
        fx: load.fx * f,
        fy: load.fy * f,
        ...(load.mz === undefined ? {} : { mz: load.mz * f }),
      };
    case 'distributed':
      return { ...load, wStart: load.wStart * f, wEnd: load.wEnd * f };
    case 'elementPoint':
      return { ...load, fx: load.fx * f, fy: load.fy * f };
    case 'initialStrain':
      return { ...load, strain: load.strain * f };
  }
}

/**
 * Loads of a combination: every load of each referenced case scaled by the term factor. A term's
 * case is `combo.variants[type]` if given (throws if no such case), else the case with id = type,
 * else the first case of that type. A type with no case contributes nothing.
 */
export const combineLoads: CombineLoads = (combo, cases) => {
  const out: AnalysisLoad[] = [];
  for (const term of combo.terms) {
    const variantId = combo.variants?.[term.type];
    let c: LoadCase | undefined;
    if (variantId !== undefined) {
      c = cases.find((x) => x.id === variantId);
      if (!c) throw new Error(`Combination "${combo.id}": load case "${variantId}" not found`);
    } else {
      c = cases.find((x) => x.id === term.type) ?? cases.find((x) => x.type === term.type);
    }
    if (!c) continue;
    for (const load of c.loads) out.push(scaleLoad(load, term.factor));
  }
  return out;
};
