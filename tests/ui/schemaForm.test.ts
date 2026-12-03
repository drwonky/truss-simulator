// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParamSchema } from '@/templates/types';
import { createSchemaForm } from '@/ui';

const schema: ParamSchema = {
  type: 'object',
  properties: {
    span: { type: 'number', title: 'Span', unit: 'length', default: 288, minimum: 96, maximum: 600, step: 12 },
    pitch: { type: 'number', title: 'Pitch', unit: 'pitch', default: Math.atan(4 / 12), step: 0.01 },
    panels: { type: 'integer', title: 'Panels', unit: 'count', default: 6, minimum: 2, maximum: 12 },
    kind: { type: 'string', title: 'Kind', enum: ['a', 'b'], enumLabels: ['Alpha', 'Beta'], default: 'a' },
    heel: { type: 'boolean', title: 'Heel', default: false, description: 'x' },
  },
};

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});
const input = (label: string): HTMLInputElement => {
  const l = Array.from(host.querySelectorAll('label')).find((x) => x.textContent === label) as HTMLLabelElement;
  return host.querySelector(`#${l.htmlFor}`) as HTMLInputElement;
};
const type = (i: HTMLInputElement, v: string): void => {
  i.value = v;
  i.dispatchEvent(new Event('input'));
};

describe('schema form', () => {
  it('greys out a field (disabled inputs) unless its enabledWhen condition holds', () => {
    const cond: ParamSchema = {
      type: 'object',
      properties: {
        auto: { type: 'boolean', title: 'Automatic', default: true, description: 'Standard layout' },
        p1: { type: 'number', title: 'Point 1', unit: 'percent', default: 50, enabledWhen: { param: 'auto', equals: false } },
      },
    };
    createSchemaForm(host, cond, {}, () => undefined);
    const field = input('Point 1').closest('.ui-field') as HTMLElement;
    expect(input('Point 1').disabled).toBe(true);
    expect(field.classList.contains('ui-disabled')).toBe(true);
    expect(host.textContent).toContain('Standard layout');
    const box = input('Automatic');
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(input('Point 1').disabled).toBe(false);
    expect(field.classList.contains('ui-disabled')).toBe(false);
  });

  it('notEquals: a field is hidden while another one has that value', () => {
    const cond: ParamSchema = {
      type: 'object',
      properties: {
        mode: { type: 'string', title: 'Mode', enum: ['a', 'b'], default: 'a' },
        extra: { type: 'number', title: 'Extra', unit: 'none', default: 1, visibleWhen: { param: 'mode', notEquals: 'a' } },
      },
    };
    createSchemaForm(host, cond, {}, () => undefined);
    const wrap = (): HTMLElement => input('Extra').closest('.ui-field') as HTMLElement;
    expect(wrap().hidden).toBe(true);
    const sel = host.querySelector('select') as HTMLSelectElement;
    sel.value = 'b';
    sel.dispatchEvent(new Event('change'));
    expect(wrap().hidden).toBe(false);
  });

  it('shows a field only while its visibleWhen condition holds', () => {
    const cond: ParamSchema = {
      type: 'object',
      properties: {
        webs: { type: 'integer', title: 'Webs', unit: 'count', default: 4, minimum: 3, maximum: 9 },
        p3: { type: 'number', title: 'Point 3', unit: 'percent', default: 0, visibleWhen: { param: 'webs', min: 6 } },
      },
    };
    const f = createSchemaForm(host, cond, {}, () => undefined);
    const field = (): HTMLElement => input('Point 3').closest('.ui-field') as HTMLElement;
    expect(field().hidden).toBe(true);
    type(input('Webs'), '7');
    expect(field().hidden).toBe(false);
    type(input('Webs'), '5');
    expect(field().hidden).toBe(true);
    f.setValues({ webs: 8 });
    expect(field().hidden).toBe(false);
  });

  it('renders defaults with inputmode decimal', () => {
    const f = createSchemaForm(host, schema, {}, () => undefined);
    expect(input('Span').value).toBe(`24'-0"`);
    expect(input('Span').getAttribute('inputmode')).toBe('decimal');
    expect(f.getValues().panels).toBe(6);
  });

  it('parses feet-inches and pitch', () => {
    const onChange = vi.fn();
    const f = createSchemaForm(host, schema, {}, onChange);
    type(input('Span'), `12'-6"`);
    expect(f.getValues().span).toBe(150);
    type(input('Pitch'), '6/12');
    expect(f.getValues().pitch as number).toBeCloseTo(Math.atan(0.5), 6);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.lastCall?.[0].span).toBe(150);
  });

  it('flags parse errors and min/max without firing onChange', () => {
    const onChange = vi.fn();
    const f = createSchemaForm(host, schema, {}, onChange);
    const span = input('Span');
    type(span, 'banana');
    expect(span.getAttribute('aria-invalid')).toBe('true');
    expect(f.getErrors().span).toBeTruthy();
    type(span, `2'`);
    expect(f.getErrors().span).toContain('at least');
    type(span, `100'`);
    expect(f.getErrors().span).toContain('at most');
    type(input('Panels'), '3.5');
    expect(f.getErrors().panels).toContain('whole');
    expect(onChange).not.toHaveBeenCalled();
    type(span, `20'`);
    expect(span.hasAttribute('aria-invalid')).toBe(false);
    expect(f.getErrors().span).toBeUndefined();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('steppers move by step and clamp', () => {
    const f = createSchemaForm(host, schema, {}, () => undefined);
    const up = host.querySelector('button[aria-label="Increase Span"]') as HTMLButtonElement;
    up.click();
    expect(f.getValues().span).toBe(300);
    const down = host.querySelector('button[aria-label="Decrease Panels"]') as HTMLButtonElement;
    for (let i = 0; i < 10; i++) down.click();
    expect(f.getValues().panels).toBe(2);
    expect(input('Panels').value).toBe('2');
  });

  it('handles enum and boolean, setValues, destroy', () => {
    const onChange = vi.fn();
    const f = createSchemaForm(host, schema, { kind: 'b', heel: true }, onChange);
    const sel = host.querySelector('select') as HTMLSelectElement;
    expect(sel.value).toBe('b');
    expect(sel.options[0]?.textContent).toBe('Alpha');
    sel.value = 'a';
    sel.dispatchEvent(new Event('change'));
    const box = host.querySelector('input[type=checkbox]') as HTMLInputElement;
    expect(box.checked).toBe(true);
    box.click();
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ kind: 'a', heel: false });
    f.setValues({ span: 360, kind: 'b', heel: true, bogus: 1 });
    expect(input('Span').value).toBe(`30'-0"`);
    expect(sel.value).toBe('b');
    expect(box.checked).toBe(true);
    expect(f.getValues().span).toBe(360);
    f.destroy();
    expect(host.querySelector('.ui-form')).toBeNull();
  });
});
