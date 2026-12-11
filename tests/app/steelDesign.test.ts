import { describe, expect, it } from 'vitest';
import { DesignStore, MemoryStorage, normalizeInput, type DesignInput } from '@/app/designStore';
import { defaultLoadInputs } from '@/loads';
import { DEFAULT_BOLT_SPEC } from '@/design/types';
import { defaultWallInput } from '@/design/walls';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';
import { buildReport } from '@/report/data';
import { reportToObject } from '@/report/json';
import type { SteelJointSpec } from '@/design/steel/joints';

const plated: SteelJointSpec = { doubler: { mode: 'all', thickness: 0.3125, grade: 'a572-50' } };

function steelInput(over: Partial<DesignInput> = {}): DesignInput {
  return {
    templateId: 'fink',
    params: { material: 'steel', topChordSteelSize: '2x4', topChordSteelWall: '0.12', webSteelSize: '1x2', webSteelWall: '0.083', webSteelFlat: true, topChordSteelGrade: 'a1085' },
    loads: defaultLoadInputs(),
    heelFixity: 'pinned',
    heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS,
    connection: 'plate',
    bolt: { ...DEFAULT_BOLT_SPEC },
    steelJoint: plated,
    checks: {},
    walls: defaultWallInput(),
    ...over,
  };
}

describe('saved designs with steel', () => {
  it('round-trips material, sizes, walls, grades and the doubler through the store', () => {
    const store = new DesignStore(new MemoryStorage(), { now: () => new Date(Date.UTC(2026, 0, 1)), newId: () => 'a', appVersion: 't' });
    const saved = store.create(steelInput(), 'Steel');
    const back = store.get(saved.id)!.input;
    expect(back.params).toMatchObject({ material: 'steel', topChordSteelSize: '2x4', webSteelFlat: true, topChordSteelGrade: 'a1085' });
    expect(back.steelJoint).toEqual(plated);
    const copy = store.importText(store.exportOne(saved.id));
    expect(copy.errors).toEqual([]);
    expect(copy.added[0]!.input.steelJoint).toEqual(plated);
  });

  it('an older design without steel settings loads as wood with no doubler', () => {
    const { input, notices } = normalizeInput({ templateId: 'fink', params: { span: 336 }, loads: defaultLoadInputs(), connection: 'plate' });
    expect(input.params.material).toBeUndefined();
    expect(input.steelJoint).toEqual({ doubler: { mode: 'off', thickness: 0.1875, grade: 'a36' } });
    expect(notices).toEqual([]);
  });

  it('an invalid doubler setting falls back to the defaults', () => {
    const { input } = normalizeInput({ templateId: 'fink', params: {}, steelJoint: { doubler: { mode: 'sideways', thickness: -1, grade: 'unobtainium' } } });
    expect(input.steelJoint).toEqual({ doubler: { mode: 'off', thickness: 0.1875, grade: 'a36' } });
  });

  it('the report JSON carries the steel input, properties and weights, and importing it restores the design', () => {
    const inp = steelInput();
    const r = buildReport({ ...inp });
    if (!r.ok) throw new Error(r.error);
    const obj = reportToObject(r.report, inp) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(obj.input.steelJoint).toEqual(plated);
    expect(obj.steel.weights.totalWeightLb).toBeGreaterThan(0);
    const sections = obj.steel.sections as { section: string; grade: string; properties: { A: number; Ix: number; weightPlf: number } }[];
    expect(sections.length).toBeGreaterThanOrEqual(2);
    for (const s of sections) {
      expect(s.properties.A).toBeGreaterThan(0);
      expect(s.properties.weightPlf).toBeGreaterThan(0);
    }
    expect(obj.checks.welded).toBeDefined();
    const store = new DesignStore(new MemoryStorage(), { now: () => new Date(Date.UTC(2026, 0, 1)), newId: () => 'b', appVersion: 't' });
    const res = store.importText(JSON.stringify(obj));
    expect(res.errors).toEqual([]);
    expect(res.added[0]!.input.params).toMatchObject({ material: 'steel', topChordSteelSize: '2x4' });
    expect(res.added[0]!.input.steelJoint).toEqual(plated);
  });
});
