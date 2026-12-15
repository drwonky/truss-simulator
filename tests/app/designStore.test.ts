import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import {
  COLLECTION_SCHEMA,
  DESIGN_KEY_PREFIX,
  DesignStore,
  DesignStoreError,
  MemoryStorage,
  PROFILE_SCHEMA,
  SESSION_KEY,
  defaultName,
  normalizeInput,
  parseProfile,
  type DesignInput,
  type StorageLike,
} from '@/app/designStore';
import { defaultLoadInputs } from '@/loads';
import { buildReport } from '@/report/data';
import { reportToObject } from '@/report/json';
import { DEFAULT_BOLT_SPEC } from '@/design/types';
import { defaultWallInput } from '@/design/walls';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';

function input(over: Partial<DesignInput> = {}): DesignInput {
  return {
    templateId: 'fink',
    params: { span: 480 },
    loads: defaultLoadInputs(),
    heelFixity: 'pinned',
    heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS,
    connection: 'plate',
    bolt: { ...DEFAULT_BOLT_SPEC },
    checks: { liveLimit: 240, totalLimit: 180 },
    walls: defaultWallInput(),
    ...over,
  };
}

function clockStore(storage: StorageLike = new MemoryStorage()) {
  let t = Date.UTC(2026, 0, 1, 12, 0, 0);
  let n = 0;
  const store = new DesignStore(storage, {
    now: () => new Date((t += 60_000)),
    newId: () => `id${++n}`,
    appVersion: '1.2.3',
  });
  return { store, storage };
}

describe('design store', () => {
  it('saves, lists newest first, and stamps times and version', () => {
    const { store } = clockStore();
    const a = store.create(input(), 'A');
    const b = store.create(input({ templateId: 'king-post', params: {} }), 'B');
    expect(a.schema).toBe(PROFILE_SCHEMA);
    expect(a.appVersion).toBe('1.2.3');
    expect(a.createdAt).toBe(a.updatedAt);
    expect(store.list().designs.map((d) => d.name)).toEqual(['B', 'A']);
    const a2 = store.update(a.id, input({ params: { span: 600 } }));
    expect(Date.parse(a2.updatedAt)).toBeGreaterThan(Date.parse(b.updatedAt));
    expect(a2.createdAt).toBe(a.createdAt);
    expect(store.list().designs.map((d) => d.name)).toEqual(['A', 'B']);
    expect(store.get(a.id)?.input.params.span).toBe(600);
  });

  it('names a design from the template, span and date by default', () => {
    const { store } = clockStore();
    const p = store.create(input());
    expect(p.name).toBe(defaultName(input(), new Date(p.createdAt)));
    expect(p.name).toMatch(/^Fink, .*span, \d{4}-\d{2}-\d{2}$/);
  });

  it('renames, duplicates and deletes', () => {
    const { store } = clockStore();
    const a = store.create(input(), 'A');
    expect(store.rename(a.id, '  Garage  ').name).toBe('Garage');
    expect(() => store.rename(a.id, '   ')).toThrow(DesignStoreError);
    const c = store.duplicate(a.id);
    expect(c.id).not.toBe(a.id);
    expect(c.name).toBe('Garage (copy)');
    expect(c.input).toEqual(a.input);
    store.remove(a.id);
    expect(store.list().designs.map((d) => d.id)).toEqual([c.id]);
    expect(() => store.update(a.id, input())).toThrow(/no longer saved/);
  });

  it('skips corrupt entries, reports them, and leaves them in place', () => {
    const { store, storage } = clockStore();
    const a = store.create(input(), 'A');
    storage.setItem(`${DESIGN_KEY_PREFIX}bad1`, '{not json');
    storage.setItem(`${DESIGN_KEY_PREFIX}bad2`, JSON.stringify({ schema: PROFILE_SCHEMA, id: 'bad2', input: { templateId: 'nope' } }));
    storage.setItem(`${DESIGN_KEY_PREFIX}bad3`, JSON.stringify({ ...store.get(a.id), id: 'other' })); // key and id disagree
    storage.setItem('unrelated', 'x');
    const r = store.list();
    expect(r.designs.map((d) => d.name)).toEqual(['A']);
    expect(r.corrupt.sort()).toEqual([`${DESIGN_KEY_PREFIX}bad1`, `${DESIGN_KEY_PREFIX}bad2`, `${DESIGN_KEY_PREFIX}bad3`]);
    expect(storage.getItem(`${DESIGN_KEY_PREFIX}bad1`)).toBe('{not json');
  });

  it('turns a full storage into a message, and keeps the old data', () => {
    const mem = new MemoryStorage();
    const { store } = clockStore(mem);
    const a = store.create(input(), 'A');
    const full: StorageLike = {
      get length() {
        return mem.length;
      },
      key: (i) => mem.key(i),
      getItem: (k) => mem.getItem(k),
      removeItem: (k) => mem.removeItem(k),
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    const f = new DesignStore(full);
    let err: unknown;
    try {
      f.create(input(), 'B');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DesignStoreError);
    expect((err as DesignStoreError).kind).toBe('quota');
    expect((err as DesignStoreError).message).toMatch(/storage is full/);
    expect(f.list().designs.map((d) => d.id)).toEqual([a.id]);
  });

  it('reports other storage failures too', () => {
    const f = new DesignStore({
      length: 0,
      key: () => null,
      getItem: () => null,
      removeItem: () => undefined,
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(() => f.create(input())).toThrow(/would not store/);
  });
});

describe('input validation and migration', () => {
  it('drops unknown parameters and invalid values with notices, and migrates chordSection', () => {
    const { input: n, notices } = normalizeInput({ ...input(), params: { span: 480, bogus: 1, pitch: 9999, chordSection: '2x6' } });
    expect(n.params.span).toBe(480);
    expect('bogus' in n.params).toBe(false);
    expect('pitch' in n.params).toBe(false);
    expect(n.params.topChordSection).toBe('2x6');
    expect(notices.join('\n')).toMatch(/bogus/);
    expect(notices.join('\n')).toMatch(/pitch/i);
  });

  it('fills defaults for missing parts and rejects an unknown template', () => {
    const { input: n } = normalizeInput({ templateId: 'fink' });
    expect(n.walls).toEqual(defaultWallInput());
    expect(n.loads).toEqual(defaultLoadInputs());
    expect(n.heelFixity).toBe('pinned');
    expect(() => normalizeInput({ templateId: 'nope' })).toThrow(/Unknown truss type/);
    expect(() => normalizeInput(null)).toThrow();
  });

  it('drops unreadable loads and unknown wall settings', () => {
    const { input: n, notices } = normalizeInput({
      ...input(),
      loads: [{ id: 'a', type: 'bcdl', psf: 3 }, { id: 'b', type: 'zzz' }, 5],
      walls: { option: 'postBeam', extra: 1, stud: { size: '2x4', nope: 2 } },
    });
    expect(n.loads).toHaveLength(1);
    expect(n.walls.option).toBe('postBeam');
    expect(n.walls.stud.size).toBe('2x4');
    expect(notices.some((t) => t.includes('walls.extra'))).toBe(true);
    expect(notices.some((t) => t.includes('walls.stud.nope'))).toBe(true);
  });

  it('runs migration hooks for older profile versions and refuses newer ones', () => {
    const old = { schema: 'truss-simulator-profile/1', id: 'x', name: 'Old', input: input() };
    const migrations = { 1: (r: Record<string, unknown>) => ({ ...r, name: `${String(r.name)} (migrated)` }) };
    expect(parseProfile(old, migrations, 2).profile.name).toBe('Old (migrated)');
    expect(() => parseProfile(old, {}, 2)).toThrow(/No migration/);
    expect(() => parseProfile({ ...old, schema: 'truss-simulator-profile/9' })).toThrow(/newer version/);
    expect(() => parseProfile({ schema: 'something' })).toThrow(/Not a saved design/);
  });

  it('keeps every input in a round trip, including snow calculator and unbalanced settings', () => {
    const loads = defaultLoadInputs().map((l) => (l.type === 'snow' ? { ...l, unbalanced: true, pg: 40, rafterRule: true } : l));
    const full = input({
      loads,
      heelFixity: 'semiRigid',
      heelStiffness: 1234,
      connection: 'bolted',
      bolt: { diameter: 0.75, perPiece: 4, plateThickness: 0.375 },
      checks: { liveLimit: 360, totalLimit: 240 },
    });
    const { store } = clockStore();
    const p = store.create(full, 'Full');
    expect(store.get(p.id)?.input).toEqual(normalizeInput(full).input);
    expect(store.get(p.id)?.input.loads).toEqual(loads);
    expect(store.get(p.id)?.input.bolt.perPiece).toBe(4);
  });
});

describe('export and import', () => {
  it('round-trips export all into a fresh store, as copies when ids clash', () => {
    const { store } = clockStore();
    store.create(input(), 'A');
    store.create(input({ params: { span: 600 } }), 'B');
    const text = store.exportAll();
    expect(JSON.parse(text).schema).toBe(COLLECTION_SCHEMA);
    const { store: other } = clockStore();
    const r = other.importText(text);
    expect(r.errors).toEqual([]);
    expect(r.added.map((d) => d.name).sort()).toEqual(['A', 'B']);
    expect(other.list().designs.map((d) => d.id).sort()).toEqual(['id1', 'id2']);
    // Import into the same store: nothing is overwritten.
    const again = store.importText(text);
    expect(again.added).toHaveLength(2);
    expect(again.added.every((d) => d.name.endsWith('(imported copy)'))).toBe(true);
    expect(store.list().designs).toHaveLength(4);
    expect(store.get('id1')?.name).toBe('A');
  });

  it('round-trips a single design file and keeps its timestamps', () => {
    const { store } = clockStore();
    const a = store.create(input(), 'A');
    const { store: other } = clockStore();
    const r = other.importText(store.exportOne(a.id));
    expect(r.added[0]?.createdAt).toBe(a.createdAt);
    expect(r.added[0]?.updatedAt).toBe(a.updatedAt);
    expect(r.added[0]?.input).toEqual(a.input);
  });

  it('imports the report JSON (truss-simulator-design/1)', () => {
    const inp = input({ params: { span: 600 }, connection: 'bolted' });
    const res = buildReport({ ...inp, appVersion: '9.9.9', appCommit: 'abc' });
    if (!res.ok) throw new Error(res.error);
    const report = JSON.parse(JSON.stringify(reportToObject(res.report, inp)));
    expect(report.schema).toBe('truss-simulator-design/1');
    const { store } = clockStore();
    const r = store.importText(JSON.stringify(report));
    expect(r.errors).toEqual([]);
    expect(r.added).toHaveLength(1);
    const p = r.added[0]!;
    expect(p.input.templateId).toBe('fink');
    expect(p.input.params.span).toBe(600);
    expect(p.input.connection).toBe('bolted');
    expect(p.input.loads).toEqual(inp.loads);
    expect(p.appVersion).toBe('9.9.9');
    expect(runPipeline(p.input).ok).toBe(true);
  });

  it('explains what is wrong with bad files', () => {
    const { store } = clockStore();
    expect(store.importText('{oops').errors[0]).toMatch(/not valid JSON/);
    expect(store.importText('[1,2]').errors[0]).toMatch(/Not a Truss Simulator file/);
    expect(store.importText(JSON.stringify({ schema: 'truss-simulator-profiles/7', designs: [] })).errors[0]).toMatch(/newer version/);
    const mixed = store.importText(
      JSON.stringify({
        schema: COLLECTION_SCHEMA,
        designs: [
          { schema: PROFILE_SCHEMA, id: 'g', name: 'Good', input: input() },
          { schema: PROFILE_SCHEMA, id: 'b', input: { templateId: 'zzz' } },
        ],
      }),
    );
    expect(mixed.added.map((d) => d.name)).toEqual(['Good']);
    expect(mixed.errors).toHaveLength(1);
    expect(mixed.errors[0]).toMatch(/Skipped design 2.*Unknown truss type/);
    expect(store.list().designs).toHaveLength(1);
  });

  it('reports dropped settings as notices on import', () => {
    const { store } = clockStore();
    const r = store.importText(JSON.stringify({ schema: PROFILE_SCHEMA, id: 'n', name: 'N', input: { ...input(), params: { span: 480, gone: 1 } } }));
    expect(r.notices.join()).toMatch(/gone/);
  });
});

describe('last session slot', () => {
  it('saves and restores the working design apart from the list', () => {
    const { store, storage } = clockStore();
    const a = store.create(input(), 'A');
    store.saveSession({ input: input({ params: { span: 700 } }), currentId: a.id, baseline: 'x' });
    expect(storage.getItem(SESSION_KEY)).toBeTruthy();
    expect(store.list().designs).toHaveLength(1);
    const s = store.loadSession()!;
    expect(s.input.params.span).toBe(700);
    expect(s.currentId).toBe(a.id);
    store.remove(a.id);
    expect(store.loadSession()!.currentId).toBeNull();
    storage.setItem(SESSION_KEY, 'garbage');
    expect(store.loadSession()).toBeNull();
    store.clearSession();
    expect(storage.getItem(SESSION_KEY)).toBeNull();
  });
});

describe('steel brace end detail in a saved design', () => {
  it('older designs without the field open as the direct weld; a saved knife plate round-trips; an unknown value is not a knife plate', () => {
    const old = JSON.parse(JSON.stringify(input()));
    delete old.walls.lateral.braceDetail;
    expect(normalizeInput(old).input.walls?.lateral?.braceDetail).toBe('direct');
    const knife = JSON.parse(JSON.stringify(input()));
    knife.walls.lateral.braceDetail = 'knife';
    expect(normalizeInput(JSON.parse(JSON.stringify(normalizeInput(knife).input))).input.walls?.lateral?.braceDetail).toBe('knife');
    const bad = JSON.parse(JSON.stringify(input()));
    bad.walls.lateral.braceDetail = 'zip';
    // An unknown value is not a knife plate: the design treats anything but 'knife' as the direct weld.
    expect(normalizeInput(bad).input.walls?.lateral?.braceDetail).not.toBe('knife');
  });
});
