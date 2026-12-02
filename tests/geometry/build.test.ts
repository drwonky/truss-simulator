import { describe, expect, it } from 'vitest';
import { DiagnosticError } from '@/model/diagnostics';
import { validateModel } from '@/model';
import type { TrussModel } from '@/model/types';
import {
  buildTruss,
  buildTrussModel,
  definitionFromText,
  definitionToText,
  parseDslOrThrow,
  stripLocations,
  tryBuildTruss,
  type EnvelopeParams,
  type TrussDefinition,
} from '@/geometry';
import { riseToAngle } from '@/units';

const env: EnvelopeParams = { span: 192, leftPitch: riseToAngle(6) }; // peak (96, 51.5), heel y 3.5

const define = (dsl: string, extra: Partial<TrussDefinition> = {}, envelope: EnvelopeParams = env): TrussDefinition => {
  const p = parseDslOrThrow(dsl);
  return { name: 'Test', envelope, nodes: p.nodes, members: p.members, ...extra };
};

const KING = `
heelL = support(left)
heelR = support(right)
peak  = apex
bcMid = onChord(bottom, 50%)

chord TCL: heelL - peak
chord TCR: peak - heelR
chord BC:  heelL - heelR
web   KP:  bcMid - peak
`;

const byId = <T extends { id: string }>(xs: T[], id: string): T => xs.find((x) => x.id === id) as T;

describe('buildTrussModel: a king post truss', () => {
  const m = buildTrussModel(define(KING));

  it('produces nodes in definition order with clean coordinates', () => {
    expect(m.nodes).toEqual([
      { id: 'heelL', x: 0, y: 3.5 },
      { id: 'heelR', x: 192, y: 3.5 },
      { id: 'peak', x: 96, y: 51.5 },
      { id: 'bcMid', x: 96, y: 3.5 },
    ]);
  });

  it('splits the bottom chord at the node lying on it', () => {
    expect(m.members.map((x) => [x.id, x.start, x.end, x.role])).toEqual([
      ['TCL', 'heelL', 'peak', 'topChord'],
      ['TCR', 'peak', 'heelR', 'topChord'],
      ['BC.1', 'heelL', 'bcMid', 'bottomChord'],
      ['BC.2', 'bcMid', 'heelR', 'bottomChord'],
      ['KP', 'bcMid', 'peak', 'web'],
    ]);
  });

  it('releases web ends and keeps chords continuous', () => {
    expect(byId(m.members, 'KP')).toMatchObject({ releaseStart: true, releaseEnd: true });
    for (const id of ['TCL', 'TCR', 'BC.1', 'BC.2']) {
      expect(byId(m.members, id)).toMatchObject({ releaseStart: false, releaseEnd: false });
    }
  });

  it('applies default lumber, sections, spacing, supports and joints', () => {
    expect(m.schemaVersion).toBe(1);
    expect(m.name).toBe('Test');
    expect(m.spacing).toBe(24);
    expect(m.members.every((x) => x.lumber === 'spf-no2' && x.section === '2x4')).toBe(true);
    expect(m.supports).toEqual([
      { node: 'heelL', type: 'pin', bearingWidth: 3.5 },
      { node: 'heelR', type: 'roller', bearingWidth: 3.5 },
    ]);
    expect(m.joints).toEqual([
      { node: 'heelL', connection: 'plate', plate: 'mitek-mt20', isHeel: true },
      { node: 'heelR', connection: 'plate', plate: 'mitek-mt20', isHeel: true },
      { node: 'peak', connection: 'plate', plate: 'mitek-mt20' },
      { node: 'bcMid', connection: 'plate', plate: 'mitek-mt20' },
    ]);
    expect(validateModel(m)).toEqual([]);
  });

  it('returns the envelope and no warnings', () => {
    const r = buildTruss(define(KING));
    expect(r.warnings).toEqual([]);
    expect(r.envelope.points.peak).toEqual({ x: 96, y: 51.5 });
  });
});

describe('defaults and overrides', () => {
  it('applies definition defaults', () => {
    const m = buildTrussModel(
      define(KING, {
        defaults: {
          lumber: 'df-no1',
          section: '2x6',
          webSection: '2x3',
          spacing: 16,
          connection: 'bolted',
          bearingWidth: 5.5,
        },
      }),
    );
    expect(m.spacing).toBe(16);
    expect(byId(m.members, 'TCL')).toMatchObject({ lumber: 'df-no1', section: '2x6' });
    expect(byId(m.members, 'KP')).toMatchObject({ section: '2x3' });
    expect(m.joints.every((j) => j.connection === 'bolted' && j.plate === undefined)).toBe(true);
    expect(m.joints.find((j) => j.node === 'heelL')?.isHeel).toBe(true);
    expect(m.supports.every((s) => s.bearingWidth === 5.5)).toBe(true);
    expect(buildTrussModel(define(KING, { defaults: { chordSection: '2x8' } })).members.map((x) => x.section)).toEqual([
      '2x8', '2x8', '2x8', '2x8', '2x4',
    ]);
    expect(buildTrussModel(define(KING, { defaults: { plate: 'alpine-x' } })).joints[0]?.plate).toBe('alpine-x');
  });

  it('per-member section and lumber override, and apply to every piece of a split chord', () => {
    const m = buildTrussModel(
      define(KING.replace('chord BC:  heelL - heelR', 'chord BC:  heelL - heelR section=2x6 lumber=spf-no1').replace('web   KP:  bcMid - peak', 'web KP: bcMid - peak section=2x3')),
    );
    expect(m.members.filter((x) => x.id.startsWith('BC')).map((x) => [x.section, x.lumber])).toEqual([
      ['2x6', 'spf-no1'],
      ['2x6', 'spf-no1'],
    ]);
    expect(byId(m.members, 'KP').section).toBe('2x3');
  });
});

describe('chords', () => {
  it('splits at several nodes, sorted along the chord, whatever order they are defined in', () => {
    const m = buildTrussModel(
      define(`
heelL = support(left)
heelR = support(right)
peak = apex
c = onChord(bottom, 75%)
a = onChord(bottom, 25%)
b = onChord(bottom, 50%)
chord TCL: heelL - peak
chord TCR: peak - heelR
chord BC: heelL - heelR
web W1: a - peak
web W2: b - peak
web W3: c - peak
`),
    );
    expect(m.members.filter((x) => x.id.startsWith('BC')).map((x) => `${x.start}-${x.end}`)).toEqual([
      'heelL-a', 'a-b', 'b-c', 'c-heelR',
    ]);
    expect(m.members.filter((x) => x.id.startsWith('BC')).map((x) => x.id)).toEqual(['BC.1', 'BC.2', 'BC.3', 'BC.4']);
  });

  it('keeps an unsplit chord id as given', () => {
    const m = buildTrussModel(define(KING.replace('bcMid = onChord(bottom, 50%)', 'bcMid = at(x=96, y=20)')));
    expect(m.members.map((x) => x.id)).toEqual(['TCL', 'TCR', 'BC', 'KP']);
  });

  it('infers roles; role=... overrides and warns when it disagrees with the envelope', () => {
    const base = `heelL = support(left)\nheelR = support(right)\npeak = apex\nm = at(x=96, y=20)\nweb A: m - peak\nchord TCL: heelL - peak\nchord TCR: peak - heelR\n`;
    const r = tryBuildTruss(define(base + 'chord BC: heelL - heelR role=top'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(byId(r.model.members, 'BC').role).toBe('topChord');
    expect(r.warnings.map((w) => w.code)).toContain('chord-off-envelope');
    const ok = buildTruss(define(base + 'chord BC: heelL - heelR role=bottom'));
    expect(byId(ok.model.members, 'BC').role).toBe('bottomChord');
    expect(ok.warnings).toEqual([]);
  });

  it('reports a chord segment that follows neither envelope chord', () => {
    const r = tryBuildTruss(define('heelL = support(left)\npeak = apex\nm = at(x=48, y=10)\nchord X: heelL - m'));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const d = r.diagnostics.find((x) => x.code === 'chord-off-envelope');
    expect(d).toMatchObject({ severity: 'error', line: 4 });
    expect(d?.message).toMatch(/neither the top nor the bottom chord.*role=top or role=bottom/);
  });

  it('uses overhang tails as top chord', () => {
    const m = buildTrussModel(
      define('heelL = support(left)\nheelR = support(right)\npeak = apex\ntailL = onChord(tailLeft, 100%)\nchord TCL: tailL - heelL - peak\nchord TCR: peak - heelR\nchord BC: heelL - heelR\nweb W: peak - heelL', {}, { ...env, leftOverhang: 24 }),
    );
    expect(byId(m.members, 'TCL.1')).toMatchObject({ start: 'tailL', end: 'heelL', role: 'topChord' });
    expect(m.nodes.find((n) => n.id === 'tailL')).toEqual({ id: 'tailL', x: -24, y: -8.5 });
  });
});

describe('implicit envelope nodes', () => {
  it('creates envelope key points on demand when members use them', () => {
    const m = buildTrussModel(
      define('chord TC: tailL - heelL - peak - heelR\nchord BC: heelL - heelR\nweb W: heelL - peak', {}, { ...env, leftOverhang: 12 }),
    );
    expect(m.nodes.map((n) => n.id)).toEqual(['tailL', 'heelL', 'peak', 'heelR']);
    expect(m.supports.map((s) => s.node)).toEqual(['heelL', 'heelR']);
  });

  it('adds the heel nodes for the default supports when nothing else uses them', () => {
    const m = buildTrussModel(define('a = at(x=96, y=20)\nb = apex\nweb W: a - b'));
    expect(m.nodes.map((n) => n.id)).toEqual(['a', 'b', 'heelL', 'heelR']);
    expect(tryBuildTruss(define('a = at(x=96, y=20)\nb = apex\nweb W: a - b')).ok).toBe(true);
  });

  it('picks an unused id when a heel node name is taken by something else', () => {
    const m = buildTrussModel(define('heelL = at(x=50, y=10)\nb = apex\nweb W: heelL - b'));
    expect(m.nodes.map((n) => n.id)).toEqual(['heelL', 'b', 'heelL_1', 'heelR']);
    expect(m.supports[0]?.node).toBe('heelL_1');
  });

  it('reuses a defined node at the heel for the default supports', () => {
    const m = buildTrussModel(define('left = support(left)\nb = apex\nweb W: left - b'));
    expect(m.supports[0]?.node).toBe('left');
  });
});

describe('supports', () => {
  it('accepts explicit supports at named nodes', () => {
    const m = buildTrussModel(
      define(KING, {
        supports: [
          { node: 'heelL', type: 'roller', bearingWidth: 5 },
          { node: 'heelR', type: 'pin' },
        ],
      }),
    );
    expect(m.supports).toEqual([
      { node: 'heelL', type: 'roller', bearingWidth: 5 },
      { node: 'heelR', type: 'pin', bearingWidth: 3.5 },
    ]);
  });

  it('inserts a node for an interior bearing placed by fraction or distance, splitting the bottom chord', () => {
    const m = buildTrussModel(
      define(KING, {
        supports: [
          { node: 'heelL', type: 'pin' },
          { at: { fraction: 0.4 }, type: 'roller' },
          { at: { distance: 150 }, type: 'roller', bearingWidth: 4 },
          { node: 'heelR', type: 'roller' },
        ],
      }),
    );
    expect(m.nodes.find((n) => n.id === 'bearing1')).toEqual({ id: 'bearing1', x: 76.8, y: 3.5 });
    expect(m.nodes.find((n) => n.id === 'bearing2')).toEqual({ id: 'bearing2', x: 150, y: 3.5 });
    expect(m.supports.map((s) => [s.node, s.type, s.bearingWidth])).toEqual([
      ['heelL', 'pin', 3.5],
      ['bearing1', 'roller', 3.5],
      ['bearing2', 'roller', 4],
      ['heelR', 'roller', 3.5],
    ]);
    expect(m.members.filter((x) => x.id.startsWith('BC')).map((x) => `${x.start}-${x.end}`)).toEqual([
      'heelL-bearing1', 'bearing1-bcMid', 'bcMid-bearing2', 'bearing2-heelR',
    ]);
    expect(validateModel(m)).toEqual([]);
  });

  it('reuses an existing node when the bearing falls on one, and avoids id clashes', () => {
    const m = buildTrussModel(
      define(KING + 'bearing1 = at(x=10, y=20)\nweb X: bearing1 - peak\n', {
        supports: [
          { node: 'heelL', type: 'pin' },
          { at: { fraction: 0.5 }, type: 'roller' },
          { at: { fraction: 0.25 }, type: 'roller' },
        ],
      }),
    );
    expect(m.supports.map((s) => s.node)).toEqual(['heelL', 'bcMid', 'bearing3']);
    expect(m.nodes.some((n) => n.id === 'bearing3')).toBe(true);
    expect(m.nodes.some((n) => n.id === 'bearing2')).toBe(false);
  });

  it('reports an unknown support node', () => {
    const r = tryBuildTruss(define(KING, { supports: [{ node: 'heelLL', type: 'pin' }] }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.diagnostics[0]?.message).toMatch(/Support refers to unknown node "heelLL" \(did you mean "heelL"\?\)/);
  });
});

describe('heel joints', () => {
  it('marks only joints where top and bottom chord meet at a heel', () => {
    const m = buildTrussModel(
      define(
        'heelL = support(left)\nheelR = support(right)\npeak = apex\nchord TC: heelL - peak\nchord BC: heelL - heelR\nweb EP: heelR - peak',
        {},
        { span: 192, leftPitch: riseToAngle(4), mono: 'highRight' },
      ),
    );
    expect(m.joints.filter((j) => j.isHeel).map((j) => j.node)).toEqual(['heelL']);
  });
});

describe('warnings', () => {
  it('warns about nodes outside the envelope, with the line of the definition', () => {
    const r = buildTruss(define(KING + 'far = at(x=300, y=500)\nweb X: far - peak\n'));
    const w = r.warnings.find((x) => x.code === 'node-off-envelope');
    expect(w).toMatchObject({ severity: 'warning', ids: ['far'] });
    expect(w?.line).toBe(11);
    expect(w?.message).toMatch(/Node "far" at \(25'-0", 41'-8"\) lies outside the truss envelope/);
  });

  it('warns about unconnected nodes and duplicate members', () => {
    const r = buildTruss(define(KING + 'lonely = at(x=50, y=10)\nweb KP2: peak - bcMid\n'));
    expect(r.warnings.map((w) => w.code).sort()).toEqual(['duplicate-member-span', 'unconnected-node']);
    expect(r.warnings.find((w) => w.code === 'unconnected-node')?.line).toBe(11);
  });

  it('carries envelope warnings', () => {
    const r = buildTruss(
      define('heelL = support(left)\nheelR = support(right)\npeak = apex\nchord TC: heelL - peak\nchord BC: heelL - heelR\nweb EP: heelR - peak', {}, {
        span: 192,
        leftPitch: riseToAngle(4),
        mono: 'highRight',
        rightOverhang: 12,
      }),
    );
    expect(r.warnings.map((w) => w.code)).toEqual(['envelope-warning']);
  });
});

describe('errors', () => {
  const fails = (def: TrussDefinition) => {
    const r = tryBuildTruss(def);
    expect(r.ok).toBe(false);
    return r.ok ? [] : r.diagnostics.filter((d) => d.severity === 'error');
  };

  it('unknown node in a member: line, column and suggestion', () => {
    const d = fails(define(KING.replace('web   KP:  bcMid - peak', 'web   KP:  bcMidd - peak')));
    expect(d[0]).toMatchObject({ code: 'unknown-node', line: 10, column: 12 });
    expect(d[0]?.message).toBe('Member "KP" refers to unknown node "bcMidd" (did you mean "bcMid"?)');
  });

  it('duplicate node and member ids', () => {
    expect(fails(define(KING + 'peak = at(x=1, y=1)\n')).map((d) => d.code)).toEqual(['duplicate-node']);
    const d = fails(define(KING + 'web KP: heelL - peak\n'));
    expect(d[0]).toMatchObject({ code: 'duplicate-member', line: 11 });
  });

  it('webs must have exactly two nodes, members at least two (form-view input)', () => {
    const base = define(KING);
    const d1 = fails({ ...base, members: [...base.members, { id: 'W', kind: 'web', nodes: ['peak', 'heelL', 'heelR'] }] });
    expect(d1.map((d) => d.code)).toContain('bad-web');
    const d2 = fails({ ...base, members: [...base.members, { id: 'C', kind: 'chord', nodes: ['peak'] }] });
    expect(d2.map((d) => d.code)).toContain('short-member');
  });

  it('zero-length member and coincident nodes', () => {
    expect(fails(define(KING + 'web Z: peak - peak\n')).map((d) => d.code)).toContain('zero-length-member');
    const d = fails(define(KING + 'dup = apex\nweb Z: dup - heelL\n'));
    expect(d.map((x) => x.code)).toContain('coincident-nodes');
    expect(d.find((x) => x.code === 'coincident-nodes')?.line).toBeDefined();
  });

  it('envelope problems', () => {
    const d = fails(define(KING, {}, { span: -1, leftPitch: 0.4 }));
    expect(d).toEqual([{ severity: 'error', code: 'bad-envelope', message: 'span must be a positive number of inches' }]);
  });

  it('node resolution errors are passed through', () => {
    const d = fails(define('a = onChord(nope, 50%)'));
    expect(d[0]).toMatchObject({ code: 'unknown-chord', line: 1 });
  });

  it('buildTruss throws a DiagnosticError that names the truss and the first problem', () => {
    const def = define(KING.replace('bcMid - peak', 'zz - peak'));
    expect(() => buildTruss(def)).toThrow(DiagnosticError);
    expect(() => buildTruss(def)).toThrow(/Cannot build truss "Test": Line 10, column 12: Member "KP" refers to unknown node "zz"/);
    try {
      buildTruss(def);
    } catch (e) {
      expect((e as DiagnosticError).diagnostics.length).toBeGreaterThan(0);
    }
  });

  it('rethrows unexpected exceptions instead of hiding them', () => {
    const bad = { ...define(KING), envelope: null as unknown as EnvelopeParams };
    expect(() => tryBuildTruss(bad)).toThrow(TypeError);
  });
});

describe('model validity of built trusses', () => {
  it('a built model passes validateModel and survives JSON', () => {
    const m: TrussModel = buildTrussModel(define(KING));
    expect(JSON.parse(JSON.stringify(m))).toEqual(m);
    expect(validateModel(m)).toEqual([]);
  });
});

describe('form <-> text', () => {
  it('a definition round-trips through its text view and builds the same model', () => {
    const def = define(KING, { supports: [{ node: 'heelL', type: 'pin' }, { node: 'heelR', type: 'roller' }] });
    const text = definitionToText(def);
    expect(text).toContain('bcMid = onChord(bottom, 50%)');
    expect(text).toContain('chord BC:  heelL - heelR');
    const back = definitionFromText(def, text);
    expect(stripLocations({ nodes: back.nodes, members: back.members })).toEqual(stripLocations({ nodes: def.nodes, members: def.members }));
    expect(back.envelope).toBe(def.envelope);
    expect(buildTrussModel(back)).toEqual(buildTrussModel(def));
  });

  it('editing the text changes the truss; syntax errors carry a line and column', () => {
    const def = define(KING);
    const edited = definitionFromText(def, definitionToText(def).replace('50%', '25%'));
    expect(buildTrussModel(edited).nodes.find((n) => n.id === 'bcMid')?.x).toBe(48);
    expect(() => definitionFromText(def, 'a = onChord(bottom, 50)')).toThrow(/Line 1, column 21: Position "50" needs a unit/);
  });
});
