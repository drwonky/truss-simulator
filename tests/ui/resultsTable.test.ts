// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createResultsTable } from '@/ui';
import { toCsv, csvEscape, downloadText } from '@/ui/csv';
import { makeRun } from './fixture';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

const ids = (): string[] => [...host.querySelectorAll<HTMLElement>('tbody tr[data-member]')].map((r) => r.dataset.member as string);
const sortBtn = (key: string): HTMLButtonElement => host.querySelector(`button[data-key="${key}"]`) as HTMLButtonElement;

describe('results table', () => {
  it('shows an empty state for null', () => {
    const t = createResultsTable(host);
    expect(host.textContent).toContain('No results yet');
    t.update(makeRun());
    expect(ids()).toEqual(['TC1', 'BC1', 'W1']);
    t.update(null);
    expect(host.querySelector('table')).toBeNull();
  });

  it('formats cells and the summary', () => {
    const t = createResultsTable(host);
    t.update(makeRun());
    const first = host.querySelector('tbody tr') as HTMLElement;
    expect(first.textContent).toContain('1,500 C');
    expect(first.textContent).toContain("10'-0\"");
    expect(host.textContent).toContain('1,200 T');
    expect(host.querySelector('.ui-summary')?.textContent).toContain('L/480');
    expect(host.textContent).toContain('UPLIFT');
    expect(host.textContent).toContain('D + S'); // governing combo label
  });

  it('sorts by axial ascending then descending with aria-sort', () => {
    const t = createResultsTable(host);
    t.update(makeRun());
    sortBtn('axial').click();
    expect(ids()).toEqual(['TC1', 'W1', 'BC1']);
    expect(sortBtn('axial').parentElement?.getAttribute('aria-sort')).toBe('ascending');
    sortBtn('axial').click();
    expect(ids()).toEqual(['BC1', 'W1', 'TC1']);
    expect(sortBtn('axial').parentElement?.getAttribute('aria-sort')).toBe('descending');
    sortBtn('member').click();
    expect(ids()).toEqual(['BC1', 'TC1', 'W1']);
    sortBtn('gov').click();
    sortBtn('type').click();
    expect(ids().length).toBe(3);
  });

  it('switches between envelope and a combination', () => {
    const t = createResultsTable(host);
    t.update(makeRun());
    expect(host.querySelector('button[data-key="gov"]')).not.toBeNull();
    const sel = host.querySelector('select') as HTMLSelectElement;
    sel.value = 'c2';
    sel.dispatchEvent(new Event('change'));
    expect(t.getView()).toBe('c2');
    expect(host.querySelector('button[data-key="gov"]')).toBeNull();
    expect(host.querySelector('tbody tr')?.textContent).toContain('750 C');
    expect(host.querySelector('.ui-summary')?.textContent).toContain('L/960');
  });

  it('fires onSelect on click and key, and select() highlights without firing', () => {
    const t = createResultsTable(host);
    const cb = vi.fn();
    t.onSelect(cb);
    t.update(makeRun());
    (host.querySelector('tr[data-member="BC1"]') as HTMLElement).click();
    expect(cb).toHaveBeenCalledWith('BC1');
    const w = host.querySelector('tr[data-member="W1"]') as HTMLElement;
    w.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(cb).toHaveBeenLastCalledWith('W1');
    cb.mockClear();
    const scroll = vi.fn();
    (host.querySelector('tr[data-member="TC1"]') as HTMLElement).scrollIntoView = scroll;
    t.select('TC1');
    expect(cb).not.toHaveBeenCalled();
    expect(scroll).toHaveBeenCalled();
    expect(host.querySelector('tr.selected')?.getAttribute('data-member')).toBe('TC1');
    t.select(null);
    expect(host.querySelector('tr.selected')).toBeNull();
  });

  it('shows the failure message for a failed combination and envelope', () => {
    const t = createResultsTable(host);
    t.update(makeRun());
    expect(host.querySelector('.ui-alert')?.textContent).toContain('D + W');
    const sel = host.querySelector('select') as HTMLSelectElement;
    sel.value = 'bad';
    sel.dispatchEvent(new Event('change'));
    expect(host.querySelector('.ui-alert')?.textContent).toContain('Mechanism at node N3');
    expect(host.querySelector('.ui-summary')?.textContent).toContain('Mechanism at node N3');
    expect(host.textContent).toContain('No member results');
  });

  it('download button passes csv to onDownload', () => {
    const onDownload = vi.fn();
    const t = createResultsTable(host, { onDownload });
    t.update(makeRun());
    (Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Download CSV') as HTMLElement).click();
    expect(onDownload).toHaveBeenCalledOnce();
    expect(onDownload.mock.calls[0]?.[0]).toBe('truss-results-envelope.csv');
    expect(onDownload.mock.calls[0]?.[1]).toContain('Member,Type');
    t.destroy();
    expect(host.querySelector('.ui-results')).toBeNull();
  });

  it('downloadText uses a Blob and anchor', () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    downloadText('a.csv', 'x');
    expect(create).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });
});

describe('toCsv', () => {
  it('writes envelope rows with governing combos and escapes fields', () => {
    const lines = toCsv(makeRun(), 'envelope').trim().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('Axial (lb, + tension)');
    expect(lines[1]).toBe('TC1,TC,2x4,120,-1500,-500,40,-285.7142857142857,300,D');
    expect(lines[3]).toContain('"2x3, ""special"""');
  });

  it('writes a single combination and throws for unknown views', () => {
    const csv = toCsv(makeRun(), 'c2');
    expect(csv.split('\r\n')[1]).toContain('-750');
    expect(csv.split('\r\n')[1]?.endsWith(',D')).toBe(true);
    expect(() => toCsv(makeRun(), 'nope')).toThrow(/Unknown view/);
  });

  it('escapes commas, quotes and newlines', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('l1\nl2')).toBe('"l1\nl2"');
    expect(csvEscape(5)).toBe('5');
  });
});
