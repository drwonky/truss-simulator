// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { createWallsPanel } from '@/ui';
import { defaultWallInput } from '@/design/walls';
import { normalizeInput } from '@/app/designStore';
import { buildReport } from '@/report/data';
import { reportToObject } from '@/report/json';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
if (!out.ok) throw new Error(out.error);

const field = (label: string): HTMLInputElement | HTMLSelectElement | null => {
  const l = Array.from(host.querySelectorAll('label')).find((x) => x.textContent === label) as HTMLLabelElement | undefined;
  return l ? (host.querySelector(`#${l.htmlFor}`) as HTMLInputElement | HTMLSelectElement) : null;
};
const visible = (label: string): boolean => {
  const f = field(label);
  return !!f && !f.closest('[hidden]');
};
const choose = (label: string, value: string): void => {
  const s = field(label) as HTMLSelectElement;
  s.value = value;
  s.dispatchEvent(new Event('change'));
};

describe('walls panel: steel post and beam', () => {
  it('choosing Steel hides the wood connection fields, shows the steel ones and sizes a steel beam and post', () => {
    const p = createWallsPanel(host);
    p.update(out.run, out.truss);
    choose('Wall type', 'postBeam');
    expect(visible('Beam connection')).toBe(true);
    expect(visible('Steel beam shape')).toBe(false);
    choose('Post and beam construction', 'steel');
    expect(visible('Beam connection')).toBe(false);
    expect(visible('Post lumber')).toBe(false);
    expect(visible('Steel beam shape')).toBe(true);
    expect(visible('HSS steel grade')).toBe(true);
    expect(visible('Post spacing, center to center')).toBe(true);
    expect(p.getInput().postBeam.system).toBe('steel');
    expect(host.querySelector('.ui-checks-banner')!.textContent).toMatch(/Use a .* beam .* on HSS .* posts/);
    expect(host.querySelector('table[aria-label="Steel post and beam checks"]')).not.toBeNull();
    expect(host.querySelectorAll('table[aria-label="Steel post and beam checks"] tbody tr').length).toBe(8);
    expect(host.querySelectorAll('table[aria-label="Steel beam alternatives"] tbody tr').length).toBeGreaterThan(5);
    expect(host.querySelector('table[aria-label="Beam alternatives"]')).toBeNull();
    expect(host.textContent).toContain('Lightest steel beam and post that pass');
    expect(host.textContent).toContain('AISC 360-22');
    p.update(null, null);
  });

  it('a different beam shape changes the answer; back to wood restores the wood tables', () => {
    const p = createWallsPanel(host, { input: { ...defaultWallInput(), option: 'postBeam', postBeam: { ...defaultWallInput().postBeam, system: 'steel' } } });
    p.update(out.run, out.truss);
    choose('Steel beam shape', 'w');
    expect(host.querySelector('.ui-checks-banner')!.textContent).toMatch(/Use a W\d+x\d+ \(A992\) beam/);
    choose('Post and beam construction', 'wood');
    expect(host.querySelector('table[aria-label="Beam alternatives"]')).not.toBeNull();
    expect(host.querySelector('table[aria-label="Steel beam alternatives"]')).toBeNull();
  });
});

describe('steel walls in saved designs and the report', () => {
  const steelWalls = (): ReturnType<typeof defaultWallInput> => {
    const w = defaultWallInput();
    w.option = 'postBeam';
    w.postBeam.system = 'steel';
    w.postBeam.steel = { beamShape: 'w', grade: 'a1085' };
    return w;
  };

  it('round-trips through the design store normalizer; an older design (no steel walls) is wood', () => {
    const { input } = normalizeInput({ templateId: 'fink', params: {}, walls: steelWalls() });
    expect(input.walls.postBeam.system).toBe('steel');
    expect(input.walls.postBeam.steel).toEqual({ beamShape: 'w', grade: 'a1085', postSize: 'auto', postWall: 'auto', anchorInstall: 'snug', plateSize: 'auto', plateThickness: 'auto', rodDiameter: 'auto' });
    const old = defaultWallInput();
    const { system: _s, steel: _t, ...rest } = old.postBeam;
    const migrated = normalizeInput({ templateId: 'fink', params: {}, walls: { ...old, postBeam: rest } });
    expect(migrated.input.walls.postBeam.system).toBe('wood');
    expect(migrated.notices).toEqual([]);
  });

  it('the report has the steel wall tables, weights per foot and the JSON carries the design', () => {
    const input = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls: steelWalls() };
    const r = buildReport(input);
    if (!r.ok) throw new Error(r.error);
    const tables = r.report.sections.flatMap((s) => s.blocks).filter((b) => b.kind === 'table');
    const ids = tables.map((t) => (t.kind === 'table' ? t.id : ''));
    expect(ids).toEqual(expect.arrayContaining(['steelpbchecks', 'steelbeamalts', 'steelpostalts']));
    expect(ids).not.toContain('beamalts');
    const alts = tables.find((t) => t.kind === 'table' && t.id === 'steelbeamalts');
    expect(alts && alts.kind === 'table' && alts.columns.map((c) => c.label)).toContain('Weight (plf)');
    const text = JSON.stringify(r.report.sections);
    expect(text).toContain('AISC 360-22');
    const obj = reportToObject(r.report, input) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(obj.walls.steelPostBeam.recommended.beam.label).toMatch(/^W\d+x\d+ \(A992\)$/);
    expect(obj.input.walls.postBeam.system).toBe('steel');
  });
});
