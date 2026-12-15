// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveLateral } from '@/app';
import { getTemplate } from '@/templates';
import { defaultLateralInput, defaultLoadInputs, type LateralInput } from '@/loads';
import { createLoadsPanel } from '@/ui';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

const check = (name: string): HTMLInputElement => host.querySelector(`[data-lateral="${name}"]`) as HTMLInputElement;
const labelled = (section: string, label: string): HTMLInputElement => {
  const root = host.querySelector(`[data-lateral-section="${section}"]`) as HTMLElement;
  const l = Array.from(root.querySelectorAll('label')).find((x) => x.textContent === label) as HTMLLabelElement;
  return root.querySelector(`#${l.htmlFor}`) as HTMLInputElement;
};

describe('wind and seismic sections of the Loads tab', () => {
  it('no sections without a lateral input (the panel works as before)', () => {
    createLoadsPanel(host, { inputs: [], snowRegions: [], onChange: () => undefined });
    expect(host.querySelector('[data-lateral-section]')).toBeNull();
  });

  it('both off by default: only the two checkboxes', () => {
    const p = createLoadsPanel(host, { inputs: [], snowRegions: [], onChange: () => undefined, lateral: defaultLateralInput(), onLateralChange: () => undefined });
    expect(host.textContent).toContain('Wind (ASCE 7-22)');
    expect(host.textContent).toContain('Seismic (ASCE 7-22)');
    expect(check('wind-enabled').checked).toBe(false);
    expect(check('seismic-enabled').checked).toBe(false);
    expect(host.querySelector('[data-lateral-out]')).toBeNull();
    expect(p.getLateral()).toEqual(defaultLateralInput());
  });

  it('enabling wind shows the inputs; editing V calls back; the demand shows qh', () => {
    const onLateralChange = vi.fn();
    const p = createLoadsPanel(host, { inputs: [], snowRegions: [], onChange: () => undefined, lateral: defaultLateralInput(), onLateralChange });
    check('wind-enabled').click();
    expect(onLateralChange.mock.lastCall?.[0].wind.enabled).toBe(true);
    const v = labelled('wind', 'Basic wind speed V (mph)');
    expect(v.value).toBe('115');
    v.value = '140';
    v.dispatchEvent(new Event('input'));
    expect((onLateralChange.mock.lastCall?.[0] as LateralInput).wind.V).toBe(140);
    // the outputs come from the resolved demand
    const tpl = getTemplate('fink')!;
    const out = tpl.build({});
    const lateral = p.getLateral()!;
    const r = resolveLateral(out, { templateId: 'fink', params: {}, loads: defaultLoadInputs(), lateral })!;
    p.setLateralDemand(r.demand);
    const text = (host.querySelector('[data-lateral-out="wind"]') as HTMLElement).textContent!;
    expect(text).toContain('Velocity pressure qh');
    expect(text).toContain('psf');
    expect(text).toContain('Truss ties C&C');
  });

  it('seismic: the Hazard Tool link, SDS and SD1 inputs, SDC and Cs outputs', () => {
    const onLateralChange = vi.fn();
    const p = createLoadsPanel(host, { inputs: [], snowRegions: [], onChange: () => undefined, lateral: defaultLateralInput(), onLateralChange });
    check('seismic-enabled').click();
    expect(host.querySelector('a[href="https://asce7hazardtool.online/"]')).not.toBeNull();
    const sds = labelled('seismic', 'SDS (g)');
    sds.value = '0.8';
    sds.dispatchEvent(new Event('input'));
    expect((onLateralChange.mock.lastCall?.[0] as LateralInput).seismic.SDS).toBe(0.8);
    const out = getTemplate('fink')!.build({});
    p.setLateralDemand(resolveLateral(out, { templateId: 'fink', params: {}, loads: defaultLoadInputs(), lateral: p.getLateral()! })!.demand);
    const text = (host.querySelector('[data-lateral-out="seismic"]') as HTMLElement).textContent!;
    expect(text).toContain('Seismic design category: D');
    expect(text).toContain('Seismic weight W');
    expect(text).toContain('Cs at R = 6.5');
  });

  it('setLateral replaces the input without firing the callback', () => {
    const onLateralChange = vi.fn();
    const p = createLoadsPanel(host, { inputs: [], snowRegions: [], onChange: () => undefined, lateral: defaultLateralInput(), onLateralChange });
    const l = defaultLateralInput();
    l.wind.enabled = true;
    l.wind.V = 99;
    p.setLateral(l);
    expect(onLateralChange).not.toHaveBeenCalled();
    expect(check('wind-enabled').checked).toBe(true);
    expect(labelled('wind', 'Basic wind speed V (mph)').value).toBe('99');
  });
});

describe('wind drift limit h / N', () => {
  it('defaults to 400, edits call back, and the input round trips through setInput and getLateral', () => {
    const onLateralChange = vi.fn();
    const p = createLoadsPanel(host, { inputs: [], snowRegions: [], onChange: () => undefined, lateral: defaultLateralInput(), onLateralChange });
    check('wind-enabled').click();
    const f = labelled('wind', 'Wind drift limit h / (service wind drift of the knee-braced frames, a warning only; 400 to 600 is usual)');
    expect(f.value).toBe('400');
    f.value = '600';
    f.dispatchEvent(new Event('input'));
    expect((onLateralChange.mock.lastCall?.[0] as LateralInput).windDriftRatio).toBe(600);
    expect(p.getLateral()!.windDriftRatio).toBe(600);
    const saved = p.getLateral()!;
    p.setLateral(defaultLateralInput());
    expect(p.getLateral()!.windDriftRatio).toBe(400);
    p.setLateral(saved);
    expect(labelled('wind', 'Wind drift limit h / (service wind drift of the knee-braced frames, a warning only; 400 to 600 is usual)').value).toBe('600');
  });
});
