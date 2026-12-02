/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  MigrationError,
  MigrationRegistry,
  ModelFormatError,
  deserializeModel,
  loadModel,
  modelMigrations,
  modelToJSON,
  serializeModel,
  type Migration,
} from '@/model';
import type { TrussModel } from '@/model/types';
import { builtInTemplates } from '@/templates';

const small = (): TrussModel => ({
  schemaVersion: 1,
  name: 'Small',
  spacing: 24,
  nodes: [
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 96, y: 0 },
    { id: 'c', x: 48, y: 24 },
  ],
  members: [
    { id: 'BC', role: 'bottomChord', start: 'a', end: 'b', section: '2x4', lumber: 'spf-no2', releaseStart: false, releaseEnd: false },
    { id: 'TC1', role: 'topChord', start: 'a', end: 'c', section: '2x4', lumber: 'spf-no2', releaseStart: false, releaseEnd: false },
    { id: 'TC2', role: 'topChord', start: 'c', end: 'b', section: '2x4', lumber: 'spf-no2', releaseStart: false, releaseEnd: false },
  ],
  supports: [
    { node: 'a', type: 'pin', bearingWidth: 3.5 },
    { node: 'b', type: 'roller', bearingWidth: 3.5 },
  ],
  joints: [
    { node: 'a', connection: 'plate', plate: 'mitek-mt20', isHeel: true },
    { node: 'b', connection: 'plate', plate: 'mitek-mt20', isHeel: true },
    { node: 'c', connection: 'bolted' },
  ],
});

describe('serializeModel / deserializeModel', () => {
  it('round-trips a model exactly', () => {
    const m = small();
    expect(deserializeModel(serializeModel(m))).toEqual(m);
  });

  it('round-trips every template at its defaults', () => {
    for (const t of builtInTemplates) {
      const m = t.build();
      expect(deserializeModel(serializeModel(m))).toEqual(m);
      expect(deserializeModel(serializeModel(m, { pretty: false }))).toEqual(m);
    }
  });

  it('writes schemaVersion first with a stable key order', () => {
    const text = serializeModel(small());
    expect(text.startsWith('{\n  "schemaVersion": 1,\n  "name": "Small",\n  "spacing": 24,')).toBe(true);
    expect(Object.keys(JSON.parse(text))).toEqual(['schemaVersion', 'name', 'spacing', 'nodes', 'members', 'supports', 'joints']);
    expect(Object.keys(JSON.parse(text).members[0])).toEqual([
      'id', 'role', 'start', 'end', 'section', 'lumber', 'releaseStart', 'releaseEnd',
    ]);
    expect(serializeModel(small(), { pretty: false })).not.toContain('\n');
  });

  it('drops unknown fields and keeps optional joint fields only when present', () => {
    const m = small() as TrussModel & { extra?: number };
    m.extra = 5;
    const json = modelToJSON(m);
    expect('extra' in json).toBe(false);
    expect(json.joints[2]).toEqual({ node: 'c', connection: 'bolted' });
    expect(json.joints[0]).toEqual({ node: 'a', connection: 'plate', plate: 'mitek-mt20', isHeel: true });
  });

  it('rejects text that is not JSON', () => {
    expect(() => deserializeModel('{nope')).toThrow(MigrationError);
    expect(() => deserializeModel('{nope')).toThrow(/not valid JSON/);
  });

  it('rejects structurally invalid models with every problem listed', () => {
    const bad = JSON.parse(serializeModel(small())) as TrussModel;
    bad.members[0]!.start = 'zzz';
    bad.spacing = -1;
    try {
      loadModel(bad);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ModelFormatError);
      expect((e as ModelFormatError).diagnostics.map((d) => d.code).sort()).toEqual(['bad-spacing', 'unknown-node']);
      expect((e as Error).message).toMatch(/^Saved truss is invalid: /);
    }
  });

  it('rejects documents without a version, or from the future', () => {
    expect(() => loadModel({ name: 'x' })).toThrow(/no valid schemaVersion/);
    expect(() => loadModel({ schemaVersion: 99 })).toThrow(/newer than this app supports/);
    expect(() => loadModel([])).toThrow(/must be a JSON object/);
    expect(() => loadModel(null)).toThrow(/must be a JSON object/);
  });
});

describe('migration framework', () => {
  /** A made-up version 0 format: "beams" with "from"/"to", no supports array, spacing in feet. */
  const v0 = {
    schemaVersion: 0,
    name: 'Old truss',
    spacingFeet: 2,
    nodes: [
      { id: 'a', x: 0, y: 0 },
      { id: 'b', x: 96, y: 0 },
      { id: 'c', x: 48, y: 24 },
    ],
    beams: [
      { id: 'BC', kind: 'bottom', from: 'a', to: 'b' },
      { id: 'TC1', kind: 'top', from: 'a', to: 'c' },
      { id: 'TC2', kind: 'top', from: 'c', to: 'b' },
    ],
  };

  const v0to1: Migration = {
    from: 0,
    to: 1,
    description: 'beams -> members, spacing in inches, default supports and joints',
    migrate(doc) {
      const { beams, spacingFeet, ...rest } = doc as Record<string, any>;
      return {
        ...rest,
        schemaVersion: 1,
        spacing: (spacingFeet as number) * 12,
        members: (beams as any[]).map((b) => ({
          id: b.id,
          role: b.kind === 'bottom' ? 'bottomChord' : 'topChord',
          start: b.from,
          end: b.to,
          section: '2x4',
          lumber: 'spf-no2',
          releaseStart: false,
          releaseEnd: false,
        })),
        supports: [
          { node: 'a', type: 'pin', bearingWidth: 3.5 },
          { node: 'b', type: 'roller', bearingWidth: 3.5 },
        ],
        joints: [],
      };
    },
  };

  it('migrates a fake v0 document to the current version and loads it', () => {
    const registry = new MigrationRegistry();
    registry.register(v0to1);
    const input = JSON.stringify(v0);
    const model = deserializeModel(input, registry);
    expect(model.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(model.spacing).toBe(24);
    expect(model.members.map((m) => [m.id, m.role, m.start, m.end])).toEqual([
      ['BC', 'bottomChord', 'a', 'b'],
      ['TC1', 'topChord', 'a', 'c'],
      ['TC2', 'topChord', 'c', 'b'],
    ]);
    expect(model.supports).toHaveLength(2);
    expect('beams' in model).toBe(false);
    // the input is not mutated
    expect(JSON.stringify(v0)).toBe(input);
  });

  it('reports the path taken and stamps the version if a migration forgets to', () => {
    const registry = new MigrationRegistry();
    registry.register({ from: 0, to: 1, description: 'noop', migrate: (d) => ({ ...d }) });
    const r = registry.migrate({ schemaVersion: 0 }, 1);
    expect(r.path).toEqual([0, 1]);
    expect(r.doc.schemaVersion).toBe(1);
  });

  it('chains several migrations in order', () => {
    const registry = new MigrationRegistry();
    registry.register({ from: 1, to: 2, description: 'b', migrate: (d) => ({ ...d, trail: [...((d.trail as string[]) ?? []), '1->2'] }) });
    registry.register({ from: 0, to: 1, description: 'a', migrate: (d) => ({ ...d, trail: ['0->1'] }) });
    const r = registry.migrate({ schemaVersion: 0 }, 2);
    expect(r.path).toEqual([0, 1, 2]);
    expect(r.doc.trail).toEqual(['0->1', '1->2']);
    expect(registry.list().map((m) => m.from)).toEqual([0, 1]);
    expect(registry.has(1)).toBe(true);
    expect(registry.has(5)).toBe(false);
  });

  it('does nothing for a current document', () => {
    const r = new MigrationRegistry().migrate({ schemaVersion: 1, x: 1 }, 1);
    expect(r).toEqual({ doc: { schemaVersion: 1, x: 1 }, path: [1] });
  });

  it('refuses gaps and bad registrations', () => {
    const registry = new MigrationRegistry();
    expect(() => registry.migrate({ schemaVersion: 0 }, 1)).toThrow(/No migration registered from schemaVersion 0 to 1/);
    expect(() => registry.register({ from: 0, to: 2, description: 'skip', migrate: (d) => d })).toThrow(/vN to vN\+1/);
    expect(() => registry.register({ from: 0.5, to: 1.5, description: 'frac', migrate: (d) => d })).toThrow(/vN to vN\+1/);
    registry.register(v0to1);
    expect(() => registry.register(v0to1)).toThrow(/already registered/);
    expect(() => registry.migrate({ schemaVersion: -1 }, 1)).toThrow(/no valid schemaVersion/);
    expect(() => registry.migrate({ schemaVersion: '0' }, 1)).toThrow(/no valid schemaVersion/);
  });

  it('the app registry has no migrations yet (only v1 exists) and opens v1 files', () => {
    expect(modelMigrations.list()).toEqual([]);
    expect(loadModel(small())).toEqual(small());
    expect(() => loadModel({ ...small(), schemaVersion: 0 })).toThrow(/No migration registered from schemaVersion 0/);
  });
});
