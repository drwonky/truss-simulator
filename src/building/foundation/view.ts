/**
 * The Foundation tab content: the input form (concrete strength, soil, frost depth, foundation type), a
 * verdict, the footing and check tables, and the plan and section sketches. Pure DOM; the host calls
 * renderFoundation again with the recomputed result whenever onChange fires.
 */
import { n0, nd, okText, pct } from '@/report/format';
import { el, nextId } from '@/ui/dom';
import { SOIL_CLASSES } from './codes';
import { TUBE_DIAMETERS, TUBE_STOCK_LENGTH } from './codes2';
import { withSoilClass } from './design';
import { layoutRebar, type RebarOptions } from './rebarLayout';
import { planSketch, sectionSketch, sideSketch } from './sketch';
import { CONCRETE_STRENGTHS, pilasterText, type FootingDesign, type FoundationInput, type FoundationResult, type SoilClassId } from './types';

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

const KIND: Record<string, string> = { strip: 'Strip', spread: 'Spread', 'grade-beam': 'Continuous footing', pier: 'Tube pier' };

function sizeText(f: FootingDesign): string {
  if (f.kind === 'pier' && f.pier) {
    const p = f.pier;
    return p.footing === 'straight' ? `${nd(p.diameter, 0)} in straight pier, ${nd(f.dims.totalDepth, 0)} in deep` : `${nd(p.diameter, 0)} in pier on a ${nd(p.footingSize, 0)} in ${p.footing === 'bell' ? 'round' : 'square'} footing, ${nd(f.dims.thickness, 0)} in thick`;
  }
  if (f.kind === 'grade-beam') return `${nd(f.dims.width, 0)} in wide x ${nd(f.dims.thickness, 0)} in slab, ${nd(f.dims.stemWidth, 0)} in stem${f.pilasters?.length ? ` (${pilasterText(f)})` : ''}, ${nd(f.dims.totalDepth, 0)} in deep`;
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

export function renderFoundation(container: HTMLElement, result: FoundationResult | null, input: FoundationInput, onChange: OnChange, rebar?: RebarOptions): void {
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
        { value: 'continuous', label: 'Continuous footing (with stem wall) along the walls' },
        { value: 'strip-and-spread', label: 'Spread footings at posts' },
        { value: 'sonotube', label: 'Round piers in cardboard forms (Sonotube)' },
      ],
      input.type,
      (v) => set({ type: v as FoundationInput['type'] }),
      'Stud walls always get a continuous strip footing. This sets what goes under the posts of a post-and-beam building: a reinforced footing with a stem wall along each post line (it ties the posts together and carries frame forces along the line), a pad under every post, or a tube pier at every post.',
    ),
    selectField(
      'Footing minimums',
      [
        { value: 'auto', label: 'Automatic (IRC for wood-framed, ACI 318 for steel-framed)' },
        { value: 'irc', label: 'IRC prescriptive (R403.1: 6 in thick footing, 12 in wide; stem wall 6 in)' },
        { value: 'aci', label: 'ACI 318 plain concrete (8 in thick)' },
      ],
      input.minimums,
      (v) => set({ minimums: v as FoundationInput['minimums'] }),
      result ? result.minimums.reason : 'The IRC minimums apply to light-frame (wood) construction of one or two stories; a steel-framed building with seismic frames is engineered, so the ACI 318 / IBC minimums apply.',
    ),
    ...(input.type === 'continuous'
      ? [numberField('Modulus of subgrade reaction', 'pci', input.subgradeModulus, 0, 2000, 10, (v) => set({ subgradeModulus: v }), '0 = from the allowable bearing (k = 40 x 3 x qa, Bowles): the soil springs under the continuous footing.')]
      : []),
    ...(input.type === 'sonotube'
      ? [
          selectField('Form diameter', [{ value: '0', label: 'Automatic (the smallest that works)' }, ...TUBE_DIAMETERS.map((d) => ({ value: String(d), label: `${d} in` }))], String(input.tubeDiameter), (v) => set({ tubeDiameter: Number(v) }), 'Standard cardboard form (Sonotube) diameters. The form has to hold the post base and give the anchors their edge distance.'),
          selectField(
            'Under the pier',
            [
              { value: 'auto', label: 'Automatic (smallest that passes)' },
              { value: 'none', label: 'Nothing: straight pier on its end area' },
              { value: 'pad', label: 'Square pad' },
              { value: 'bell', label: 'Round (bell) footing' },
            ],
            input.pierFooting,
            (v) => set({ pierFooting: v as FoundationInput['pierFooting'] }),
          ),
          numberField('Skin friction on the pier', 'psf', input.skinFriction, 0, 1000, 10, (v) => set({ skinFriction: v }), '0 ignores it. Counted only below the frost depth. A geotechnical value: use the soils report.'),
          checkboxField('A slab or rigid floor at grade holds the top of a straight pier (IBC 1807.3.2.2, constrained)', input.pierConstrained, (v) => set({ pierConstrained: v })),
        ]
      : []),
    checkboxField('Count the soil over the footing in the uplift check (30 degree wedge)', input.soilWedge, (v) => set({ soilWedge: v })),
    ...(input.type === 'continuous' ? [checkboxField('Stem wall poured on the hardened footing (a construction joint, not one continuous pour): IRC R403.1.3.1 dowels in SDC D', input.stemJoint, (v) => set({ stemJoint: v }))] : []),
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

  const { wrap, body } = table('Footings', [{ text: 'Footing' }, { text: 'Type' }, { text: 'Size' }, { text: 'Bottom below grade', numeric: true }, { text: 'Bars' }, { text: 'Size set by' }, { text: 'Concrete, cu yd', numeric: true }, { text: 'Bars, lb', numeric: true }, { text: 'Utilization', numeric: true }, { text: 'Result' }]);
  for (const f of result.footings) row(body, [f.label, KIND[f.kind] ?? f.kind, sizeText(f), `${nd(f.dims.bottomBelowGrade, 0)} in`, f.reinforcement, f.sizeSetBy ? `${f.sizeSetBy.width}; ${f.sizeSetBy.depth}` : '', nd(f.concreteCuYd, 2), nd(f.rebarLb, 0), pct(f.ratio), okText(f.ok)], [3, 6, 7, 8], f.ok ? '' : 'fail');
  row(body, ['Total', '', '', '', '', '', nd(result.totals.concreteCuYd, 2), nd(result.totals.rebarLb, 0), pct(result.ratio), okText(result.ok)], [6, 7, 8], 'total');
  root.append(wrap);

  const sketches = el('div', { class: 'ui-foundation-sketches' });
  sketches.append(planSketch(result));
  for (const kind of ['strip', 'spread', 'grade-beam', 'pier'] as const) {
    const f = result.footings.find((x) => x.kind === kind);
    if (f) sketches.append(sectionSketch(f, input));
  }
  // Side view along the longest continuous footing (and strip): every stirrup where the layout puts it, laps, dowels, posts and anchor rods.
  const layout = layoutRebar(result.footings, rebar);
  for (const kind of ['grade-beam', 'strip'] as const) {
    const rf = layout.footings.filter((x) => x.kind === kind).sort((a, b) => b.frame.length - a.frame.length)[0];
    if (rf) sketches.append(sideSketch(rf));
  }
  if (layout.unplaced.length) sketches.append(el('p', { class: 'ui-hint' }, `Bars not drawn (the layout does not know their role): ${layout.unplaced.map((u) => `${u.mark} ${u.role}`).join('; ')}.`));
  root.append(sketches);

  for (const f of result.footings) {
    const d = el('details', f.ok ? {} : { open: '' });
    d.append(el('summary', {}, `${f.label}: ${sizeText(f)}, ${f.reinforcement}`));
    if (f.sizeSetBy) d.append(el('p', { class: 'ui-size-set-by' }, f.sizeSetBy.text));
    d.append(checksTable(f));
    if (f.bars.length) {
      const t = table(`${f.label}: bar schedule`, [{ text: 'Mark' }, { text: 'Where' }, { text: 'Bars' }, { text: 'Length each, ft', numeric: true }, { text: 'Weight, lb', numeric: true }, { text: 'Why this many' }]);
      for (const g of f.bars) row(t.body, [g.mark, g.role, `${g.count} #${g.size}${g.spacing ? ` at ${g.spacing} in` : ''}`, nd(g.lengthIn / 12, 1), nd(g.weightLb, 1), g.why ?? ''], [3, 4]);
      d.append(t.wrap);
    }
    if (f.notes.length) d.append(el('p', { class: 'ui-hint' }, f.notes.join(' ')));
    root.append(d);
  }
  if (result.tubes.length) {
    const t = table('Cardboard forms', [{ text: 'Form diameter' }, { text: 'Pieces', numeric: true }, { text: 'Total length, ft', numeric: true }, { text: `12 ft stock lengths`, numeric: true }]);
    for (const x of result.tubes) row(t.body, [`${x.diameter} in`, String(x.pieces), nd(x.totalLengthIn / 12, 1), String(x.stockLengths)], [1, 2, 3]);
    root.append(el('p', { class: 'ui-hint' }, `Cardboard forms (Sonotube), cut to length from ${TUBE_STOCK_LENGTH / 12} ft stock.`), t.wrap);
  }
  const eq = result.equilibrium;
  root.append(el('p', { class: 'ui-hint' }, `Equilibrium: the footings carry every applied load (largest difference ${nd(eq.maxError, 3)} lb).`));
  const notes = el('ul', { class: 'ui-notes' });
  for (const n of result.notes) notes.append(el('li', {}, n));
  root.append(notes);
}
