import { runPipelineCentreLine as runPipeline } from '../centreLine';
import type { AnalysisRun } from '@/analysis/types';
import { defaultLoadInputs } from '@/loads';
import { DEFAULT_BOLT_SPEC, type BoltSpec, type BoltedPiece, type JointCheck, type JointChecks } from '@/design/types';
import type { TrussModel } from '@/model/types';
import type { VizSettings } from '@/viz/types';

export const boltSettings = (over: Partial<VizSettings> = {}): VizSettings => ({
  mode: 'tensionCompression',
  view: 'envelope',
  exaggeration: 'auto',
  showDeflected: false,
  showUndeformedGhost: false,
  showLoads: true,
  showReactions: true,
  showForceLabels: true,
  loadFactor: 1,
  selected: null,
  ...over,
});

/** A truss from a template with every joint switched to bolted. */
export function boltedTruss(templateId: string, params: Record<string, number> = {}): { truss: TrussModel; run: AnalysisRun } {
  const out = runPipeline({ templateId, params, loads: defaultLoadInputs() });
  if (!out.ok) throw new Error(out.error);
  const truss: TrussModel = { ...out.truss, joints: out.truss.joints.map((j) => ({ ...j, connection: 'bolted' as const })) };
  return { truss, run: out.run };
}

export function piece(members: string[], ratio: number, stress = 4000, bolts = 3): BoltedPiece {
  return {
    members,
    force: 1000 * ratio,
    angleToGrain: 0,
    bolts,
    boltShearStress: stress,
    capacity: 1000,
    ratio,
    mode: 'IIIs',
    warnings: [],
  };
}

/** One piece per member end at every joint, ratio from `ratioOf(node, index)`; stress = ratio x 6,000 psi. */
export function syntheticChecks(
  truss: TrussModel,
  ratioOf: (node: string, index: number) => number,
  spec: BoltSpec = DEFAULT_BOLT_SPEC,
): JointCheck[] {
  return truss.joints.map((j, i) => {
    const r = ratioOf(j.node, i);
    const pieces = truss.members
      .filter((m) => m.start === j.node || m.end === j.node)
      .map((m) => piece([m.id], r, Math.round(r * 6000), spec.perPiece));
    return { node: j.node, pieces, ratio: r };
  });
}

export function syntheticJointChecks(
  truss: TrussModel,
  ratioOf: (node: string, index: number) => number,
  spec: BoltSpec = DEFAULT_BOLT_SPEC,
): JointChecks {
  const checks = syntheticChecks(truss, ratioOf, spec);
  return { spec, byCombo: {}, envelope: checks.map((c) => ({ ...c, combo: 'c0' })) };
}
