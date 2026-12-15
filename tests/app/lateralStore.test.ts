import { describe, expect, it } from 'vitest';
import { DesignStore, MemoryStorage, normalizeInput, type DesignInput } from '@/app/designStore';
import { defaultLateralInput, defaultLoadInputs, type LateralInput } from '@/loads';
import { buildReport, type ReportInput } from '@/report/data';
import { reportToObject } from '@/report/json';
import { defaultWallInput } from '@/design/walls';
import { DEFAULT_BOLT_SPEC } from '@/design/types';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';

function input(lateral?: LateralInput): DesignInput {
  return {
    templateId: 'fink',
    params: {},
    loads: defaultLoadInputs(),
    heelFixity: 'pinned',
    heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS,
    connection: 'plate',
    bolt: { ...DEFAULT_BOLT_SPEC },
    checks: {},
    walls: defaultWallInput(),
    ...(lateral ? { lateral } : {}),
  };
}

const on = (): LateralInput => {
  const l = defaultLateralInput();
  l.wind = { ...l.wind, enabled: true, V: 130, exposure: 'B', enclosure: 'partially-enclosed' };
  l.seismic = { ...l.seismic, enabled: true, SDS: 0.9, SD1: 0.4, TL: 8, S1: 0.35, riskCategory: 'III' };
  return l;
};

describe('lateral (wind and seismic) in the design input', () => {
  it('absent means off: an older design keeps no lateral field', () => {
    const { input: n } = normalizeInput(JSON.parse(JSON.stringify(input())));
    expect(n.lateral).toBeUndefined();
  });
  it('the defaults have both loads off', () => {
    const d = defaultLateralInput();
    expect(d.wind.enabled).toBe(false);
    expect(d.seismic.enabled).toBe(false);
  });
  it('round trip through JSON and the store', () => {
    const { input: n, notices } = normalizeInput(JSON.parse(JSON.stringify(input(on()))));
    expect(notices).toEqual([]);
    expect(n.lateral).toEqual(on());
    const store = new DesignStore(new MemoryStorage());
    const p = store.create(input(on()), 'with wind');
    expect(store.get(p.id)!.input.lateral).toEqual(on());
    const copy = store.importText(store.exportOne(p.id));
    expect(copy.added[0]!.input.lateral).toEqual(on());
  });
  it('missing and invalid settings take the defaults; unknown ones are dropped with a notice', () => {
    const raw = JSON.parse(JSON.stringify(input())) as Record<string, unknown>;
    raw.lateral = { wind: { enabled: true, V: -5, exposure: 'Z', bogus: 1 }, seismic: { enabled: true, SDS: 'x', TL: 0 } };
    const { input: n, notices } = normalizeInput(raw);
    const d = defaultLateralInput();
    expect(n.lateral!.wind).toEqual({ ...d.wind, enabled: true });
    expect(n.lateral!.seismic).toEqual({ ...d.seismic, enabled: true });
    expect(notices.some((m) => m.includes('lateral.wind.bogus'))).toBe(true);
    // an older design without the wind drift limit gets h / 400; a bad one too
    expect(n.lateral!.windDriftRatio).toBe(400);
    raw.lateral = { wind: { enabled: true }, seismic: { enabled: false }, windDriftRatio: -3 };
    expect(normalizeInput(raw).input.lateral!.windDriftRatio).toBe(400);
  });

  it('the wind drift limit round trips through the store and a save of the design', () => {
    const l = { ...on(), windDriftRatio: 600 };
    const raw = JSON.parse(JSON.stringify(input(l))) as Record<string, unknown>;
    expect(normalizeInput(raw).input.lateral!.windDriftRatio).toBe(600);
  });
});

describe('report with wind and seismic', () => {
  const base: ReportInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), generatedAt: new Date('2026-03-05T12:00:00') };
  it('has no wind or seismic block when both are off, and says so in the combinations note', () => {
    const r = buildReport({ ...base, lateral: defaultLateralInput() });
    if (!r.ok) throw new Error(r.error);
    const inputs = r.report.sections.find((s) => s.id === 'inputs')!;
    expect(inputs.blocks.some((b) => b.kind === 'heading' && b.text.includes('Wind and seismic'))).toBe(false);
    const combos = inputs.blocks.find((b) => b.kind === 'table' && b.id === 'combos');
    expect(combos && combos.kind === 'table' ? combos.note : '').toContain('switched off');
  });
  it('lists the inputs and the demand, the W and E combinations, and the JSON carries the input', () => {
    const lateral = on();
    const rin: ReportInput = { ...base, lateral };
    const r = buildReport(rin);
    if (!r.ok) throw new Error(r.error);
    const inputs = r.report.sections.find((s) => s.id === 'inputs')!;
    expect(inputs.blocks.some((b) => b.kind === 'heading' && b.text === 'Wind and seismic loads (ASCE 7-22)')).toBe(true);
    const kv = inputs.blocks.filter((b) => b.kind === 'keyvalue').flatMap((b) => (b.kind === 'keyvalue' ? b.items : []));
    expect(kv.some((i) => i.label.startsWith('Velocity pressure qh'))).toBe(true);
    expect(kv.some((i) => i.label === 'Seismic design category')).toBe(true);
    const combos = inputs.blocks.find((b) => b.kind === 'table' && b.id === 'combos');
    expect(combos && combos.kind === 'table' ? combos.rows.map((x) => x[0]) : []).toEqual(expect.arrayContaining(['D + 0.6W', '0.6D + 0.6W', 'D + 0.7E', '0.6D - 0.7E']));
    const obj = reportToObject(r.report, rin) as { input: { lateral: unknown } };
    expect(obj.input.lateral).toEqual(lateral);
    // and the JSON of the design with no lateral says null
    const off = buildReport(base);
    if (!off.ok) throw new Error(off.error);
    expect((reportToObject(off.report, base) as { input: { lateral: unknown } }).input.lateral).toBeNull();
  });
});
