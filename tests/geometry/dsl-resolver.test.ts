import { describe, expect, it } from 'vitest';
import { DiagnosticError } from '@/model/diagnostics';
import {
  buildEnvelope,
  parseDslOrThrow,
  resolveNodes,
  resolveNodesOrThrow,
  type Envelope,
} from '@/geometry';
import { riseToAngle } from '@/units';

/** 28'-0" span, 6/12, 3.5" heel: heels (0,3.5) (336,3.5), peak (168, 87.5). */
const env: Envelope = buildEnvelope({ span: 336, leftPitch: riseToAngle(6) });
const withTails: Envelope = buildEnvelope({ span: 336, leftPitch: riseToAngle(6), leftOverhang: 24 });

const solve = (text: string, e: Envelope = env) => {
  const program = parseDslOrThrow(text);
  return resolveNodes(program.nodes, e);
};
const pt = (text: string, id: string, e: Envelope = env) => {
  const r = solve(text, e);
  expect(r.diagnostics).toEqual([]);
  return r.points[id] as { x: number; y: number };
};
const expectPt = (p: { x: number; y: number }, x: number, y: number) => {
  expect(p.x).toBeCloseTo(x, 6);
  expect(p.y).toBeCloseTo(y, 6);
};

describe('node definition forms', () => {
  it('support(left/right) and apex', () => {
    expectPt(pt('a = support(left)', 'a'), 0, 3.5);
    expectPt(pt('a = support(right)', 'a'), 336, 3.5);
    expectPt(pt('a = apex', 'a'), 168, 87.5);
  });

  it('at(x, y)', () => {
    expectPt(pt('k = at(x=10\'-0", y=4\'-0")', 'k'), 120, 48);
  });

  it('onChord percentage', () => {
    expectPt(pt('a = onChord(bottom, 50%)', 'a'), 168, 3.5);
    expectPt(pt('a = onChord(topLeft, 50%)', 'a'), 84, 45.5);
    expectPt(pt('a = onChord(topRight, 25%)', 'a'), 336 - 42, 3.5 + 21);
    expectPt(pt('a = onChord(bottom, 0%)', 'a'), 0, 3.5);
    expectPt(pt('a = onChord(bottom, 100%)', 'a'), 336, 3.5);
  });

  it('onChord absolute distance from the chord start', () => {
    // 72" along a rafter with unit vector (2, 1)/sqrt5
    expectPt(pt('a = onChord(topLeft, 6\'-0")', 'a'), 72 * (2 / Math.sqrt(5)), 3.5 + 72 / Math.sqrt(5));
    expectPt(pt('a = onChord(bottom, 8\'-0")', 'a'), 96, 3.5);
  });

  it('onChord from a node, forward, backward and as a percentage', () => {
    expectPt(pt('h = support(left)\na = onChord(bottom, from=h, 8\'-0")', 'a'), 96, 3.5);
    expectPt(pt('h = support(right)\na = onChord(bottom, from=h, -8\'-0")', 'a'), 240, 3.5);
    expectPt(pt('h = support(left)\na = onChord(bottom, from=h, 25%)', 'a'), 84, 3.5);
    expectPt(pt('a = onChord(bottom, from=m, 4\'-0")\nm = onChord(bottom, 50%)', 'a'), 216, 3.5);
  });

  it('onChord follows a polyline across its vertices', () => {
    const scissor = buildEnvelope({ span: 336, leftPitch: riseToAngle(6), bottomPitch: riseToAngle(3) });
    // bottom: (0,3.5) -> (168,45.5) -> (336,3.5); 75% = 3/4 of the total length -> 1/2 way down the right half.
    expectPt(pt('a = onChord(bottom, 75%)', 'a', scissor), 252, 24.5);
  });

  it('onChord on an overhang tail', () => {
    expectPt(pt('t = onChord(tailLeft, 100%)', 't', withTails), -24, 3.5 - 12);
  });

  it('intersect(ray, chord)', () => {
    // vertical ray from the bottom at x = 84 hits the top chord at (84, 45.5)
    expectPt(pt('b = at(x=7\'-0", y=3.5)\np = intersect(ray(b, 90°), chord(topLeft))', 'p'), 84, 45.5);
    // 135 degrees from (84, 3.5): 84 - x = 0.5 x -> x = 56
    expectPt(pt('b = at(x=84, y=3.5)\np = intersect(ray(b, 135°), chord(topLeft))', 'p'), 56, 31.5);
    // a ray at a pitch ratio: 6/12 up-right from heelL ... parallel to the top chord, never hits topRight? (it does: 6/12 up-right meets nothing)
    expectPt(pt('b = at(x=252, y=3.5)\np = intersect(ray(b, 90), chord(topRight))', 'p'), 252, 3.5 + 42);
  });

  it('intersect(chord, ray) works in either order', () => {
    expectPt(pt('b = at(x=84, y=3.5)\np = intersect(chord(topLeft), ray(b, 90°))', 'p'), 84, 45.5);
  });

  it('intersect(ray, chord) takes the first hit along the ray', () => {
    // a vertical ray through the peak region hits topLeft's end at the peak
    expectPt(pt('b = at(x=168, y=3.5)\np = intersect(ray(b, 90°), chord(topLeft))', 'p'), 168, 87.5);
  });

  it('intersect(line, line)', () => {
    const text = [
      'a = support(left)',
      'b = apex',
      'c = at(x=0, y=87.5)',
      'd = support(right)',
      'q = intersect(line(a, b), line(c, d))',
    ].join('\n');
    expectPt(pt(text, 'q'), 112, 59.5);
  });

  it('intersect(line, chord) and intersect(ray, line), intersect(ray, ray), intersect(chord, chord)', () => {
    expectPt(pt('a = at(x=84, y=0)\nb = at(x=84, y=100)\nq = intersect(line(a, b), chord(topLeft))', 'q'), 84, 45.5);
    expectPt(pt('a = at(x=84, y=0)\nb = at(x=84, y=100)\nq = intersect(chord(topLeft), line(a, b))', 'q'), 84, 45.5);
    expectPt(pt('o = at(x=0, y=0)\na = at(x=50, y=10)\nb = at(x=50, y=90)\nq = intersect(ray(o, 0°), line(a, b))', 'q'), 50, 0);
    expectPt(pt('o = at(x=0, y=0)\np = at(x=100, y=100)\nq = intersect(ray(o, 90°), ray(p, 180°))', 'q'), 0, 100);
    expectPt(pt('q = intersect(chord(topLeft), chord(topRight))', 'q'), 168, 87.5);
  });

  it('line(a, b) is infinite and a ray starts at its origin', () => {
    // the line through two interior points still reaches the chord beyond them
    expectPt(pt('a = at(x=84, y=10)\nb = at(x=84, y=20)\nq = intersect(line(a, b), chord(topLeft))', 'q'), 84, 45.5);
    const r = solve('a = at(x=84, y=50)\nq = intersect(ray(a, 90°), chord(topLeft))');
    expect(r.diagnostics[0]?.code).toBe('no-intersection');
  });
});

describe('dependency order', () => {
  it('evaluates definitions in dependency order regardless of text order', () => {
    const r = solve(['c = onChord(bottom, from=b, 1\'-0")', 'b = onChord(bottom, from=a, 1\'-0")', 'a = support(left)'].join('\n'));
    expect(r.diagnostics).toEqual([]);
    expect(r.order).toEqual(['a', 'b', 'c']);
    expectPt(r.points.c as { x: number; y: number }, 24, 3.5);
  });

  it('lets a user definition shadow an envelope key point, and uses key points without a definition', () => {
    expectPt(pt('a = onChord(bottom, from=heelL, 10")', 'a'), 10, 3.5);
    expectPt(pt('heelL = at(x=0, y=3.5)\na = onChord(bottom, from=heelL, 10")', 'a'), 10, 3.5);
    expectPt(pt('t = onChord(tailLeft, from=tailL, -100%)', 't', withTails), 0, 3.5);
    expectPt(pt('x = onChord(bottom, from=bottomApex, 0")', 'x', buildEnvelope({ span: 336, leftPitch: riseToAngle(6), bottomPitch: 0.1 })), 168, 3.5 + 168 * Math.tan(0.1));
  });
});

describe('errors', () => {
  const errors = (text: string, e: Envelope = env) => solve(text, e).diagnostics;

  it('detects a direct cycle with the path and the line of the definition', () => {
    const d = errors('a = onChord(bottom, from=b, 1\'-0")\nb = onChord(bottom, from=a, 1\'-0")');
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ severity: 'error', code: 'circular-definition', line: 1 });
    expect(d[0]?.message).toBe('Circular node definitions: a -> b -> a');
  });

  it('detects a self reference', () => {
    const d = errors('a = onChord(bottom, from=a, 1\'-0")');
    expect(d[0]?.message).toBe('Circular node definitions: a -> a');
  });

  it('detects a longer cycle that does not start at the first node, and still resolves the rest', () => {
    const r = solve(
      ['ok = apex', 'x = onChord(bottom, from=y, 1\')', 'y = onChord(bottom, from=z, 1\')', 'z = onChord(bottom, from=x, 1\')', 'after = onChord(bottom, from=x, 1\')'].join('\n'),
    );
    expect(r.diagnostics.map((d) => d.code)).toEqual(['circular-definition']);
    expect(r.diagnostics[0]?.message).toBe('Circular node definitions: x -> y -> z -> x');
    expect(r.points.ok).toBeDefined();
    expect(r.points.after).toBeUndefined();
  });

  it('reports unknown nodes with a suggestion and the column of the reference', () => {
    const d = errors('bcMid = onChord(bottom, 50%)\nw = onChord(bottom, from=bcMidd, 1\')');
    expect(d[0]).toMatchObject({ code: 'unknown-node', line: 2, column: 26 });
    expect(d[0]?.message).toBe('Node "w" refers to unknown node "bcMidd" (did you mean "bcMid"?)');
  });

  it('reports unknown chords', () => {
    const d = errors('a = onChord(topLft, 50%)');
    expect(d[0]?.code).toBe('unknown-chord');
    expect(d[0]?.message).toMatch(/Unknown chord "topLft" \(did you mean "topLeft"\?\); this envelope has: bottom, topLeft, topRight/);
    expect(d[0]).toMatchObject({ line: 1, column: 13 });
    expect(errors('a = onChord(tailLeft, 50%)')[0]?.code).toBe('unknown-chord');
  });

  it('reports duplicates', () => {
    const d = errors('a = apex\na = support(left)');
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ code: 'duplicate-node', line: 2 });
  });

  it('reports positions outside the chord', () => {
    const d = errors('a = onChord(bottom, 30\'-0")');
    expect(d[0]?.code).toBe('position-out-of-range');
    expect(d[0]?.message).toMatch(/Position 30'-0" along chord "bottom" is outside the chord \(length 28'-0"\)/);
    expect(errors('a = onChord(bottom, 150%)')[0]?.code).toBe('position-out-of-range');
    expect(errors('a = onChord(bottom, -1\'-0")')[0]?.code).toBe('position-out-of-range');
    expect(errors('h = support(left)\na = onChord(bottom, from=h, -1\'-0")')[0]?.message).toMatch(/measuring from "h"/);
  });

  it('reports a from-node that is not on the chord', () => {
    const d = errors('a = apex\nb = onChord(bottom, from=a, 1\'-0")');
    expect(d[0]?.code).toBe('from-not-on-chord');
    expect(d[0]?.message).toMatch(/Node "a" is not on chord "bottom" \(it is 7'-0" away\)/);
    expect(d[0]).toMatchObject({ line: 2, column: 26 });
  });

  it('reports missed intersections and parallel lines', () => {
    const miss = errors('b = at(x=84, y=3.5)\np = intersect(ray(b, 0°), chord(topLeft))');
    expect(miss[0]?.code).toBe('no-intersection');
    expect(miss[0]?.message).toBe('ray from "b" at 0° does not intersect chord "topLeft"');
    const parallel = errors('a = at(x=0, y=0)\nb = at(x=10, y=0)\nc = at(x=0, y=5)\nd = at(x=10, y=5)\nq = intersect(line(a, b), line(c, d))');
    expect(parallel[0]?.message).toBe('line(a, b) does not intersect line(c, d)');
    expect(errors('a = apex\nq = intersect(line(a, a), chord(bottom))')[0]?.code).toBe('degenerate-line');
    expect(errors('a = at(x=0, y=0)\nb = at(x=0, y=0)\nq = intersect(ray(a, 0°), ray(b, 0°))')[0]?.code).toBe('no-intersection');
  });

  it('does not report cascades for dependents of a failed node', () => {
    const d = errors('a = onChord(nope, 50%)\nb = onChord(bottom, from=a, 1\')\nc = onChord(bottom, from=b, 1\')');
    expect(d.map((x) => x.code)).toEqual(['unknown-chord']);
  });

  it('resolveNodesOrThrow throws a DiagnosticError', () => {
    const program = parseDslOrThrow('a = onChord(nope, 50%)');
    expect(() => resolveNodesOrThrow(program.nodes, env)).toThrow(DiagnosticError);
    expect(() => resolveNodesOrThrow(program.nodes, env)).toThrow(/Line 1, column 13: Unknown chord/);
    expect(resolveNodesOrThrow(parseDslOrThrow('a = apex').nodes, env).order).toEqual(['a']);
  });

  it('works for definitions from the form view (no locations)', () => {
    const r = resolveNodes([{ id: 'a', expr: { kind: 'onChord', chord: 'nope', position: { kind: 'percent', value: 1 } } }], env);
    expect(r.diagnostics[0]).toMatchObject({ code: 'unknown-chord' });
    expect(r.diagnostics[0]?.line).toBeUndefined();
  });
});
