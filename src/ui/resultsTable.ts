import { memberName } from '@/model/numbering';
import type { AnalysisRun } from '@/analysis/types';
import { formatForce, formatLength, formatStress, trimNumber, withThousands } from '@/units';
import { lumberShortLabel } from '@/data/lumberLabel';
import { ENVELOPE_VIEW, ROLE_LABEL, downloadText, findCombo, governing, rowsForView, toCsv } from './csv';
import { el } from './dom';

export interface ResultsTableOptions {
  /** Called with the CSV text and file name instead of downloading (tests, custom hosts). */
  onDownload?(filename: string, csv: string): void;
}

export interface ResultsTable {
  update(run: AnalysisRun | null): void;
  /** Highlight a member row (does not fire onSelect) and scroll it into view. */
  select(memberId: string | null): void;
  onSelect(cb: (memberId: string) => void): void;
  /** Current view: 'envelope' or a combination id. */
  getView(): string;
  destroy(): void;
}

type SortKey = 'member' | 'type' | 'section' | 'length' | 'axial' | 'moment' | 'shear' | 'fa' | 'fb' | 'gov';

interface Col {
  key: SortKey;
  label: string;
  numeric: boolean;
}

const COLS: Col[] = [
  { key: 'member', label: 'Member', numeric: false },
  { key: 'type', label: 'Type', numeric: false },
  { key: 'section', label: 'Size', numeric: false },
  { key: 'length', label: 'Length', numeric: true },
  { key: 'axial', label: 'Axial (lb)', numeric: true },
  { key: 'moment', label: 'Max M (in-lb)', numeric: true },
  { key: 'shear', label: 'Max V (lb)', numeric: true },
  { key: 'fa', label: 'fa (psi)', numeric: true },
  { key: 'fb', label: 'fb (psi)', numeric: true },
  { key: 'gov', label: 'Governing combo', numeric: false },
];

const num0 = (v: number): string => withThousands(trimNumber(v, 0));

export function createResultsTable(container: HTMLElement, opts: ResultsTableOptions = {}): ResultsTable {
  const root = el('div', { class: 'ui-results' });
  container.append(root);

  let run: AnalysisRun | null = null;
  let view = ENVELOPE_VIEW;
  let sort: { key: SortKey; dir: 'asc' | 'desc' } | null = null;
  let selected: string | null = null;
  let cb: ((id: string) => void) | null = null;

  function sortValue(r: ReturnType<typeof rowsForView>[number], key: SortKey): string | number {
    switch (key) {
      case 'member': return run ? memberName(run.ctx.truss, r.member) : r.member;
      case 'type': return ROLE_LABEL[r.role];
      case 'section': return `${r.section} ${lumberShortLabel(r.lumber)}`;
      case 'length': return r.length;
      case 'axial': return r.axial;
      case 'moment': return Math.abs(r.moment);
      case 'shear': return r.shear;
      case 'fa': return r.fa;
      case 'fb': return r.fb;
      case 'gov': return run ? governing(run, r) : '';
    }
  }

  function applySelection(scroll: boolean): void {
    for (const tr of root.querySelectorAll<HTMLElement>('tr[data-member]')) {
      const on = tr.dataset.member === selected;
      tr.classList.toggle('selected', on);
      tr.setAttribute('aria-selected', String(on));
      if (on && scroll && typeof tr.scrollIntoView === 'function') tr.scrollIntoView({ block: 'nearest' });
    }
  }

  function choose(id: string): void {
    selected = id;
    applySelection(false);
    cb?.(id);
  }

  function render(): void {
    root.replaceChildren();
    if (!run) {
      root.append(el('p', { class: 'ui-empty' }, 'No results yet. Build a truss and add loads to see member forces.'));
      return;
    }
    const r = run;
    if (view !== ENVELOPE_VIEW && !findCombo(r, view)) view = ENVELOPE_VIEW;

    // toolbar: view selector + CSV
    const bar = el('div', { class: 'ui-toolbar' });
    const selId = 'ui-view-select';
    const sel = el('select', { id: selId, class: 'ui-input', 'aria-label': 'Result view' });
    sel.append(el('option', { value: ENVELOPE_VIEW }, 'Envelope (governing)'));
    for (const c of r.combos) sel.append(el('option', { value: c.combo.id }, c.combo.label));
    sel.value = view;
    sel.addEventListener('change', () => {
      view = sel.value;
      render();
    });
    const csvBtn = el('button', { type: 'button', class: 'ui-button' }, 'Download CSV');
    csvBtn.addEventListener('click', () => {
      const name = `truss-results-${view}.csv`.replace(/[^\w.-]+/g, '_');
      const text = toCsv(r, view);
      if (opts.onDownload) opts.onDownload(name, text);
      else downloadText(name, text);
    });
    bar.append(el('label', { for: selId, class: 'ui-label' }, 'View'), sel, csvBtn);
    root.append(bar);

    const combo = view === ENVELOPE_VIEW ? null : findCombo(r, view);
    const failed = combo && combo.outcome.ok === false ? combo.outcome : null;
    const envFailures = view === ENVELOPE_VIEW ? r.combos.filter((c) => !c.outcome.ok) : [];
    const msg = failed
      ? `${combo?.combo.label} failed: ${failed.message}`
      : envFailures.length
        ? `${envFailures.length} combination(s) failed: ${envFailures.map((c) => c.combo.label).join(', ')}`
        : '';
    if (msg) root.append(el('div', { class: 'ui-alert', role: 'alert' }, msg));

    // member table
    const rows = [...rowsForView(r, view)];
    if (sort) {
      const { key, dir } = sort;
      const f = dir === 'asc' ? 1 : -1;
      rows.sort((a, b) => {
        const x = sortValue(a, key);
        const y = sortValue(b, key);
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
        return c * f;
      });
    }
    const wrap = el('div', { class: 'ui-table-wrap' });
    const table = el('table', { class: 'ui-table', 'aria-label': 'Member results' });
    const trh = el('tr');
    for (const col of COLS) {
      if (col.key === 'gov' && view !== ENVELOPE_VIEW) continue;
      const th = el('th', { scope: 'col', class: col.numeric ? 'num' : '' });
      th.setAttribute('aria-sort', sort?.key === col.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      const b = el('button', { type: 'button', class: 'ui-sort', 'data-key': col.key }, col.label);
      b.addEventListener('click', () => {
        sort = sort?.key === col.key && sort.dir === 'asc' ? { key: col.key, dir: 'desc' } : { key: col.key, dir: 'asc' };
        render();
      });
      th.append(b);
      trh.append(th);
    }
    const thead = el('thead');
    thead.append(trh);
    table.append(thead);
    const tbody = el('tbody');
    for (const m of rows) {
      const tr = el('tr', { 'data-member': m.member, tabindex: '0', 'aria-selected': 'false' });
      const axial = `${num0(Math.abs(m.axial))} ${m.axial < 0 ? 'C' : m.axial > 0 ? 'T' : ''}`.trim();
      const cells: string[] = [
        memberName(r.ctx.truss, m.member),
        ROLE_LABEL[m.role],
        `${m.section} ${lumberShortLabel(m.lumber)}`,
        formatLength(m.length),
        axial,
        num0(Math.abs(m.moment)),
        num0(m.shear),
        num0(m.fa),
        num0(m.fb),
      ];
      if (view === ENVELOPE_VIEW) cells.push(governing(r, m));
      cells.forEach((t, i) => tr.append(el('td', { class: COLS[i]?.numeric ? 'num' : '' }, t)));
      tr.addEventListener('click', () => choose(m.member));
      tr.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          choose(m.member);
        }
      });
      tbody.append(tr);
    }
    if (rows.length === 0) {
      const tr = el('tr');
      tr.append(el('td', { colspan: String(view === ENVELOPE_VIEW ? COLS.length : COLS.length - 1), class: 'ui-empty' }, 'No member results.'));
      tbody.append(tr);
    }
    table.append(tbody);
    wrap.append(table);
    root.append(wrap);

    // reactions
    const reactions = combo ? combo.reactions : envelopeReactions(r);
    const rw = el('div', { class: 'ui-table-wrap' });
    const rt = el('table', { class: 'ui-table ui-reactions', 'aria-label': 'Reactions' });
    const rh = el('tr');
    for (const h of ['Node', 'Rx (lb)', 'Ry (lb)', 'Uplift']) rh.append(el('th', { scope: 'col', class: h === 'Node' || h === 'Uplift' ? '' : 'num' }, h));
    const rthead = el('thead');
    rthead.append(rh);
    rt.append(rthead);
    const rb = el('tbody');
    for (const x of reactions) {
      const tr = el('tr', x.uplift ? { class: 'uplift' } : {});
      tr.append(el('td', {}, x.node), el('td', { class: 'num' }, num0(x.rx)), el('td', { class: 'num' }, num0(x.ry)), el('td', {}, x.uplift ? 'UPLIFT' : ''));
      rb.append(tr);
    }
    rt.append(rb);
    rw.append(el('h4', { class: 'ui-heading' }, view === ENVELOPE_VIEW ? 'Reactions (governing, max Ry)' : 'Reactions'), rt);
    root.append(rw);

    // summary
    root.append(el('p', { class: 'ui-summary' }, summaryText(r, view)));
    applySelection(false);
  }

  function envelopeReactions(r: AnalysisRun): { node: string; rx: number; ry: number; uplift: boolean }[] {
    // Per node: the combination with the largest |Ry|; uplift if any combination lifts the node.
    const byNode = new Map<string, { node: string; rx: number; ry: number; uplift: boolean }>();
    for (const c of r.combos) {
      for (const x of c.reactions) {
        const prev = byNode.get(x.node);
        if (!prev) byNode.set(x.node, { ...x });
        else {
          if (Math.abs(x.ry) > Math.abs(prev.ry)) {
            prev.ry = x.ry;
            prev.rx = x.rx;
          }
          prev.uplift = prev.uplift || x.uplift;
        }
      }
    }
    return [...byNode.values()];
  }

  function spanOf(r: AnalysisRun): number {
    const xs = r.ctx.truss.supports
      .map((s) => r.ctx.analysis.nodes.find((n) => n.id === s.node)?.x)
      .filter((x): x is number => x !== undefined);
    return xs.length >= 2 ? Math.max(...xs) - Math.min(...xs) : r.ctx.xMax - r.ctx.xMin;
  }

  function summaryText(r: AnalysisRun, v: string): string {
    const combo = v === ENVELOPE_VIEW ? null : findCombo(r, v);
    if (combo && !combo.outcome.ok) return `No solution: ${combo.outcome.message}`;
    const ok = combo ? [combo] : r.combos.filter((c) => c.outcome.ok);
    if (ok.length === 0) return 'No successful combinations.';
    const worst = ok.reduce((a, b) => (b.maxDeflection > a.maxDeflection ? b : a));
    const d = worst.maxDeflection;
    const span = spanOf(r);
    const ratio = d > 1e-9 && span > 0 ? ` (L/${Math.round(span / d)}, L = ${formatLength(span)})` : '';
    const where = combo ? '' : ` under ${worst.combo.label}`;
    return `Max deflection ${trimNumber(d, 3)} in${ratio}${where}. Max reaction ${formatForce(Math.max(0, ...ok.flatMap((c) => c.reactions.map((x) => Math.abs(x.ry)))))}; stress max fa ${formatStress(Math.max(0, ...r.envelope.map((m) => Math.abs(m.fa))))}.`;
  }

  render();

  return {
    update(next) {
      run = next;
      render();
    },
    select(id) {
      selected = id;
      applySelection(true);
    },
    onSelect(fn) {
      cb = fn;
    },
    getView: () => view,
    destroy() {
      root.remove();
    },
  };
}
