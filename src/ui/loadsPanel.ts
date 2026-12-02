import type { LoadInput, LoadInputType } from '@/analysis/types';
import type { LoadCaseId } from '@/model/types';
import { formatForce, formatLength, formatPressure, parseLength } from '@/units';
import { el, nextId } from './dom';
import { createQuantityField } from './fields';

export interface SnowRegionOption {
  id: string;
  label: string;
  psf: number;
}

export interface LoadsPanelOptions {
  inputs: LoadInput[];
  snowRegions: SnowRegionOption[];
  onChange(inputs: LoadInput[]): void;
}

export interface LoadsPanel {
  getInputs(): LoadInput[];
  /** Replace the list (does not fire onChange). */
  setInputs(inputs: LoadInput[]): void;
  destroy(): void;
}

export const LOAD_TYPE_LABELS: Record<LoadInputType, string> = {
  tcdl: 'Top chord dead (TCDL)',
  bcdl: 'Bottom chord dead (BCDL)',
  snow: 'Snow',
  roofLive: 'Roof live',
  person: 'Person',
  atticLive: 'Attic live',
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

function summary(l: LoadInput): string {
  switch (l.type) {
    case 'tcdl':
    case 'bcdl':
    case 'roofLive':
      return formatPressure(l.psf);
    case 'snow':
      return `${formatPressure(l.psf)}${l.unbalanced ? ' + unbalanced' : ''}`;
    case 'person':
      return `${formatForce(l.lb)} at ${formatLength(l.x)}`;
    case 'atticLive':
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
        if (cur) summaryEl.textContent = summary(cur);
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

  function fieldsFor(l: LoadInput, body: HTMLElement, sum: HTMLElement): void {
    const id = l.id;
    switch (l.type) {
      case 'tcdl':
      case 'bcdl':
      case 'roofLive':
        numberField(body, 'Load', 'pressure', l.psf, (x, v) => ({ ...x, psf: v }) as LoadInput, id, sum, 0);
        break;
      case 'snow': {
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
              sum.textContent = summary(inputs.find((x) => x.id === id) ?? l);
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
        const wrap = el('div', { class: 'ui-field ui-check' });
        const cid = nextId('ui-chk');
        const box = el('input', { id: cid, type: 'checkbox', class: 'ui-checkbox' });
        box.checked = Boolean(l.unbalanced);
        box.addEventListener('change', () => {
          replace(id, (x) => ({ ...x, unbalanced: box.checked }) as LoadInput);
          sum.textContent = summary(inputs.find((x) => x.id === id) ?? l);
        });
        wrap.append(box, el('label', { for: cid, class: 'ui-label' }, 'Unbalanced'));
        body.append(wrap);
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
            sum.textContent = summary(inputs.find((x) => x.id === id) ?? l);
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
    const list = el('ul', { class: 'ui-load-list', 'aria-label': 'Loads' });
    if (inputs.length === 0) root.append(el('p', { class: 'ui-empty' }, 'No loads. Use "Add load" to start.'));
    for (const l of inputs) {
      const li = el('li', { class: 'ui-load-row', 'data-load': l.id, 'data-type': l.type });
      const head = el('div', { class: 'ui-load-head' });
      const sum = el('span', { class: 'ui-load-value' }, summary(l));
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

  return {
    getInputs: () => inputs.map((l) => structuredClone(l)),
    setInputs(next) {
      inputs = next.map((l) => structuredClone(l));
      render();
    },
    destroy() {
      root.remove();
    },
  };
}
