// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { createLegend, createVizControls } from '@/ui';
import { exaggerationToSlider, formatExaggeration, sliderToExaggeration } from '@/ui/vizControls';
import type { VizSettings } from '@/viz/types';
import { makeRun } from './fixture';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

const base = (): VizSettings => ({
  mode: 'tensionCompression', view: 'envelope', exaggeration: 'auto', showDeflected: true,
  showUndeformedGhost: true, showLoads: true, showReactions: false, showForceLabels: false,
  loadFactor: 1, selected: null,
});

function setup(extra: Record<string, unknown> = {}) {
  const calls: VizSettings[] = [];
  const c = createVizControls(host, { settings: base(), onChange: (s) => calls.push(s), ...extra });
  const last = (): VizSettings => calls[calls.length - 1] as VizSettings;
  return { c, calls, last };
}
const btn = (text: string): HTMLButtonElement =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;
const byLabel = (text: string): HTMLInputElement => {
  const l = [...host.querySelectorAll('label')].find((x) => x.textContent === text) as HTMLLabelElement;
  return host.querySelector(`#${l.htmlFor}`) as HTMLInputElement;
};
const fire = (e: HTMLElement, type: string): void => {
  e.dispatchEvent(new Event(type, { bubbles: true }));
};

describe('viz controls settings', () => {
  it('emits mode, view and toggles', () => {
    const { c, last } = setup();
    c.update(makeRun());
    const mode = byLabel('Color by') as unknown as HTMLSelectElement;
    mode.value = 'bending';
    fire(mode, 'change');
    expect(last().mode).toBe('bending');
    btn('Loads').click();
    expect(last().showLoads).toBe(false);
    btn('Reactions').click();
    expect(last().showReactions).toBe(true);
    btn('Force labels').click();
    expect(last().showForceLabels).toBe(true);
    btn('Ghost').click();
    expect(last().showUndeformedGhost).toBe(false);
    btn('Deflected shape').click();
    expect(last().showDeflected).toBe(false);
    expect(btn('Loads').getAttribute('aria-pressed')).toBe('false');
    expect(btn('Reactions').getAttribute('aria-pressed')).toBe('true');
  });

  it('view options follow the run and keep the selection', () => {
    const { c, last } = setup();
    c.update(makeRun());
    const view = byLabel('View') as unknown as HTMLSelectElement;
    const run = makeRun();
    const firstId = (run.combos[0] as { combo: { id: string } }).combo.id;
    expect([...view.options].map((o) => o.value)).toEqual(['envelope', ...run.combos.map((x) => x.combo.id)]);
    view.value = firstId;
    fire(view, 'change');
    expect(last().view).toBe(firstId);
    c.update(makeRun());
    expect(view.value).toBe(firstId);
    c.update(null);
    expect([...view.options].map((o) => o.value)).toEqual(['envelope']);
  });

  it('auto vs manual exaggeration', () => {
    const { c, last } = setup();
    c.update(makeRun(), { exaggeration: 37.4, maxDeflection: 0.23 });
    const out = host.querySelector('output.ui-viz-value') as HTMLElement;
    expect(out.textContent).toBe('Auto 37×');
    expect(btn('Auto').getAttribute('aria-pressed')).toBe('true');
    const slider = byLabel('Exaggeration');
    slider.value = '500';
    fire(slider, 'input');
    expect(last().exaggeration).toBeCloseTo(sliderToExaggeration(500), 6);
    expect(last().exaggeration).toBeCloseTo(Math.sqrt(500), 6);
    expect(out.textContent).toBe('22×');
    btn('Auto').click();
    expect(last().exaggeration).toBe('auto');
  });

  it('log mapping and formatting', () => {
    expect(sliderToExaggeration(0)).toBe(1);
    expect(sliderToExaggeration(1000)).toBeCloseTo(500, 6);
    expect(exaggerationToSlider(500)).toBe(1000);
    expect(exaggerationToSlider(1)).toBe(0);
    expect(formatExaggeration(1)).toBe('1.0×');
    expect(formatExaggeration(2.46)).toBe('2.5×');
    expect(formatExaggeration(123.4)).toBe('123×');
  });

  it('setSettings updates controls without emitting', () => {
    const { c, calls } = setup();
    c.setSettings({ ...base(), showLoads: false, exaggeration: 10, loadFactor: 0.5 });
    expect(calls).toHaveLength(0);
    expect(btn('Loads').getAttribute('aria-pressed')).toBe('false');
    expect(byLabel('Load').value).toBe('50');
    expect(btn('Auto').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('load ramp', () => {
  function fake() {
    let t = 0;
    let cb: ((t: number) => void) | null = null;
    return {
      now: () => t,
      raf: (f: (t: number) => void) => { cb = f; return 1; },
      caf: () => { cb = null; },
      step: (ms: number) => { t += ms; const f = cb; cb = null; f?.(t); },
      pending: () => cb !== null,
    };
  }

  it('plays 0 -> 1 and stops', () => {
    const k = fake();
    const { calls, last } = setup({ now: k.now, raf: k.raf, caf: k.caf });
    btn('Play').click();
    expect(last().loadFactor).toBe(0);
    expect(btn('Pause').getAttribute('aria-pressed')).toBe('true');
    k.step(750);
    expect(last().loadFactor).toBeCloseTo(0.5, 6);
    k.step(750);
    expect(last().loadFactor).toBe(1);
    expect(k.pending()).toBe(false);
    expect(btn('Play')).toBeTruthy();
    const n = calls.length;
    k.step(100);
    expect(calls).toHaveLength(n);
  });

  it('pause stops, replay restarts, scrubbing pauses', () => {
    const k = fake();
    const { last } = setup({ now: k.now, raf: k.raf, caf: k.caf });
    btn('Play').click();
    k.step(300);
    btn('Pause').click();
    expect(k.pending()).toBe(false);
    const held = last().loadFactor;
    expect(held).toBeCloseTo(0.2, 6);
    btn('Replay').click();
    expect(last().loadFactor).toBe(0);
    expect(k.pending()).toBe(true);
    const s = byLabel('Load');
    s.value = '40';
    fire(s, 'input');
    expect(last().loadFactor).toBeCloseTo(0.4, 6);
    expect(k.pending()).toBe(false);
  });

  it('destroy cancels the animation', () => {
    const k = fake();
    const { c } = setup({ now: k.now, raf: k.raf, caf: k.caf });
    btn('Replay').click();
    c.destroy();
    expect(k.pending()).toBe(false);
    expect(host.querySelector('.ui-viz')).toBeNull();
  });
});

describe('collapse and accessibility', () => {
  it('collapses the panel', () => {
    setup();
    const t = btn('⋯ View');
    const panel = host.querySelector('.ui-viz-panel') as HTMLElement;
    expect(t.getAttribute('aria-expanded')).toBe('true');
    t.click();
    expect(t.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    expect(t.getAttribute('aria-controls')).toBe(panel.id);
    t.click();
    expect(panel.hidden).toBe(false);
  });

  it('can start collapsed', () => {
    setup({ collapsed: true });
    const t = btn('⋯ View');
    const panel = host.querySelector('.ui-viz-panel') as HTMLElement;
    expect(t.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    t.click();
    expect(panel.hidden).toBe(false);
  });

  it('labels every control and uses aria-pressed on toggles', () => {
    setup();
    for (const c of host.querySelectorAll('select, input')) {
      expect(host.querySelector(`label[for="${c.id}"]`)).not.toBeNull();
    }
    for (const n of ['Loads', 'Reactions', 'Force labels', 'Ghost', 'Deflected shape', 'Auto']) {
      expect(btn(n).hasAttribute('aria-pressed')).toBe(true);
    }
  });
});

describe('legend', () => {
  it('renders bands, notes, deflection and message', () => {
    const l = createLegend(host);
    const root = host.querySelector('.ui-legend') as HTMLElement;
    expect(root.hidden).toBe(true);
    l.update(
      { title: 'Axial force', bands: [{ color: '#3366cc', label: '-1,000' }, { color: '#cc3333', label: '+1,000' }], units: 'lb', note: 'blue = compression' },
      { exaggeration: 12, maxDeflection: 0.234, message: 'Combo failed' },
    );
    expect(root.hidden).toBe(false);
    expect(root.querySelector('.ui-legend-title')?.textContent).toBe('Axial force');
    const sw = root.querySelectorAll<HTMLElement>('.ui-legend-swatch');
    expect(sw).toHaveLength(2);
    expect(sw[0]?.style.background).toContain('rgb(51, 102, 204)');
    expect([...root.querySelectorAll('.ui-legend-band')].map((x) => x.textContent)).toEqual(['-1,000', '+1,000']);
    expect(root.textContent).toContain('lb');
    expect(root.textContent).toContain('blue = compression');
    expect(root.querySelector('.ui-legend-defl')?.textContent).toBe('Deflection 12×, max 0.23 in');
    expect(root.querySelector('.ui-legend-message')?.textContent).toBe('Combo failed');
    l.update(null);
    expect(root.hidden).toBe(true);
    l.destroy();
    expect(host.querySelector('.ui-legend')).toBeNull();
  });

  const LEGEND = { title: 'Force in each member', bands: [{ color: '#3366cc', label: '0 lb' }], units: 'lb' };
  const setWidth = (narrow: boolean): void => {
    window.matchMedia = ((q: string) => ({ matches: narrow && q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  };

  it('collapses and expands from its title button, keeping warnings visible, and remembers the choice', () => {
    localStorage.clear();
    setWidth(false);
    const l = createLegend(host);
    l.update(LEGEND, { exaggeration: 0, maxDeflection: 0.37, message: 'Truss is unstable' });
    const root = host.querySelector('.ui-legend') as HTMLElement;
    const toggle = root.querySelector('button.ui-legend-toggle') as HTMLButtonElement;
    const body = root.querySelector('.ui-legend-body') as HTMLElement;
    expect(toggle.textContent).toContain('Force in each member');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(body.hidden).toBe(false);
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(body.hidden).toBe(true);
    expect(root.classList.contains('ui-legend-collapsed')).toBe(true);
    // warnings are outside the collapsible body
    expect(body.contains(root.querySelector('.ui-legend-message'))).toBe(false);
    // a later update (every recompute) keeps it collapsed
    l.update(LEGEND, { exaggeration: 0, maxDeflection: 0.4 });
    expect((root.querySelector('.ui-legend-body') as HTMLElement).hidden).toBe(true);
    expect(localStorage.getItem('truss.legendOpen')).toBe('0');
    l.destroy();
    // a new legend (reload) starts the way it was left
    const again = createLegend(host);
    again.update(LEGEND);
    expect((host.querySelector('.ui-legend-body') as HTMLElement).hidden).toBe(true);
    again.destroy();
  });

  it('starts collapsed on narrow screens and open on wide ones when nothing is remembered', () => {
    localStorage.clear();
    setWidth(true);
    const narrow = createLegend(host);
    narrow.update(LEGEND);
    expect((host.querySelector('.ui-legend-body') as HTMLElement).hidden).toBe(true);
    narrow.destroy();
    setWidth(false);
    const wide = createLegend(host);
    wide.update(LEGEND);
    expect((host.querySelector('.ui-legend-body') as HTMLElement).hidden).toBe(false);
    wide.destroy();
  });
});
