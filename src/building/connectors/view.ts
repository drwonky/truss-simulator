/**
 * The connectors view: a table of every connector (location, product, fasteners, demand, allowable, ratio), the steel base
 * plate detail, and the report blocks of the design (the integration adds them to the report).
 */
import { el } from '@/ui/dom';
import type { ReportBlock } from '@/report/types';
import { n0, ratio as fmtRatio, okText } from '@/report/format';
import type { ConnectorDesign, ConnectorRow, DirectionCheck } from './types';
import type { BasePlateDesign } from './steelBase';

const frac = (v: number): string => {
  const sixteenths = Math.round(v * 16);
  const whole = Math.floor(sixteenths / 16);
  const r = sixteenths % 16;
  if (r === 0) return String(whole);
  let n = r;
  let d = 16;
  while (n % 2 === 0) {
    n /= 2;
    d /= 2;
  }
  return whole > 0 ? `${whole}-${n}/${d}` : `${n}/${d}`;
};

const fmtLoad = (c: DirectionCheck, v: number): string => (c.unit === 'plf' ? `${n0(v)} plf` : c.allowable === 1 && c.unit === 'lb' ? fmtRatio(v) : `${n0(v)} lb`);

/** One line per direction check: 'uplift 1,200 lb / 1,500 lb = 0.80 (0.6D + 0.6W)'. */
function checkLines(row: ConnectorRow): { demand: string; allowable: string; ratio: string }[] {
  if (row.checks.length === 0) return [{ demand: '-', allowable: '-', ratio: row.ok ? '-' : 'inf' }];
  return row.checks.map((c) => ({
    demand: `${c.direction}: ${Number.isFinite(c.demand) ? (c.allowable === 1 && c.unit === 'lb' ? fmtRatio(c.demand) + ' (ratio of strength)' : fmtLoad(c, c.demand)) : '-'}`,
    allowable: c.allowable === 1 && c.unit === 'lb' ? '1.00' : c.allowable > 0 ? fmtLoad(c, c.allowable) : '-',
    ratio: fmtRatio(c.ratio),
  }));
}

export function plateText(d: BasePlateDesign): string[] {
  return [
    `Plate ${frac(d.plate.t)} x ${frac(d.plate.N)} x ${frac(d.plate.B)} in ${d.plate.grade} (required ${d.plate.tRequired.toFixed(3)} in, ${d.plate.governing})`,
    `Anchor rods: ${d.rods.count} x ${frac(d.rods.diameter)} in ${d.rods.grade}, ${frac(d.rods.length)} in long, embedment hef ${frac(Math.ceil(d.rods.hef * 2) / 2)} in, gauge ${frac(d.rods.gauge.x)} x ${frac(d.rods.gauge.y)} in`,
    `Weld: HSS to plate, fillet all around, E70XX, ${d.weld.legText} (minimum ${frac(d.weld.min)} in, J2.4; maximum ${frac(Math.floor(d.weld.max * 16 + 1e-9) / 16)} in, J2.2b); more passes do not raise the capacity above the tube wall strength`,
    `Footing: depth at least ${frac(Math.ceil(d.footing.minDepth * 2) / 2)} in (hef + 3 in cover); concrete at least ${frac(Math.ceil(2 * d.footing.minEdge))} in across under the plate (${d.footing.edgeSetBy}); rod edge distance at least ca,min = ${d.footing.caMin.toFixed(2)} in (${d.rods.install === 'snug' ? 'anchors snug tight, not torqued: the cover of ACI 17.9.2 with 20.5.1.3' : 'torqued anchors: 6 da, ACI 17.9.2'}); pedestal area A2 ${n0(d.footing.A2)} in2`,
    ...d.fixed.map((f) => f.note),
  ];
}

/** Render the table and the base plate details into a container. */
export function renderConnectors(container: HTMLElement, result: ConnectorDesign): void {
  container.replaceChildren();
  const wrap = el('div', { class: 'connectors-view' });
  wrap.appendChild(el('h3', {}, `Connectors to the foundation (${result.ok ? 'all covered' : 'some without a catalog connector'})`));
  wrap.appendChild(el('p', { class: 'connectors-disclaimer' }, result.details.disclaimer));
  const table = el('table', { class: 'connectors-table' });
  const head = el('tr');
  for (const h of ['Location', 'Product', 'Fasteners', 'Demand', 'Allowable', 'Ratio']) head.appendChild(el('th', {}, h));
  table.appendChild(el('thead')).appendChild(head);
  const body = el('tbody');
  for (const row of [...result.details.rows, ...result.details.postCaps]) {
    const lines = checkLines(row);
    const tr = el('tr', { class: row.ok ? 'ok' : 'fail' });
    tr.appendChild(el('td', {}, `${row.location} (${row.role})${row.quantity ? `, quantity ${row.quantity}` : ''}`));
    tr.appendChild(el('td', {}, row.product));
    tr.appendChild(el('td', {}, row.fasteners));
    const dem = el('td');
    const alw = el('td');
    const rat = el('td');
    for (const l of lines) {
      dem.appendChild(el('div', {}, l.demand));
      alw.appendChild(el('div', {}, l.allowable));
      rat.appendChild(el('div', {}, l.ratio));
    }
    tr.append(dem, alw, rat);
    body.appendChild(tr);
  }
  table.appendChild(body);
  wrap.appendChild(table);
  for (const bp of result.details.basePlates) {
    const box = el('div', { class: 'baseplate-detail' });
    box.appendChild(el('h4', {}, `Steel base plate at ${bp.at}`));
    const ul = el('ul');
    for (const line of plateText(bp.design)) ul.appendChild(el('li', {}, line));
    box.appendChild(ul);
    wrap.appendChild(box);
  }
  const notes = el('ul', { class: 'connectors-notes' });
  for (const n of result.notes) notes.appendChild(el('li', {}, n));
  wrap.appendChild(notes);
  container.appendChild(wrap);
}

/** Report blocks (src/report/types.ts ReportBlock) of the connector design: the table, the base plate sheets, the notes. */
export function connectorReportBlocks(result: ConnectorDesign): ReportBlock[] {
  const blocks: ReportBlock[] = [{ kind: 'heading', text: 'Connectors to the foundation' }];
  blocks.push({ kind: 'paragraph', text: result.ok ? 'Every location has a connector that covers the demand.' : 'Some locations have no catalog connector that covers the demand (shaded rows).', style: result.ok ? 'ok' : 'fail' });
  const rows: string[][] = [];
  const status: ('fail' | 'ok' | undefined)[] = [];
  for (const row of [...result.details.rows, ...result.details.postCaps]) {
    const lines = checkLines(row);
    rows.push([
      `${row.location} (${row.role})${row.quantity ? `, quantity ${row.quantity}` : ''}`,
      row.product,
      row.fasteners,
      lines.map((l) => l.demand).join('; '),
      lines.map((l) => l.allowable).join('; '),
      fmtRatio(row.ratio),
      okText(row.ok),
    ]);
    status.push(row.ok ? undefined : 'fail');
  }
  blocks.push({
    kind: 'table',
    id: 'connectors',
    title: 'Connector schedule',
    columns: [{ label: 'Location' }, { label: 'Product' }, { label: 'Fasteners' }, { label: 'Demand', align: 'right' }, { label: 'Allowable', align: 'right' }, { label: 'Ratio', align: 'right' }, { label: 'Check', align: 'center' }],
    rows,
    status,
    note: 'Ratio = demand / allowable. Catalog connectors: ASD, 160 load duration for wind and earthquake. Anchors and steel base plates: strength design (ratio of required to design strength).',
  });
  if (result.details.basePlates.length > 0) {
    blocks.push({
      kind: 'calcs',
      title: 'Steel base plates (AISC Design Guide 1, ACI 318-19 Chapter 17)',
      cards: result.details.basePlates.map((bp) => ({ title: `Base plate at ${bp.at}: ${bp.design.label}`, lines: [...plateText(bp.design), ...bp.design.calcs], ok: bp.design.ok })),
    });
  }
  blocks.push({ kind: 'list', items: result.notes });
  return blocks;
}
