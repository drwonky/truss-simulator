import { runPipeline, type PipelineInput, type PipelineOutput } from '@/app';
import { withCentreLineConvention } from '@/templates';

/**
 * runPipeline with the templates built in the legacy CENTRE-LINE convention (heel joints at the bearings,
 * supports on them). Many tests were written against hand calculations for the 28 ft Fink in that
 * geometry (reaction 840 lb at each heel, 94 in panels, ...); they test the checks, walls, collapse and
 * drawing code, not the heel convention, which has its own tests (tests/geometry/envelope.test.ts,
 * tests/analysis/heelBearing.test.ts).
 */
export function runPipelineCentreLine(input: PipelineInput): PipelineOutput {
  return withCentreLineConvention(() => runPipeline(input));
}
