import { buildAnalysisContext, runAnalysis } from '@/analysis';
import type { AnalysisRun, LoadInput } from '@/analysis/types';
import { asce7AsdComboSet, buildLoadCases, combineLoads } from '@/loads';
import type { TrussModel } from '@/model/types';
import { getTemplate } from '@/templates';
import type { TemplateParams } from '@/templates';

export interface PipelineInput {
  templateId: string;
  params: Partial<TemplateParams>;
  loads: LoadInput[];
}

export type PipelineOutput =
  | { ok: true; truss: TrussModel; run: AnalysisRun }
  | { ok: false; truss?: TrussModel; error: string };

/** Template + parameters + load inputs -> built truss and a full analysis run. Pure. */
export function runPipeline(input: PipelineInput): PipelineOutput {
  const template = getTemplate(input.templateId);
  if (!template) return { ok: false, error: `Unknown template '${input.templateId}'` };
  let truss: TrussModel;
  try {
    truss = template.build(input.params);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  try {
    const ctx = buildAnalysisContext(truss);
    const cases = buildLoadCases(input.loads, ctx);
    const combos = asce7AsdComboSet.expand(cases);
    return { ok: true, truss, run: runAnalysis(ctx, cases, combos, combineLoads) };
  } catch (e) {
    return { ok: false, truss, error: (e as Error).message };
  }
}
