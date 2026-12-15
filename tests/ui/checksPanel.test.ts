// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import { runChecks } from '@/design';
import { defaultLoadInputs } from '@/loads';
import { createChecksPanel } from '@/ui';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

function checks(over: Partial<Parameters<typeof runPipeline>[0]> = {}, opts: Parameters<typeof runChecks>[2] = {}) {
  const out = runPipeline({ templateId: 'fink', params: { topChordSection: '2x6', bottomChordSection: '2x6' }, loads: defaultLoadInputs(), ...over });
  if (!out.ok) throw new Error(out.error);
  return runChecks(out.run, out.truss, { ...(out.joints ? { bolted: out.joints } : {}), ...opts });
}

const ids = (): string[] => [...host.querySelectorAll<HTMLElement>('tbody tr[data-member]')].map((r) => r.dataset.member as string);
const sortBtn = (key: string): HTMLButtonElement => host.querySelector(`button[data-key="${key}"]`) as HTMLButtonElement;

describe('checks panel', () => {
  it('shows an empty state without results', () => {
    const p = createChecksPanel(host);
    expect(host.textContent).toContain('No checks yet');
    p.update(checks());
    expect(host.querySelector('.ui-checks-banner')).not.toBeNull();
    p.update(null);
    expect(host.querySelector('.ui-checks-banner')).toBeNull();
  });

  it('passing truss: OK banner, member / plate / bearing / deflection tables', () => {
    const p = createChecksPanel(host);
    p.update(checks());
    const banner = host.querySelector('.ui-checks-banner')!;
    expect(banner.classList.contains('ok')).toBe(true);
    expect(banner.textContent).toContain('OK');
    expect(banner.textContent).toContain('Everything passes');
    expect(ids().length).toBe(13);
    const first = host.querySelector('tbody tr[data-member]')!;
    expect(first.textContent).toMatch(/^C1-2TC2x6/);
    expect(host.querySelector('table[aria-label="Plate joints"] tbody')!.children.length).toBe(7);
    expect(host.querySelector('table[aria-label="Plate joints"]')!.textContent).toContain('MT20');
    expect(host.querySelector('table[aria-label="Bearing at supports"] tbody')!.children.length).toBe(2);
    expect(host.querySelectorAll('table[aria-label="Deflection"] tbody tr').length).toBe(2);
    expect(host.querySelector('.ui-checks-facts')!.textContent).toContain('Live deflection L/');
    expect(host.querySelectorAll('tr.fails').length).toBe(0);
    expect(host.querySelector('.ui-checks-help')!.textContent).toContain('CSI');
  });

  it('steel chord on a steel beam: the bearing table lists the tube wall limit states with units and the AISC section', () => {
    const loads = defaultLoadInputs().map((l) => (l.type === 'snow' ? { ...l, psf: 30 } : l));
    const params = { material: 'steel', span: 252, topChordSteelSize: '2x2', topChordSteelWall: '0.12', bottomChordSteelSize: '1x2', bottomChordSteelWall: '0.065', bearingWidth: 2, heelHeight: 2 };
    const p = createChecksPanel(host);
    p.update(checks({ templateId: 'dual-pitch', params, loads }, { support: { kind: 'steel-beam', label: 'steel' } }));
    const rows = [...host.querySelectorAll('table[aria-label="Bearing at supports"] tbody tr')].map((r) => r.textContent!);
    expect(rows).toHaveLength(6); // three limit states at each of the two supports
    expect(rows[0]).toMatch(/side wall local yielding.*AISC 360-22 J10\.2.* lb.* lb/);
    expect(rows.some((r) => /compression buckling.*J10\.5/.test(r))).toBe(true);
    expect(rows.join('')).not.toMatch(/crush/);
    expect([...host.querySelectorAll('.ui-hint')].map((h) => h.textContent).join(' ')).toMatch(/steel on steel does not crush/);
  });

  it('failing truss: FAILS banner in plain language, failing rows marked', () => {
    const p = createChecksPanel(host);
    p.update(checks({ params: {}, loads: defaultLoadInputs().map((l) => (l.type === 'snow' ? { ...l, psf: 45 } : l)) }));
    const banner = host.querySelector('.ui-checks-banner')!;
    expect(banner.classList.contains('fails')).toBe(true);
    expect(banner.textContent).toContain('FAILS');
    expect(banner.textContent).toMatch(/Top chord C\d-\d is overstressed: combined stress index \d\.\d\d \(bending \+ compression\) under D\+S/);
    const bad = host.querySelectorAll('.ui-checks-members tr.fails');
    expect(bad.length).toBeGreaterThan(0);
    expect(bad[0]!.textContent).toContain('FAILS');
    expect(host.querySelector('.ui-checks-issues')).not.toBeNull();
  });

  it('selects a member row on click and key; select() highlights without firing', () => {
    const p = createChecksPanel(host);
    const cb = vi.fn();
    p.onSelect(cb);
    p.update(checks());
    (host.querySelector('tr[data-member="TCL.2"]') as HTMLElement).click();
    expect(cb).toHaveBeenCalledWith('TCL.2');
    expect(host.querySelector('tr.selected')?.getAttribute('data-member')).toBe('TCL.2');
    host.querySelector('tr[data-member="W2"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(cb).toHaveBeenLastCalledWith('W2');
    cb.mockClear();
    p.select('BC.1');
    expect(cb).not.toHaveBeenCalled();
    expect(host.querySelector('tr.selected')?.getAttribute('data-member')).toBe('BC.1');
    p.update(checks()); // selection survives a re-render
    expect(host.querySelector('tr.selected')?.getAttribute('data-member')).toBe('BC.1');
    p.select(null);
    expect(host.querySelector('tr.selected')).toBeNull();
  });

  it('sorts the member table by CSI', () => {
    const p = createChecksPanel(host);
    p.update(checks());
    const original = ids();
    sortBtn('csi').click();
    const asc = ids();
    expect(asc.length).toBe(original.length);
    expect(sortBtn('csi').parentElement?.getAttribute('aria-sort')).toBe('ascending');
    const csiCol = (): number[] => [...host.querySelectorAll('.ui-checks-members tbody tr')].map((r) => Number(r.children[7]!.textContent));
    const up = csiCol();
    expect(up).toEqual([...up].sort((a, b) => a - b));
    sortBtn('csi').click();
    const down = csiCol();
    expect(down).toEqual([...down].sort((a, b) => b - a));
    sortBtn('member').click();
    expect(ids().length).toBe(13);
  });

  it('settings: changing the deflection limits reports the new values', () => {
    const onSettings = vi.fn();
    const p = createChecksPanel(host, { onSettings });
    p.update(checks());
    const inputs = host.querySelectorAll<HTMLInputElement>('.ui-checks-fields input');
    expect([...inputs].map((i) => i.value)).toEqual(['240', '180']); // the bearing length is the template's Bearing (wall plate) width, not a setting here
    inputs[1]!.value = '360';
    inputs[1]!.dispatchEvent(new Event('change'));
    expect(p.getSettings()).toEqual({ liveLimit: 240, totalLimit: 360 });
    expect(onSettings).toHaveBeenCalledTimes(1);
    // An invalid entry is ignored and flagged.
    inputs[0]!.value = '';
    inputs[0]!.dispatchEvent(new Event('change'));
    expect(inputs[0]!.getAttribute('aria-invalid')).toBe('true');
    expect(p.getSettings().liveLimit).toBe(240);
    // The settings inputs survive re-rendering.
    p.update(checks({}, { totalLimit: 360 }));
    expect(host.querySelectorAll('.ui-checks-fields input')[1]).toBe(inputs[1]);
  });

  it('a strict deflection limit makes the banner name the deflection', () => {
    const p = createChecksPanel(host);
    p.update(checks({}, { totalLimit: 5000 }));
    expect(host.querySelector('.ui-checks-banner')!.textContent).toMatch(/deflection of the span is L\/\d+/);
    expect(host.querySelector('table[aria-label="Deflection"] tr.fails')).not.toBeNull();
  });

  it('bolted trusses list bolted joints instead of plates', () => {
    const p = createChecksPanel(host);
    p.update(checks({ connection: 'bolted', bolt: { diameter: 0.5, perPiece: 1, plateThickness: 0.25 } }));
    expect(host.querySelector('table[aria-label="Plate joints"]')).toBeNull();
    const rows = host.querySelectorAll('table[aria-label="Bolted joints"] tbody tr');
    expect(rows.length).toBeGreaterThan(3);
    expect(host.querySelector('table[aria-label="Bolted joints"] tr.fails')).not.toBeNull();
    expect(host.querySelector('.ui-checks-banner')!.textContent).toMatch(/Joint \d+: the bolts are overloaded/);
  });
});
