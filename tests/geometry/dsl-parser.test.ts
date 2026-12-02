import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DiagnosticError, formatDiagnostic } from '@/model/diagnostics';
import { parseDsl, parseDslOrThrow, printDsl, stripLocations, suggest, type DslProgram, type NodeDef } from '@/geometry';
import { degToRad } from '@/units';

const only = (text: string): NodeDef => {
  const r = parseDsl(text);
  expect(r.diagnostics).toEqual([]);
  expect(r.program.nodes).toHaveLength(1);
  return r.program.nodes[0] as NodeDef;
};

describe('node definition forms', () => {
  it('support(left|right)', () => {
    expect(only('heelL = support(left)').expr).toEqual({ kind: 'support', side: 'left' });
    expect(only('heelR=support( right )').expr).toEqual({ kind: 'support', side: 'right' });
  });

  it('apex with and without parentheses', () => {
    expect(only('peak = apex').expr).toEqual({ kind: 'apex' });
    expect(only('peak = apex()').expr).toEqual({ kind: 'apex' });
  });

  it('onChord with a percentage', () => {
    expect(only('bcMid = onChord(bottom, 50%)').expr).toEqual({
      kind: 'onChord',
      chord: 'bottom',
      position: { kind: 'percent', value: 50 },
    });
    expect(only('tc1L = onChord(topLeft, 33.3%)').expr).toMatchObject({ position: { kind: 'percent', value: 33.3 } });
  });

  it('onChord with a distance', () => {
    expect(only('tc2L = onChord(topLeft, 6\'-0")').expr).toEqual({
      kind: 'onChord',
      chord: 'topLeft',
      position: { kind: 'length', value: 72 },
    });
    expect(only('a = onChord(bottom, 3.2m)').expr).toMatchObject({ position: { kind: 'length' } });
  });

  it('onChord from a node', () => {
    expect(only('w1 = onChord(bottom, from=heelL, 8\'-0")').expr).toEqual({
      kind: 'onChord',
      chord: 'bottom',
      from: 'heelL',
      position: { kind: 'length', value: 96 },
    });
    expect(only('w1 = onChord(bottom, from = heelR, -25%)').expr).toEqual({
      kind: 'onChord',
      chord: 'bottom',
      from: 'heelR',
      position: { kind: 'percent', value: -25 },
    });
  });

  it('intersect(ray, chord)', () => {
    const n = only('p = intersect(ray(bcMid, 60°), chord(topLeft))');
    expect(n.expr.kind).toBe('intersect');
    if (n.expr.kind !== 'intersect') return;
    expect(n.expr.a).toMatchObject({ kind: 'ray', from: 'bcMid' });
    expect((n.expr.a as { angle: number }).angle).toBeCloseTo(degToRad(60), 12);
    expect(n.expr.b).toEqual({ kind: 'chord', name: 'topLeft' });
  });

  it('ray angles: bare degrees, negative, pitch', () => {
    const angle = (t: string) => {
      const e = only(`p = intersect(ray(a, ${t}), chord(bottom))`).expr;
      return e.kind === 'intersect' && e.a.kind === 'ray' ? e.a.angle : NaN;
    };
    expect(angle('90')).toBeCloseTo(Math.PI / 2, 12);
    expect(angle('-90°')).toBeCloseTo(-Math.PI / 2, 12);
    expect(angle('6/12')).toBeCloseTo(Math.atan(0.5), 12);
  });

  it('intersect(line, line)', () => {
    expect(only('q = intersect(line(tc1L, bcMid), line(peak, heelL))').expr).toEqual({
      kind: 'intersect',
      a: { kind: 'line', a: 'tc1L', b: 'bcMid' },
      b: { kind: 'line', a: 'peak', b: 'heelL' },
    });
  });

  it('at(x, y) in either order, with units or bare inches', () => {
    expect(only('k = at(x=10\'-0", y=4\'-0")').expr).toEqual({ kind: 'at', x: 120, y: 48 });
    expect(only('k = at(y=48, x=120)').expr).toEqual({ kind: 'at', x: 120, y: 48 });
    expect(only('k = at(x=-1\'-6", y=0)').expr).toEqual({ kind: 'at', x: -18, y: 0 });
  });
});

describe('member definitions', () => {
  it('parses webs and chords with options', () => {
    const { program, diagnostics } = parseDsl(
      [
        'web  W1: tc1L - bcMid   section=2x4',
        'web  W2: bcMid - peak',
        'chord TC: heelL - tc1L - peak       # a chain',
        'chord BC: heelL-bcMid-heelR section=2x6 lumber=spf-no1 role=bottom',
      ].join('\n'),
    );
    expect(diagnostics).toEqual([]);
    expect(stripLocations(program).members).toEqual([
      { id: 'W1', kind: 'web', nodes: ['tc1L', 'bcMid'], section: '2x4' },
      { id: 'W2', kind: 'web', nodes: ['bcMid', 'peak'] },
      { id: 'TC', kind: 'chord', nodes: ['heelL', 'tc1L', 'peak'] },
      { id: 'BC', kind: 'chord', nodes: ['heelL', 'bcMid', 'heelR'], section: '2x6', lumber: 'spf-no1', role: 'bottom' },
    ]);
  });

  it('records locations and references', () => {
    const { program } = parseDsl('\n  web W1: a - b');
    const m = program.members[0];
    expect(m?.loc).toEqual({ line: 2, column: 3, endColumn: 16 });
    expect(m?.refs?.b).toEqual({ line: 2, column: 15, endColumn: 16 });
  });

  it('allows a node named like a keyword when followed by =', () => {
    const r = parseDsl('web = apex');
    expect(r.diagnostics).toEqual([]);
    expect(r.program.nodes[0]?.id).toBe('web');
  });
});

describe('comments, blank lines and line endings', () => {
  it('ignores them', () => {
    const r = parseDsl('# header\r\n\r\nheelL = support(left) # trailing\r\n   \r\npeak = apex\r\n');
    expect(r.diagnostics).toEqual([]);
    expect(r.program.nodes.map((n) => n.id)).toEqual(['heelL', 'peak']);
    expect(r.program.nodes[1]?.loc?.line).toBe(5);
  });
});

describe('parse errors', () => {
  const firstError = (text: string) => {
    const r = parseDsl(text);
    expect(r.diagnostics.length).toBeGreaterThan(0);
    return r.diagnostics[0] as NonNullable<(typeof r.diagnostics)[0]>;
  };

  it.each([
    ['heelL = support(middle)', 1, 17, /support\(\.\.\.\) takes left or right, not "middle"/],
    ['heelL = support(lef)', 1, 17, /did you mean "left"\?/],
    ['x = onchord(bottom, 50%)', 1, 5, /Unknown node definition "onchord".*did you mean "onChord"\?/],
    ['x = intersect(ray(a, 60), circle(b))', 1, 27, /Unknown shape "circle"/],
    ['x = onChord(bottom, 50)', 1, 21, /needs a unit/],
    ['x = onChord(bottom, 12\'-x")', 1, 25, /Invalid position/],
    ['x = onChord(bottom, 50%', 1, 24, /Expected "\)" to close onChord/],
    ['x = onChord(bottom, )', 1, 21, /Expected a position/],
    ['x = onChord(bottom, to=a, 50%)', 1, 21, /Unknown option "to"/],
    ['x = onChord(bottom 50%)', 1, 20, /Expected "," after the chord name/],
    ['x = at(x=10, z=5)', 1, 14, /takes x=... and y=.../],
    ['x = at(x=10, x=5)', 1, 14, /given twice/],
    ['x = at(x=10)', 1, 12, /Expected "," between x=... and y=.../],
    ['x = at(x=10, y=)', 1, 16, /Expected a length for y/],
    ['x = at(x=1q, y=2)', 1, 11, /Invalid length for x "1q"/],
    ['x = apex extra', 1, 10, /Unexpected "extra"/],
    ['x = ', 1, 5, /Expected a node definition/],
    ['x = intersect(ray(a, 60°) chord(b))', 1, 27, /Expected "," between the two shapes/],
    ['x = intersect(ray(a 60°), chord(b))', 1, 21, /Expected "," after the ray origin/],
    ['x = intersect(ray(a, abc), chord(b))', 1, 22, /Invalid angle/],
    ['x = intersect(line(a), chord(b))', 1, 21, /between the two nodes of line/],
    ['x = apex(', 1, 10, /Expected "\)" to close apex/],
    ['heelL support(left)', 1, 7, /Expected "=" after node name "heelL"/],
    ['= apex', 1, 1, /Expected a node name/],
    ['wbe W1: a - b', 1, 5, /did you mean "web"\?/],
    ['web W1 a - b', 1, 8, /Expected ":" after member name "W1"/],
    ['web W1: a', 1, 10, /at least two nodes/],
    ['web W1: a - ', 1, 13, /Expected a node name after "-"/],
    ['web W1: a - b - c', 1, 1, /exactly two nodes/],
    ['chord C: a - b section=2x5', 1, 24, /Unknown section "2x5"; use one of 2x3, 2x4/],
    ['chord C: a - b section=', 1, 24, /Expected a value after "section="/],
    ['chord C: a - b section=2x4 section=2x6', 1, 28, /given twice/],
    ['chord C: a - b role=middle', 1, 21, /role must be top or bottom/],
    ['web W: a - b role=top', 1, 14, /only applies to chords/],
    ['web W: a - b colour=red', 1, 14, /Unknown option "colour"/],
    ['web W: a - b secton=2x4', 1, 14, /did you mean "section"\?/],
    ['web W: a - b section', 1, 21, /Expected "=" after "section"/],
  ])('%j -> line %i, column %i', (text, line, column, message) => {
    const d = firstError(text);
    expect(d.line).toBe(line);
    expect(d.column).toBe(column);
    expect(d.message).toMatch(message);
    expect(d.severity).toBe('error');
    expect(d.endColumn).toBeGreaterThan(d.column as number);
  });

  it('reports errors on the right line and keeps parsing', () => {
    const r = parseDsl('a = apex\nb = nope(\nc = support(left)\nweb W: c - a\nd = at(x=1');
    expect(r.diagnostics.map((d) => d.line)).toEqual([2, 5]);
    expect(r.program.nodes.map((n) => n.id)).toEqual(['a', 'c']);
    expect(r.program.members.map((m) => m.id)).toEqual(['W']);
  });

  it('formats diagnostics with line and column', () => {
    const d = firstError('a = apex\nb = onChord(bottom, 50)'.split('\n')[1] as string);
    expect(formatDiagnostic(d)).toMatch(/^Line 1, column 21: Position "50" needs a unit/);
  });

  it('parseDslOrThrow throws a DiagnosticError naming line and column', () => {
    expect(() => parseDslOrThrow('a = apex\nb = bogus(1)')).toThrow(DiagnosticError);
    expect(() => parseDslOrThrow('a = apex\nb = bogus(1)')).toThrow(/Line 2, column 5: Unknown node definition "bogus"/);
    expect(parseDslOrThrow('a = apex').nodes).toHaveLength(1);
  });

  it('suggest finds near names only', () => {
    expect(suggest('onchord', ['onChord', 'at'])).toBe('onChord');
    expect(suggest('zzzzzz', ['onChord', 'at'])).toBeUndefined();
  });
});

describe('printDsl round trip', () => {
  const text = [
    'heelL  = support(left)',
    'peak   = apex',
    "bcMid  = onChord(bottom, 50%)",
    'w1     = onChord(bottom, from=heelL, 8\'-0")',
    'p      = intersect(ray(bcMid, 60°), chord(topLeft))',
    'q      = intersect(line(p, bcMid), line(peak, heelL))',
    'k      = at(x=10\'-0", y=4\'-0 1/2")',
    '',
    'web   W1:  p - bcMid section=2x4',
    'chord TC:  heelL - p - peak role=top lumber=spf-no1',
    '',
  ].join('\n');

  it('prints a parsed program and parses it back to the same program', () => {
    const a = parseDslOrThrow(text);
    const printed = printDsl(a);
    expect(printed).toContain('k     = at(x=10\'-0", y=4\'-0.5")');
    const b = parseDslOrThrow(printed);
    expect(stripLocations(b)).toEqual(stripLocations(a));
    expect(printDsl(b)).toBe(printed);
  });

  it('prints structured form definitions', () => {
    const program: DslProgram = {
      nodes: [
        { id: 'a', expr: { kind: 'support', side: 'right' } },
        { id: 'longName', expr: { kind: 'onChord', chord: 'bottom', position: { kind: 'percent', value: 100 / 3 } } },
      ],
      members: [{ id: 'W1', kind: 'web', nodes: ['a', 'longName'], section: '2x6' }],
    };
    expect(printDsl(program)).toBe(
      ['a        = support(right)', 'longName = onChord(bottom, 33.33333333%)', '', 'web   W1: a - longName section=2x6', ''].join('\n'),
    );
    expect(printDsl({ nodes: [], members: [] })).toBe('\n');
  });

  it('form -> text -> form is the identity for arbitrary programs', () => {
    const id = fc.constantFrom('a', 'b', 'tc1', 'bcMid', 'heelL', 'p_2');
    const len = fc.integer({ min: -100000, max: 100000 }).map((n) => n / 16);
    const pos = fc.oneof(
      fc.integer({ min: -1000, max: 10000 }).map((n) => ({ kind: 'percent' as const, value: n / 100 })),
      len.map((v) => ({ kind: 'length' as const, value: v })),
    );
    const prim = fc.oneof(
      fc.record({ kind: fc.constant('ray' as const), from: id, angle: fc.integer({ min: -3600, max: 3600 }).map((d) => degToRad(d / 10)) }),
      fc.record({ kind: fc.constant('line' as const), a: id, b: id }),
      fc.record({ kind: fc.constant('chord' as const), name: fc.constantFrom('bottom', 'topLeft', 'topRight') }),
    );
    const expr = fc.oneof(
      fc.record({ kind: fc.constant('support' as const), side: fc.constantFrom('left' as const, 'right' as const) }),
      fc.record({ kind: fc.constant('apex' as const) }),
      fc.record({ kind: fc.constant('onChord' as const), chord: fc.constantFrom('bottom', 'topLeft'), position: pos }),
      fc.record({ kind: fc.constant('onChord' as const), chord: fc.constantFrom('bottom', 'topLeft'), from: id, position: pos }),
      fc.record({ kind: fc.constant('intersect' as const), a: prim, b: prim }),
      fc.record({ kind: fc.constant('at' as const), x: len, y: len }),
    );
    const node = fc.record({ id, expr }) as fc.Arbitrary<NodeDef>;
    const member = fc.oneof(
      fc.record({ id: fc.constantFrom('W1', 'W2'), kind: fc.constant('web' as const), nodes: fc.tuple(id, id).map((t) => [...t]) }),
      fc.record(
        {
          id: fc.constantFrom('TC', 'BC'),
          kind: fc.constant('chord' as const),
          nodes: fc.array(id, { minLength: 2, maxLength: 5 }),
          section: fc.constantFrom('2x4' as const, '2x6' as const),
          lumber: fc.constantFrom('spf-no2', 'df-no1'),
          role: fc.constantFrom('top' as const, 'bottom' as const),
        },
        { requiredKeys: ['id', 'kind', 'nodes'] },
      ),
    );
    fc.assert(
      fc.property(fc.array(node, { maxLength: 6 }), fc.array(member, { maxLength: 4 }), (nodes, members) => {
        const program = { nodes, members } as DslProgram;
        const parsed = parseDsl(printDsl(program));
        expect(parsed.diagnostics).toEqual([]);
        const back = stripLocations(parsed.program);
        expect(back.members).toEqual(program.members);
        expect(back.nodes).toHaveLength(program.nodes.length);
        // reprinting the parsed text is stable
        expect(printDsl(parsed.program)).toBe(printDsl(program));
        back.nodes.forEach((n, i) => {
          const orig = program.nodes[i] as NodeDef;
          expect(n.id).toBe(orig.id);
          expect(n.expr.kind).toBe(orig.expr.kind);
        });
      }),
    );
  });
});
