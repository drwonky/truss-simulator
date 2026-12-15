/**
 * The Checks tab: a summary banner (OK / FAILS with the governing item in plain language), the
 * member table (NDS 2024 ASD, or AISC 360-22 ASD for steel), the joint table (truss plates, bolts, or welded
 * steel joints per AISC 360 Chapter K), supports (bearing),
 * deflection, and the settings that change the verdict (deflection limits, bearing length).
 *
 * Rows of the member table carry `data-member` like the results table, so selecting one works the
 * same way (the host passes the id on to the canvas).
 */
import type { AutoLumberResult } from '@/app/autoLumber';
import { renderAutoLumber } from './autoLumberView';
import type { Checks, MemberCheck } from '@/design';
import { DEFAULT_LIVE_LIMIT, DEFAULT_TOTAL_LIMIT, describeBearingSupport } from '@/design';
import { trimNumber, withThousands } from '@/units';
import { memberSizeLabel } from '@/data/lumberLabel';
import { ROLE_LABEL } from './csv';
import { el, nextId } from './dom';
import { steelJointTable } from './jointTable';

export interface ChecksSettings {
  /** Live load deflection limit, L/n. */
  liveLimit: number;
  /** Total load deflection limit, L/n. */
  totalLimit: number;
}

export const DEFAULT_CHECKS_SETTINGS: ChecksSettings = {
  liveLimit: DEFAULT_LIVE_LIMIT,
  totalLimit: DEFAULT_TOTAL_LIMIT,
};

export interface ChecksPanelOptions {
  settings?: ChecksSettings;
  onSettings?(settings: ChecksSettings): void;
}

export interface ChecksPanel {
  update(checks: Checks | null, auto?: AutoLumberResult | null): void;
  /** Highlight a member row (does not fire onSelect) and scroll it into view. */
  select(memberId: string | null): void;
  onSelect(cb: (memberId: string) => void): void;
  getSettings(): ChecksSettings;
  /** Replace the settings (does not fire onSettings). */
  setSettings(settings: Partial<ChecksSettings>): void;
  destroy(): void;
}

const sizeLabel = (m: { section: string; lumber: string }): string => memberSizeLabel(m.section, m.lumber);

type SortKey = 'member' | 'type' | 'section' | 'combo' | 'axial' | 'fb' | 'fv' | 'csi' | 'governs' | 'result';

const COLS: { key: SortKey; label: string; numeric: boolean }[] = [
  { key: 'member', label: 'Member', numeric: false },
  { key: 'type', label: 'Type', numeric: false },
  { key: 'section', label: 'Size', numeric: false },
  { key: 'combo', label: 'Governing load', numeric: false },
  { key: 'axial', label: 'Axial stress (psi)', numeric: true },
  { key: 'fb', label: 'fb (psi)', numeric: true },
  { key: 'fv', label: 'fv (psi)', numeric: true },
  { key: 'csi', label: 'CSI', numeric: true },
  { key: 'governs', label: 'Governs', numeric: false },
  { key: 'result', label: 'Result', numeric: false },
];

const n0 = (v: number): string => withThousands(trimNumber(v, 0));
const ratioText = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : '∞');
const pctText = (v: number): string => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '∞');
const resultText = (ok: boolean): string => (ok ? 'OK' : 'FAILS');

function table(label: string, headers: { text: string; numeric?: boolean }[]): { table: HTMLTableElement; body: HTMLTableSectionElement; wrap: HTMLElement } {
  const wrap = el('div', { class: 'ui-table-wrap' });
  const t = el('table', { class: 'ui-table', 'aria-label': label });
  const head = el('tr');
  for (const h of headers) head.append(el('th', { scope: 'col', class: h.numeric ? 'num' : '' }, h.text));
  const thead = el('thead');
  thead.append(head);
  const body = el('tbody');
  t.append(thead, body);
  wrap.append(t);
  return { table: t, body, wrap };
}

export function createChecksPanel(container: HTMLElement, opts: ChecksPanelOptions = {}): ChecksPanel {
  const root = el('div', { class: 'ui-checks' });
  container.append(root);
  const settings: ChecksSettings = { ...(opts.settings ?? DEFAULT_CHECKS_SETTINGS) };
  let checks: Checks | null = null;
  let auto: AutoLumberResult | null = null;
  let sort: { key: SortKey; dir: 'asc' | 'desc' } | null = null;
  let selected: string | null = null;
  let cb: ((id: string) => void) | null = null;

  const results = el('div', { class: 'ui-checks-results' });

  // Settings: built once so typing is never interrupted by a re-render.
  const settingsBox = el('details', { class: 'ui-checks-settings' });
  settingsBox.setAttribute('open', '');
  settingsBox.append(el('summary', {}, 'Settings'));
  const fields = el('div', { class: 'ui-checks-fields' });
  const inputs = new Map<keyof ChecksSettings, HTMLInputElement>();
  const numberField = (key: keyof ChecksSettings, label: string, hint: string, value: number, min: number, step: number, set: (v: number) => void): void => {
    const id = nextId('ui-chk');
    const wrap = el('div', { class: 'ui-field' });
    const input = el('input', { id, type: 'number', class: 'ui-input', min: String(min), step: String(step), value: String(value), inputmode: 'decimal' });
    inputs.set(key, input);
    input.addEventListener('change', () => {
      const v = Number(input.value);
      const ok = Number.isFinite(v) && v >= min && input.value.trim() !== '';
      input.setAttribute('aria-invalid', String(!ok));
      if (!ok) return;
      set(v);
      opts.onSettings?.({ ...settings });
    });
    wrap.append(el('label', { for: id, class: 'ui-label' }, label), input, el('div', { class: 'ui-hint' }, hint));
    fields.append(wrap);
  };
  numberField('liveLimit', 'Live load deflection limit, L / n', 'Snow, roof live and other live loads alone. Typical: 240.', settings.liveLimit, 1, 10, (v) => (settings.liveLimit = v));
  numberField('totalLimit', 'Total load deflection limit, L / n', 'Dead plus live load. Typical: 180.', settings.totalLimit, 1, 10, (v) => (settings.totalLimit = v));
  settingsBox.append(fields);

  const help = el('details', { class: 'ui-checks-help' });
  help.append(el('summary', {}, 'What do these numbers mean?'));
  const helpList = el('ul', {});
  for (const t of [
    'CSI (combined stress index) is the share of the wood\'s allowable stress that is used, with push/pull and bending added together. Up to 1.00 is OK; above it the member is overstressed.',
    'CD (load duration factor) lets wood carry short loads at higher stress: dead 0.9, snow 1.15, roof live 1.25. Each load combination uses the shortest load in it, so the governing load is the one that uses the most.',
    'Compression members also lose strength to buckling (the column factor CP), and bending makes that worse. Long thin webs and long top chord panels are the usual culprits.',
    'Steel (HSS): the member ratio is the AISC 360-22 ASD interaction (compression E3 and E7, tension D2, bending F7, shear G4, combined H1-1); the load duration factor does not apply. Welded joints are checked against AISC Chapter K (chord wall plastification, punching shear, local yielding of the branch, chord shear in the gap); a joint outside the limits of applicability gets no number.',
    'For plates and bolts, Use = force ÷ capacity. Plates are sized automatically: the smallest standard plate that holds. Bearing is the pressure on the wall under the truss.',
  ]) {
    helpList.append(el('li', {}, t));
  }
  help.append(helpList);

  root.append(results, settingsBox, help);

  function sortValue(m: MemberCheck, key: SortKey): string | number {
    switch (key) {
      case 'member': return m.name;
      case 'type': return ROLE_LABEL[m.role];
      case 'section': return sizeLabel(m);
      case 'combo': return m.comboLabel;
      case 'axial': return m.fc > m.ft ? -m.fc : m.ft;
      case 'fb': return m.fb;
      case 'fv': return m.fv;
      case 'csi': return m.csi;
      case 'governs': return m.mode;
      case 'result': return m.ratio;
    }
  }

  function applySelection(scroll: boolean): void {
    for (const tr of results.querySelectorAll<HTMLElement>('tr[data-member]')) {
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

  function renderBanner(c: Checks): HTMLElement {
    const s = c.summary;
    const banner = el('div', { class: `ui-checks-banner ${s.ok ? 'ok' : 'fails'}`, role: 'status' });
    banner.append(el('span', { class: 'ui-checks-verdict' }, s.ok ? 'OK' : 'FAILS'), el('span', { class: 'ui-checks-headline' }, s.headline));
    const facts: string[] = [];
    if (s.worstWelded) facts.push(`Busiest welded joint: ${s.worstWelded.point ?? '?'} at ${pctText(s.worstWelded.ratio)}`);
    if (s.worstMember) facts.push(`Highest member stress index: ${s.worstMember.name} ${ratioText(s.worstMember.ratio)}`);
    if (s.worstPlate) facts.push(`Busiest plate: joint ${s.worstPlate.point ?? s.worstPlate.node} at ${pctText(s.worstPlate.ratio)}`);
    if (s.worstBolted) facts.push(`Busiest bolted joint: ${s.worstBolted.point ?? '?'} at ${pctText(s.worstBolted.ratio)}`);
    const d = c.deflection;
    if (d.live) facts.push(`Live deflection L/${Number.isFinite(d.live.ratio) ? Math.round(d.live.ratio) : '∞'} (limit L/${d.liveLimit})`);
    if (d.total) facts.push(`Total L/${Number.isFinite(d.total.ratio) ? Math.round(d.total.ratio) : '∞'} (limit L/${d.totalLimit})`);
    if (s.worstBearing) facts.push(`Bearing ${pctText(s.worstBearing.ratio)} used`);
    const box = el('div', { class: 'ui-checks-wrap' });
    box.append(banner, el('p', { class: 'ui-checks-facts' }, facts.join(' · ')));
    if (s.notices.length > 0) {
      const list = el('ul', { class: 'ui-checks-notices' });
      for (const n of s.notices) list.append(el('li', {}, n));
      box.append(list);
    }
    if (s.issues.length > 1) {
      const list = el('ul', { class: 'ui-checks-issues' });
      for (const i of s.issues.slice(1)) list.append(el('li', {}, i.text));
      box.append(list);
    }
    return box;
  }

  function renderMembers(c: Checks): HTMLElement {
    const rows = [...c.members.envelope];
    if (sort) {
      const { key, dir } = sort;
      const f = dir === 'asc' ? 1 : -1;
      rows.sort((a, b) => {
        const x = sortValue(a, key);
        const y = sortValue(b, key);
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * f;
      });
    }
    const wrap = el('div', { class: 'ui-table-wrap' });
    const t = el('table', { class: 'ui-table ui-checks-members', 'aria-label': 'Member checks' });
    const head = el('tr');
    const steelTruss = rows.some((m) => m.steel);
    for (const col of COLS) {
      const th = el('th', { scope: 'col', class: col.numeric ? 'num' : '' });
      th.setAttribute('aria-sort', sort?.key === col.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      const label = steelTruss && col.key === 'csi' ? 'Ratio' : col.label;
      const b = el('button', { type: 'button', class: 'ui-sort', 'data-key': col.key }, label);
      b.addEventListener('click', () => {
        sort = sort?.key === col.key && sort.dir === 'asc' ? { key: col.key, dir: 'desc' } : { key: col.key, dir: 'asc' };
        render();
      });
      th.append(b);
      head.append(th);
    }
    const thead = el('thead');
    thead.append(head);
    const body = el('tbody');
    for (const m of rows) {
      const tr = el('tr', { 'data-member': m.member, tabindex: '0', 'aria-selected': 'false', class: m.ok ? '' : 'fails' });
      const axial = m.fc > m.ft ? `${n0(m.fc)} C` : m.ft > 0 ? `${n0(m.ft)} T` : '0';
      const governs = m.steel ? `${m.mode === 'shear' ? 'shear' : m.steel.governing} (AISC ${m.steel.section})` : m.mode;
      const cells = [m.name, ROLE_LABEL[m.role], sizeLabel(m), m.comboLabel, axial, n0(m.fb), n0(m.fv), ratioText(m.steel ? m.ratio : m.csi), governs, resultText(m.ok)];
      cells.forEach((text, i) => tr.append(el('td', { class: COLS[i]?.numeric ? 'num' : '' }, text)));
      tr.addEventListener('click', () => choose(m.member));
      tr.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          choose(m.member);
        }
      });
      body.append(tr);
    }
    t.append(thead, body);
    wrap.append(t);
    return wrap;
  }

  function renderJoints(c: Checks): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (c.plates) {
      const { wrap, body } = table('Plate joints', [
        { text: 'Point' },
        { text: 'Plate (auto size)' },
        { text: 'Load' },
        { text: 'Governs' },
        { text: 'Use', numeric: true },
        { text: 'Result' },
      ]);
      for (const p of [...c.plates.joints].sort((a, b) => (a.point ?? 0) - (b.point ?? 0))) {
        const tr = el('tr', { 'data-node': p.node, class: p.ok ? '' : 'fails' });
        const size = `MT20 ${p.size.width} x ${p.size.length} in${p.auto ? '' : ' (set)'}`;
        const mode = p.isHeel && p.mode === 'tooth holding' ? 'teeth in wood (heel reduced)' : p.mode;
        [String(p.point ?? p.node), size, p.combo, mode, pctText(p.ratio), resultText(p.ok)].forEach((t, i) =>
          tr.append(el('td', { class: i === 4 ? 'num' : '' }, t)),
        );
        body.append(tr);
      }
      out.push(el('h4', { class: 'ui-heading' }, 'Joints: truss plates'), wrap);
      const notes = new Set(c.plates.joints.flatMap((p) => p.notes));
      if (notes.size > 0) out.push(el('p', { class: 'ui-hint' }, [...notes].join(' ')));
    }
    if (c.steelJoints && c.steelJoints.envelope.length > 0) {
      out.push(el('h4', { class: 'ui-heading' }, 'Joints: welded HSS (AISC 360-22 Chapter K)'), ...steelJointTable(c.steelJoints));
    }
    if (c.bolted && c.boltedRows.length > 0) {
      const { wrap, body } = table('Bolted joints', [
        { text: 'Point' },
        { text: 'Bolts' },
        { text: 'Load' },
        { text: 'Governs' },
        { text: 'Use', numeric: true },
        { text: 'Result' },
      ]);
      for (const j of [...c.boltedRows].sort((x, y) => (x.point ?? 0) - (y.point ?? 0))) {
        const tr = el('tr', { 'data-node': j.node, class: j.ok ? '' : 'fails' });
        const label = `${j.bolts} x ${trimNumber(j.diameter, 3)} in`;
        [String(j.point ?? j.node), label, j.combo, `${j.mode} (${j.members.join(' + ')})`, pctText(j.ratio), resultText(j.ok)].forEach((t, i) =>
          tr.append(el('td', { class: i === 4 ? 'num' : '' }, t)),
        );
        body.append(tr);
      }
      out.push(el('h4', { class: 'ui-heading' }, 'Joints: bolts'), wrap);
    }
    return out;
  }

  function renderSupports(c: Checks): HTMLElement[] {
    const { wrap, body } = table('Bearing at supports', [
      { text: 'Point' },
      { text: 'Reaction (lb)', numeric: true },
      { text: 'Limit state' },
      { text: 'Source' },
      { text: 'Demand', numeric: true },
      { text: 'Allowed', numeric: true },
      { text: 'Use', numeric: true },
      { text: 'Result' },
    ]);
    const amount = (v: number, unit: string): string => (Number.isFinite(v) ? `${n0(v)} ${unit}` : '∞');
    for (const b of c.bearing) {
      b.limits.forEach((l, i) => {
        const tr = el('tr', { 'data-node': b.node, class: l.ok ? '' : 'fails' });
        const cells = [i === 0 ? String(b.point ?? b.node) : '', i === 0 ? n0(b.reaction) : '', `${l.name}: ${l.material}`, l.ref, amount(l.demand, l.unit), amount(l.allowable, l.unit), pctText(l.ratio), resultText(l.ok)];
        cells.forEach((t, k) => tr.append(el('td', { class: k === 1 || (k >= 4 && k <= 6) ? 'num' : '' }, t)));
        body.append(tr);
      });
    }
    const steel = c.bearing.some((b) => b.truss === 'steel');
    const support = c.bearingSupport;
    const on = `The truss is checked on ${describeBearingSupport(support)}${support.kind === 'plate' && support.assumed ? ' (the wall is chosen in Walls & Beams)' : ''}.`;
    const how = steel
      ? `Bearing length ${trimNumber(c.options.bearingWidth, 2)} in (the template's Bearing (wall plate) width). The tube walls: web local yielding, crippling and buckling under the reaction (AISC 360-22 J10, HSS side walls, Omega); ${support.kind === 'steel-beam' ? 'steel on steel does not crush, and the beam web under the truss is checked in Walls & Beams (J10).' : 'the wood under the tube: compression perpendicular to grain (NDS 3.10).'}`
      : `Bearing length ${trimNumber(c.options.bearingWidth, 2)} in (the template's Bearing (wall plate) width), compression perpendicular to grain (NDS 3.10). The wall plate or beam under the truss is checked in Walls & Beams.`;
    const lift = c.bearing.some((b) => b.uplift > 0) ? 'A support that lifts needs a truss tie (uplift is not a bearing check; the tie is chosen in the Foundation tab). ' : '';
    const hint = `${lift}${how} ${on}`;
    return [el('h4', { class: 'ui-heading' }, 'Supports (bearing)'), wrap, el('p', { class: 'ui-hint' }, hint)];
  }

  function renderDeflection(c: Checks): HTMLElement[] {
    const { wrap, body } = table('Deflection', [
      { text: 'Load' },
      { text: 'Where' },
      { text: 'Deflection (in)', numeric: true },
      { text: 'Ratio', numeric: true },
      { text: 'Limit', numeric: true },
      { text: 'Result' },
    ]);
    for (const d of [c.deflection.live, c.deflection.total]) {
      if (!d) continue;
      const tr = el('tr', { class: d.ok ? '' : 'fails' });
      [
        `${d.kind === 'live' ? 'Live' : 'Total'} (${d.load})`,
        d.where === 'overhang' ? 'Overhang (L = 2 x tail)' : 'Span',
        trimNumber(d.delta, 3),
        Number.isFinite(d.ratio) ? `L/${n0(d.ratio)}` : 'L/∞',
        `L/${d.limit}`,
        resultText(d.ok),
      ].forEach((t, i) => tr.append(el('td', { class: i >= 2 && i <= 4 ? 'num' : '' }, t)));
      body.append(tr);
    }
    return [el('h4', { class: 'ui-heading' }, 'Deflection'), wrap];
  }

  function render(): void {
    results.replaceChildren();
    if (!checks) {
      results.append(el('p', { class: 'ui-empty' }, 'No checks yet. Build a truss and add loads to see whether it holds.'));
      return;
    }
    const c = checks;
    results.append(renderBanner(c));
    const autoBox = renderAutoLumber(auto);
    if (autoBox) results.append(autoBox);
    results.append(el('h4', { class: 'ui-heading' }, 'Members'), renderMembers(c));
    results.append(...renderJoints(c), ...renderSupports(c), ...renderDeflection(c));
    applySelection(false);
  }

  render();

  return {
    update(next, nextAuto) {
      checks = next;
      auto = nextAuto ?? null;
      render();
    },
    select(id) {
      selected = id;
      applySelection(true);
    },
    onSelect(fn) {
      cb = fn;
    },
    getSettings: () => ({ ...settings }),
    setSettings(next) {
      for (const key of ['liveLimit', 'totalLimit'] as const) {
        const v = next[key];
        if (v === undefined || !Number.isFinite(v)) continue;
        settings[key] = v;
        const input = inputs.get(key);
        if (input) {
          input.value = String(v);
          input.setAttribute('aria-invalid', 'false');
        }
      }
    },
    destroy() {
      root.remove();
    },
  };
}
