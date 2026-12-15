// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { getTemplate, defaultParams, migrateParams } from '@/templates';
import { createSchemaForm } from '@/ui';
import { isSteelSection } from '@/steel';
import { normalizeInput } from '@/app/designStore';
import { defaultLoadInputs } from '@/loads';

const fink = getTemplate('fink')!;
let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});
const labels = (): string[] => [...host.querySelectorAll('.ui-field:not([hidden]) label')].map((l) => l.textContent ?? '');
const field = (label: string): HTMLElement | undefined => [...host.querySelectorAll<HTMLElement>('.ui-field')].find((f) => f.querySelector('label')?.textContent === label);
const visible = (label: string): boolean => {
  const f = field(label);
  return !!f && !f.hidden && f.style.display !== 'none';
};

describe('steel template parameters', () => {
  it('defaults to wood, with the wood fields shown and the steel fields hidden', () => {
    const params = defaultParams(fink.paramSchema);
    expect(params.material).toBe('wood');
    createSchemaForm(host, fink.paramSchema, params, () => undefined);
    expect(visible('Material')).toBe(true);
    expect(field('Wall thickness')?.hidden ?? true).toBe(true);
  });

  it('choosing steel shows size, wall thickness and grade and hides the lumber fields', () => {
    const params = { ...defaultParams(fink.paramSchema), material: 'steel' };
    createSchemaForm(host, fink.paramSchema, params, () => undefined);
    const shown = labels();
    expect(shown.filter((l) => l === 'Wall thickness')).toHaveLength(3); // top chord, bottom chord, webs
    expect(shown.some((l) => /Steel grade/i.test(l))).toBe(true);
    expect(shown.some((l) => /Species/i.test(l))).toBe(false);
  });

  it('the wall thickness options follow the tube size', () => {
    const params = { ...defaultParams(fink.paramSchema), material: 'steel', topChordSteelSize: '1x1', topChordSteelWall: '0.083' };
    createSchemaForm(host, fink.paramSchema, params, () => undefined);
    const walls = host.querySelector<HTMLSelectElement>('.ui-field:not([hidden]) select option[value="0.065"]')!.parentElement as HTMLSelectElement;
    const before = [...walls.options].map((o) => o.value);
    expect(before).not.toContain('0.5');
  });

  it('steel params build steel members; the default is the 2x3 x 11ga chord, 1x2 x 14ga web truss', () => {
    const m = fink.build({ material: 'steel' });
    expect(m.members.filter((x) => x.role !== 'web').every((x) => x.section === 'HSS3x2x0.12')).toBe(true);
    expect(m.members.filter((x) => x.role === 'web').every((x) => x.section === 'HSS2x1x0.083')).toBe(true);
    expect(m.members.every((x) => isSteelSection(x.section))).toBe(true);
    expect(m.joints.every((j) => j.connection === 'welded')).toBe(true);
    expect(m.steel).toBeDefined();
  });

  it('turning the tube flat puts the short side in the plane of the truss', () => {
    const m = fink.build({ material: 'steel', webSteelFlat: true });
    expect(m.members.filter((x) => x.role === 'web').every((x) => x.section === 'HSS1x2x0.083')).toBe(true);
  });

  it('a wall the size does not come in is rejected; normalize snaps it', () => {
    expect(() => fink.build({ material: 'steel', topChordSteelSize: '1x1', topChordSteelWall: '0.5' })).toThrow(/not made with/);
    const snapped = fink.normalize({ ...defaultParams(fink.paramSchema), material: 'steel', topChordSteelSize: '1x1', topChordSteelWall: '0.5' });
    expect(() => fink.build(snapped)).not.toThrow();
  });

  it('old saved parameters (no material) load as wood and old names still migrate', () => {
    const migrated = migrateParams(fink.paramSchema, { span: 288, topChordSection: '2x6' });
    expect(migrated.material).toBeUndefined();
    const m = fink.build({ ...defaultParams(fink.paramSchema), ...migrated });
    expect(m.members.every((x) => !isSteelSection(x.section))).toBe(true);
    const { input } = normalizeInput({ templateId: 'fink', params: { span: 288 }, loads: defaultLoadInputs() });
    expect(input.params.material).toBeUndefined();
    expect(input.steelJoint?.doubler.mode).toBe('off');
  });

  it('has a steel stock length (20 ft default) and saw kerf (0.125 in default); designs saved without them still load', () => {
    const d = defaultParams(fink.paramSchema);
    expect(d.steelStockFt).toBe('20');
    expect(d.steelKerf).toBe(0.125);
    expect(d.steelSplice).toBe(true);
    expect(d.steelSpliceThickness).toBe('auto');
    expect(d.steelSpliceGrade).toBe('a36');
    const { input, notices } = normalizeInput({ templateId: 'fink', params: { material: 'steel' }, loads: defaultLoadInputs() });
    expect(input.params.material).toBe('steel');
    expect(input.params.steelStockFt).toBeUndefined();
    expect(notices).toEqual([]);
    const kept = normalizeInput({ templateId: 'fink', params: { material: 'steel', steelStockFt: '24', steelKerf: 0.0625 }, loads: defaultLoadInputs() });
    expect(kept.input.params.steelStockFt).toBe('24');
    expect(kept.input.params.steelKerf).toBe(0.0625);
    const bad = normalizeInput({ templateId: 'fink', params: { material: 'steel', steelKerf: 1 }, loads: defaultLoadInputs() });
    expect(bad.input.params.steelKerf).toBeUndefined();
  });
});
