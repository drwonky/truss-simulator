// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoadInput } from '@/analysis/types';
import { createLoadsPanel } from '@/ui';

const regions = [
  { id: 'none', label: 'No snow', psf: 0 },
  { id: 'std', label: 'Standard 30 psf (common)', psf: 30 },
  { id: 'belt', label: 'Snow belt', psf: 50 },
];
let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});
const add = (type: string): void => {
  (host.querySelector('[data-action="add-load"]') as HTMLElement).click();
  (host.querySelector(`.ui-menu-item[data-type="${type}"]`) as HTMLElement).click();
};
const row = (i: number): HTMLElement => host.querySelectorAll<HTMLElement>('.ui-load-row')[i] as HTMLElement;
const field = (r: HTMLElement, label: string): HTMLInputElement => {
  const l = Array.from(r.querySelectorAll('label')).find((x) => x.textContent === label) as HTMLLabelElement;
  return r.querySelector(`#${l.htmlFor}`) as HTMLInputElement;
};

describe('loads panel', () => {
  it('starts empty and adds every load type', () => {
    const onChange = vi.fn();
    const p = createLoadsPanel(host, { inputs: [], snowRegions: regions, onChange });
    expect(host.textContent).toContain('No loads');
    const types = ['tcdl', 'bcdl', 'snow', 'roofLive', 'person', 'atticLive', 'solarArea', 'solarPoints', 'custom'];
    for (const t of types) add(t);
    expect(p.getInputs().map((l) => l.type)).toEqual(types);
    expect(onChange).toHaveBeenCalledTimes(types.length);
    expect(new Set(p.getInputs().map((l) => l.id)).size).toBe(types.length);
    expect(host.querySelectorAll('.ui-load-row')).toHaveLength(types.length);
  });

  it('snow defaults to the Standard 30 psf preset and region fills psf', () => {
    const onChange = vi.fn();
    createLoadsPanel(host, { inputs: [], snowRegions: regions, onChange });
    add('snow');
    expect(onChange.mock.lastCall?.[0][0]).toMatchObject({ type: 'snow', psf: 30, regionId: 'std', unbalanced: false });
    const r = row(0);
    const sel = field(r, 'Region (typical starting point; check local code)') as unknown as HTMLSelectElement;
    expect(sel.value).toBe('std');
    sel.value = 'belt';
    sel.dispatchEvent(new Event('change'));
    expect(onChange.mock.lastCall?.[0][0]).toMatchObject({ psf: 50, regionId: 'belt' });
    expect(field(row(0), 'Snow load').value).toBe('50 psf');
  });

  it('editing psf switches to custom; unbalanced checkbox; invalid input does not emit', () => {
    const onChange = vi.fn();
    createLoadsPanel(host, { inputs: [{ id: 's', type: 'snow', psf: 30, regionId: 'std' }], snowRegions: regions, onChange });
    const psf = field(row(0), 'Snow load');
    psf.value = 'abc';
    psf.dispatchEvent(new Event('input'));
    expect(psf.getAttribute('aria-invalid')).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
    psf.value = '42 psf';
    psf.dispatchEvent(new Event('input'));
    const out = onChange.mock.lastCall?.[0][0] as Extract<LoadInput, { type: 'snow' }>;
    expect(out.psf).toBe(42);
    expect(out.regionId).toBeUndefined();
    expect((field(row(0), 'Region (typical starting point; check local code)') as unknown as HTMLSelectElement).value).toBe('');
    (row(0).querySelector('input[type=checkbox]') as HTMLInputElement).click();
    expect(onChange.mock.lastCall?.[0][0].unbalanced).toBe(true);
    expect(row(0).querySelector('.ui-load-value')?.textContent).toContain('unbalanced');
  });

  it('removes a load', () => {
    const onChange = vi.fn();
    const p = createLoadsPanel(host, {
      inputs: [
        { id: 'a', type: 'tcdl', psf: 10 },
        { id: 'b', type: 'bcdl', psf: 5 },
      ],
      snowRegions: regions,
      onChange,
    });
    (row(0).querySelector('.ui-remove') as HTMLElement).click();
    expect(onChange).toHaveBeenCalledWith([{ id: 'b', type: 'bcdl', psf: 5 }]);
    expect(p.getInputs()).toHaveLength(1);
    expect(host.querySelectorAll('.ui-load-row')).toHaveLength(1);
  });

  it('edits per-type fields', () => {
    const onChange = vi.fn();
    const p = createLoadsPanel(host, { inputs: [], snowRegions: regions, onChange });
    add('person');
    const set = (r: HTMLElement, label: string, v: string): void => {
      const i = field(r, label);
      i.value = v;
      i.dispatchEvent(new Event('input'));
    };
    set(row(0), 'Weight', '300 lb');
    set(row(0), 'Position (x)', `10'`);
    const chord = row(0).querySelectorAll('select')[0] as HTMLSelectElement;
    chord.value = 'bottom';
    chord.dispatchEvent(new Event('change'));
    expect(p.getInputs()[0]).toMatchObject({ lb: 300, x: 120, chord: 'bottom' });

    add('atticLive');
    set(row(1), 'From x', `2'`);
    set(row(1), 'To x', `10'`);
    expect(p.getInputs()[1]).toMatchObject({ range: { x0: 24, x1: 120 } });

    add('solarPoints');
    const xs = row(2).querySelector('input[type=text].ui-input:last-of-type') as HTMLInputElement;
    const posInput = Array.from(row(2).querySelectorAll<HTMLInputElement>('input')).pop() as HTMLInputElement;
    expect(xs).toBeTruthy();
    posInput.value = `2', 4'`;
    posInput.dispatchEvent(new Event('input'));
    expect(p.getInputs()[2]).toMatchObject({ xs: [24, 48] });
    posInput.value = 'zz';
    posInput.dispatchEvent(new Event('input'));
    expect(posInput.getAttribute('aria-invalid')).toBe('true');

    add('custom');
    set(row(3), 'Vertical force (+ up)', '-200 lb');
    set(row(3), 'Horizontal force (+ right)', '10 lb');
    set(row(3), 'Position (x)', `5'`);
    const sels = row(3).querySelectorAll('select');
    (sels[0] as HTMLSelectElement).value = 'S';
    sels[0]?.dispatchEvent(new Event('change'));
    (sels[1] as HTMLSelectElement).value = 'bottom';
    sels[1]?.dispatchEvent(new Event('change'));
    expect(p.getInputs()[3]).toMatchObject({ caseType: 'S', point: { x: 60, chord: 'bottom', fx: 10, fy: -200 } });
  });

  it('renders and edits a custom line load, setInputs and destroy', () => {
    const onChange = vi.fn();
    const p = createLoadsPanel(host, { inputs: [], snowRegions: regions, onChange });
    p.setInputs([
      { id: 'c', type: 'custom', caseType: 'D', line: { plf: 20, range: { x0: 0, x1: 100 }, chord: 'top', projected: false } },
      { id: 'p', type: 'solarArea', psf: 3, range: { x0: 0, x1: 50 } },
    ]);
    expect(onChange).not.toHaveBeenCalled();
    const i = field(row(0), 'To x');
    i.value = `20'`;
    i.dispatchEvent(new Event('input'));
    const q = field(row(0), 'Line load');
    q.value = '30 plf';
    q.dispatchEvent(new Event('input'));
    expect(onChange.mock.lastCall?.[0][0].line).toMatchObject({ plf: 30, range: { x0: 0, x1: 240 } });
    p.destroy();
    expect(host.querySelector('.ui-loads')).toBeNull();
  });

  it('snow calculator: mode switch, live steps follow the roof slope, and direct mode is restored', () => {
    const onChange = vi.fn();
    const p = createLoadsPanel(host, { inputs: [{ id: 's', type: 'snow', psf: 30, regionId: 'std' }], snowRegions: regions, onChange, roofSlopes: [22.62], roofWidthFt: 14 });
    const sel = (label: string): HTMLSelectElement => field(row(0), label) as unknown as HTMLSelectElement;
    const mode = sel('Snow input');
    mode.value = 'calc';
    mode.dispatchEvent(new Event('change'));
    const calc = (onChange.mock.lastCall?.[0][0] as Extract<LoadInput, { type: 'snow' }>).calc!;
    expect(calc).toMatchObject({ edition: 'asce7-22', start: 'pf' });
    const steps = (): string => row(0).querySelector('.ui-snow-steps')?.textContent ?? '';
    expect(steps()).toContain('θ = 22.6°');
    expect(steps()).toContain('Cs = 1');
    const th = sel('Thermal condition (Ct)');
    th.value = 'cold';
    th.dispatchEvent(new Event('change'));
    const surf = sel('Roof surface');
    surf.value = 'slip';
    surf.dispatchEvent(new Event('change'));
    expect(steps()).toContain('Cs = 0.79');
    expect(row(0).querySelector('.ui-load-value')?.textContent).toContain('ASCE 7');
    p.setRoof([45], 14);
    expect(steps()).toContain('θ = 45.0°');
    const back = sel('Snow input');
    back.value = 'direct';
    back.dispatchEvent(new Event('change'));
    expect((onChange.mock.lastCall?.[0][0] as Extract<LoadInput, { type: 'snow' }>).calc).toBeUndefined();
    expect(row(0).querySelector('.ui-snow-steps')).toBeNull();
  });
});
