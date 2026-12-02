/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import {
  DiagnosticError,
  assertValidModel,
  errorsOf,
  formatDiagnostic,
  hasErrors,
  isValidModel,
  validateModel,
  warningsOf,
  type Diagnostic,
} from '@/model';
import type { TrussModel } from '@/model/types';

const good = (): TrussModel => ({
  schemaVersion: 1,
  name: 'T',
  spacing: 24,
  nodes: [
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 100, y: 0 },
    { id: 'c', x: 50, y: 40 },
  ],
  members: [
    { id: 'm1', role: 'bottomChord', start: 'a', end: 'b', section: '2x4', lumber: 'spf-no2', releaseStart: false, releaseEnd: false },
    { id: 'm2', role: 'topChord', start: 'a', end: 'c', section: '2x4', lumber: 'spf-no2', releaseStart: false, releaseEnd: false },
    { id: 'm3', role: 'topChord', start: 'c', end: 'b', section: '2x4', lumber: 'spf-no2', releaseStart: false, releaseEnd: false },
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

/** Mutate a deep copy. */
const mod = (fn: (m: Record<string, any>) => void): unknown => {
  const m = JSON.parse(JSON.stringify(good())) as Record<string, any>;
  fn(m);
  return m;
};
const codes = (model: unknown): string[] => validateModel(model).map((d) => d.code);

describe('validateModel', () => {
  it('accepts a good model', () => {
    expect(validateModel(good())).toEqual([]);
    expect(isValidModel(good())).toBe(true);
    expect(assertValidModel(good())).toEqual(good());
  });

  it.each([
    ['non-object', 42, 'not-an-object'],
    ['null', null, 'not-an-object'],
    ['array', [], 'not-an-object'],
  ])('rejects %s', (_n, value, code) => {
    expect(codes(value)).toEqual([code]);
  });

  it.each([
    ['wrong schemaVersion', (m: any) => (m.schemaVersion = 2), 'bad-schema-version'],
    ['missing schemaVersion', (m: any) => delete m.schemaVersion, 'bad-schema-version'],
    ['bad name', (m: any) => (m.name = 5), 'bad-name'],
    ['zero spacing', (m: any) => (m.spacing = 0), 'bad-spacing'],
    ['string spacing', (m: any) => (m.spacing = '24'), 'bad-spacing'],
    ['bad node', (m: any) => (m.nodes[0] = { x: 1, y: 2 }), 'bad-node'],
    ['non-object node', (m: any) => (m.nodes[0] = 5), 'bad-node'],
    ['bad coordinates', (m: any) => (m.nodes[0].x = NaN), 'bad-node-coordinates'],
    ['duplicate node', (m: any) => (m.nodes[1].id = 'a'), 'duplicate-node'],
    ['coincident nodes', (m: any) => ((m.nodes[1].x = 0), (m.nodes[1].y = 0)), 'coincident-nodes'],
    ['bad member', (m: any) => (m.members[0] = { role: 'web' }), 'bad-member'],
    ['duplicate member', (m: any) => (m.members[1].id = 'm1'), 'duplicate-member'],
    ['bad role', (m: any) => (m.members[0].role = 'purlin'), 'bad-role'],
    ['bad section', (m: any) => (m.members[0].section = '4x4'), 'bad-section'],
    ['bad lumber', (m: any) => (m.members[0].lumber = ''), 'bad-lumber'],
    ['bad release', (m: any) => (m.members[0].releaseStart = 'yes'), 'bad-release'],
    ['unknown start node', (m: any) => (m.members[0].start = 'zzz'), 'unknown-node'],
    ['unknown end node', (m: any) => (m.members[0].end = 'zzz'), 'unknown-node'],
    ['member to itself', (m: any) => (m.members[0].end = 'a'), 'zero-length-member'],
    ['bad support', (m: any) => (m.supports[0] = {}), 'bad-support'],
    ['support at unknown node', (m: any) => (m.supports[0].node = 'zzz'), 'unknown-node'],
    ['duplicate support', (m: any) => (m.supports[1].node = 'a'), 'duplicate-support'],
    ['bad support type', (m: any) => (m.supports[0].type = 'fixed'), 'bad-support-type'],
    ['bad bearing width', (m: any) => (m.supports[0].bearingWidth = -1), 'bad-bearing-width'],
    ['bad joint', (m: any) => (m.joints[0] = {}), 'bad-joint'],
    ['joint at unknown node', (m: any) => (m.joints[0].node = 'zzz'), 'unknown-node'],
    ['duplicate joint', (m: any) => (m.joints[1].node = 'a'), 'duplicate-joint'],
    ['bad connection', (m: any) => (m.joints[0].connection = 'glued'), 'bad-connection'],
    ['bad heel flag', (m: any) => (m.joints[0].isHeel = 'x'), 'bad-heel-flag'],
    ['members not an array', (m: any) => (m.members = {}), 'bad-collection'],
    ['joints missing', (m: any) => delete m.joints, 'bad-collection'],
  ])('error: %s', (_name, fn, code) => {
    const diagnostics = validateModel(mod(fn));
    expect(diagnostics.map((d) => d.code)).toContain(code);
    expect(hasErrors(diagnostics)).toBe(true);
    expect(isValidModel(mod(fn))).toBe(false);
    expect(() => assertValidModel(mod(fn))).toThrow(DiagnosticError);
  });

  it.each([
    ['unconnected node', (m: any) => m.nodes.push({ id: 'z', x: 9, y: 9 }), 'unconnected-node'],
    ['duplicate span', (m: any) => m.members.push({ ...m.members[0], id: 'm9', start: 'b', end: 'a' }), 'duplicate-member-span'],
    ['no supports', (m: any) => (m.supports = []), 'no-supports'],
    ['one support', (m: any) => m.supports.pop(), 'few-supports'],
    ['no pin', (m: any) => (m.supports[0].type = 'roller'), 'no-pin-support'],
    ['plate without product', (m: any) => delete m.joints[0].plate, 'missing-plate'],
  ])('warning only: %s', (_name, fn, code) => {
    const diagnostics = validateModel(mod(fn));
    expect(diagnostics.map((d) => d.code)).toContain(code);
    expect(hasErrors(diagnostics)).toBe(false);
    expect(isValidModel(mod(fn))).toBe(true);
    expect(warningsOf(diagnostics).length).toBeGreaterThan(0);
    expect(errorsOf(diagnostics)).toEqual([]);
  });

  it('reports ids of the offenders', () => {
    const d = validateModel(mod((m) => (m.nodes[1].id = 'a'))).find((x) => x.code === 'duplicate-node');
    expect(d?.ids).toEqual(['a']);
    const unknown = validateModel(mod((m) => (m.members[0].end = 'zzz'))).find((x) => x.code === 'unknown-node');
    expect(unknown?.message).toBe('Member "m1" ends at unknown node "zzz"');
    expect(unknown?.ids).toEqual(['m1']);
  });

  it('finds zero-length members between distinct nodes only when the nodes coincide', () => {
    const m = mod((x) => ((x.nodes[2].x = 0), (x.nodes[2].y = 0)));
    expect(codes(m)).toEqual(expect.arrayContaining(['coincident-nodes', 'zero-length-member']));
  });
});

describe('diagnostic helpers', () => {
  const d: Diagnostic = { severity: 'error', code: 'x', message: 'boom', line: 3, column: 7 };
  it('formats with and without a location', () => {
    expect(formatDiagnostic(d)).toBe('Line 3, column 7: boom');
    expect(formatDiagnostic({ ...d, column: undefined })).toBe('Line 3: boom');
    expect(formatDiagnostic({ severity: 'warning', code: 'y', message: 'hm' })).toBe('hm');
  });

  it('DiagnosticError summarises the first error and the count', () => {
    const e = new DiagnosticError([d, { ...d, message: 'second' }], 'Bad truss');
    expect(e.message).toBe('Bad truss: Line 3, column 7: boom (and 1 more)');
    expect(e.diagnostics).toHaveLength(2);
    expect(e.name).toBe('DiagnosticError');
    expect(new DiagnosticError([{ severity: 'warning', code: 'w', message: 'only a warning' }]).message).toBe(
      'Invalid truss: only a warning',
    );
    expect(new DiagnosticError([]).message).toBe('Invalid truss');
  });
});
