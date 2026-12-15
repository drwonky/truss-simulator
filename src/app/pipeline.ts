import { buildAnalysisContext, runAnalysis } from '@/analysis';
import type { AnalysisRun, LoadInput } from '@/analysis/types';
import { checkBoltedJoints, checkSteelJoints, DEFAULT_BOLT_SPEC, DEFAULT_STEEL_JOINT_SPEC, hasWeldedJoints, runProgressiveAll } from '@/design';
import type { BoltSpec, ConnectionChoice, JointChecks, ProgressiveResults, SteelJointChecks, SteelJointSpec } from '@/design';
import { asce7AsdComboSet, buildLoadCases, combineLoads, type LateralInput } from '@/loads';
import type { WallInput } from '@/design/walls';
import { withLateralCases } from './lateralDesign';
import type { HeelFixity, TrussModel } from '@/model/types';
import { getTemplate } from '@/templates';
import { checkBearing, checkDeflection, checkMembers, checkPlates } from '@/design';
import { AUTO_ROLES, autoSettings, selectLumber, type AutoChoice, type AutoLumberResult, type AutoRole, type Evaluation } from './autoLumber';
import type { TemplateParams } from '@/templates';
import { withSolarLoad, type SolarInput } from '@/solar';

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
  /** Check settings the automatic lumber selection must respect (the Checks tab values). */
  checks?: { liveLimit?: number; totalLimit?: number; bearingWidth?: number; Cq?: number };
  /** Walls input (eave height and length of the building, for wind and seismic). Default: the Walls tab defaults. */
  walls?: WallInput;
  /** Wind and seismic (ASCE 7-22, the Loads tab). Absent or off: no W or E cases and no wind or seismic combinations. */
  lateral?: LateralInput;
  /** The solar array of the Solar tab; when on, its weight is a dead load on the top chord over the array (the `walls` input gives the building length). */
  solar?: SolarInput;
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
      /** Automatic lumber selection (when the template parameters ask for it): what was chosen and why. */
      auto?: AutoLumberResult;
    }
  | { ok: false; truss?: TrussModel; error: string; auto?: AutoLumberResult };

const ROLE_PARAM: Record<AutoRole, { section: string; lumber: string }> = {
  topChord: { section: 'topChordSection', lumber: 'topChordLumber' },
  bottomChord: { section: 'bottomChordSection', lumber: 'bottomChordLumber' },
  web: { section: 'webSection', lumber: 'webLumber' },
};

/** Template parameters with the chosen section and grade of every role put in. */
export function withChoice(params: Partial<TemplateParams>, choice: AutoChoice): Partial<TemplateParams> {
  const out = { ...params };
  for (const r of AUTO_ROLES) {
    out[ROLE_PARAM[r].section] = choice[r].section;
    out[ROLE_PARAM[r].lumber] = choice[r].lumber;
  }
  return out;
}

/** Template build plus the heel and connection overrides of the pipeline input. */
function prepare(input: PipelineInput): { truss: TrussModel; bolted: boolean } | { error: string } {
  const template = getTemplate(input.templateId);
  if (!template) return { error: `Unknown template '${input.templateId}'` };
  let truss: TrussModel;
  try {
    truss = template.build(input.params);
  } catch (e) {
    return { error: (e as Error).message };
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
  return { truss, bolted };
}

function analyse(truss: TrussModel, input: PipelineInput): AnalysisRun {
  const ctx = buildAnalysisContext(truss);
  const cases = withLateralCases(truss, ctx, buildLoadCases(input.loads, ctx), input);
  const combos = asce7AsdComboSet.expand(cases);
  return runAnalysis(ctx, cases, combos, combineLoads);
}

/** The analysis without the progressive failure runs: what the lumber selection evaluates for every candidate. */
function evaluateChoice(input: PipelineInput, target: number, choice: AutoChoice, withPlates: boolean): Evaluation {
  const prep = prepare({ ...input, params: withChoice(input.params, choice) });
  if ('error' in prep) return fail(prep.error);
  try {
    const run = analyse(prep.truss, input);
    const members = checkMembers(run, prep.truss);
    const c = input.checks ?? {};
    const roles = {} as Evaluation['roles'];
    for (const r of AUTO_ROLES) roles[r] = { ratio: 0, where: '-', lengthIn: 0 };
    for (const m of members.envelope) {
      const u = roles[m.role as AutoRole];
      u.lengthIn += m.length;
      if (u.where === '-' || m.ratio > u.ratio) {
        u.ratio = m.ratio;
        u.where = `${m.name} (${m.mode})`;
      }
    }
    const bearing = checkBearing(run, prep.truss, c.bearingWidth);
    const worstB = bearing.reduce<(typeof bearing)[number] | null>((a, b) => (!a || b.ratio > a.ratio ? b : a), null);
    // Deflection only matters once the members pass (it costs a fifth of an analysis).
    const membersPass = AUTO_ROLES.every((r) => roles[r].ratio <= target + 1e-9);
    const defl = membersPass ? checkDeflection(run, prep.truss, c.liveLimit, c.totalLimit) : null;
    const worstD = defl ? [defl.live, defl.total].reduce<(typeof defl.live) | null>((a, b) => (b && (!a || b.utilization > a.utilization) ? b : a), null) : null;
    const ev: Evaluation = {
      roles,
      bearing: worstB
        ? { ratio: worstB.ratio, text: `bearing at joint ${worstB.point ?? worstB.node} is at ${Math.round(worstB.ratio * 100)}% of the allowed ${Math.round(worstB.limit.allowable)} ${worstB.limit.unit}` }
        : { ratio: 0, text: '' },
      deflection: worstD
        ? { ratio: worstD.utilization, text: `${worstD.kind} load deflection is L/${Math.round(worstD.ratio)} against the L/${worstD.limit} limit` }
        : { ratio: 0, text: '' },
    };
    if (withPlates && prep.truss.joints.some((j) => j.connection === 'plate')) {
      const plates = checkPlates(run, prep.truss, c.Cq !== undefined ? { Cq: c.Cq } : {});
      const w = plates.worst;
      if (w) {
        const rolesAt = new Set<AutoRole>();
        for (const m of prep.truss.members) if (m.start === w.node || m.end === w.node) rolesAt.add(m.role as AutoRole);
        ev.plates = { ratio: w.ratio, text: `the truss plate at joint ${w.point ?? w.node} is at ${Math.round(w.ratio * 100)}% of its capacity (${w.mode}) even with the largest standard plate`, roles: [...rolesAt] };
      }
    }
    return ev;
  } catch (e) {
    return fail((e as Error).message);
  }
}

function fail(error: string): Evaluation {
  const zero = { ratio: 0, where: '-', lengthIn: 0 };
  return { error, roles: { topChord: { ...zero }, bottomChord: { ...zero }, web: { ...zero } }, deflection: { ratio: 0, text: '' }, bearing: { ratio: 0, text: '' } };
}

const AUTO_CACHE = new Map<string, AutoLumberResult>();
const AUTO_CACHE_MAX = 24;

/** The automatic selection of one pipeline input, cached by every input that influences it (the role sizes and grades do not). */
function autoSelect(input: PipelineInput): AutoLumberResult | null {
  const settings = autoSettings(input.params);
  if (!settings) return null;
  const params = { ...input.params };
  for (const r of AUTO_ROLES) {
    delete params[ROLE_PARAM[r].section];
    delete params[ROLE_PARAM[r].lumber];
  }
  const key = JSON.stringify([input.templateId, params, input.loads, input.heelFixity, input.heelStiffness, input.connection, input.checks, input.lateral, input.lateral ? input.walls : undefined]);
  const hit = AUTO_CACHE.get(key);
  if (hit) return hit;
  const result = selectLumber(settings, (choice, plates) => evaluateChoice(input, settings.target, choice, plates));
  if (AUTO_CACHE.size >= AUTO_CACHE_MAX) AUTO_CACHE.delete(AUTO_CACHE.keys().next().value as string);
  AUTO_CACHE.set(key, result);
  return result;
}

/** The input with the array's dead load among the loads (the input itself when solar is off). */
function withSolar(input: PipelineInput): PipelineInput {
  if (!input.solar?.enabled) return input;
  const prep = prepare(input);
  if ('error' in prep) return input;
  return { ...input, loads: withSolarLoad(input.loads, prep.truss, input.solar, input.walls) };
}

/** Template + parameters + load inputs -> built truss and a full analysis run. Pure. */
export function runPipeline(raw: PipelineInput): PipelineOutput {
  const input = withSolar(raw);
  const auto = autoSelect(input);
  if (!auto) return runFull(input);
  const resolved = auto.error ? input : { ...input, params: withChoice(input.params, auto.chosen) };
  const out = runFull(resolved);
  return { ...out, auto };
}

function runFull(input: PipelineInput): PipelineOutput {
  const prep = prepare(input);
  if ('error' in prep) return { ok: false, error: prep.error };
  const { truss, bolted } = prep;
  try {
    const run = analyse(truss, input);
    const spec = input.bolt ?? DEFAULT_BOLT_SPEC;
    const steelJoints = hasWeldedJoints(truss) ? checkSteelJoints(run, truss, input.steelJoint ?? DEFAULT_STEEL_JOINT_SPEC) : undefined;
    const progressive = runProgressiveAll(run, truss, bolted ? spec : undefined, steelJoints);
    if (bolted) return { ok: true, truss, run, joints: checkBoltedJoints(run, truss, spec), progressive };
    return { ok: true, truss, run, progressive, ...(steelJoints ? { steelJoints } : {}) };
  } catch (e) {
    return { ok: false, truss, error: (e as Error).message };
  }
}
