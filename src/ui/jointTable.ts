/**
 * Bolted joint results: one row per joint (by panel point number), showing the worst bolt group
 * there in plain terms: the force it carries, the bolt shear stress, its capacity and whether it
 * holds.
 */
import type { JointChecks } from '@/design/types';
import type { SteelJointChecks } from '@/design/steel/joints';
import type { TrussModel } from '@/model/types';
import { memberName } from '@/model/numbering';
import { trimNumber, withThousands } from '@/units';
import { el } from './dom';

const n0 = (v: number): string => withThousands(trimNumber(v, 0));

export interface JointTable {
  update(checks: JointChecks | null, truss: TrussModel | null): void;
  destroy(): void;
}

export function createJointTable(container: HTMLElement): JointTable {
  const root = el('div', { class: 'ui-joints' });
  container.append(root);
  return {
    update(checks, truss) {
      root.replaceChildren();
      if (!checks) {
        root.hidden = true;
        return;
      }
      root.hidden = false;
      root.append(el('h3', {}, 'Bolted joints'));
      const point = new Map(truss?.nodes.map((n) => [n.id, n.point]) ?? []);
      const rows = checks.envelope
        .map((j) => ({ j, worst: j.pieces.reduce((a, b) => (b.ratio > a.ratio ? b : a), j.pieces[0]!) }))
        .filter((r) => r.worst)
        .sort((a, b) => (point.get(a.j.node) ?? 0) - (point.get(b.j.node) ?? 0));
      const table = el('table', { class: 'ui-table' });
      const head = el('tr');
      for (const h of ['Point', 'Worst member', 'Bolt force (lb)', 'Bolt shear stress (psi)', 'Capacity (lb)', 'Use', 'Result']) {
        head.append(el('th', { scope: 'col' }, h));
      }
      const thead = el('thead');
      thead.append(head);
      table.append(thead);
      const tbody = el('tbody');
      for (const { j, worst } of rows) {
        const fails = worst.ratio > 1;
        const tr = el('tr', { 'data-node': j.node, class: fails ? 'fails' : '' });
        const cells = [
          String(point.get(j.node) ?? j.node),
          worst.members.map((m) => memberName(truss, m)).join(' + '),
          n0(worst.force),
          n0(worst.boltShearStress),
          n0(worst.capacity),
          `${Math.round(worst.ratio * 100)}%`,
          fails ? 'FAILS' : 'OK',
        ];
        cells.forEach((c) => tr.append(el('td', {}, c)));
        tbody.append(tr);
      }
      table.append(tbody);
      root.append(table);
      const failing = rows.filter((r) => r.worst.ratio > 1).length;
      root.append(
        el(
          'p',
          { class: failing ? 'ui-joints-note fails' : 'ui-joints-note' },
          failing
            ? `${failing} joint${failing > 1 ? 's' : ''} would fail: the bolts shear or crush the wood. Use bigger or more bolts. Press Play in ⋯ View to watch the collapse.`
            : 'All bolted joints hold. Use = force ÷ capacity (NDS 2024 bolt yield limits, steel side plates, double shear).',
        ),
      );
    },
    destroy() {
      root.remove();
    },
  };
}

const pctText = (v: number): string => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '∞');

/**
 * Welded steel joints (AISC 360-22 Chapter K): one row per joint with its type, the webs, the limit state that governs,
 * the reinforcing plate (doubler) if any, the use and the result; joints outside the limits of applicability or not
 * Chapter K connections get no number. Returns the table and the notes under it.
 */
export function steelJointTable(checks: SteelJointChecks): HTMLElement[] {
  const wrap = el('div', { class: 'ui-table-wrap' });
  const table = el('table', { class: 'ui-table', 'aria-label': 'Welded joints' });
  const head = el('tr');
  for (const h of ['Point', 'Type', 'Webs', 'Governs', 'Doubler', 'Use', 'Result']) head.append(el('th', { scope: 'col', class: h === 'Use' ? 'num' : '' }, h));
  const thead = el('thead');
  thead.append(head);
  const body = el('tbody');
  const rows = [...checks.envelope].sort((a, b) => (a.point ?? 0) - (b.point ?? 0));
  for (const j of rows) {
    const tr = el('tr', { 'data-node': j.node, class: j.status === 'fail' ? 'fails' : '' });
    const governs = j.status === 'outside' ? 'outside the limits of applicability (Table K3.2A)' : j.status === 'na' ? 'not a Chapter K connection' : `${j.governing} (${j.combo})`;
    const doubler = j.doubler ? `${trimNumber(j.doubler.thickness, 4)} x ${trimNumber(j.doubler.width, 2)} x ${trimNumber(j.doubler.length, 1)} in${j.doubler.auto ? ' (auto)' : ''}` : 'none';
    const use = j.status === 'ok' || j.status === 'fail' ? pctText(j.ratio) : '-';
    const result = j.status === 'fail' ? 'FAILS' : j.status === 'ok' ? 'OK' : j.status === 'outside' ? 'NOT VERIFIED' : 'n/a';
    [String(j.point ?? j.node), j.kind, j.branches.join(' + ') || '-', governs, doubler, use, result].forEach((t, i) => tr.append(el('td', { class: i === 5 ? 'num' : '' }, t)));
    if (j.status === 'outside' && j.outside.length > 0) tr.title = j.outside.join('; ');
    body.append(tr);
  }
  table.append(thead, body);
  wrap.append(table);
  const out: HTMLElement[] = [wrap];
  const reasons = rows.filter((j) => j.status === 'outside').map((j) => `Joint ${j.point ?? j.node}: ${j.outside.join('; ')}`);
  if (reasons.length > 0) {
    const list = el('ul', { class: 'ui-hint ui-checks-notices' });
    for (const r of reasons) list.append(el('li', {}, r));
    out.push(list);
  }
  out.push(
    el(
      'p',
      { class: 'ui-hint' },
      'Branches are assumed welded all round with a weld that develops the branch wall (required fillet leg in the report); the chord is continuous through the joint. Joints at heels and peaks are mitred chord welds, not Chapter K connections: the member strengths govern there.',
    ),
  );
  return out;
}

export interface SteelJointPanel {
  update(checks: SteelJointChecks | null): void;
}

/** The welded joint table of the Material & Connections tab. */
export function createSteelJointTable(container: HTMLElement): SteelJointPanel {
  const root = el('div', { class: 'ui-steel-joints' });
  container.append(root);
  return {
    update(checks) {
      root.replaceChildren();
      root.hidden = !checks;
      if (!checks) return;
      root.append(el('h3', {}, 'Welded joints'), ...steelJointTable(checks));
    },
  };
}
