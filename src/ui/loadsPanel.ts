import type { LoadInput, LoadInputType } from '@/analysis/types';
import type { LoadCaseId } from '@/model/types';
import { formatForce, formatLength, formatPressure, parseLength } from '@/units';
import { computeUnbalanced, resolveGroundSnow } from '@/loads/unbalanced';
import { SNOW_EDITIONS, THERMAL_LABELS, computeSnowForSlopes, DEFAULT_SNOW_CALC, type SnowCalcInput } from '@/loads/snow';
import { el, nextId } from './dom';
import { createQuantityField } from './fields';
import { createLateralSections, type LateralSections } from './lateralPanel';
import type { LateralDemandDetail, LateralInput } from '@/loads';

export interface SnowRegionOption {
  id: string;
  label: string;
  psf: number;
}

export interface LoadsPanelOptions {
  inputs: LoadInput[];
  snowRegions: SnowRegionOption[];
  onChange(inputs: LoadInput[]): void;
  /** Top chord slopes in degrees (for the ASCE 7 snow calculator) and eave-to-ridge distance in feet. */
  roofSlopes?: number[];
  roofWidthFt?: number;
  /** Eave-to-ridge distance W (ft) and mean slope (deg) of each roof side, for the unbalanced snow preview. */
  roofSides?: RoofSides;
  /** Wind and seismic (ASCE 7-22) sections: the input (default: both off) and the change callback. Omitted: no sections. */
  lateral?: LateralInput;
  onLateralChange?(lateral: LateralInput): void;
}

export interface RoofSides {
  left: { W: number; thetaDeg: number };
  right: { W: number; thetaDeg: number };
}

export interface LoadsPanel {
  getInputs(): LoadInput[];
  /** Replace the list (does not fire onChange). */
  setInputs(inputs: LoadInput[]): void;
  /** New roof geometry for the snow calculator (does not fire onChange). */
  setRoof(slopesDeg: number[], widthFt: number, sides?: RoofSides): void;
  /** The wind and seismic input (the default when the panel was made without sections). */
  getLateral(): LateralInput | undefined;
  /** Replace the wind and seismic input (does not fire onLateralChange). */
  setLateral(lateral: LateralInput | undefined): void;
  /** Show the computed wind and seismic outputs. */
  setLateralDemand(d: LateralDemandDetail | null): void;
  /** Show the solar array's dead load (lines of text) below the load list; null or empty hides it. */
  setSolar(lines: string[] | null): void;
  destroy(): void;
}

export const LOAD_TYPE_LABELS: Record<LoadInputType, string> = {
  tcdl: 'Top chord dead (TCDL)',
  bcdl: 'Bottom chord dead (BCDL)',
  snow: 'Snow',
  roofLive: 'Roof live',
  person: 'Person',
  atticLive: 'Attic live',
  solar: 'Solar array (Solar tab)',
  solarArea: 'Solar (area)',
  solarPoints: 'Solar (points)',
  custom: 'Custom',
};

const TYPE_ORDER: LoadInputType[] = ['tcdl', 'bcdl', 'snow', 'roofLive', 'person', 'atticLive', 'solarArea', 'solarPoints', 'custom'];
const CASES: LoadCaseId[] = ['D', 'L', 'Lr', 'S', 'W', 'T', 'E'];
export const DEFAULT_SNOW_REGION = 'Standard 30 psf';

type Spec = (l: LoadInput) => LoadInput;

function defaultFor(type: LoadInputType, id: string, regions: SnowRegionOption[]): LoadInput {
  const range = { x0: 0, x1: 240 };
  switch (type) {
    case 'tcdl': return { id, type, psf: 10 };
    case 'bcdl': return { id, type, psf: 10 };
    case 'snow': {
      const r = findDefaultRegion(regions);
      return { id, type, psf: r?.psf ?? 30, ...(r ? { regionId: r.id } : {}), unbalanced: false };
    }
    case 'roofLive': return { id, type, psf: 20 };
    case 'person': return { id, type, lb: 250, x: 120, chord: 'top', caseType: 'Lr' };
    case 'atticLive': return { id, type, psf: 20, range };
    case 'solar': return { id, type, psf: 3, range };
    case 'solarArea': return { id, type, psf: 3, range };
    case 'solarPoints': return { id, type, lbEach: 25, xs: [48, 96, 144, 192] };
    case 'custom': return { id, type, caseType: 'D', point: { x: 120, chord: 'top', fx: 0, fy: -100 } };
  }
}

/** The "Standard 30 psf" preset (matched by label, then by id, then first 30 psf region). */
export function findDefaultRegion(regions: SnowRegionOption[]): SnowRegionOption | undefined {
  return (
    regions.find((r) => r.label.startsWith(DEFAULT_SNOW_REGION)) ??
    regions.find((r) => /standard/i.test(r.label) || /standard/i.test(r.id)) ??
    regions.find((r) => r.psf === 30)
  );
}

function summary(l: LoadInput, roof?: { slopes: number[]; widthFt: number }): string {
  switch (l.type) {
    case 'tcdl':
    case 'bcdl':
    case 'roofLive':
      return formatPressure(l.psf);
    case 'snow':
      if (l.calc && roof) {
        const r = computeSnowForSlopes(l.calc, roof.slopes, roof.widthFt).results;
        const lo = Math.min(...r.map((x) => x.ps));
        const hi = Math.max(...r.map((x) => x.ps));
        const txt = lo === hi ? formatPressure(lo) : `${formatPressure(lo)} to ${formatPressure(hi)}`;
        return `${txt} (ASCE 7)${l.unbalanced ? ' + unbalanced' : ''}`;
      }
      return `${formatPressure(l.psf)}${l.unbalanced ? ' + unbalanced' : ''}`;
    case 'person':
      return `${formatForce(l.lb)} at ${formatLength(l.x)}`;
    case 'atticLive':
    case 'solar':
    case 'solarArea':
      return `${formatPressure(l.psf)}, ${formatLength(l.range.x0)} to ${formatLength(l.range.x1)}`;
    case 'solarPoints':
      return `${l.xs.length} x ${formatForce(l.lbEach)}`;
    case 'custom':
      return l.point ? `${formatForce(Math.hypot(l.point.fx, l.point.fy))} at ${formatLength(l.point.x)}` : l.line ? `${l.line.plf} plf` : 'custom';
  }
}

export function createLoadsPanel(container: HTMLElement, opts: LoadsPanelOptions): LoadsPanel {
  let inputs: LoadInput[] = opts.inputs.map((l) => structuredClone(l));
  const roof: { slopes: number[]; widthFt: number; sides?: RoofSides } = { slopes: opts.roofSlopes ?? [], widthFt: opts.roofWidthFt ?? 0, ...(opts.roofSides ? { sides: opts.roofSides } : {}) };
  const snowSteps = new Map<string, () => void>();
  const sumOf = (l: LoadInput): string => summary(l, roof);
  const root = el('div', { class: 'ui-loads' });
  container.append(root);

  const emit = (): void => opts.onChange(inputs.map((l) => structuredClone(l)));
  const replace = (id: string, fn: Spec): void => {
    inputs = inputs.map((l) => (l.id === id ? fn(l) : l));
    emit();
  };

  function numberField(
    parent: HTMLElement,
    label: string,
    kind: 'pressure' | 'length' | 'force' | 'linearLoad',
    value: number,
    set: (l: LoadInput, v: number) => LoadInput,
    id: string,
    summaryEl: HTMLElement,
    min?: number,
  ) {
    const f = createQuantityField({
      label,
      kind,
      value,
      minimum: min,
      onValue: (v) => {
        replace(id, (l) => set(l, v));
        const cur = inputs.find((x) => x.id === id);
        if (cur) summaryEl.textContent = sumOf(cur);
      },
    });
    parent.append(f.el);
    return f;
  }

  function selectField<T extends string>(parent: HTMLElement, label: string, options: [T, string][], value: T, onSel: (v: T) => void): HTMLSelectElement {
    const wrap = el('div', { class: 'ui-field' });
    const id = nextId('ui-sel');
    const sel = el('select', { id, class: 'ui-input' });
    for (const [v, t] of options) sel.append(el('option', { value: v }, t));
    sel.value = value;
    sel.addEventListener('change', () => onSel(sel.value as T));
    wrap.append(el('label', { for: id, class: 'ui-label' }, label), sel);
    parent.append(wrap);
    return sel;
  }

  function appendUnbalanced(l: Extract<LoadInput, { type: 'snow' }>, body: HTMLElement, sum: HTMLElement): void {
    const wrap = el('div', { class: 'ui-field ui-check' });
    const cid = nextId('ui-chk');
    const box = el('input', { id: cid, type: 'checkbox', class: 'ui-checkbox' });
    box.checked = Boolean(l.unbalanced);
    box.addEventListener('change', () => {
      replace(l.id, (x) => ({ ...x, unbalanced: box.checked }) as LoadInput);
      render();
    });
    wrap.append(box, el('label', { for: cid, class: 'ui-label' }, 'Unbalanced (ASCE 7 section 7.6.1, hip and gable roofs)'));
    body.append(wrap);
    if (!l.unbalanced) return;
    const cur = (): Extract<LoadInput, { type: 'snow' }> => (inputs.find((x) => x.id === l.id) as Extract<LoadInput, { type: 'snow' }> | undefined) ?? l;
    const preview = el('div', { class: 'ui-snow-steps', 'aria-live': 'polite' });
    const showPreview = (): void => {
      const c = cur();
      const g = resolveGroundSnow(c);
      const kids: HTMLElement[] = [];
      if (!g) {
        kids.push(el('p', { class: 'ui-hint' }, 'Enter the ground snow load pg to use the ASCE 7 procedure; without it a simplified rule is used (leeward 1.5x, windward 0.3x of the balanced load).'));
      } else if (roof.sides) {
        const lee = roof.sides.left;
        const r = computeUnbalanced({ edition: g.edition, pg: g.pg, Is: g.Is, W: lee.W, thetaDeg: lee.thetaDeg, rafterRule: c.rafterRule === true });
        const list = el('ul', { class: 'ui-snow-step-list' });
        for (const t of [`Ground snow load: ${g.source}`, ...r.steps]) list.append(el('li', {}, t));
        kids.push(list);
      }
      preview.replaceChildren(...kids);
    };
    snowSteps.set(`${l.id}:unbal`, showPreview);
    if (!l.calc) {
      body.append(
        createQuantityField({ label: 'Ground snow load pg (for the unbalanced procedure)', kind: 'pressure', value: l.pg ?? 0, minimum: 0, onValue: (v) => {
          replace(l.id, (x) => ({ ...x, pg: v }) as LoadInput);
          showPreview();
        } }).el,
      );
    }
    const rid = nextId('ui-chk');
    const rbox = el('input', { id: rid, type: 'checkbox', class: 'ui-checkbox' });
    rbox.checked = l.rafterRule === true;
    rbox.addEventListener('change', () => {
      replace(l.id, (x) => ({ ...x, rafterRule: rbox.checked }) as LoadInput);
      showPreview();
    });
    const rwrap = el('div', { class: 'ui-field ui-check' });
    rwrap.append(rbox, el('label', { for: rid, class: 'ui-label' }, 'Members are simply supported prismatic rafters (allows the W ≤ 20 ft rule; not for trusses)'));
    body.append(rwrap, preview);
    showPreview();
    sum.textContent = sumOf(cur());
  }

  /** ASCE 7 calculator fields and the live calculation steps. */
  function snowCalcFields(l: Extract<LoadInput, { type: 'snow' }>, c: SnowCalcInput, body: HTMLElement, sum: HTMLElement): void {
    const id = l.id;
    const steps = el('div', { class: 'ui-snow-steps', 'aria-live': 'polite' });
    const showSteps = (): void => {
      const cur = inputs.find((x) => x.id === id) as Extract<LoadInput, { type: 'snow' }> | undefined;
      if (!cur?.calc) return;
      const r = computeSnowForSlopes(cur.calc, roof.slopes, roof.widthFt);
      const list = el('ul', { class: 'ui-snow-step-list' });
      for (const t of r.steps) list.append(el('li', {}, t));
      steps.replaceChildren(list, ...r.notes.map((t) => el('p', { class: 'ui-hint' }, t)));
      sum.textContent = sumOf(cur);
    };
    snowSteps.set(id, showSteps);
    const set = (patch: Partial<SnowCalcInput>, rerender: boolean): void => {
      replace(id, (x) => ({ ...x, calc: { ...(x as Extract<LoadInput, { type: 'snow' }>).calc!, ...patch } }) as LoadInput);
      if (rerender) render();
      else showSteps();
    };
    selectField(body, 'Code edition', SNOW_EDITIONS.map((e): [string, string] => [e.id, e.label]), c.edition, (v) => set({ edition: v as SnowCalcInput['edition'] }, true));
    selectField(body, 'Starting value', [['pf', 'Flat roof snow load pf (from the truss sheet)'], ['pg', 'Ground snow load pg']], c.start, (v) => set({ start: v as 'pf' | 'pg' }, true));
    const valueLabel = c.start === 'pg' ? (c.edition === 'asce7-22' ? 'Ground snow load pg (risk category map)' : 'Ground snow load pg') : 'Flat roof snow load pf';
    body.append(
      createQuantityField({ label: valueLabel, kind: 'pressure', value: c.value, minimum: 0, onValue: (v) => set({ value: v }, false) }).el,
    );
    if (c.start === 'pg' || l.unbalanced) {
      if (c.start === 'pf') body.append(el('p', { class: 'ui-hint' }, 'Used only to back-calculate pg from pf for the unbalanced snow procedure:'));
      selectField(body, 'Exposure category', [['B', 'B'], ['C', 'C'], ['D', 'D']], c.exposure, (v) => set({ exposure: v as SnowCalcInput['exposure'] }, false));
      selectField(body, 'Roof exposure', [['fully', 'Fully exposed'], ['partially', 'Partially exposed'], ['sheltered', 'Sheltered']], c.roofExposure, (v) => set({ roofExposure: v as SnowCalcInput['roofExposure'] }, false));
      if (c.edition !== 'asce7-22') {
        selectField(body, 'Risk category (Is, Table 1.5-2)', [['I', 'I (Is 0.8)'], ['II', 'II (Is 1.0)'], ['III', 'III (Is 1.1)'], ['IV', 'IV (Is 1.2)']], c.riskCategory, (v) => set({ riskCategory: v as SnowCalcInput['riskCategory'] }, false));
      }
    }
    selectField(body, 'Thermal condition (Ct)', Object.entries(THERMAL_LABELS) as [string, string][], c.thermal, (v) => set({ thermal: v as SnowCalcInput['thermal'] }, true));
    if (c.thermal === 'custom') {
      body.append(createQuantityField({ label: 'Thermal factor Ct', kind: 'count', value: c.ct ?? 1, minimum: 0, onValue: (v) => set({ ct: v }, false) }).el);
    }
    selectField(body, 'Roof surface', [['non', 'Non-slippery (asphalt shingles, rough surfaces)'], ['slip', 'Slippery (metal, slate, glass, membranes), unobstructed']], c.slippery ? 'slip' : 'non', (v) => set({ slippery: v === 'slip' }, false));
    body.append(steps);
    showSteps();
  }

  function fieldsFor(l: LoadInput, body: HTMLElement, sum: HTMLElement): void {
    const id = l.id;
    switch (l.type) {
      case 'tcdl':
      case 'bcdl':
      case 'roofLive':
        numberField(body, 'Load', 'pressure', l.psf, (x, v) => ({ ...x, psf: v }) as LoadInput, id, sum, 0);
        if (l.type === 'tcdl') {
          const aid = nextId('ui-chk');
          const abox = el('input', { id: aid, type: 'checkbox', class: 'ui-checkbox' });
          abox.checked = l.alongSlope === true;
          abox.addEventListener('change', () => replace(id, (x) => ({ ...x, alongSlope: abox.checked }) as LoadInput));
          const awrap = el('div', { class: 'ui-field ui-check' });
          awrap.append(abox, el('label', { for: aid, class: 'ui-label' }, 'Along the slope (conservative); default is the horizontal projection'));
          body.append(awrap);
        }
        break;
      case 'snow': {
        selectField<'direct' | 'calc'>(
          body,
          'Snow input',
          [['direct', 'Roof snow load (enter directly)'], ['calc', 'Calculate (ASCE 7)']],
          l.calc ? 'calc' : 'direct',
          (mode) => {
            replace(id, (x) => {
              const { calc: _c, ...rest } = x as Extract<LoadInput, { type: 'snow' }>;
              return mode === 'calc' ? { ...rest, calc: { ...DEFAULT_SNOW_CALC } } : rest;
            });
            render();
          },
        );
        if (l.calc) {
          snowCalcFields(l, l.calc, body, sum);
          appendUnbalanced(l, body, sum);
          break;
        }
        const regionSel = selectField<string>(
          body,
          'Region (typical starting point; check local code)',
          [...opts.snowRegions.map((r): [string, string] => [r.id, `${r.label} (${r.psf} psf)`]), ['', 'Custom']],
          l.regionId ?? '',
          (rid) => {
            const r = opts.snowRegions.find((x) => x.id === rid);
            if (r) {
              replace(id, (x) => ({ ...x, psf: r.psf, regionId: r.id }) as LoadInput);
              psf.set(r.psf);
              sum.textContent = sumOf(inputs.find((x) => x.id === id) ?? l);
            } else {
              replace(id, (x) => {
                const { regionId: _r, ...rest } = x as Extract<LoadInput, { type: 'snow' }>;
                return rest;
              });
            }
          },
        );
        const psf = numberField(
          body,
          'Snow load',
          'pressure',
          l.psf,
          (x, v) => {
            const { regionId: _r, ...rest } = x as Extract<LoadInput, { type: 'snow' }>;
            regionSel.value = '';
            return { ...rest, psf: v };
          },
          id,
          sum,
          0,
        );
        appendUnbalanced(l, body, sum);
        break;
      }
      case 'person':
        numberField(body, 'Weight', 'force', l.lb, (x, v) => ({ ...x, lb: v }) as LoadInput, id, sum, 0);
        numberField(body, 'Position (x)', 'length', l.x, (x, v) => ({ ...x, x: v }) as LoadInput, id, sum);
        selectField<'top' | 'bottom'>(body, 'Chord', [['top', 'Top'], ['bottom', 'Bottom']], l.chord ?? 'top', (c) => replace(id, (x) => ({ ...x, chord: c }) as LoadInput));
        break;
      case 'atticLive':
      case 'solarArea':
        numberField(body, 'Load', 'pressure', l.psf, (x, v) => ({ ...x, psf: v }) as LoadInput, id, sum, 0);
        numberField(body, 'From x', 'length', l.range.x0, (x, v) => ({ ...x, range: { ...(x as typeof l).range, x0: v } }) as LoadInput, id, sum);
        numberField(body, 'To x', 'length', l.range.x1, (x, v) => ({ ...x, range: { ...(x as typeof l).range, x1: v } }) as LoadInput, id, sum);
        break;
      case 'solarPoints': {
        numberField(body, 'Each', 'force', l.lbEach, (x, v) => ({ ...x, lbEach: v }) as LoadInput, id, sum, 0);
        const wrap = el('div', { class: 'ui-field' });
        const tid = nextId('ui-txt');
        const input = el('input', { id: tid, type: 'text', class: 'ui-input', inputmode: 'decimal', autocomplete: 'off' });
        const err = el('div', { class: 'ui-error', role: 'alert' });
        input.value = l.xs.map((x) => formatLength(x)).join(', ');
        input.addEventListener('input', () => {
          try {
            const xs = input.value.split(',').map((s) => parseLength(s));
            if (xs.length === 0) throw new Error('Enter at least one position');
            input.removeAttribute('aria-invalid');
            err.textContent = '';
            replace(id, (x) => ({ ...x, xs }) as LoadInput);
            sum.textContent = sumOf(inputs.find((x) => x.id === id) ?? l);
          } catch (e) {
            input.setAttribute('aria-invalid', 'true');
            err.textContent = e instanceof Error ? e.message : 'Invalid positions';
          }
        });
        wrap.append(el('label', { for: tid, class: 'ui-label' }, 'Attachment positions (x, comma separated)'), input, err);
        body.append(wrap);
        break;
      }
      case 'custom':
        selectField<LoadCaseId>(body, 'Load case', CASES.map((c): [LoadCaseId, string] => [c, c]), l.caseType, (c) => replace(id, (x) => ({ ...x, caseType: c }) as LoadInput));
        if (l.point) {
          numberField(body, 'Position (x)', 'length', l.point.x, (x, v) => withPoint(x, { x: v }), id, sum);
          selectField<'top' | 'bottom'>(body, 'Chord', [['top', 'Top'], ['bottom', 'Bottom']], l.point.chord, (c) => replace(id, (x) => withPoint(x, { chord: c })));
          numberField(body, 'Horizontal force (+ right)', 'force', l.point.fx, (x, v) => withPoint(x, { fx: v }), id, sum);
          numberField(body, 'Vertical force (+ up)', 'force', l.point.fy, (x, v) => withPoint(x, { fy: v }), id, sum);
        } else if (l.line) {
          numberField(body, 'Line load', 'linearLoad', l.line.plf, (x, v) => withLine(x, { plf: v }), id, sum);
          numberField(body, 'From x', 'length', l.line.range.x0, (x, v) => withLine(x, { range: { ...lineOf(x).range, x0: v } }), id, sum);
          numberField(body, 'To x', 'length', l.line.range.x1, (x, v) => withLine(x, { range: { ...lineOf(x).range, x1: v } }), id, sum);
        }
        break;
    }
  }

  const withPoint = (x: LoadInput, patch: Partial<NonNullable<Extract<LoadInput, { type: 'custom' }>['point']>>): LoadInput => {
    const c = x as Extract<LoadInput, { type: 'custom' }>;
    return { ...c, point: { ...(c.point as NonNullable<typeof c.point>), ...patch } };
  };
  const lineOf = (x: LoadInput): NonNullable<Extract<LoadInput, { type: 'custom' }>['line']> => (x as Extract<LoadInput, { type: 'custom' }>).line as NonNullable<Extract<LoadInput, { type: 'custom' }>['line']>;
  const withLine = (x: LoadInput, patch: Partial<ReturnType<typeof lineOf>>): LoadInput => {
    const c = x as Extract<LoadInput, { type: 'custom' }>;
    return { ...c, line: { ...lineOf(x), ...patch } };
  };

  function render(): void {
    root.replaceChildren();
    snowSteps.clear();
    const list = el('ul', { class: 'ui-load-list', 'aria-label': 'Loads' });
    if (inputs.length === 0) root.append(el('p', { class: 'ui-empty' }, 'No loads. Use "Add load" to start.'));
    for (const l of inputs) {
      const li = el('li', { class: 'ui-load-row', 'data-load': l.id, 'data-type': l.type });
      const head = el('div', { class: 'ui-load-head' });
      const sum = el('span', { class: 'ui-load-value' }, sumOf(l));
      const rm = el('button', { type: 'button', class: 'ui-button ui-remove', 'aria-label': `Remove ${LOAD_TYPE_LABELS[l.type]}` }, 'Remove');
      rm.addEventListener('click', () => {
        inputs = inputs.filter((x) => x.id !== l.id);
        emit();
        render();
      });
      head.append(el('span', { class: 'ui-load-type' }, LOAD_TYPE_LABELS[l.type]), sum, rm);
      const body = el('div', { class: 'ui-load-body' });
      fieldsFor(l, body, sum);
      li.append(head, body);
      list.append(li);
    }
    root.append(list);

    const addWrap = el('div', { class: 'ui-add' });
    const menuId = nextId('ui-menu');
    const btn = el('button', { type: 'button', class: 'ui-button', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': menuId, 'data-action': 'add-load' }, 'Add load');
    const menu = el('ul', { class: 'ui-menu', id: menuId, role: 'menu', hidden: '' });
    btn.addEventListener('click', () => {
      const open = menu.hidden;
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    });
    for (const t of TYPE_ORDER) {
      const li = el('li', { role: 'none' });
      const b = el('button', { type: 'button', role: 'menuitem', class: 'ui-menu-item', 'data-type': t }, LOAD_TYPE_LABELS[t]);
      b.addEventListener('click', () => {
        let n = inputs.length + 1;
        while (inputs.some((x) => x.id === `${t}-${n}`)) n += 1;
        inputs = [...inputs, defaultFor(t, `${t}-${n}`, opts.snowRegions)];
        emit();
        render();
      });
      li.append(b);
      menu.append(li);
    }
    addWrap.append(btn, menu);
    root.append(addWrap);
  }

  render();

  // The solar array of the Solar tab is a dead load the Loads tab only shows (it is entered in the Solar tab).
  const solarBox = el('div', { class: 'ui-solar-load', 'data-testid': 'solar-load', hidden: '' });
  root.after(solarBox);

  // Wind and seismic sections below the load list.
  let lateral: LateralSections | null = null;
  if (opts.lateral) {
    const host = el('div', { class: 'ui-lateral-host' });
    solarBox.after(host);
    lateral = createLateralSections(host, opts.lateral, (l) => opts.onLateralChange?.(l));
  }

  return {
    getInputs: () => inputs.map((l) => structuredClone(l)),
    getLateral: () => lateral?.getInput(),
    setLateral(next) {
      if (next) lateral?.setInput(next);
    },
    setLateralDemand(d) {
      lateral?.setDemand(d);
    },
    setSolar(lines) {
      solarBox.hidden = !lines || lines.length === 0;
      solarBox.replaceChildren(...(lines && lines.length > 0 ? [el('div', { class: 'ui-section-title' }, 'Solar array (entered in the Solar tab)'), ...lines.map((t) => el('p', { class: 'ui-hint' }, t))] : []));
    },
    setRoof(slopes, widthFt, sides) {
      roof.slopes = slopes;
      roof.widthFt = widthFt;
      if (sides) roof.sides = sides;
      for (const f of snowSteps.values()) f();
    },
    setInputs(next) {
      inputs = next.map((l) => structuredClone(l));
      render();
    },
    destroy() {
      lateral?.destroy();
      solarBox.remove();
      root.remove();
    },
  };
}
