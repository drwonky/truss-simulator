import { UnitParseError, formatQuantity, parseQuantity, type UnitKind } from '@/units';
import { el, nextId } from './dom';

export interface QuantityFieldOptions {
  label: string;
  kind: UnitKind;
  value: number;
  integer?: boolean;
  minimum?: number;
  maximum?: number;
  step?: number;
  description?: string;
  /** Show - / + buttons. */
  stepper?: boolean;
  /** Called only with valid values. */
  onValue(value: number): void;
}

export interface QuantityField {
  el: HTMLElement;
  input: HTMLInputElement;
  /** Replace the value (clears any error). */
  set(value: number): void;
  get(): number;
  error(): string | null;
}

const DEFAULT_STEP: Partial<Record<UnitKind, number>> = {
  length: 1,
  pitch: Math.PI / 180,
  angle: Math.PI / 180,
};

/** Validate a parsed number against limits; returns an error message or null. */
export function checkRange(label: string, v: number, o: Pick<QuantityFieldOptions, 'integer' | 'minimum' | 'maximum' | 'kind'>): string | null {
  if (o.integer && !Number.isInteger(v)) return `${label} must be a whole number`;
  const fmt = (n: number): string => formatQuantity(o.kind, n);
  if (o.minimum !== undefined && v < o.minimum - 1e-9) return `${label} must be at least ${fmt(o.minimum)}`;
  if (o.maximum !== undefined && v > o.maximum + 1e-9) return `${label} must be at most ${fmt(o.maximum)}`;
  return null;
}

/** A labelled text input that parses unit text (12'-6", 6/12, 30 psf) and validates inline. */
export function createQuantityField(o: QuantityFieldOptions): QuantityField {
  let value = o.value;
  let err: string | null = null;
  const wrap = el('div', { class: 'ui-field' });
  const id = nextId('ui-num');
  const label = el('label', { for: id, class: 'ui-label' }, o.label);
  const row = el('div', { class: 'ui-input-row' });
  const input = el('input', {
    id,
    type: 'text',
    inputmode: 'decimal',
    autocomplete: 'off',
    spellcheck: 'false',
    class: 'ui-input',
  });
  const errEl = el('div', { class: 'ui-error', id: `${id}-err`, role: 'alert' });
  input.setAttribute('aria-describedby', errEl.id);
  const show = (): void => {
    input.value = formatQuantity(o.kind, value);
  };
  const setError = (msg: string | null): void => {
    err = msg;
    errEl.textContent = msg ?? '';
    if (msg) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };
  const validate = (text: string): void => {
    let v: number;
    try {
      v = parseQuantity(o.kind, text);
    } catch (e) {
      setError(e instanceof UnitParseError ? e.message : `${o.label}: invalid value`);
      return;
    }
    const rangeErr = checkRange(o.label, v, o);
    if (rangeErr) {
      setError(rangeErr);
      return;
    }
    setError(null);
    value = v;
    o.onValue(v);
  };
  input.addEventListener('input', () => validate(input.value));
  input.addEventListener('blur', () => {
    if (err === null) show();
  });
  show();

  const bump = (dir: 1 | -1): void => {
    const step = o.step ?? DEFAULT_STEP[o.kind] ?? 1;
    let next = value + dir * step;
    if (o.minimum !== undefined) next = Math.max(o.minimum, next);
    if (o.maximum !== undefined) next = Math.min(o.maximum, next);
    if (o.integer) next = Math.round(next);
    value = next;
    setError(null);
    show();
    o.onValue(value);
  };
  if (o.stepper) {
    const mk = (txt: string, aria: string, dir: 1 | -1): HTMLButtonElement => {
      const b = el('button', { type: 'button', class: 'ui-step', 'aria-label': `${aria} ${o.label}` }, txt);
      b.addEventListener('click', () => bump(dir));
      return b;
    };
    row.append(mk('−', 'Decrease', -1), input, mk('+', 'Increase', 1));
  } else {
    row.append(input);
  }
  wrap.append(label, row);
  if (o.description) wrap.append(el('div', { class: 'ui-hint' }, o.description));
  wrap.append(errEl);
  return {
    el: wrap,
    input,
    set(v) {
      value = v;
      setError(null);
      show();
    },
    get: () => value,
    error: () => err,
  };
}
