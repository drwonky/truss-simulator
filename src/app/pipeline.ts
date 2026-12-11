import { buildAnalysisContext, runAnalysis } from '@/analysis';
import type { AnalysisRun, LoadInput } from '@/analysis/types';
import { checkBoltedJoints, checkSteelJoints, DEFAULT_BOLT_SPEC, DEFAULT_STEEL_JOINT_SPEC, hasWeldedJoints, runProgressiveAll } from '@/design';
import type { BoltSpec, ConnectionChoice, JointChecks, ProgressiveResults, SteelJointChecks, SteelJointSpec } from '@/design';
import { asce7AsdComboSet, buildLoadCases, combineLoads } from '@/loads';
import type { HeelFixity, TrussModel } from '@/model/types';
import { getTemplate } from '@/templates';
import type { TemplateParams } from '@/templates';

export interface PipelineInput {
  templateId: string;
  params: Partial<TemplateParams>;
  loads: LoadInput[];
  /** Heel joint fixity applied to every heel joint (default: the model's own, i.e. pinned). */
  heelFixity?: HeelFixity;
  /** Rotational stiffness for semi-rigid heels, in-lb/rad. */
  heelStiffness?: number;
  /** Connection type of every joint: truss connector plates (default) or bolted with steel side plates. */
  connection?: ConnectionChoice;
  /** Bolt specification when `connection` is 'bolted' (default: DEFAULT_BOLT_SPEC). */
  bolt?: BoltSpec;
  /** Welded steel joints (steel trusses): the chord face reinforcing plate (doubler) option. Default: no doubler. */
  steelJoint?: SteelJointSpec;
}

export type PipelineOutput =
  | {
      ok: true;
      truss: TrussModel;
      run: AnalysisRun;
      /** Bolted joint checks (only when connection is 'bolted'). */
      joints?: JointChecks;
      /** Welded joint checks (AISC 360 Chapter K) of a steel truss, with the doubler option applied. */
      steelJoints?: SteelJointChecks;
      /** Progressive failure analysis of every combination (src/design/progressive.ts): what fails, in order, as the load grows. */
      progressive: ProgressiveResults;
    }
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
  if (input.heelFixity) {
    const fixity = input.heelFixity;
    const kr = input.heelStiffness;
    truss = {
      ...truss,
      joints: truss.joints.map((j) =>
        j.isHeel ? { ...j, heelFixity: fixity, ...(kr !== undefined ? { rotationalStiffness: kr } : {}) } : j,
      ),
    };
  }
  const bolted = input.connection === 'bolted' && !truss.joints.some((j) => j.connection === 'welded');
  if (bolted) {
    truss = {
      ...truss,
      joints: truss.joints.map((j) => {
        const { plate: _plate, ...rest } = j;
        return { ...rest, connection: 'bolted' as const };
      }),
    };
  }
  try {
    const ctx = buildAnalysisContext(truss);
    const cases = buildLoadCases(input.loads, ctx);
    const combos = asce7AsdComboSet.expand(cases);
    const run = runAnalysis(ctx, cases, combos, combineLoads);
    const spec = input.bolt ?? DEFAULT_BOLT_SPEC;
    const steelJoints = hasWeldedJoints(truss) ? checkSteelJoints(run, truss, input.steelJoint ?? DEFAULT_STEEL_JOINT_SPEC) : undefined;
    const progressive = runProgressiveAll(run, truss, bolted ? spec : undefined, steelJoints);
    if (bolted) return { ok: true, truss, run, joints: checkBoltedJoints(run, truss, spec), progressive };
    return { ok: true, truss, run, progressive, ...(steelJoints ? { steelJoints } : {}) };
  } catch (e) {
    return { ok: false, truss, error: (e as Error).message };
  }
}
