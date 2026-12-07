// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DesignStore, MemoryStorage, type DesignInput } from '@/app/designStore';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';
import { DEFAULT_BOLT_SPEC } from '@/design/types';
import { defaultWallInput } from '@/design/walls';
import { defaultLoadInputs } from '@/loads';
import { createChecksPanel, createDesignsPanel, createWallsPanel } from '@/ui';

let host: HTMLElement;
let working: DesignInput;
let store: DesignStore;
let applied: DesignInput[];

const base = (): DesignInput => ({
  templateId: 'fink',
  params: { span: 480 },
  loads: defaultLoadInputs(),
  heelFixity: 'pinned',
  heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS,
  connection: 'plate',
  bolt: { ...DEFAULT_BOLT_SPEC },
  checks: { liveLimit: 240, totalLimit: 180 },
  walls: defaultWallInput(),
});

function mount(opts: { memoryOnly?: boolean; store?: DesignStore } = {}) {
  return createDesignsPanel(host, {
    store: opts.store ?? store,
    getInput: () => working,
    applyInput: (i) => {
      applied.push(i);
      working = structuredClone(i);
    },
    ...(opts.memoryOnly ? { memoryOnly: true } : {}),
  });
}
const q = <T extends HTMLElement>(sel: string, root: ParentNode = host): T => root.querySelector(sel) as T;
const items = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('.designs-item')];
const click = (sel: string, root: ParentNode = host): void => q<HTMLButtonElement>(sel, root).click();

beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
  working = base();
  applied = [];
  let t = Date.UTC(2026, 5, 1, 12);
  store = new DesignStore(new MemoryStorage(), { now: () => new Date((t += 60_000)), appVersion: '1' });
});

describe('designs panel', () => {
  it('starts empty, with export disabled and Save disabled', () => {
    mount();
    expect(host.textContent).toContain('Nothing saved yet');
    expect(q<HTMLButtonElement>('.designs-export-all').disabled).toBe(true);
    expect(q<HTMLButtonElement>('.designs-save').disabled).toBe(true);
    expect(host.querySelector('.designs-memory')?.hasAttribute('hidden')).toBe(true);
  });

  it('warns when only memory storage is available', () => {
    mount({ memoryOnly: true });
    expect(q('.designs-memory').hasAttribute('hidden')).toBe(false);
  });

  it('saves a new design with a typed or default name and lists newest first with times', () => {
    mount();
    q<HTMLInputElement>('input[type=text]').value = 'Shop roof';
    click('.designs-save-new');
    working = { ...base(), params: { span: 600 } };
    click('.designs-save-new');
    const rows = items();
    expect(rows).toHaveLength(2);
    expect(rows[1]!.querySelector('.designs-name')!.textContent).toBe('Shop roof');
    expect(rows[0]!.querySelector('.designs-name')!.textContent).toMatch(/^Fink, .*, \d{4}-\d{2}-\d{2}$/);
    expect(rows[0]!.querySelector('.designs-what')!.textContent).toContain('Fink');
    expect(rows[0]!.querySelectorAll('time')).toHaveLength(2);
    expect(rows[0]!.querySelector('time')!.getAttribute('datetime')).toMatch(/^2026-06-01T/);
    expect(host.querySelector('.designs-status')!.textContent).toMatch(/^Saved /);
  });

  it('Save overwrites the current design and moves it to the top', () => {
    const p = mount();
    click('.designs-save-new');
    working = { ...base(), params: { span: 720 } };
    p.notifyChanged();
    expect(host.querySelector('.ui-designs-current')!.textContent).toContain('unsaved changes');
    click('.designs-save');
    expect(store.list().designs).toHaveLength(1);
    expect(store.list().designs[0]!.input.params.span).toBe(720);
    expect(host.querySelector('.ui-designs-current')!.textContent).toContain('(saved)');
  });

  it('loads a design through applyInput', () => {
    mount();
    click('.designs-save-new');
    working = { ...base(), params: { span: 600 } };
    click('.designs-load', items()[0]!);
    // Unsaved edits to the same current design load straight away.
    expect(applied).toHaveLength(1);
    expect(applied[0]!.params.span).toBe(480);
  });

  it('asks before loading over unsaved changes in another design', () => {
    const p = mount();
    click('.designs-save-new');
    store.create({ ...base(), params: { span: 360 } }, 'Other');
    p.refresh();
    working = { ...base(), params: { span: 999 } };
    p.notifyChanged();
    const row = items().find((r) => r.querySelector('.designs-name')!.textContent === 'Other')!;
    click('.designs-load', row);
    expect(applied).toHaveLength(0);
    expect(host.textContent).toContain('discard unsaved changes');
    click('.designs-confirm-load');
    expect(applied).toHaveLength(1);
    expect(applied[0]!.params.span).toBe(360);
  });

  it('confirms before deleting, and cancel keeps the design', () => {
    mount();
    click('.designs-save-new');
    click('.designs-delete', items()[0]!);
    expect(host.textContent).toMatch(/Delete ".*"\?/);
    click('.designs-cancel');
    expect(store.list().designs).toHaveLength(1);
    click('.designs-delete', items()[0]!);
    click('.designs-confirm-delete');
    expect(store.list().designs).toHaveLength(0);
    expect(host.textContent).toContain('Nothing saved yet');
  });

  it('renames inline, and refuses an empty name', () => {
    mount();
    click('.designs-save-new');
    click('.designs-rename', items()[0]!);
    const input = q<HTMLInputElement>('.designs-rename-input');
    input.value = '   ';
    click('.designs-rename-ok');
    expect(host.querySelector('.designs-status')!.textContent).toMatch(/cannot be empty/);
    input.value = 'Garage';
    click('.designs-rename-ok');
    expect(items()[0]!.querySelector('.designs-name')!.textContent).toBe('Garage');
    expect(store.list().designs[0]!.name).toBe('Garage');
  });

  it('duplicates a design', () => {
    mount();
    click('.designs-save-new');
    click('.designs-duplicate', items()[0]!);
    expect(items()).toHaveLength(2);
    expect(host.textContent).toContain('(copy)');
  });

  it('downloads one design and all designs as JSON', async () => {
    mount();
    click('.designs-save-new');
    const blobs: Blob[] = [];
    const names: string[] = [];
    URL.createObjectURL = (b: Blob | MediaSource) => {
      blobs.push(b as Blob);
      return 'blob:x';
    };
    URL.revokeObjectURL = () => undefined;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    click('.designs-download', items()[0]!);
    click('.designs-export-all');
    expect(names[0]).toMatch(/^truss-design-.*\.json$/);
    expect(names[1]).toMatch(/^truss-designs-\d{4}-\d{2}-\d{2}\.json$/);
    expect(JSON.parse(await blobs[0]!.text()).schema).toBe('truss-simulator-profile/1');
    expect(JSON.parse(await blobs[1]!.text()).schema).toBe('truss-simulator-profiles/1');
    clickSpy.mockRestore();
  });

  it('imports a file and shows errors for a bad one', async () => {
    mount();
    const fileInput = q<HTMLInputElement>('.designs-file');
    const choose = (text: string): void => {
      const f = new File([text], 'x.json', { type: 'application/json' });
      Object.defineProperty(fileInput, 'files', { value: [f], configurable: true });
      fileInput.dispatchEvent(new Event('change'));
    };
    choose('nonsense');
    await vi.waitFor(() => expect(host.querySelector('.designs-status')!.textContent).toMatch(/Nothing was imported/));
    expect(host.querySelector('.designs-notices')!.textContent).toMatch(/not valid JSON/);
    const src = new DesignStore(new MemoryStorage());
    src.create(base(), 'From file');
    choose(src.exportAll());
    await vi.waitFor(() => expect(items()).toHaveLength(1));
    expect(host.querySelector('.designs-status')!.textContent).toMatch(/Imported 1 design/);
  });

  it('shows a message when the storage is full', () => {
    const mem = new MemoryStorage();
    mem.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    mount({ store: new DesignStore(mem) });
    click('.designs-save-new');
    const status = q('.designs-status');
    expect(status.textContent).toMatch(/storage is full/);
    expect(status.classList.contains('designs-error')).toBe(true);
  });

  it('notes unreadable entries', () => {
    store = new DesignStore(
      (() => {
        const m = new MemoryStorage();
        m.setItem('truss.design.broken', '{');
        return m;
      })(),
    );
    mount();
    expect(host.querySelector('.designs-corrupt')!.textContent).toMatch(/could not be read/);
  });
});

describe('panel setters used when a design is loaded', () => {
  it('checks panel setSettings updates the fields without firing', () => {
    const onSettings = vi.fn();
    const p = createChecksPanel(host, { onSettings });
    p.setSettings({ liveLimit: 360, totalLimit: 300 });
    expect(p.getSettings()).toEqual({ liveLimit: 360, totalLimit: 300 });
    const vals = [...host.querySelectorAll<HTMLInputElement>('.ui-checks-fields input')].map((i) => i.value);
    expect(vals).toEqual(['360', '300']);
    expect(onSettings).not.toHaveBeenCalled();
  });

  it('walls panel setInput updates the forms and getInput', () => {
    const p = createWallsPanel(host);
    const w = defaultWallInput();
    w.option = 'postBeam';
    w.wallLength = 600;
    w.stud.size = '2x4';
    w.postBeam.postSpacing = 120;
    p.setInput(w);
    expect(p.getInput()).toEqual(w);
    const selects = [...host.querySelectorAll<HTMLSelectElement>('select')].map((s) => s.value);
    expect(selects).toContain('postBeam');
    expect(selects).toContain('2x4');
  });
});
