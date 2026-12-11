/**
 * The Designs tab: save the working design, list the saved ones (newest first) and load, rename,
 * duplicate, download or delete them; export all as one JSON file and import one back.
 *
 * Destructive steps (delete, or loading over unsaved changes) ask again inline instead of with a
 * browser dialog, so they work the same by touch. All stored data goes through the DesignStore.
 */
import { DesignStoreError, describeInput, formatTimestamp, localDate, type DesignInput, type DesignStore, type Profile } from '@/app/designStore';
import { el } from './dom';
import { downloadBlob } from './reportButtons';

export interface DesignsPanelOptions {
  store: DesignStore;
  /** The working design, as the panels hold it. */
  getInput(): DesignInput;
  /** Put a design into every panel and re-run the analysis. */
  applyInput(input: DesignInput): void;
  /** Set when the browser storage is unavailable and designs only last until the page closes. */
  memoryOnly?: boolean;
  /** The design the working copy came from (restored with the last session). */
  current?: { id: string; baseline: string | null } | null;
  /** Called whenever the working design's link to a saved design changes (for the autosave). */
  onCurrentChange?(): void;
}

export interface DesignsPanel {
  /** The working design changed: refresh the "unsaved changes" note. */
  notifyChanged(): void;
  getCurrent(): { id: string; baseline: string | null } | null;
  /** Re-read the store and redraw the list. */
  refresh(): void;
  destroy(): void;
}

const fileSafe = (s: string): string => s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'design';

export function createDesignsPanel(container: HTMLElement, opts: DesignsPanelOptions): DesignsPanel {
  const { store } = opts;
  const root = el('div', { class: 'ui-designs' });
  container.append(root);
  let current: { id: string; baseline: string | null } | null = opts.current ?? null;
  /** The list item with an inline question open: id and what it is about. */
  let asking: { id: string; what: 'delete' | 'load' } | null = null;
  let renaming: string | null = null;

  const snapshot = (): string => JSON.stringify(opts.getInput());

  // Working design: name, save buttons, state.
  const where = el('p', { class: 'ui-designs-current' });
  const nameId = 'ui-designs-name';
  const nameField = el('div', { class: 'ui-field' });
  const nameInput = el('input', { id: nameId, type: 'text', class: 'ui-input', maxlength: '120', autocomplete: 'off', placeholder: 'Name (default: type, span and date)' });
  nameField.append(el('label', { for: nameId, class: 'ui-label' }, 'Name for a new saved design'), nameInput);
  const saveNew = el('button', { type: 'button', class: 'ui-button designs-save-new' }, 'Save design');
  saveNew.title = 'Save the working design as a new entry';
  const save = el('button', { type: 'button', class: 'ui-button designs-save' }, 'Save');
  save.title = 'Overwrite the saved design you are working on';
  const saveRow = el('div', { class: 'ui-toolbar' });
  saveRow.append(saveNew, save);

  const status = el('p', { class: 'designs-status', role: 'status' });
  const notices = el('ul', { class: 'designs-notices' });

  const fileInput = el('input', { type: 'file', accept: '.json,application/json', class: 'designs-file', 'aria-label': 'Import JSON file', hidden: '' });
  const exportAll = el('button', { type: 'button', class: 'ui-button designs-export-all' }, 'Export all (JSON)');
  const importBtn = el('button', { type: 'button', class: 'ui-button designs-import' }, 'Import JSON');
  const fileRow = el('div', { class: 'ui-toolbar' });
  fileRow.append(exportAll, importBtn, fileInput);

  const heading = el('h3', { class: 'ui-heading' }, 'Saved designs');
  const list = el('ul', { class: 'designs-list' });
  const memory = el('p', { class: 'ui-hint designs-memory' }, 'This browser does not allow saving here (storage is blocked or in private mode), so designs last only until this page is closed. Use "Download JSON" or "Export all" to keep them.');
  memory.hidden = !opts.memoryOnly;
  root.append(where, nameField, saveRow, status, notices, memory, fileRow, heading, list);

  const say = (text: string, kind: 'ok' | 'error' = 'ok', extra: string[] = []): void => {
    status.textContent = text;
    status.classList.toggle('designs-error', kind === 'error');
    notices.replaceChildren(...extra.map((t) => el('li', {}, t)));
  };
  const fail = (e: unknown): void => say(e instanceof DesignStoreError ? e.message : `Something went wrong: ${(e as Error).message}`, 'error');

  const isDirty = (): boolean => current !== null && current.baseline !== snapshot();
  const updateCurrent = (): void => {
    const p = current ? store.get(current.id) : null;
    if (current && !p) current = null;
    save.disabled = !p;
    if (!p) where.textContent = 'The working design is not saved. Use "Save design" to keep it.';
    else where.textContent = `Working on "${p.name}"${isDirty() ? ' (unsaved changes)' : ' (saved)'}.`;
    save.textContent = p ? `Save "${p.name.length > 24 ? `${p.name.slice(0, 23)}...` : p.name}"` : 'Save';
  };
  const setCurrent = (id: string | null): void => {
    current = id ? { id, baseline: snapshot() } : null;
    opts.onCurrentChange?.();
  };

  function button(label: string, cls: string, on: () => void, title?: string): HTMLButtonElement {
    const b = el('button', { type: 'button', class: `ui-button ${cls}` }, label);
    if (title) b.title = title;
    b.addEventListener('click', on);
    return b;
  }

  function load(p: Profile): void {
    try {
      // Re-read so the notices of the migration and validation are shown.
      const fresh = store.get(p.id);
      if (!fresh) throw new DesignStoreError('That design is no longer saved.', 'missing');
      opts.applyInput(fresh.input);
      setCurrent(fresh.id);
      asking = null;
      say(`Loaded "${fresh.name}".`);
      render();
    } catch (e) {
      fail(e);
    }
  }

  function item(p: Profile): HTMLLIElement {
    const li = el('li', { class: 'designs-item', 'data-id': p.id });
    if (current?.id === p.id) li.classList.add('designs-item-current');
    const d = describeInput(p.input);
    if (renaming === p.id) {
      const input = el('input', { type: 'text', class: 'ui-input designs-rename-input', maxlength: '120', value: p.name, 'aria-label': `New name for ${p.name}` });
      const commit = (): void => {
        try {
          store.rename(p.id, input.value);
          renaming = null;
          say('Renamed.');
          render();
        } catch (e) {
          fail(e);
        }
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          renaming = null;
          render();
        }
      });
      const row = el('div', { class: 'designs-actions' });
      row.append(
        button('Save name', 'designs-rename-ok', commit),
        button('Cancel', 'designs-rename-cancel', () => {
          renaming = null;
          render();
        }),
      );
      li.append(input, row);
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
      return li;
    }
    const title = el('div', { class: 'designs-name' }, p.name);
    const what = el('div', { class: 'designs-what' }, [d.template, d.dimensions].filter(Boolean).join(' - '));
    const when = el('div', { class: 'designs-when ui-hint' });
    const saved = el('time', { datetime: p.updatedAt }, formatTimestamp(p.updatedAt));
    const created = el('time', { datetime: p.createdAt }, formatTimestamp(p.createdAt));
    when.append('Saved ', saved, ' (created ', created, ')');
    li.append(title, what, when);

    const actions = el('div', { class: 'designs-actions' });
    if (asking?.id === p.id) {
      const q = asking.what === 'delete' ? `Delete "${p.name}"?` : 'Load and discard unsaved changes?';
      actions.append(
        el('span', { class: 'designs-ask' }, q),
        button(asking.what === 'delete' ? 'Delete' : 'Load', asking.what === 'delete' ? 'designs-confirm-delete' : 'designs-confirm-load', () => {
          if (asking?.what === 'delete') {
            try {
              store.remove(p.id);
              if (current?.id === p.id) {
                current = null;
                opts.onCurrentChange?.();
              }
              asking = null;
              say(`Deleted "${p.name}".`);
              render();
            } catch (e) {
              fail(e);
            }
          } else load(p);
        }),
        button('Cancel', 'designs-cancel', () => {
          asking = null;
          render();
        }),
      );
    } else {
      actions.append(
        button('Load', 'designs-load', () => {
          if (isDirty() && current?.id !== p.id) {
            asking = { id: p.id, what: 'load' };
            render();
          } else load(p);
        }),
        button('Rename', 'designs-rename', () => {
          renaming = p.id;
          asking = null;
          render();
        }),
        button('Duplicate', 'designs-duplicate', () => {
          try {
            const c = store.duplicate(p.id);
            say(`Duplicated as "${c.name}".`);
            render();
          } catch (e) {
            fail(e);
          }
        }),
        button('Download JSON', 'designs-download', () => {
          try {
            downloadBlob(`truss-design-${fileSafe(p.name)}-${localDate(new Date())}.json`, new Blob([store.exportOne(p.id)], { type: 'application/json' }));
            say(`Downloaded "${p.name}".`);
          } catch (e) {
            fail(e);
          }
        }),
        button('Delete', 'designs-delete', () => {
          asking = { id: p.id, what: 'delete' };
          render();
        }),
      );
    }
    li.append(actions);
    return li;
  }

  function render(): void {
    const { designs, corrupt } = store.list();
    heading.textContent = `Saved designs (${designs.length})`;
    list.replaceChildren(...designs.map(item));
    if (!designs.length) list.append(el('li', { class: 'ui-empty designs-empty' }, 'Nothing saved yet. Use "Save design" to keep the working design in this browser.'));
    if (corrupt.length) {
      list.append(el('li', { class: 'ui-hint designs-corrupt' }, `${corrupt.length} saved ${corrupt.length === 1 ? 'entry' : 'entries'} in this browser could not be read and ${corrupt.length === 1 ? 'is' : 'are'} not shown.`));
    }
    exportAll.disabled = designs.length === 0;
    updateCurrent();
  }

  saveNew.addEventListener('click', () => {
    try {
      const p = store.create(opts.getInput(), nameInput.value);
      nameInput.value = '';
      setCurrent(p.id);
      say(`Saved "${p.name}".`);
      render();
    } catch (e) {
      fail(e);
    }
  });
  save.addEventListener('click', () => {
    if (!current) return;
    try {
      const p = store.update(current.id, opts.getInput());
      setCurrent(p.id);
      say(`Saved "${p.name}".`);
      render();
    } catch (e) {
      fail(e);
    }
  });
  exportAll.addEventListener('click', () => {
    try {
      downloadBlob(`truss-designs-${localDate(new Date())}.json`, new Blob([store.exportAll()], { type: 'application/json' }));
      say('Downloaded all saved designs.');
    } catch (e) {
      fail(e);
    }
  });
  importBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    void file
      .text()
      .then((text) => {
        const r = store.importText(text);
        const extra = [...r.errors, ...r.notices];
        if (r.added.length) {
          say(`Imported ${r.added.length} ${r.added.length === 1 ? 'design' : 'designs'}${r.errors.length ? ` (${r.errors.length} skipped)` : ''}.`, 'ok', extra);
        } else say(`Nothing was imported from ${file.name}.`, 'error', extra);
        render();
      })
      .catch((e) => fail(e));
  });

  render();

  return {
    notifyChanged: updateCurrent,
    getCurrent: () => current,
    refresh: render,
    destroy() {
      root.remove();
    },
  };
}
