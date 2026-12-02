import { describe, expect, it } from 'vitest';
import { solve, validateInput } from '@/solver';
import type { AnalysisLoad, AnalysisModel } from '@/model/types';
import { bar, beam, expectOk, model, pin, roller } from './helpers';

const base = (): AnalysisModel => beam(100, 2, [pin('n0'), roller('n2')]);

function expectInvalid(m: AnalysisModel, loads: AnalysisLoad[], pattern: RegExp): void {
  const r = solve(m, loads);
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.reason).toBe('invalid-model');
    expect(r.message).toMatch(pattern);
  }
}

describe('input validation → invalid-model', () => {
  it('accepts a good model', () => {
    expect(validateInput(base(), [])).toBeNull();
  });

  it('rejects malformed models', () => {
    expectInvalid({} as AnalysisModel, [], /arrays/);
    expectInvalid(base(), null as unknown as AnalysisLoad[], /Loads/);
    expectInvalid({ nodes: [], elements: [], supports: [] }, [], /no nodes/);
  });

  it('rejects bad nodes and elements', () => {
    const dupNode = base();
    dupNode.nodes.push({ id: 'n0', x: 5, y: 5 });
    expectInvalid(dupNode, [], /Duplicate node/);

    const nanNode = base();
    nanNode.nodes[1]!.x = NaN;
    expectInvalid(nanNode, [], /non-finite/);

    const dupEl = base();
    dupEl.elements.push({ ...dupEl.elements[0]! });
    expectInvalid(dupEl, [], /Duplicate element/);

    const unknownI = base();
    unknownI.elements[0]!.i = 'zz';
    expectInvalid(unknownI, [], /unknown node "zz"/);
    const unknownJ = base();
    unknownJ.elements[0]!.j = 'zz';
    expectInvalid(unknownJ, [], /unknown node "zz"/);

    const zero = model(
      [
        ['a', 0, 0],
        ['b', 0, 0],
      ],
      [['e', 'a', 'b']],
      [pin('a')],
    );
    expectInvalid(zero, [], /zero length/);

    for (const key of ['E', 'A', 'I'] as const) {
      for (const v of [0, -1, NaN]) {
        const m = base();
        m.elements[1]![key] = v;
        expectInvalid(m, [], new RegExp(`invalid ${key}`));
      }
    }
  });

  it('rejects bad supports and springs', () => {
    const s1 = base();
    s1.supports.push(pin('nope'));
    expectInvalid(s1, [], /Support references unknown/);

    const s2 = base();
    s2.supports[0]!.settlementY = NaN;
    expectInvalid(s2, [], /settlementY/);

    const s3 = base();
    s3.supports.push({ node: 'n1', ux: true, uy: false, rz: false, settlementY: -1 });
    expectInvalid(s3, [], /uy is not restrained/);

    const s4 = base();
    s4.supports.push({ node: 'n0', ux: false, uy: true, rz: false, settlementY: -1 });
    s4.supports.push({ node: 'n0', ux: false, uy: true, rz: false, settlementY: -2 });
    expectInvalid(s4, [], /Conflicting/);

    const sp = (springs: AnalysisModel['springs']): AnalysisModel => ({ ...base(), springs });
    expectInvalid(sp([{ id: 'a', i: 'nope', kx: 1 }]), [], /unknown node "nope"/);
    expectInvalid(sp([{ id: 'a', i: 'n0', j: 'nope', k: 1 }]), [], /unknown node "nope"/);
    expectInvalid(
      sp([
        { id: 'a', i: 'n0', kx: 1 },
        { id: 'a', i: 'n1', kx: 1 },
      ]),
      [],
      /Duplicate spring/,
    );
    expectInvalid(sp([{ id: 'a', i: 'n0', kx: -1 }]), [], /negative/);
    expectInvalid(sp([{ id: 'a', i: 'n0', k: 5 }]), [], /no second node/);
    expectInvalid(sp([{ id: 'a', i: 'n0', j: 'n0', kr: 5 }]), [], /itself/);
    expectInvalid(sp([{ id: 'a', i: 'n0', j: 'n1', kx: 5 }]), [], /non-coincident/);
    const coincident = base();
    coincident.nodes.push({ id: 'c', x: 0, y: 0 });
    expectInvalid({ ...coincident, springs: [{ id: 'a', i: 'n0', j: 'c', k: 5 }] }, [], /coincident nodes/);
  });

  it('rejects bad loads', () => {
    const m = base();
    expectInvalid(m, [{ kind: 'nodal', node: 'x', fx: 0, fy: 1 }], /unknown node/);
    expectInvalid(m, [{ kind: 'nodal', node: 'n1', fx: NaN, fy: 1 }], /invalid values/);
    expectInvalid(m, [{ kind: 'distributed', element: 'x', direction: 'global', wStart: 1, wEnd: 1 }], /unknown element/);
    expectInvalid(m, [{ kind: 'distributed', element: 'e0', direction: 'global', wStart: Infinity, wEnd: 1 }], /invalid values/);
    expectInvalid(
      m,
      [{ kind: 'distributed', element: 'e0', direction: 'sideways' as 'local', wStart: 1, wEnd: 1 }],
      /unknown direction/,
    );
    expectInvalid(m, [{ kind: 'distributed', element: 'e0', direction: 'local', wStart: 1, wEnd: 1, a: 10, b: 60 }], /outside/);
    expectInvalid(m, [{ kind: 'distributed', element: 'e0', direction: 'local', wStart: 1, wEnd: 1, a: 30, b: 20 }], /a > b/);
    expectInvalid(m, [{ kind: 'elementPoint', element: 'x', at: 1, fx: 0, fy: 1 }], /unknown element/);
    expectInvalid(m, [{ kind: 'elementPoint', element: 'e0', at: 51, fx: 0, fy: 1 }], /outside/);
    expectInvalid(m, [{ kind: 'elementPoint', element: 'e0', at: NaN, fx: 0, fy: 1 }], /invalid values/);
    expectInvalid(m, [{ kind: 'initialStrain', element: 'x', strain: 1e-3 }], /unknown element/);
    expectInvalid(m, [{ kind: 'initialStrain', element: 'e0', strain: NaN }], /invalid/);
    expectInvalid(m, [{ kind: 'wind' } as unknown as AnalysisLoad], /Unknown load kind/);
  });
});

describe('degenerate but valid inputs', () => {
  it('zero-length partial load and loads at element ends are fine', () => {
    const r = expectOk(
      solve(base(), [
        { kind: 'distributed', element: 'e0', direction: 'global', wStart: 1, wEnd: 1, a: 20, b: 20 },
        { kind: 'elementPoint', element: 'e0', at: 0, fx: 0, fy: -10 },
        { kind: 'elementPoint', element: 'e1', at: 50, fx: 0, fy: -10 },
      ]),
    );
    expect(r.reactions[0]!.ry).toBeCloseTo(10, 9);
    expect(r.reactions[1]!.ry).toBeCloseTo(10, 9);
  });

  it('an orphan node with no load is ignored; with a load it is a mechanism', () => {
    const m = base();
    m.nodes.push({ id: 'lonely', x: 500, y: 500 });
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 'n1', fx: 0, fy: -1 }]));
    expect(r.displacements.find((d) => d.node === 'lonely')).toEqual({ node: 'lonely', ux: 0, uy: 0, rz: 0 });
    const bad = solve(m, [{ kind: 'nodal', node: 'lonely', fx: 0, fy: -1 }]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.nodes).toEqual(['lonely']);
  });

  it('a dangling pinned bar is a mechanism', () => {
    // Node c hangs off a single pin-ended horizontal bar: no stiffness in y.
    const m = model(
      [
        ['a', 0, 0],
        ['b', 100, 0],
        ['c', 150, 0],
      ],
      [
        ['ab', 'a', 'b'],
        ['bc', 'b', 'c', bar],
      ],
      [pin('a'), roller('b')],
    );
    const r = solve(m, []);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('mechanism');
      expect(r.nodes).toContain('c');
    }
  });

  it('overflowing results are reported instead of returning NaN/Infinity', () => {
    const r = solve(beam(100, 2, [pin('n0'), roller('n2')], { E: 1e-300 }), [
      { kind: 'nodal', node: 'n1', fx: 0, fy: -1e300 },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('mechanism');
  });

  it('a model with only supports and no free DOFs solves', () => {
    const m: AnalysisModel = { nodes: [{ id: 'a', x: 0, y: 0 }], elements: [], supports: [{ node: 'a', ux: true, uy: true, rz: true }] };
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 'a', fx: 1, fy: 2, mz: 3 }]));
    expect(r.reactions[0]).toEqual({ node: 'a', rx: -1, ry: -2, mz: -3 });
    expect(r.equilibriumError).toEqual({ fx: 0, fy: 0, mz: 0 });
  });
});
