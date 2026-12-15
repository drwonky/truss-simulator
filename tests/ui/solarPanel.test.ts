// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultWallInput } from '@/design/walls';
import { DEFAULT_SOLAR_ARRAY, DEFAULT_SOLAR_INPUT, type SolarInput } from '@/solar';
import { getTemplate } from '@/templates';
import { riseToAngle } from '@/units';
import { createLoadsPanel, createSolarPanel } from '@/ui';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

const fieldOf = (label: string): HTMLInputElement | HTMLSelectElement => {
  const l = Array.from(host.querySelectorAll('label')).find((x) => x.textContent === label) as HTMLLabelElement;
  return host.querySelector(`#${l.htmlFor}`) as HTMLInputElement | HTMLSelectElement;
};
const pick = (label: string, value: string): void => {
  const s = fieldOf(label) as HTMLSelectElement;
  s.value = value;
  s.dispatchEvent(new Event('change'));
};
const lastArray = (fn: ReturnType<typeof vi.fn>) => (fn.mock.calls[fn.mock.calls.length - 1]![0] as SolarInput).arrays[0]!;
const dual = getTemplate('dual-pitch')!.build({ span: 240, upperPitch: riseToAngle(8.5), lowerPitch: riseToAngle(4) });
const walls = { ...defaultWallInput(), wallLength: 384 };

describe('solar panel', () => {
  it('is off by default and shows only the enable box', () => {
    const onChange = vi.fn();
    createSolarPanel(host, { input: DEFAULT_SOLAR_INPUT, onChange });
    expect((fieldOf('Put solar panels on the roof') as HTMLInputElement).checked).toBe(false);
    expect(host.querySelector('.ui-solar-summary')!.textContent).toContain('off');
    expect(Array.from(host.querySelectorAll('label')).filter((l) => !(l as HTMLElement).closest('[hidden]')).map((l) => l.textContent)).toEqual(['Put solar panels on the roof']);
  });

  it('lists only the roof planes of the truss and makes the choice for a truss with more than one', () => {
    const onChange = vi.fn();
    const p = createSolarPanel(host, { input: { ...DEFAULT_SOLAR_INPUT, enabled: true }, onChange });
    p.setRoof(dual, walls);
    const label = Array.from(host.querySelectorAll('label')).find((l) => l.textContent?.startsWith('Roof plane'))!.textContent!;
    expect(label).toContain('required');
    const sel = host.querySelector(`#${(Array.from(host.querySelectorAll('label')).find((l) => l.textContent === label) as HTMLLabelElement).htmlFor}`) as HTMLSelectElement;
    expect(Array.from(sel.options).map((o) => o.textContent)).toEqual(['Left side: Lower 4/12, 5.9 ft', 'Left side: Upper 8.5/12, 7.9 ft', 'Right side: Upper 8.5/12, 7.9 ft', 'Right side: Lower 4/12, 5.9 ft']);
    // The default is the larger plane of the chosen side.
    expect(sel.value).toBe('left:1');
    sel.value = 'right:0';
    sel.dispatchEvent(new Event('change'));
    expect(lastArray(onChange)).toMatchObject({ side: 'right', segment: 0 });
    // A truss with one plane per side lists two.
    p.setRoof(getTemplate('fink')!.build({}), walls);
    const sel2 = host.querySelector('.ui-solar select option[value="left:0"]')!.parentElement as HTMLSelectElement;
    expect(Array.from(sel2.options)).toHaveLength(2);
  });

  it('a preset brings its size and weight, custom is editable, a manual layout is rows x columns', () => {
    const onChange = vi.fn();
    const p = createSolarPanel(host, { input: { ...DEFAULT_SOLAR_INPUT, enabled: true }, onChange });
    p.setRoof(dual, walls);
    pick('Panel size', 'p144');
    expect(lastArray(onChange)).toMatchObject({ panel: 'p144', length: 89.7, width: 44.6, weight: 60 });
    expect(fieldOf('Panel weight').disabled).toBe(true);
    pick('Panel size', 'custom');
    expect(fieldOf('Panel weight').disabled).toBe(false);
    pick('Rows and columns', 'manual');
    expect(lastArray(onChange)).toMatchObject({ layout: 'manual', count: 10 });
    const rows = fieldOf('Rows (up the slope)') as HTMLInputElement;
    rows.value = '1';
    rows.dispatchEvent(new Event('input'));
    expect(lastArray(onChange)).toMatchObject({ rows: 1, columns: 5, count: 5 });
  });

  it('shows the fit, the weight, the load and a warning when the count does not fit; reset puts the defaults back', () => {
    const onChange = vi.fn();
    const p = createSolarPanel(host, { input: { ...DEFAULT_SOLAR_INPUT, enabled: true }, onChange });
    p.setRoof(dual, walls);
    const text = host.querySelector('.ui-solar-summary')!.textContent!;
    expect(text).toContain('Array footprint');
    expect(text).toContain('Most panels that fit');
    expect(host.querySelector('[data-testid="solar-warning"]')!.textContent).toContain('do not fit');
    pick('Orientation', 'landscape');
    pick('Roof plane (required: the roof has 4 planes)', 'left:1');
    (fieldOf('Number of panels') as HTMLInputElement).value = '4';
    fieldOf('Number of panels').dispatchEvent(new Event('input'));
    expect(host.querySelector('[data-testid="solar-warning"]')).toBeNull();
    (host.querySelector('button[aria-label="Reset Solar panels to defaults"]') as HTMLButtonElement).click();
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false, gap: 1, setbackEave: 18 }));
    expect(lastArray(onChange)).toMatchObject({ count: 10, orientation: 'portrait' });
    expect(p.getInput().enabled).toBe(false);
  });

  it('adds, fills and removes arrays; each card has its fit summary and the tab shows the totals; reset goes back to one array', () => {
    const onChange = vi.fn();
    const p = createSolarPanel(host, { input: { ...DEFAULT_SOLAR_INPUT, enabled: true, arrays: [{ ...DEFAULT_SOLAR_ARRAY, orientation: 'landscape', count: 4 }] }, onChange });
    p.setRoof(dual, walls);
    const cards = (): HTMLElement[] => Array.from(host.querySelectorAll('[data-testid="solar-array"]'));
    expect(cards()).toHaveLength(1);
    expect((host.querySelector('[data-testid="solar-remove"]') as HTMLButtonElement).disabled).toBe(true);
    // Add array: a second card on a free plane of the same side.
    (host.querySelector('[data-testid="solar-add"]') as HTMLButtonElement).click();
    expect(cards()).toHaveLength(2);
    expect(p.getInput().arrays).toHaveLength(2);
    expect(p.getInput().arrays[1]).toMatchObject({ side: 'left', segment: 0, orientation: 'landscape' });
    expect(cards().every((c) => c.querySelector('[data-testid="solar-array-fit"]'))).toBe(true);
    expect(host.querySelector('[data-testid="solar-totals"]')!.textContent).toContain('Panels');
    expect(host.querySelector('[data-testid="solar-overlap-warning"]')).toBeNull();
    // Choosing the same plane in the second card flags the overlap.
    const sel = cards()[1]!.querySelector('select option[value="left:1"]')!.parentElement as HTMLSelectElement;
    sel.value = 'left:1';
    sel.dispatchEvent(new Event('change'));
    expect(host.querySelector('[data-testid="solar-overlap-warning"]')!.textContent).toContain('overlap');
    // Fill both slopes of the right side keeps the left arrays and adds two.
    const side = host.querySelector('[data-testid="solar-fill-side"]') as HTMLSelectElement;
    side.value = 'right';
    side.dispatchEvent(new Event('change'));
    (host.querySelector('[data-testid="solar-fill"]') as HTMLButtonElement).click();
    expect(p.getInput().arrays.map((a) => `${a.side}:${a.segment}`)).toEqual(['left:null', 'left:1', 'right:0', 'right:1']);
    expect(host.querySelector('[data-testid="solar-status"]')!.textContent).toContain('2 arrays on the right side');
    expect(cards()).toHaveLength(4);
    // Remove the second array.
    (cards()[1]!.querySelector('[data-testid="solar-remove"]') as HTMLButtonElement).click();
    expect(p.getInput().arrays).toHaveLength(3);
    expect(host.querySelector('[data-testid="solar-overlap-warning"]')).toBeNull();
    (host.querySelector('button[aria-label="Reset Solar panels to defaults"]') as HTMLButtonElement).click();
    expect(p.getInput().arrays).toHaveLength(1);
    expect(p.getInput().enabled).toBe(false);
  });
});

describe('loads panel solar line', () => {
  it('shows the solar dead load below the list when set, and hides it when null', () => {
    const p = createLoadsPanel(host, { inputs: [], snowRegions: [], onChange: vi.fn() });
    const box = host.querySelector('[data-testid="solar-load"]') as HTMLElement | null;
    expect(box?.hidden ?? true).toBe(true);
    p.setSolar(['Dead load: 3 psf over the array']);
    const shown = document.querySelector('[data-testid="solar-load"]') as HTMLElement;
    expect(shown.hidden).toBe(false);
    expect(shown.textContent).toContain('3 psf');
    p.setSolar(null);
    expect(shown.hidden).toBe(true);
  });
});
