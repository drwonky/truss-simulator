import type { AnalysisLoad, LoadCase, TrussModel } from '@/model/types';
import type { Combination, CombineLoads } from '@/analysis';
import { getTemplate } from '@/templates';

export function build(id: string, params: Record<string, number | string | boolean> = {}): TrussModel {
  const t = getTemplate(id);
  if (!t) throw new Error(`no template ${id}`);
  return t.build(params);
}

/** Pitch (radians) for a rise per 12 of run. */
export const pitchOf = (rise: number): number => Math.atan(rise / 12);

export function scaleLoad(ld: AnalysisLoad, f: number): AnalysisLoad {
  switch (ld.kind) {
    case 'nodal':
      return { ...ld, fx: ld.fx * f, fy: ld.fy * f, ...(ld.mz !== undefined ? { mz: ld.mz * f } : {}) };
    case 'distributed':
      return { ...ld, wStart: ld.wStart * f, wEnd: ld.wEnd * f };
    case 'elementPoint':
      return { ...ld, fx: ld.fx * f, fy: ld.fy * f };
    case 'initialStrain':
      return { ...ld, strain: ld.strain * f };
  }
}

/** Tiny stand-in for the loads agent's combiner: sum of (case loads x factor) by case type. */
export const combine: CombineLoads = (combo: Combination, cases: LoadCase[]) => {
  const out: AnalysisLoad[] = [];
  for (const term of combo.terms) {
    const wanted = combo.variants?.[term.type];
    const c = wanted ? cases.find((x) => x.id === wanted) : cases.find((x) => x.type === term.type);
    if (!c) continue;
    for (const ld of c.loads) out.push(scaleLoad(ld, term.factor));
  }
  return out;
};

export const combo = (id: string, ...terms: [Combination['terms'][number]['type'], number][]): Combination => ({
  id,
  label: id,
  terms: terms.map(([type, factor]) => ({ type, factor })),
  CD: 1,
});

/** A truss with every member pinned at both ends (pure bar model). */
export function pinned(truss: TrussModel): TrussModel {
  return { ...truss, members: truss.members.map((m) => ({ ...m, releaseStart: true, releaseEnd: true })) };
}
