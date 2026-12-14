/**
 * The Foundation tab content: the input form (concrete strength, soil, frost depth, foundation type), a
 * verdict, the footing and check tables, and the plan and section sketches. Pure DOM; the host calls
 * renderFoundation again with the recomputed result whenever onChange fires.
 */
import { n0, nd, okText, pct } from '@/report/format';
import { el, nextId } from '@/ui/dom';
import { SOIL_CLASSES } from './codes';
import { withSoilClass } from './design';
import { planSketch, sectionSketch } from './sketch';
import { CONCRETE_STRENGTHS, type FootingDesign, type FoundationInput, type FoundationResult, type SoilClassId } from './types';

type OnChange = (next: FoundationInput) => void;

function selectField(label: string, options: { value: string; label: string }[], value: string, onSet: (v: string) => void, description?: string): HTMLElement {
  const wrap = el('div', { class: 'ui-field' });
  const id = nextId('fdn-select');
  wrap.append(el('label', { for: id, class: 'ui-label' }, label));
  const select = el('select', { id, class: 'ui-input' });
  for (const o of options) select.append(el('option', { value: o.value }, o.label));
  select.value = value;
  select.addEventListener('change', () => onSet(select.value));
  wrap.append(select);
  if (description) wrap.append(el('div', { class: 'ui-hint' }, description));
  return wrap;
}

function numberField(label: string, unit: string, value: number, min: number, max: number, step: number, onSet: (v: number) => void, description?: string): HTMLElement {
  const wrap = el('div', { class: 'ui-field' });
  const id = nextId('fdn-num');
  wrap.append(el('label', { for: id, class: 'ui-label' }, `${label} (${unit})`));
  const input = el('input', { id, type: 'number', class: 'ui-input', min: String(min), max: String(max), step: String(step), inputmode: 'decimal' });
  input.value = String(value);
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (input.value.trim() === '' || !Number.isFinite(v)) {
      input.value = String(value);
      return;
    }
    onSet(Math.min(max, Math.max(min, v)));
  });
  wrap.append(input);
  if (description) wrap.append(el('div', { class: 'ui-hint' }, description));
  return wrap;
}

function checkboxField(label: string, value: boolean, onSet: (v: boolean) => void): HTMLElement {
  const wrap = el('div', { class: 'ui-field ui-check' });
  const id = nextId('fdn-check');
  const input = el('input', { id, type: 'checkbox' });
  input.checked = value;
  input.addEventListener('change', () => onSet(input.checked));
  wrap.append(input, el('label', { for: id, class: 'ui-label' }, label));
  return wrap;
}

function table(label: string, headers: { text: string; numeric?: boolean }[]): { wrap: HTMLElement; body: HTMLTableSectionElement } {
  const wrap = el('div', { class: 'ui-table-wrap' });
  const t = el('table', { class: 'ui-table', 'aria-label': label });
  const head = el('tr');
  for (const h of headers) head.append(el('th', { scope: 'col', class: h.numeric ? 'num' : '' }, h.text));
  const thead = el('thead');
  thead.append(head);
  const body = el('tbody');
  t.append(thead, body);
  wrap.append(t);
  return { wrap, body };
}

function row(body: HTMLTableSectionElement, cells: string[], numeric: number[] = [], cls = ''): void {
  const tr = el('tr', cls ? { class: cls } : {});
  cells.forEach((c, i) => tr.append(el('td', { class: numeric.includes(i) ? 'num' : '' }, c)));
  body.append(tr);
}

const KIND: Record<string, string> = { strip: 'Strip', spread: 'Spread', 'grade-beam': 'Grade beam' };

function sizeText(f: FootingDesign): string {
  return f.kind === 'spread' ? `${nd(f.dims.width, 0)} x ${nd(f.dims.length, 0)} x ${nd(f.dims.thickness, 0)} in` : `${nd(f.dims.width, 0)} in wide, ${nd(f.dims.thickness, 0)} in ${f.kind === 'strip' ? 'slab' : 'deep'}`;
}

function checksTable(f: FootingDesign): HTMLElement {
  const { wrap, body } = table(`${f.label} checks`, [
    { text: 'Check' },
    { text: 'Code' },
    { text: 'Demand / required', numeric: true },
    { text: 'Capacity / provided', numeric: true },
    { text: 'Ratio', numeric: true },
    { text: 'Combination' },
    { text: 'Result' },
  ]);
  const v = (x: number, unit: string): string => (Number.isFinite(x) ? `${Math.abs(x) >= 100 ? n0(x) : nd(x, 2)} ${unit}` : 'inf');
  for (const c of f.checks) row(body, [c.name, c.section, v(c.demand, c.unit), v(c.capacity, c.unit), c.isMinimum ? 'min' : nd(c.ratio, 2), c.combo, okText(c.ok)], [2, 3, 4], c.ok ? '' : 'fail');
  return wrap;
}

export function renderFoundation(container: HTMLElement, result: FoundationResult | null, input: FoundationInput, onChange: OnChange): void {
  container.replaceChildren();
  const root = el('div', { class: 'ui-results ui-foundation' });
  container.append(root);
  const set = (patch: Partial<FoundationInput>): void => onChange({ ...input, ...patch });
  const setSoilNumber = (patch: Partial<FoundationInput>): void => onChange({ ...input, ...patch, soilClass: 'custom' });

  root.append(el('h2', {}, 'Foundation'));
  root.append(el('p', { class: 'ui-hint' }, "Footings for the reactions the structure puts on the ground: strip footings under stud walls, spread footings or grade beams at posts. Presumptive soil values (IBC 2024 Table 1806.2), ACI 318-19 concrete. Not a geotechnical report."));

  const form = el('div', { class: 'ui-form ui-foundation-form' });
  form.append(
    selectField('Concrete strength', CONCRETE_STRENGTHS.map((s) => ({ value: String(s), label: `${n0(s)} psi (${s / 1000}k)` })), String(input.fc), (v) => set({ fc: Number(v) as FoundationInput['fc'] })),
    selectField('Rebar', [{ value: '60', label: 'ASTM A615 Grade 60' }], '60', () => undefined),
    selectField(
      'Soil (IBC Table 1806.2)',
      [...SOIL_CLASSES.map((s) => ({ value: s.id, label: `${s.label}: ${n0(s.bearingPsf)} psf` })), { value: 'custom', label: 'Custom (from a soils report)' }],
      input.soilClass,
      (v) => onChange(withSoilClass(input, v as SoilClassId)),
    ),
    numberField('Allowable soil bearing', 'psf', input.soilBearing, 500, 20000, 100, (v) => setSoilNumber({ soilBearing: v }), 'IBC Table 1806.2 gravel: 3,000 psf; clay: 1,500 psf.'),
    numberField('Frost depth', 'in', input.frostDepth, 0, 96, 1, (v) => set({ frostDepth: v }), 'The bottom of every footing is at least this far below grade (IRC R403.1.4).'),
    numberField('Top of concrete above grade', 'in', input.reveal, 0, 48, 1, (v) => set({ reveal: v }), 'Stem wall and pedestal reveal.'),
    numberField('Soil unit weight', 'pcf', input.soilUnitWeight, 60, 150, 5, (v) => set({ soilUnitWeight: v })),
    numberField('Friction coefficient', '', input.friction, 0, 1, 0.05, (v) => setSoilNumber({ friction: v }), 'Multiplies the dead load (IBC Table 1806.2 gravel: 0.35; clay: none, cohesion instead).'),
    numberField('Cohesion', 'psf', input.cohesion, 0, 2000, 10, (v) => setSoilNumber({ cohesion: v }), 'Limited to half the dead load (IBC 1806.3.2).'),
    numberField('Passive (lateral bearing)', 'psf per ft', input.passivePsfPerFt, 0, 2000, 10, (v) => setSoilNumber({ passivePsfPerFt: v }), '0 ignores passive resistance.'),
    selectField(
      'Foundation type',
      [
        { value: 'strip-and-spread', label: 'Strip footings + spread footings at posts' },
        { value: 'grade-beam', label: 'Grade beams under post lines' },
      ],
      input.type,
      (v) => set({ type: v as FoundationInput['type'] }),
    ),
    checkboxField('Count the soil over the footing in the uplift check (30 degree wedge)', input.soilWedge, (v) => set({ soilWedge: v })),
  );
  root.append(form);

  if (!result) {
    root.append(el('p', { class: 'ui-hint' }, 'No base reactions yet: design the walls first.'));
    return;
  }

  const verdict = el('p', { class: result.ok ? 'ui-verdict ok' : 'ui-verdict fail', role: 'status' });
  verdict.textContent = result.ok
    ? `All ${result.totals.footings} footings pass, largest utilization ${pct(result.ratio)}. ${nd(result.totals.concreteCuYd, 1)} cu yd of concrete, ${n0(result.totals.rebarLb)} lb of rebar.`
    : `Some footings fail (largest utilization ${pct(result.ratio)}).`;
  root.append(verdict);
  for (const w of result.warnings) root.append(el('p', { class: 'ui-warning' }, w));

  const { wrap, body } = table('Footings', [{ text: 'Footing' }, { text: 'Type' }, { text: 'Size' }, { text: 'Bottom below grade', numeric: true }, { text: 'Bars' }, { text: 'Concrete, cu yd', numeric: true }, { text: 'Bars, lb', numeric: true }, { text: 'Utilization', numeric: true }, { text: 'Result' }]);
  for (const f of result.footings) row(body, [f.label, KIND[f.kind] ?? f.kind, sizeText(f), `${nd(f.dims.bottomBelowGrade, 0)} in`, f.reinforcement, nd(f.concreteCuYd, 2), nd(f.rebarLb, 0), pct(f.ratio), okText(f.ok)], [3, 5, 6, 7], f.ok ? '' : 'fail');
  row(body, ['Total', '', '', '', '', nd(result.totals.concreteCuYd, 2), nd(result.totals.rebarLb, 0), pct(result.ratio), okText(result.ok)], [5, 6, 7], 'total');
  root.append(wrap);

  const sketches = el('div', { class: 'ui-foundation-sketches' });
  sketches.append(planSketch(result));
  for (const kind of ['strip', 'spread', 'grade-beam'] as const) {
    const f = result.footings.find((x) => x.kind === kind);
    if (f) sketches.append(sectionSketch(f, input));
  }
  root.append(sketches);

  for (const f of result.footings) {
    const d = el('details', f.ok ? {} : { open: '' });
    d.append(el('summary', {}, `${f.label}: ${sizeText(f)}, ${f.reinforcement}`));
    d.append(checksTable(f));
    if (f.notes.length) d.append(el('p', { class: 'ui-hint' }, f.notes.join(' ')));
    root.append(d);
  }
  const eq = result.equilibrium;
  root.append(el('p', { class: 'ui-hint' }, `Equilibrium: the footings carry every applied load (largest difference ${nd(eq.maxError, 3)} lb).`));
  const notes = el('ul', { class: 'ui-notes' });
  for (const n of result.notes) notes.append(el('li', {}, n));
  root.append(notes);
}
