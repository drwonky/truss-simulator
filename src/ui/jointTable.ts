/**
 * Bolted joint results: one row per joint (by panel point number), showing the worst bolt group
 * there in plain terms: the force it carries, the bolt shear stress, its capacity and whether it
 * holds.
 */
import type { JointChecks } from '@/design/types';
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
