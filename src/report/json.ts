/**
 * JSON export of a report: the design inputs, the model, every analysis result per combination,
 * the check results, the walls design, the failure analysis and the report tables. Plain data (numbers
 * in inches, pounds and psi); Infinity becomes null as JSON has no infinity. Pure.
 */
import type { Report } from './types';
import type { UnbalancedPlan } from '@/loads';
import { unbalancedPlans, type ReportInput } from './data';
import { steelProperties } from '@/steel/catalog';
import { getSteelGrade } from '@/steel/grades';
import type { TrussModel } from '@/model/types';

export const JSON_SCHEMA_ID = 'truss-simulator-design/1';

/** The data of a report as a plain object, ready for JSON.stringify. */
export function reportToObject(report: Report, input: ReportInput): Record<string, unknown> {
  const { run, truss, checks, joints, steelJoints, steel, progressive, walls, cutList, autoLumber, building } = report.data;
  return {
    schema: JSON_SCHEMA_ID,
    meta: report.meta,
    units: 'inches, pounds, psi, radians (lengths in inches, forces in lb, moments in in-lb, stresses in psi)',
    input: {
      templateId: input.templateId,
      params: report.params,
      loads: input.loads,
      heelFixity: input.heelFixity ?? 'pinned',
      heelStiffness: input.heelStiffness ?? null,
      connection: input.connection ?? 'plate',
      bolt: input.bolt ?? null,
      steelJoint: input.steelJoint ?? null,
      checks: input.checks ?? {},
      walls: input.walls ?? null,
      lateral: input.lateral ?? null,
      foundation: input.foundation ?? null,
      solar: input.solar ?? null,
    },
    // Automatic lumber selection: settings (target CSI, pool, species), the choice per role and why each stopped there.
    autoLumber,
    model: truss,
    // Steel trusses: section properties of every tube size (A, Ix, Iy, Sx, Zx, r, J, weight per foot), grades, weights and doublers.
    steel: steel
      ? {
          weights: steel,
          sections: steelSectionTable(truss),
        }
      : null,
    // Boards to saw: lengths in inches, miter angles in degrees from square, outline in model coordinates.
    cutList,
    analysis: {
      memberInfo: run.ctx.members,
      loadCases: run.cases,
      combinations: run.combos.map((c) => ({
        ...c.combo,
        solved: c.outcome.ok,
        error: c.outcome.ok ? null : c.outcome.message,
        maxDeflection: c.maxDeflection,
        reactions: c.reactions,
        nodes: c.nodes,
        members: c.members,
        // Element end forces; the sampled stations along each element are left out (large).
        elements: c.outcome.ok ? c.outcome.elements.map(({ stations: _s, ...e }) => e) : [],
        equilibriumError: c.outcome.ok ? c.outcome.equilibriumError : null,
      })),
      envelope: run.envelope,
      // ASCE 7 section 7.6.1 unbalanced snow: one entry per snow input with the unbalanced flag.
      snowUnbalanced: input.loads.flatMap((l) =>
        l.type === 'snow' && l.unbalanced
          ? [{ id: l.id, heavyLeft: planJson(unbalancedPlans(l, run.ctx)[0]), heavyRight: planJson(unbalancedPlans(l, run.ctx)[1]) }]
          : [],
      ),
    },
    checks: {
      summary: checks.summary,
      options: checks.options,
      members: checks.members,
      plates: checks.plates,
      bolted: joints,
      welded: steelJoints,
      boltedRows: checks.boltedRows,
      bearing: checks.bearing,
      deflection: checks.deflection,
    },
    walls,
    // The building-level designs (lateral system, connectors, foundation); null when they could not be designed.
    building: building
      ? {
          lateralOn: building.lateralOn,
          geometry: building.resolved.geometry,
          demand: building.resolved.demand,
          lateral: building.lateral,
          trussBearings: building.bearings,
          connectors: building.connectors,
          foundation: building.foundation,
        }
      : null,
    progressive,
    report: report.sections,
  };
}

export function reportToJson(report: Report, input: ReportInput): string {
  return JSON.stringify(reportToObject(report, input), null, 2);
}

function planJson(p: UnbalancedPlan | undefined): unknown {
  if (!p || p.kind === 'legacy') return { rule: 'simplified (pg unknown): leeward 1.5x, windward 0.3x' };
  const { steps, ...r } = p.result;
  return { ...r, required: p.kind === 'asce', pgSource: p.ground.source, steps };
}

/** Section properties and grade of every distinct steel tube (section, grade) of the truss. */
function steelSectionTable(truss: TrussModel): unknown[] {
  const seen = new Map<string, unknown>();
  for (const m of truss.members) {
    const key = `${m.section}|${m.lumber}`;
    if (seen.has(key)) continue;
    const grade = getSteelGrade(m.lumber);
    seen.set(key, { section: m.section, grade: grade.id, gradeLabel: grade.label, Fy: grade.Fy, Fu: grade.Fu, typicalValues: grade.typical === true, properties: steelProperties(m.section, m.lumber) });
  }
  return [...seen.values()];
}
