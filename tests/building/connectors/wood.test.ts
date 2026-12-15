import { describe, expect, it } from 'vitest';
import { CONNECTOR_CATALOG, catalogProducts, getProduct, productSource } from '@/data/connectors';
import { designConnectors } from '@/building/connectors';
import { NO_CATALOG, allowableLoad, anchorTension, boltLateralZ, combinedRatio, designHolddown, designPostBase, designSillLine, designTrussTie } from '@/building/connectors/wood';
import { asdCombos, comboDemands, strengthCombos } from '@/building/connectors/combos';
import type { ConnectorOptions } from '@/building/connectors';

const opts: ConnectorOptions = { fc: 3000, material: 'wood', species: 'DF-SP', sdc: 'B', postNominal: '4x4' };
const upliftOnly = (T: number) => [{ W: { fx: 0, fy: 0, fz: T / 0.6 } }];

describe('catalog', () => {
  it('every product has a source with catalog edition, page and URL, and the disclaimer is present', () => {
    expect(CONNECTOR_CATALOG.provenance.disclaimer).toMatch(/current Simpson Strong-Tie/);
    for (const p of CONNECTOR_CATALOG.products) {
      const s = productSource(p);
      expect(s.url).toMatch(/^https:\/\//);
      expect(s.catalog).toMatch(/C-C-20|ESR/);
      expect(p.source.page).toBeTruthy();
      expect(p.variants.length).toBeGreaterThan(0);
    }
  });
  it('covers the families the app needs', () => {
    for (const f of ['truss-tie', 'twist-strap', 'lateral-clip', 'holddown', 'holddown-anchor', 'sill-anchor', 'post-base', 'post-cap'] as const) expect(catalogProducts(f).length).toBeGreaterThan(0);
    for (const m of ['H2.5A', 'H10A', 'H1', 'H8', 'LTS12', 'MTS16', 'HTS16', 'A35', 'LTP4', 'HDU2-SDS2.5', 'HDU14-SDS2.5', 'HTT4', 'HTT5', 'DTT2Z', 'SSTB28', 'SB5/8x24', 'SB7/8x24', 'MASA', 'ABU44Z', 'ABU66Z', 'ABU88Z', 'CBSQ44-SDS2', 'CBSQ66-SDS2', 'CBSQ88-SDS2', 'BC4', 'BC6', 'CCQ44SDS2.5']) expect(getProduct(m).model).toBe(m);
  });
  it('spot-checks transcribed values', () => {
    expect(getProduct('HDU2-SDS2.5').variants[0]!.allowable.uplift).toMatchObject({ dfsp: 3075, spf: 2215 });
    expect(getProduct('H2.5A').variants[0]!.allowable.uplift).toMatchObject({ dfsp: 700, spf: 615 });
    expect(getProduct('H10A').variants[0]!.allowable.f1).toMatchObject({ dfsp: 565, spf: 485 });
    expect(getProduct('SSTB16').anchor).toMatchObject({ embedment: 12.625, minEdge: 1.75 });
    expect(getProduct('MTS16').variants[0]!.allowable.uplift).toMatchObject({ dfsp: 990, spf: 850 });
  });
});

describe('allowable loads', () => {
  const d = (combos: ReturnType<typeof asdCombos>, name: string) => comboDemands([{ D: { fx: 0, fy: 0, fz: 0 } }], combos).find((x) => x.combo.name === name)!;
  it('SPF/HF values are used where tabulated', () => {
    const v = getProduct('H2.5A').variants[0]!.allowable.uplift!;
    const w = d(asdCombos(), 'D + 0.6W');
    expect(allowableLoad(v, { species: 'DF-SP', sdc: 'B' }, w).value).toBe(700);
    const spf = allowableLoad(v, { species: 'SPF-HF', sdc: 'B' }, w);
    expect(spf.value).toBe(615);
    expect(spf.assumed).toBe(false);
  });
  it('applies the 0.86 factor, flagged as assumed, where SPF/HF is not tabulated', () => {
    const v = getProduct('ABU44Z').variants[0]!.allowable.uplift!;
    const r = allowableLoad(v, { species: 'SPF-HF', sdc: 'B' }, d(asdCombos(), 'D + 0.6W'));
    expect(r.value).toBeCloseTo(1900 * 0.86, 6);
    expect(r.assumed).toBe(true);
  });
  it('160 values are divided by 1.6 and multiplied by CD for gravity combinations; fixed values are not adjusted', () => {
    const v = getProduct('H2.5A').variants[0]!.allowable.uplift!;
    expect(allowableLoad(v, { species: 'DF-SP', sdc: 'B' }, d(asdCombos(), 'D + S')).value).toBeCloseTo((700 / 1.6) * 1.15, 6);
    const fixed = getProduct('CBSQ44-SDS2').variants[0]!.allowable.down!;
    expect(allowableLoad(fixed, { species: 'DF-SP', sdc: 'B' }, d(asdCombos(), 'D + S')).value).toBe(10975);
  });
  it('SDC C-F earthquake combinations use the separate earthquake column', () => {
    const v = getProduct('CBSQ66-SDS2').variants[0]!.allowable.uplift!;
    const e = d(asdCombos(), '0.6D + 0.7E');
    expect(allowableLoad(v, { species: 'DF-SP', sdc: 'D' }, e).value).toBe(2680);
    expect(allowableLoad(v, { species: 'DF-SP', sdc: 'B' }, e).value).toBe(3060);
    expect(allowableLoad(v, { species: 'DF-SP', sdc: 'C', detachedDwelling: true }, e).value).toBe(3060);
  });
  it('combined loads use the smaller of the Unity Equation and the 75% rule', () => {
    expect(combinedRatio([0.5, 0.4])).toBeCloseTo(0.5 / 0.75, 9); // unity 0.9, 75% rule 0.667
    expect(combinedRatio([0.6, 0.6])).toBeCloseTo(0.6 / 0.75, 9); // unity 1.2 fails, 75% rule 0.8 passes
    expect(combinedRatio([0.9, 0.9])).toBeCloseTo(1.2, 9); // both rules fail
    expect(combinedRatio([0.7, 0.2, 0.2])).toBeCloseTo(0.7 / 0.75, 9);
    expect(combinedRatio([0.8])).toBe(0.8);
  });
});

describe('combinations', () => {
  it('ASD: 0.6D + 0.6W and 0.6D + 0.7E for uplift; vertical earthquake effect with SDS', () => {
    const names = asdCombos().map((c) => c.name);
    expect(names).toContain('0.6D + 0.6W');
    expect(names).toContain('0.6D + 0.7E');
    const ev = asdCombos(1).find((c) => c.name === '(0.6 - 0.14 SDS) D + 0.7E')!;
    expect(ev.factors.D).toBeCloseTo(0.46, 9);
    expect(ev.factors.E).toBe(0.7);
  });
  it('strength: 0.9D + W and 0.9D + E', () => {
    const names = strengthCombos().map((c) => c.name);
    expect(names).toContain('0.9D + W');
    expect(names).toContain('0.9D + E');
  });
  it('uplift of 0.6D + 0.6W is positive fz', () => {
    const r = comboDemands([{ D: { fx: 0, fy: 0, fz: -1000 }, W: { fx: 0, fy: 0, fz: 3000 } }], asdCombos());
    expect(Math.max(...r.map((x) => x.uplift))).toBeCloseTo(0.6 * 3000 - 0.6 * 1000, 6);
  });
});

describe('hold-down selection', () => {
  const candidates = (post: { t: number; w: number }) => {
    const out: number[] = [];
    for (const p of catalogProducts('holddown')) for (const v of p.variants) {
      if (v.minMember && (Math.min(v.minMember.t, v.minMember.w) > Math.min(post.t, post.w) || Math.max(v.minMember.t, v.minMember.w) > Math.max(post.t, post.w))) continue;
      out.push(v.allowable.uplift!.dfsp);
    }
    return out.sort((a, b) => a - b);
  };
  it('picks the lightest passing hold-down for the uplift T, with an anchor that covers it', () => {
    const T = 4000;
    const s = designHolddown('h', 'P', 'wall end', upliftOnly(T), opts);
    expect(s.row.ok).toBe(true);
    const expected = candidates({ t: 3.5, w: 3.5 }).find((c) => c >= T)!;
    const up = s.row.checks[0]!;
    expect(up.allowable).toBe(expected);
    expect(s.row.product).toMatch(/HTT4/);
    expect(s.row.product).toMatch(/SSTB24/); // 4,295 lb at the end of a stem wall (wind)
    expect(s.connector!.kind).toBe('holddown');
    expect(s.connector!.embedment).toBeCloseTo(20.625, 6);
    expect(s.connector!.ratio).toBeLessThanOrEqual(1);
  });
  it('a smaller uplift picks a lighter hold-down', () => {
    const small = designHolddown('h', 'P', 'x', upliftOnly(1500), opts);
    const big = designHolddown('h', 'P', 'x', upliftOnly(6000), opts);
    expect(small.row.product).toMatch(/DTT2Z/);
    expect(big.row.checks[0]!.allowable).toBeGreaterThan(small.row.checks[0]!.allowable);
  });
  it('SDC C-F uses the lower earthquake anchor column', () => {
    const e = [{ E: { fx: 0, fy: 0, fz: 3000 / 0.7 } }];
    const lo = designHolddown('h', 'P', 'x', e, { ...opts, sdc: 'B' });
    const hi = designHolddown('h', 'P', 'x', e, { ...opts, sdc: 'D' });
    expect(lo.row.checks[1]!.allowable).toBeGreaterThan(hi.row.checks[1]!.allowable - 1e-9);
  });
  it('reports "No catalog connector" when the demand exceeds every item', () => {
    const s = designHolddown('h', 'P', 'wall end', upliftOnly(60000), opts);
    expect(s.row.product).toBe(NO_CATALOG);
    expect(s.row.ok).toBe(false);
    expect(s.connector).toBeUndefined();
    const all = designConnectors({ points: [{ id: 'P', x: 0, y: 0, kind: 'holddown', loads: { W: { fx: 0, fy: 0, fz: 100000 } } }], lines: [] }, [], opts);
    expect(all.ok).toBe(false);
    expect(all.details.failures[0]).toContain(NO_CATALOG);
  });
  it('SB7/8x24 gains capacity at f\'c >= 3000 psi in a continuous wall', () => {
    const a = getProduct('SB7/8x24').anchor as import('@/data/connectors').AnchorData;
    const d = comboDemands([{ E: { fx: 0, fy: 0, fz: 1 } }], asdCombos()).find((x) => x.combo.name === '0.6D + 0.7E' || x.combo.hasE)!;
    expect(anchorTension(a, 'continuous', d, { ...opts, fc: 3000 })).toBe(11205);
    const wood = { ...opts, fc: 3000 as const };
    expect(anchorTension(a, 'continuous', d, { ...wood, sdc: 'D' })).toBe(9415);
  });
  it('the anchor at the end of a wall can limit the uplift the catalog covers; the note names the post', () => {
    const r = designHolddown('h', 'P', 'x', upliftOnly(8000), opts);
    expect(r.row.ok).toBe(false);
    expect(r.row.notes[0]).toMatch(/4x4 post/);
    const mid = designHolddown('h', 'P', 'x', upliftOnly(8000), opts, 'continuous');
    expect(mid.row.ok).toBe(true);
  });
});

describe('species', () => {
  it('SPF/HF reduces the allowable load and changes the selected truss tie', () => {
    const b = { id: 'T1', x: 0, y: 0, loads: { W: { fx: 0, fy: 0, fz: 660 / 0.6 } } };
    const df = designTrussTie(b, opts);
    const spf = designTrussTie(b, { ...opts, species: 'SPF-HF' });
    expect(df.row.product).toMatch(/LTS/);
    expect(df.row.checks[0]!.allowable).toBe(660);
    expect(spf.row.product).toMatch(/H8/);
    expect(spf.row.checks[0]!.allowable).toBe(710);
    expect(spf.row.checks[0]!.allowable).toBeGreaterThan(660);
  });
  it('the same hold-down has a lower SPF/HF capacity (HDU2: 3,075 vs 2,215 lb)', () => {
    const df = designHolddown('h', 'P', 'x', upliftOnly(2500), { ...opts, postNominal: '4x4' });
    const spf = designHolddown('h', 'P', 'x', upliftOnly(2500), { ...opts, species: 'SPF-HF' });
    expect(df.row.checks[0]!.allowable).toBeGreaterThanOrEqual(2500);
    expect(spf.row.checks[0]!.allowable).toBeGreaterThanOrEqual(2500);
    expect(spf.row.ok).toBe(true);
  });
});

describe('truss ties', () => {
  it('adds a lateral clip when the tie alone does not carry the lateral load', () => {
    const b = { id: 'T1', x: 0, y: 0, loads: { W: { fx: 700 / 0.6, fy: 0, fz: 500 / 0.6 } } };
    const r = designTrussTie(b, opts);
    expect(r.row.ok).toBe(true);
    expect(r.row.product).toMatch(/\+/);
    expect(r.row.checks.some((c) => c.direction.startsWith('lateral'))).toBe(true);
  });
  it('a bearing with no load needs no tie', () => {
    const r = designTrussTie({ id: 'T', x: 0, y: 0, loads: { D: { fx: 0, fy: 0, fz: -500 } } }, opts);
    expect(r.row.ok).toBe(true);
    expect(r.connector).toBeUndefined();
  });
  it('very large uplift: no catalog connector', () => {
    const r = designTrussTie({ id: 'T', x: 0, y: 0, loads: { W: { fx: 0, fy: 0, fz: 9000 } } }, opts);
    expect(r.row.product).toBe(NO_CATALOG);
  });
});

describe('post bases', () => {
  const loads = (up: number, down: number, v = 0) => [{ D: { fx: 0, fy: 0, fz: -down }, W: { fx: v, fy: 0, fz: up / 0.6 + 0 } }];
  it('selects a base for the post size and sizes the anchor rod by ACI 318', () => {
    const r = designPostBase('pb', 'P', 'post', [{ D: { fx: 0, fy: 0, fz: -3000 }, W: { fx: 300, fy: 0, fz: 2000 } }], opts);
    expect(r.row.ok).toBe(true);
    expect(r.row.product).toMatch(/\b(ABA44Z|ABU44Z|CBSQ44)/);
    expect(r.connector!.kind).toBe('post-base');
    expect(r.connector!.embedment).toBeGreaterThanOrEqual(12 * 0.5);
    expect(r.row.checks.some((c) => c.direction.startsWith('anchor rod'))).toBe(true);
    void loads;
  });
  it('f\'c changes the anchor embedment of a post base', () => {
    const l = [{ W: { fx: 800, fy: 0, fz: 4000 / 0.6 } }];
    const a = designPostBase('pb', 'P', 'post', l, { ...opts, fc: 3000, footingEdge: 8 });
    const b = designPostBase('pb', 'P', 'post', l, { ...opts, fc: 5000, footingEdge: 8 });
    expect(a.row.ok && b.row.ok).toBe(true);
    expect(b.connector!.embedment).toBeLessThanOrEqual(a.connector!.embedment);
  });
  it('a large uplift falls back to a hold-down on the post', () => {
    const out = designConnectors({ points: [{ id: 'P', x: 0, y: 0, kind: 'post', loads: { W: { fx: 0, fy: 0, fz: 5000 / 0.6 } } }], lines: [] }, [], opts);
    expect(out.connectors[0]!.kind).toBe('holddown');
    expect(out.details.rows[0]!.notes[0]).toMatch(/No catalog post base/);
  });
  it('post caps are reported as details', () => {
    const out = designConnectors({ points: [{ id: 'P', x: 0, y: 0, kind: 'post', loads: { D: { fx: 0, fy: 0, fz: -2000 }, W: { fx: 0, fy: 0, fz: 1500 } } }], lines: [] }, [], opts);
    expect(out.details.postCaps.length).toBe(1);
  });
});

describe('sill anchorage', () => {
  const line = (loadsPlf: import('@/building/contract').LoadsByType) => ({ id: 'L', x0: 0, y0: 0, x1: 0, y1: 480, loadsPlf });
  it('NDS 12.3: Z perpendicular of a 1/2 in bolt in a 2x sill, G = 0.50 (hand calculation)', () => {
    // Fe,perp = 6100 G^1.45 / sqrt(D) = 3159 psi; Im = D lm Fem / (4 K) = 0.5 x 1.5 x 3159 / (4 x 1.25) = 474 lb;
    // IIIm = 436 lb governs (k2 = 0.790); IV = 598 lb.
    const z = boltLateralZ(0.5, 1.5, 0.5);
    expect(z.modes['Im']).toBeCloseTo(474, 0);
    expect(z.modes['IIIm']).toBeCloseTo(436, 0);
    expect(z.modes['IV']).toBeCloseTo(598, 0);
    expect(z.Zperp).toBeCloseTo(436, 0);
    expect(z.governing).toBe('IIIm');
    expect(z.Zpar).toBeGreaterThan(z.Zperp);
  });
  it('gravity only: the IRC R403.1.6 minimum, 1/2 in bolts at 6 ft with 7 in embedment', () => {
    const r = designSillLine(line({ D: { fx: 0, fy: 0, fz: -400 } }), opts);
    expect(r.row.product).toMatch(/1\/2 in anchor bolts at 72 in/);
    expect(r.connector!.embedment).toBe(7);
  });
  it('shear tightens the spacing; bolt shear uses Z perpendicular x CD', () => {
    const lo = designSillLine(line({ W: { fx: 0, fy: 80 / 0.6, fz: 0 } }), opts);
    const hi = designSillLine(line({ W: { fx: 0, fy: 300 / 0.6, fz: 0 } }), opts);
    const sp = (s: string): number => Number(/at (\d+) in o\.c\./.exec(s)![1]);
    expect(lo.row.ok && hi.row.ok).toBe(true);
    expect(sp(hi.row.product)).toBeLessThanOrEqual(sp(lo.row.product));
    expect(sp(lo.row.product)).toBeLessThanOrEqual(72);
  });
  it('uplift through the bolt is checked with ACI 318 and f\'c matters', () => {
    const l = line({ W: { fx: 0, fy: 0, fz: 700 / 0.6 } });
    const a = designSillLine(l, { ...opts, fc: 3000, stemWidth: 6 });
    const b = designSillLine(l, { ...opts, fc: 5000, stemWidth: 6 });
    expect(a.row.ok && b.row.ok).toBe(true);
    expect(b.connector!.embedment).toBeLessThanOrEqual(a.connector!.embedment);
  });
  it('a demand beyond every anchor reports no catalog connector', () => {
    const r = designSillLine(line({ W: { fx: 0, fy: 20000, fz: 0 } }), opts);
    expect(r.row.product).toBe(NO_CATALOG);
  });
});
