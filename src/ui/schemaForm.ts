import type { ParamCondition, ParamSchema, TemplateParams, ParamValue } from '@/templates/types';
import { el, nextId } from './dom';
import { createQuantityField, type QuantityField } from './fields';

export interface SchemaForm {
  getValues(): TemplateParams;
  /** Update some or all values (does not fire onChange). Clears errors on the touched fields. */
  setValues(values: Partial<TemplateParams>): void;
  /** Current validation errors by key (empty when all fields are valid). */
  getErrors(): Record<string, string>;
  destroy(): void;
}

/**
 * Generate a form from a template / load-type parameter schema. onChange fires with the full
 * value set whenever a field changes to a valid value.
 */
export function createSchemaForm(
  container: HTMLElement,
  schema: ParamSchema,
  values: Partial<TemplateParams>,
  onChange: (values: TemplateParams) => void,
): SchemaForm {
  const current: TemplateParams = {};
  const form = el('div', { class: 'ui-form' });
  const numeric = new Map<string, QuantityField>();
  const setters = new Map<string, (v: ParamValue) => void>();
  const fields = new Map<string, HTMLElement>();
  /** Selects whose options depend on another parameter (EnumParamSpec.optionsFor): rebuilt when it changes. */
  const dependent = new Map<string, { select: HTMLSelectElement; labelOf(opt: string): string }>();
  const syncOptions = (): void => {
    for (const [key, d] of dependent) {
      const spec = schema.properties[key];
      if (!spec || spec.type !== 'string' || !spec.optionsFor) continue;
      const allowed = spec.optionsFor.allowed(String(current[spec.optionsFor.param]));
      const have = [...d.select.options].map((o) => o.value);
      if (have.length !== allowed.length || have.some((v, i) => v !== allowed[i])) {
        d.select.replaceChildren(...allowed.map((opt) => el('option', { value: opt }, d.labelOf(opt))));
      }
      d.select.value = String(current[key]);
    }
  };
  const holds = (c: ParamCondition): boolean => {
    const v = current[c.param];
    if (c.equals !== undefined && v !== c.equals) return false;
    if (c.notEquals !== undefined && v === c.notEquals) return false;
    if (c.min !== undefined && Number(v) < c.min) return false;
    if (c.max !== undefined && Number(v) > c.max) return false;
    return true;
  };
  const updateVisibility = (): void => {
    syncOptions();
    for (const [key, spec] of Object.entries(schema.properties)) {
      const host = fields.get(key);
      if (!host) continue;
      if (spec.visibleWhen) host.hidden = !holds(spec.visibleWhen);
      if (spec.enabledWhen) {
        const on = holds(spec.enabledWhen);
        host.classList.toggle('ui-disabled', !on);
        for (const c of host.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input, button, select')) c.disabled = !on;
      }
    }
  };

  let host: HTMLElement = form;
  let lastGroup: string | undefined;
  for (const [key, spec] of Object.entries(schema.properties)) {
    if (spec.group !== lastGroup) {
      lastGroup = spec.group;
      if (spec.group) {
        host = el('div', { class: 'ui-group' });
        host.append(el('div', { class: 'ui-group-title' }, spec.group));
        form.append(host);
      } else host = form;
    }
    const init = values[key] ?? spec.default;
    current[key] = init;
    const fire = (v: ParamValue): void => {
      current[key] = v;
      updateVisibility();
      onChange({ ...current });
    };
    if (spec.type === 'number' || spec.type === 'integer') {
      const f = createQuantityField({
        label: spec.title,
        kind: spec.unit,
        value: init as number,
        integer: spec.type === 'integer',
        minimum: spec.minimum,
        maximum: spec.maximum,
        step: spec.step,
        description: spec.description,
        stepper: true,
        onValue: fire,
      });
      numeric.set(key, f);
      fields.set(key, f.el);
      host.append(f.el);
    } else if (spec.type === 'string') {
      const id = nextId('ui-sel');
      const wrap = el('div', { class: 'ui-field' });
      const select = el('select', { id, class: 'ui-input' });
      const labelOf = (opt: string): string => spec.enumLabels?.[spec.enum.indexOf(opt)] ?? opt;
      spec.enum.forEach((opt) => select.append(el('option', { value: opt }, labelOf(opt))));
      select.value = String(init);
      if (spec.optionsFor) dependent.set(key, { select, labelOf });
      select.addEventListener('change', () => fire(select.value));
      wrap.append(el('label', { for: id, class: 'ui-label' }, spec.title), select);
      if (spec.description) wrap.append(el('div', { class: 'ui-hint' }, spec.description));
      setters.set(key, (v) => {
        select.value = String(v);
      });
      fields.set(key, wrap);
      host.append(wrap);
    } else {
      const id = nextId('ui-chk');
      const wrap = el('div', { class: 'ui-field ui-check' });
      const box = el('input', { id, type: 'checkbox', class: 'ui-checkbox' });
      box.checked = Boolean(init);
      box.addEventListener('change', () => fire(box.checked));
      wrap.append(box, el('label', { for: id, class: 'ui-label' }, spec.title));
      setters.set(key, (v) => {
        box.checked = Boolean(v);
      });
      fields.set(key, wrap);
      host.append(wrap);
      if (spec.description) host.append(el('div', { class: 'ui-hint ui-check-hint' }, spec.description));
    }
  }
  updateVisibility();
  container.append(form);

  return {
    getValues: () => ({ ...current }),
    setValues(next) {
      for (const [key, v] of Object.entries(next)) {
        if (v === undefined || !(key in schema.properties)) continue;
        current[key] = v;
        const f = numeric.get(key);
        if (f) f.set(v as number);
        else setters.get(key)?.(v);
      }
      updateVisibility();
    },
    getErrors() {
      const out: Record<string, string> = {};
      for (const [k, f] of numeric) {
        const e = f.error();
        if (e) out[k] = e;
      }
      return out;
    },
    destroy() {
      form.remove();
    },
  };
}
