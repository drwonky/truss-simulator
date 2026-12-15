import { describe, expect, it } from 'vitest';
import { designConnectors } from '@/building/connectors';
import type { ConnectorOptions } from '@/building/connectors';
import type { BaseReactions } from '@/building/contract';

const none: BaseReactions = { points: [], lines: [] };
const bearings = [
  { id: 'truss-left', x: 1.75, y: 1, loads: { W: { fx: 300, fy: 200, fz: 2000 } } },
  { id: 'truss-right', x: 100, y: 1, loads: { W: { fx: 300, fy: 200, fz: 2000 } } },
];
const base: ConnectorOptions = { fc: 3000, material: 'steel', species: 'DF-SP', sdc: 'B', truss: { steel: true, chordB: 3, chordT: 0.2325, count: 21 } };

describe('steel truss bearing connection', () => {
  it('steel truss on a steel beam: welded bent tie plates and chord fillets, no Simpson tie, quantity per wall', () => {
    const r = designConnectors(none, bearings, base);
    expect(r.details.rows.some((x) => x.role === 'Truss tie')).toBe(false);
    expect(r.details.rows.map((x) => x.role)).toEqual(['Truss to beam', 'Truss to beam']);
    const row = r.details.rows[0]!;
    expect(row.quantity).toBe(21);
    expect(row.product).toBe('Truss to beam: 1/8 in fillet x 2 in each side of the chord + two PL 3/16 x 2 bent 90 deg ties (3 in legs), welded all around, 1/8 in fillet, E70XX');
    // Hand check: Tu = 2000 / 2 = 1000 lb per tie. PL 3/16 x 2: Ag = 0.375, phi Tn = 0.9 x 36 x 0.375 = 12.15 kip (yield governs rupture 16.3 kip);
    // bend Z = 2 x 0.1875^2 / 4 = 0.017578, phi Mn = 0.9 x 36 x Z = 569.5 lb-in, M = Tu t = 187.5 lb-in: 1000/12150 + 187.5/569.5 = 0.4115.
    expect(row.checks[0]!.demand).toBeCloseTo(1000, 6);
    expect(row.checks[0]!.ratio).toBeCloseTo(1000 / 12150 + 187.5 / 569.53125, 3);
    // Tie welds: 1/8 in fillet (J2.4 minimum) 22274 x 0.125 = 2784 lb/in over 2 x (2 + 3) = 10 in: 27 840 lb.
    // Chord welds: 2 x 2 in x 2784 = 11 136 lb against sqrt(300^2 + 200^2) = 360.6 lb.
    expect(row.checks[1]!.allowable).toBeCloseTo(27842, -1);
    expect(row.checks[1]!.ratio).toBeCloseTo(1000 / 27842, 3);
    expect(row.checks[2]!.demand).toBeCloseTo(Math.hypot(300, 200), 3);
    expect(row.checks[2]!.allowable).toBeCloseTo(11137, -1);
    expect(row.ratio).toBeCloseTo(row.checks[0]!.ratio, 6);
    expect(row.ok).toBe(true);
    const c = r.connectors.find((x) => x.at === 'truss-left')!;
    expect(c.kind).toBe('weld');
    expect(c.plateThickness).toBeCloseTo(0.1875);
    expect(r.notes.join(' ')).toMatch(/no Simpson tie/);
  });

  it('a heavier uplift takes a thicker tie plate', () => {
    const big = bearings.map((b) => ({ ...b, loads: { W: { fx: 300, fy: 200, fz: 6000 } } }));
    const r = designConnectors(none, big, base);
    expect(r.details.rows[0]!.ok).toBe(true);
    expect(r.connectors.find((x) => x.at === 'truss-left')!.plateThickness).toBeGreaterThan(0.1875);
  });

  it('a single bearing row stands for both walls', () => {
    const r = designConnectors(none, [bearings[0]!], base);
    expect(r.details.rows[0]!.quantity).toBe(42);
  });

  it('steel truss on a wood wall: a clip angle with a bolt and lag screws, not a Simpson tie', () => {
    const r = designConnectors(none, bearings, { ...base, material: 'wood' });
    const row = r.details.rows.find((x) => x.at === 'truss-left')!;
    expect(row.role).toBe('Truss to wall');
    expect(row.product).toMatch(/clip angle L2x2x1\/4/);
    expect(r.connectors.find((x) => x.at === 'truss-left')!.kind).toBe('clip-angle');
    // Lags: W' = 1800 x 0.5^1.5 x 0.5^0.75 = 378.4 lb/in; two lags x 3 in thread x CD 1.6 = 3633 lb in the wind combination.
    expect(row.checks[1]!.allowable).toBeGreaterThan(3000);
  });

  it('a wood truss keeps the Simpson tie, with its quantity', () => {
    const r = designConnectors(none, bearings, { ...base, material: 'wood', truss: { steel: false, chordB: 0, chordT: 0, count: 21 } });
    const rows = r.details.rows.filter((x) => x.at.startsWith('truss'));
    expect(rows.every((x) => x.role === 'Truss tie')).toBe(true);
    expect(rows[0]!.product).toMatch(/Simpson/);
    expect(rows[0]!.quantity).toBe(21);
  });
});
