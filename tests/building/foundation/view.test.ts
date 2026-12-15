// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FOUNDATION_INPUT, designFoundation, foundationReportBlocks, planSketch, renderFoundation, sectionSketch } from '@/building/foundation';
import type { FoundationInput } from '@/building/foundation';
import { geometry, postConnectors, postReactions, studConnectors, studReactions } from './fixture';

const pr = postReactions();
const sr = studReactions();
const spread: FoundationInput = { ...DEFAULT_FOUNDATION_INPUT, type: 'strip-and-spread' };
const posts = designFoundation(spread, pr, postConnectors(pr.points), geometry, { sdc: 'D', SDS: 0.8 });
const beams = designFoundation({ ...DEFAULT_FOUNDATION_INPUT, type: 'continuous' }, pr, postConnectors(pr.points), geometry, { sdc: 'D', SDS: 0.8 });
const piers = designFoundation({ ...DEFAULT_FOUNDATION_INPUT, type: 'sonotube' }, pr, postConnectors(pr.points), geometry, { sdc: 'D', SDS: 0.8 });
const studs = designFoundation(DEFAULT_FOUNDATION_INPUT, sr, studConnectors(sr), geometry);
const failing = designFoundation(DEFAULT_FOUNDATION_INPUT, { lines: [], points: [{ id: 'x', x: 0, y: 0, kind: 'post', loads: { D: { fx: 0, fy: 0, fz: -3e6 } } }] }, [], geometry);

describe('foundation view', () => {
  it('renders the form with the 3k / 4k / 5k options, the tables and the sketches', () => {
    const host = document.createElement('div');
    renderFoundation(host, studs, DEFAULT_FOUNDATION_INPUT, () => undefined);
    const fcSelect = [...host.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === '4000'))!;
    expect([...fcSelect.options].map((o) => o.value)).toEqual(['3000', '4000', '5000']);
    expect(host.querySelector('table[aria-label="Footings"]')).not.toBeNull();
    expect(host.querySelectorAll('svg').length).toBeGreaterThanOrEqual(2);
    expect(host.querySelectorAll('details').length).toBe(studs.footings.length);
    expect(host.textContent).toContain('Equilibrium');
  });

  it('every control reports the changed input', () => {
    const host = document.createElement('div');
    const onChange = vi.fn<(i: FoundationInput) => void>();
    renderFoundation(host, posts, DEFAULT_FOUNDATION_INPUT, onChange);
    const selects = [...host.querySelectorAll('select')];
    const fc = selects.find((s) => [...s.options].some((o) => o.value === '4000'))!;
    fc.value = '4000';
    fc.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ fc: 4000 }));
    const soil = selects.find((s) => [...s.options].some((o) => o.value === 'custom'))!;
    expect([...soil.options].length).toBe(6);
    soil.value = 'sand';
    soil.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ soilClass: 'sand', soilBearing: 2000, friction: 0.25 }));
    const type = selects.find((s) => [...s.options].some((o) => o.value === 'sonotube'))!;
    expect([...type.options].map((o) => o.value)).toEqual(['continuous', 'strip-and-spread', 'sonotube']);
    type.value = 'sonotube';
    type.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'sonotube' }));
    const mins = selects.find((s) => [...s.options].some((o) => o.value === 'irc'))!;
    expect([...mins.options].map((o) => o.value)).toEqual(['auto', 'irc', 'aci']);
    mins.value = 'aci';
    mins.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ minimums: 'aci' }));
    const nums = [...host.querySelectorAll<HTMLInputElement>('input[type=number]')];
    // seven soil / depth numbers plus the subgrade modulus of the continuous footing
    expect(nums.length).toBe(8);
    nums[0]!.value = '2500';
    nums[0]!.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ soilBearing: 2500, soilClass: 'custom' }));
    nums[1]!.value = '30';
    nums[1]!.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ frostDepth: 30 }));
    nums[1]!.value = 'abc';
    nums[1]!.dispatchEvent(new Event('change'));
    expect(nums[1]!.value).toBe('12');
    const wedge = host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    wedge.checked = true;
    wedge.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ soilWedge: true }));
  });

  it('shows failures and works without a result', () => {
    const host = document.createElement('div');
    renderFoundation(host, failing, DEFAULT_FOUNDATION_INPUT, () => undefined);
    expect(host.querySelector('.ui-verdict.fail')).not.toBeNull();
    expect(host.querySelector('details[open]')).not.toBeNull();
    renderFoundation(host, null, DEFAULT_FOUNDATION_INPUT, () => undefined);
    expect(host.textContent).toContain('No base reactions');
  });
});

describe('explanations and tube piers', () => {
  it('every footing says what set its size', () => {
    const host = document.createElement('div');
    renderFoundation(host, posts, spread, () => undefined);
    expect(host.querySelectorAll('.ui-size-set-by').length).toBe(posts.footings.length);
    expect(host.textContent).toContain('Size set by');
    expect(host.textContent).toMatch(/soil bearing|minimum/);
    for (const f of [...posts.footings, ...beams.footings, ...studs.footings, ...piers.footings]) expect(f.sizeSetBy?.text, f.label).toMatch(/set by/);
  });

  it('the Sonotube type shows the form controls, the tube table and the pier section with the bars', () => {
    const host = document.createElement('div');
    const input: FoundationInput = { ...DEFAULT_FOUNDATION_INPUT, type: 'sonotube' };
    renderFoundation(host, piers, input, () => undefined);
    const selects = [...host.querySelectorAll('select')];
    const dia = selects.find((s) => [...s.options].some((o) => o.value === '24'))!;
    expect([...dia.options].map((o) => o.value)).toEqual(['0', '8', '10', '12', '14', '16', '18', '20', '24']);
    expect(selects.some((s) => [...s.options].some((o) => o.value === 'bell'))).toBe(true);
    expect(host.querySelector('table[aria-label="Cardboard forms"]')).not.toBeNull();
    const f = piers.footings.find((x) => x.pier && !x.pier.plain)!;
    const sec = sectionSketch(f, input);
    expect(sec.querySelectorAll('circle').length).toBeGreaterThanOrEqual(f.pier!.bars.count);
    expect(sec.textContent).toContain(`#${f.pier!.ties.size} ties`);
    const plan = planSketch(piers);
    expect(plan.querySelectorAll('circle').length).toBeGreaterThanOrEqual(1);
  });
});

describe('sketches', () => {
  it('plan sketch has one shape per footing, section sketches for each kind', () => {
    const plan = planSketch(posts);
    expect(plan.querySelectorAll('rect').length).toBeGreaterThanOrEqual(12);
    expect(planSketch(studs).querySelectorAll('polygon').length).toBe(2);
    expect(planSketch(beams).querySelectorAll('polygon').length).toBe(2);
    expect(planSketch({ ...posts, shapes: [], footings: [] }).textContent).toContain('No footings');
    for (const r of [posts, beams, studs, piers]) for (const f of r.footings) expect([...sectionSketch(f, r.input).querySelectorAll('text')].map((t) => t.textContent)).toContain(f.label);
  });
});

describe('report blocks', () => {
  it('summary, inputs, footing table, a check table per footing, bars, notes', () => {
    const blocks = foundationReportBlocks(posts);
    expect(blocks[0]).toEqual({ kind: 'heading', text: 'Foundation' });
    const tables = blocks.filter((b) => b.kind === 'table');
    expect(tables.map((t) => t.id)).toContain('foundation-footings');
    expect(tables.filter((t) => t.id.startsWith('foundation-checks-'))).toHaveLength(12);
    expect(tables.map((t) => t.id)).not.toContain('foundation-tubes');
    const sum = tables.find((t) => t.id === 'foundation-footings')!;
    expect(sum.rows).toHaveLength(13);
    expect(sum.columns.map((c) => c.label)).toContain('Size set by');
    const tubeBlocks = foundationReportBlocks(piers).filter((b) => b.kind === 'table' && b.id === 'foundation-tubes');
    expect(tubeBlocks).toHaveLength(1);
    expect(sum.rows[12]![0]).toBe('Total');
    const checks = tables.find((t) => t.id.startsWith('foundation-checks-'))!;
    expect(checks.rows.every((r) => r.length === checks.columns.length)).toBe(true);
    expect(checks.rows.some((r) => r[1]!.includes('ACI 318-19'))).toBe(true);
    expect(blocks.some((b) => b.kind === 'keyvalue')).toBe(true);
    expect(blocks.some((b) => b.kind === 'paragraph' && b.style === 'ok')).toBe(true);
    expect(blocks.at(-1)!.kind).toBe('list');
  });

  it('a failing foundation is flagged, a grade beam and a custom soil are described', () => {
    const f = foundationReportBlocks(failing);
    expect(f.some((b) => b.kind === 'paragraph' && b.style === 'fail')).toBe(true);
    const sum = f.find((b) => b.kind === 'table' && b.id === 'foundation-footings');
    expect(sum && sum.kind === 'table' && sum.status?.[0]).toBe('fail');
    const custom = designFoundation({ ...DEFAULT_FOUNDATION_INPUT, soilClass: 'custom', type: 'continuous' }, pr, [], geometry);
    const kv = foundationReportBlocks(custom).find((b) => b.kind === 'keyvalue');
    expect(kv && kv.kind === 'keyvalue' && kv.items.some((i) => i.value === 'Custom')).toBe(true);
  });
});
