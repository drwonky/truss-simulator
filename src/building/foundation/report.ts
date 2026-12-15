/**
 * The foundation as report blocks (the ReportBlock format of src/report/types.ts): inputs, a summary table
 * of the footings, the checks of every footing with code section and governing combination, the
 * quantities (concrete, bars), the equilibrium check and the assumptions.
 */
import { nd, n0, okText, pct } from '@/report/format';
import type { ReportBlock, RowStatus } from '@/report/types';
import { SOIL_CLASSES } from './codes';
import { TUBE_STOCK_LENGTH } from './codes2';
import { pilasterText, type FoundationCheck, type FoundationResult } from './types';

const KIND: Record<string, string> = { strip: 'Strip', spread: 'Spread', 'grade-beam': 'Continuous footing', pier: 'Tube pier' };

function value(c: FoundationCheck, v: number): string {
  if (!Number.isFinite(v)) return 'inf';
  const big = Math.abs(v) >= 100;
  return `${big ? n0(v) : nd(v, 2)} ${c.unit}`;
}

export function foundationReportBlocks(r: FoundationResult): ReportBlock[] {
  const i = r.input;
  const cls = SOIL_CLASSES.find((s) => s.id === i.soilClass);
  const blocks: ReportBlock[] = [];
  blocks.push({ kind: 'heading', text: 'Foundation' });
  blocks.push({
    kind: 'paragraph',
    style: r.ok ? 'ok' : 'fail',
    text: r.ok
      ? `All ${r.totals.footings} footings pass (largest utilization ${pct(r.ratio)}): ${r.totals.strips} strip, ${r.totals.pads} spread, ${r.totals.beams} continuous footing, ${r.totals.piers} tube pier. ${nd(r.totals.concreteCuYd, 1)} cu yd of ${i.fc} psi concrete and ${n0(r.totals.rebarLb)} lb of Grade 60 bars.`
      : `Some footings fail (largest utilization ${pct(r.ratio)}). See the failing checks below.`,
  });
  blocks.push({
    kind: 'keyvalue',
    title: 'Foundation inputs',
    columns: 2,
    items: [
      { label: "Concrete f'c", value: `${n0(i.fc)} psi` },
      { label: 'Reinforcing steel', value: 'ASTM A615 Grade 60 (fy 60,000 psi)' },
      { label: 'Soil class (IBC 2024 Table 1806.2)', value: cls ? cls.label : 'Custom' },
      { label: 'Allowable soil bearing', value: `${n0(i.soilBearing)} psf` },
      { label: 'Frost depth (bottom of footing below grade at least)', value: `${nd(i.frostDepth, 0)} in` },
      { label: 'Top of concrete above grade', value: `${nd(i.reveal, 0)} in` },
      { label: 'Soil unit weight', value: `${nd(i.soilUnitWeight, 0)} pcf` },
      { label: 'Friction / cohesion / passive', value: `${nd(i.friction, 2)} / ${n0(i.cohesion)} psf / ${n0(i.passivePsfPerFt)} psf per ft` },
      { label: 'Foundation type', value: i.type === 'continuous' ? 'Continuous footing (with stem wall) along the walls' : i.type === 'sonotube' ? 'Round piers in cardboard forms (Sonotube)' : 'Spread footings at posts' },
      { label: 'Footing minimums', value: r.minimums.label },
      { label: 'Seismic design category', value: r.sdc },
    ],
  });
  const rows: string[][] = [];
  const status: RowStatus[] = [];
  for (const f of r.footings) {
    rows.push([
      f.label,
      KIND[f.kind] ?? f.kind,
      f.kind === 'pier' && f.pier
        ? `${nd(f.pier.diameter, 0)} form${f.pier.footing === 'straight' ? ', straight' : `, on ${nd(f.pier.footingSize, 0)} ${f.pier.footing === 'bell' ? 'round' : 'square'} x ${nd(f.dims.thickness, 0)} thick`}`
        : f.kind === 'spread'
          ? `${nd(f.dims.width, 0)} x ${nd(f.dims.length, 0)} x ${nd(f.dims.thickness, 0)}`
          : `${nd(f.dims.width, 0)} wide x ${nd(f.dims.thickness, 0)} slab${f.kind === 'grade-beam' || f.kind === 'strip' ? `, ${nd(f.dims.stemWidth, 0)} stem` : ''}${f.pilasters?.length ? `, ${pilasterText(f)}` : ''}, ${nd(f.dims.length / 12, 1)} ft long`,
      `${nd(f.dims.bottomBelowGrade, 0)} in`,
      f.reinforcement,
      f.sizeSetBy ? f.sizeSetBy.text : '',
      nd(f.concreteCuYd, 2),
      nd(f.rebarLb, 0),
      pct(f.ratio),
      okText(f.ok),
    ]);
    status.push(f.ok ? undefined : 'fail');
  }
  rows.push(['Total', '', '', '', '', '', nd(r.totals.concreteCuYd, 2), nd(r.totals.rebarLb, 0), pct(r.ratio), okText(r.ok)]);
  status.push('head');
  blocks.push({
    kind: 'table',
    id: 'foundation-footings',
    title: 'Footings',
    columns: [
      { label: 'Footing' },
      { label: 'Type' },
      { label: 'Size, in' },
      { label: 'Bottom below grade' },
      { label: 'Bars' },
      { label: 'Size set by' },
      { label: 'Concrete, cu yd', align: 'right' },
      { label: 'Bars, lb', align: 'right' },
      { label: 'Utilization', align: 'right' },
      { label: 'Result' },
    ],
    rows,
    status,
    note: 'Sizes are inches. Spread: width x length x slab thickness. Strip and continuous footing: width, slab thickness, stem wall and centre-line length. Tube pier: form diameter and what sits under it.',
  });
  for (const f of r.footings) {
    const crow: string[][] = f.checks.map((c) => [c.name, c.section, value(c, c.demand), value(c, c.capacity), c.isMinimum ? 'min' : nd(c.ratio, 2), c.combo, okText(c.ok)]);
    blocks.push({
      kind: 'table',
      id: `foundation-checks-${f.id}`,
      title: `${f.label}: checks`,
      columns: [{ label: 'Check' }, { label: 'Code' }, { label: 'Demand / required', align: 'right' }, { label: 'Capacity / provided', align: 'right' }, { label: 'Ratio', align: 'right' }, { label: 'Governing combination' }, { label: 'Result' }],
      rows: crow,
      status: f.checks.map((c) => (c.ok ? undefined : 'fail')),
      note: f.notes.join(' '),
    });
  }
  const barRows: string[][] = [];
  for (const f of r.footings) for (const b of f.bars) barRows.push([f.label, b.mark, b.role, `${b.count} #${b.size}${b.spacing ? ` at ${b.spacing} in` : ''}`, nd(b.lengthIn / 12, 2), nd(b.weightLb, 1), b.why ?? '']);
  blocks.push({
    kind: 'table',
    id: 'foundation-bars',
    title: 'Reinforcing bar takeoff',
    columns: [{ label: 'Footing' }, { label: 'Mark' }, { label: 'Where' }, { label: 'Bars' }, { label: 'Length each, ft', align: 'right' }, { label: 'Weight, lb', align: 'right' }, { label: 'Why' }],
    rows: barRows,
    note: 'Laps at 1.3 ld (Class B) where a bar is longer than a 20 ft stock length; bar length is cut length without hooks.',
  });
  if (r.tubes.length) {
    blocks.push({
      kind: 'table',
      id: 'foundation-tubes',
      title: 'Cardboard forms (Sonotube)',
      columns: [{ label: 'Form diameter' }, { label: 'Pieces', align: 'right' }, { label: 'Total length, ft', align: 'right' }, { label: `${TUBE_STOCK_LENGTH / 12} ft stock lengths`, align: 'right' }],
      rows: r.tubes.map((t) => [`${t.diameter} in`, String(t.pieces), nd(t.totalLengthIn / 12, 1), String(t.stockLengths)]),
      note: `Each form is cut to the pier length from ${TUBE_STOCK_LENGTH / 12} ft stock; the stock count assumes the offcuts are used.`,
    });
  }
  const eq = r.equilibrium;
  blocks.push({
    kind: 'paragraph',
    style: eq.maxError < 1 ? 'normal' : 'fail',
    text: `Equilibrium: every applied load is carried by exactly one footing (largest difference ${nd(eq.maxError, 3)} lb).`,
  });
  if (r.warnings.length) blocks.push({ kind: 'list', items: r.warnings });
  blocks.push({ kind: 'list', items: r.notes });
  return blocks;
}
