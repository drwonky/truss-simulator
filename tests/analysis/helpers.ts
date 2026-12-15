import type { AnalysisLoad, LoadCase, TrussModel } from '@/model/types';
import type { Combination, CombineLoads } from '@/analysis';
import { buildTruss } from '@/geometry';
import { numberTruss } from '@/model/numbering';
import { getTemplate, withCentreLineConvention } from '@/templates';

/**
 * A template built in the legacy CENTRE-LINE convention: the envelope is the working-line outline, the heel
 * joints are at x = 0 and x = span and the supports sit on them. The analysis tests were written against
 * hand calculations (method of joints on a pin-jointed truss with the reaction at the heel) in that
 * geometry, which tests the solver and the load application independent of the heel convention. The
 * industry convention the templates now use (supports at the bearing centres, a bottom chord stub to the
 * heel working point) has its own tests (tests/geometry/envelope.test.ts, tests/analysis/heel-bearing.test.ts).
 */
export function build(id: string, params: Record<string, number | string | boolean> = {}): TrussModel {
  const t = getTemplate(id);
  if (!t) throw new Error(`no template ${id}`);
  return withCentreLineConvention(() => numberTruss(buildTruss(t.definition(params)).model));
}

/** A template built in the truss-industry (edge) convention, as the app builds it. */
export function buildEdge(id: string, params: Record<string, number | string | boolean> = {}): TrussModel {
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
