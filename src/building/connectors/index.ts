/**
 * Connectors to the foundation (wood: Simpson Strong-Tie catalog; steel: welded base plates with F1554 rods).
 *
 *   designConnectors(reactions, trussBearings, opts) -> { connectors, details, notes, ok }
 *
 * `connectors` is the FoundationConnector[] of the building contract (the foundation design reads the embedment and
 * the footprint); `details` carries the table rows, the steel base plate designs and the post caps for the view and the report.
 */
import type { BaseReactionPoint, BaseReactions, FoundationConnector } from '../contract';
import { CATALOG_DISCLAIMER, CONNECTOR_CATALOG } from '@/data/connectors';
import { comboDemands, strengthCombos, type ComboDemand } from './combos';
import { designSteelBase, type BaseCase, type BasePlateDesign } from './steelBase';
import { designClipAngleBearing, designWeldedBearing } from './trussBearing';
import { NO_CATALOG, designWood, designTrussTie, sdcColumnIsSeismicCF, pointSets } from './wood';
import type { ConnectorDesign, ConnectorDetails, ConnectorOptions, ConnectorRow, DirectionCheck, TrussBearing } from './types';

export * from './types';
export { NO_CATALOG } from './wood';
export { ANCHOR_STEELS, basicBreakout, checkAnchorGroup, concreteBreakoutTension, interactionRatio, pulloutStrength, shearBreakout, sideFaceBlowout, solveEmbedment, steelStrength, threadedArea } from './aci';
export { PLATE_SIZE_CHOICES, PLATE_THICKNESS_CHOICES, ROD_DIAMETER_CHOICES, plateSizeFits, minimumPlate, SINGLE_PASS_FILLET, designHssWeld, designSteelBase, minFilletWeld, plateCompressionHss, plateCompressionW, plateMoment, plateTension, roundUpThickness, bearingStrength } from './steelBase';
export { asdCombos, strengthCombos, comboDemands } from './combos';
export { boltLateralZ, allowableLoad } from './wood';
export { renderConnectors, connectorReportBlocks } from './view';

const DEFAULT_POST = { H: 4, B: 4, tNom: 0.25, gradeId: 'a500c' };

function momentOf(opts: ConnectorOptions, pointId: string, strength: ComboDemand): number {
  const mm = opts.baseMoments?.[pointId];
  if (!mm) return 0;
  let mx = 0;
  let my = 0;
  for (const [type, factor] of Object.entries(strength.combo.factors) as ['D' | 'L' | 'Lr' | 'S' | 'W' | 'E', number][]) {
    const m = mm[type];
    if (!m) continue;
    mx += factor * m.mx;
    my += factor * m.my;
  }
  return Math.hypot(mx, my);
}

/** The governing strength cases of a base: the largest compression, uplift, shear and moment (one set of loads per combination). */
function steelCases(pt: BaseReactionPoint, opts: ConnectorOptions): BaseCase[] {
  const demands = comboDemands(pointSets(pt), strengthCombos(opts.sds));
  const all: (BaseCase & { key: number })[] = demands.map((d, i) => ({ name: `${d.combo.name}${pointSets(pt).length > 1 && i >= demands.length / 2 ? ' (reversed)' : ''}`, P: -d.v.fz, V: d.shear, M: momentOf(opts, pt.id, d), seismic: d.combo.hasE, key: i }));
  const pick = (sel: (c: BaseCase) => number): BaseCase | undefined => [...all].sort((a, b) => sel(b) - sel(a))[0];
  const chosen = [pick((c) => c.P), pick((c) => -c.P), pick((c) => c.V), pick((c) => c.M)].filter((c): c is BaseCase & { key: number } => !!c);
  const seen = new Set<number>();
  const out: BaseCase[] = [];
  for (const c of chosen) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    if (c.P === 0 && c.V === 0 && c.M === 0) continue;
    out.push({ name: c.name, P: c.P, V: c.V, M: c.M, seismic: c.seismic });
  }
  if (out.length === 0) out.push({ name: 'minimum', P: 0, V: 0, M: 0, seismic: false });
  return out;
}

function steelRow(pt: BaseReactionPoint, design: BasePlateDesign, opts: ConnectorOptions): ConnectorRow {
  const checks: DirectionCheck[] = [
    { direction: `plate thickness (${design.plate.governing})`, demand: design.plate.tRequired, allowable: design.plate.t, ratio: design.plate.t > 0 ? design.plate.tRequired / design.plate.t : Infinity, combo: 'strength', unit: 'lb-in' },
    { direction: 'bearing on concrete (J8)', demand: design.bearing.fp, allowable: design.bearing.phiFp, ratio: design.bearing.ratio, combo: 'strength', unit: 'lb' },
    { direction: `HSS-to-plate weld ${design.weld.legText}, fillet all around, E70XX`, demand: design.weld.demandPerIn, allowable: design.weld.phiRnPerIn, ratio: design.weld.ratio, combo: 'strength', unit: 'lb' },
  ];
  if (design.aci) checks.push({ direction: `anchor rods (ACI 318-19 Ch. 17: ${design.aci.governing})`, demand: design.aci.ratio, allowable: 1, ratio: design.aci.ratio, combo: 'strength', unit: 'lb' });
  return {
    id: `bp-${pt.id}`,
    at: pt.id,
    location: opts.labels?.[pt.id] ?? `Post ${pt.id}`,
    role: 'Steel base plate',
    product: design.label,
    fasteners: `weld ${(design.weld.size * 16).toFixed(0)}/16 fillet all around E70XX (${design.weld.passes === 'multi' ? 'multi-pass' : 'single pass'}); ${design.rods.count} rods hef ${design.rods.hef.toFixed(1)} in`,
    checks,
    ratio: design.ratio,
    ok: design.ok,
    source: 'AISC Design Guide 1 (3rd ed.), AISC 360-22 J2, J8, ACI 318-19 Chapter 17',
    notes: [...design.failures, ...design.fixed.map((f) => f.note)],
  };
}

/** Design all connectors for the base reactions and the truss bearings. */
export function designConnectors(reactions: BaseReactions, trussBearings: TrussBearing[], opts: ConnectorOptions): ConnectorDesign {
  const rows: ConnectorRow[] = [];
  const connectors: FoundationConnector[] = [];
  const basePlates: { at: string; design: BasePlateDesign }[] = [];
  const failures: string[] = [];
  let postCaps: ConnectorRow[] = [];
  const notes: string[] = [];
  // A steel truss: its bearing connection is welded (steel beam) or a clip angle (wood wall), not a Simpson tie.
  const steelTruss = !!opts.truss?.steel;
  const trussRows = (): void => {
    for (const b of trussBearings) {
      const t = opts.truss!;
      const d = opts.material === 'steel' ? designWeldedBearing(b, opts, t) : designClipAngleBearing(b, opts, t);
      rows.push(d.row);
      connectors.push(d.connector);
      if (!d.row.ok) failures.push(`${d.row.location}: no connection covers the demand.`);
    }
    if (trussBearings.length > 0 && opts.material === 'steel') notes.push('Steel truss on a steel beam: bent steel tie plates (like a hurricane tie in steel) carry the uplift and fillet welds along the bottom chord carry the shear; no Simpson tie is used.');
  };

  if (opts.material === 'wood') {
    const w = designWood(reactions.points, reactions.lines, steelTruss ? [] : trussBearings, opts);
    rows.push(...w.rows);
    connectors.push(...w.connectors);
    postCaps = w.postCaps;
    failures.push(...w.failures);
    if (steelTruss) trussRows();
  } else {
    const post = opts.steelPost ?? DEFAULT_POST;
    for (const pt of reactions.points) {
      const design = designSteelBase({ post, fc: opts.fc, cases: steelCases(pt, opts), plateGrade: opts.plateGrade, rod: opts.rodGrade, footingEdge: opts.footingEdge, grout: opts.grout, sdcCtoF: sdcColumnIsSeismicCF(opts), condition: opts.condition, install: opts.anchorInstall, fixedPlate: opts.basePlate?.plateSize, fixedThickness: opts.basePlate?.plateThickness, fixedRod: opts.basePlate?.rodDiameter });
      basePlates.push({ at: pt.id, design });
      const row = steelRow(pt, design, opts);
      rows.push(row);
      // A design that fails still has its plate and rods (a fixed plate that is too small, say): the foundation is sized from it, and the row reports the failure.
      if (design.rods.hef > 0) {
        connectors.push({ id: `bp-${pt.id}`, at: pt.id, kind: 'base-plate', label: design.label, embedment: design.rods.embedment, footprint: { width: design.plate.B, length: design.plate.N }, ratio: design.ratio, edge: design.footing.edge, caMin: design.footing.caMin, rodRadius: Math.hypot(design.rods.gauge.x, design.rods.gauge.y) / 2, edgeSetBy: design.footing.edgeSetBy, rodDiameter: design.rods.diameter, plateThickness: design.plate.t });
      }
      if (!design.ok) failures.push(`${row.location}: ${design.rods.hef > 0 ? '' : `${NO_CATALOG} `}${design.failures[0] ?? ''}`);
    }
    // Sill anchorage of stud wall lines and the truss ties are the wood hardware even on a steel frame
    const w = designWood([], reactions.lines, steelTruss ? [] : trussBearings, opts);
    rows.push(...w.rows);
    connectors.push(...w.connectors);
    failures.push(...w.failures);
    if (steelTruss) trussRows();
    else if (trussBearings.length > 0) notes.push('Truss ties are chosen from the wood catalog and assume a wood top plate nailed to the steel beam; the plate to steel beam connection is not designed here.');
  }

  notes.push(
    `Wood connectors: Simpson Strong-Tie catalog values (${CONNECTOR_CATALOG.provenance.transcribed} transcription, editions per product): ${CATALOG_DISCLAIMER}`,
    'Catalog selection uses the ASCE 7-22 2.4.1 ASD combinations (0.6W, 0.7E; 0.6D + 0.6W and 0.6D + 0.7E for uplift) with the tabulated 160 load duration values for wind and earthquake; the lightest item (lowest tabulated primary capacity) whose allowable load covers the demand in every direction is chosen.',
    `Concrete anchors and steel base plates: ACI 318-19 Chapter 17 and AISC Design Guide 1 / AISC 360-22 at the strength level (ASCE 7-22 2.3.1 combinations); the catalog items are checked separately at the ASD level. f'c = ${opts.fc} psi; SDC ${opts.sdc}${sdcColumnIsSeismicCF(opts) ? ': concrete strengths x 0.75 for earthquake combinations (ACI 17.10.5.4, 17.10.6.4)' : ''}.`,
  );
  if (rows.some((r) => r.notes.some((n) => n.includes('0.86 used') || n.includes('x 0.86')))) notes.push('SPF/HF values not tabulated in the catalog were taken as the DF/SP value x 0.86 (flagged in the row notes).');
  if (failures.length > 0) notes.push(`${failures.length} location(s) have no catalog connector that covers the demand.`);

  // Quantity of the truss connections: the trusses on a wall for each wall bearing row, both walls when one row stands for the building.
  const nTruss = opts.truss?.count;
  if (nTruss) for (const r of rows) if (r.role.startsWith('Truss t') && r.at.startsWith('truss')) r.quantity = nTruss * (trussBearings.length === 1 ? 2 : 1);
  const details: ConnectorDetails = { rows, basePlates, postCaps, options: opts, disclaimer: CATALOG_DISCLAIMER, failures };
  return { connectors, details, notes, ok: rows.every((r) => r.ok) };
}

/** Convenience: only the truss ties for a set of bearings (used by tests and the integration). */
export function designTrussTies(bearings: TrussBearing[], opts: ConnectorOptions): ConnectorRow[] {
  return bearings.map((b) => designTrussTie(b, opts).row);
}

