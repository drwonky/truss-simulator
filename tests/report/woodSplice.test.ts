import { describe, expect, it } from 'vitest';
import { getBoltData, getLumber, getPlate, getPlateFactors } from '@/data';
import { defaultLoadInputs } from '@/loads';
import { groupActionFactor } from '@/design/bolted';
import { PANEL_PLATE_HALF, scabBolt, scabSpacingChecks, type ScabSpliceGeom } from '@/design/woodSplice';
import { buildReport, type ReportInput } from '@/report/data';
import { ascii, buildPdf } from '@/report/pdf';
import { buildShopDrawing, shopInputFromReport } from '@/report/shopDrawing';
import type { Report, ReportBlock } from '@/report/types';

function make(params: ReportInput['params'] = {}, templateId = 'fink'): Report {
  const r = buildReport({ templateId, params, loads: defaultLoadInputs(), generatedAt: new Date('2026-03-05T12:00:00') });
  if (!r.ok) throw new Error(r.error);
  return r.report;
}
const tables = (r: Report): Extract<ReportBlock, { kind: 'table' }>[] =>
  r.sections.flatMap((s) => s.blocks).filter((b): b is Extract<ReportBlock, { kind: 'table' }> => b.kind === 'table');
const table = (r: Report, id: string) => tables(r).find((t) => t.id === id);
const texts = (r: Report): string[] =>
  buildShopDrawing(shopInputFromReport(r)).sheets.flatMap((s) => s.commands.filter((c) => c.kind === 'text').map((c) => (c.kind === 'text' ? c.text : '')));

/** Panel points (working points) along a piece, measured from the working point at its left end. */
function panelPointsOf(r: Report, pieceId: string): number[] {
  const { truss } = r.data;
  const p = r.data.cutList.find((x) => x.id === pieceId)!;
  const ids = new Set(p.memberIds.flatMap((id) => [truss.members.find((m) => m.id === id)!.start, truss.members.find((m) => m.id === id)!.end]));
  return [...ids].map((id) => truss.nodes.find((n) => n.id === id)!.x);
}

describe('wood chord splice, the default 28 ft Fink (bottom chord about 334 in, over the 20 ft board)', () => {
  const plate = make();
  const scab = make({ woodSpliceType: 'scab' });

  it('splices only the bottom chord, into two segments that add up to the piece', () => {
    expect(plate.data.woodSplices).toHaveLength(1);
    const sp = plate.data.woodSplices[0]!;
    const p = plate.data.cutList.find((x) => x.id === sp.pieceId)!;
    expect(p.role).toBe('bottomChord');
    expect(p.longPoint).toBeGreaterThan(240);
    expect(sp.segments.map((s) => s.id)).toEqual([`${p.id}a`, `${p.id}b`]);
    expect(sp.segments[0]!.length + sp.segments[1]!.length).toBeCloseTo(p.longPoint, 9);
    expect(sp.at).toBeCloseTo(sp.segments[0]!.length, 9);
    for (const g of sp.segments) {
      expect(g.length).toBeLessThanOrEqual(240);
      expect(g.stockFt * 12).toBeGreaterThanOrEqual(g.length);
    }
    expect(p.woodSplice).toBe(sp);
    // Every other piece is a whole board.
    expect(plate.data.cutList.filter((x) => !x.woodSplice).every((x) => x.stockFt !== null)).toBe(true);
  });

  it('puts the splice clear of every panel point (half the splice plus half a panel point plate)', () => {
    for (const r of [plate, scab]) {
      const sp = r.data.woodSplices[0]!;
      const half = sp.geometry.length / 2;
      for (const x of panelPointsOf(r, sp.pieceId)) expect(Math.abs(x - sp.point.x)).toBeGreaterThanOrEqual(half + PANEL_PLATE_HALF - 1e-6);
      // Both segments hold half the splice.
      expect(Math.min(...sp.segments.map((g) => g.length))).toBeGreaterThanOrEqual(half);
    }
  });

  it('plate splice: an MT20 plate on each face, teeth and steel ratios computed', () => {
    const sp = plate.data.woodSplices[0]!;
    const g = sp.geometry;
    expect(g.type).toBe('plate');
    if (g.type !== 'plate') return;
    expect(g.product).toBe('MiTek MT20');
    expect(g.width).toBe(3); // widest standard width within the 3.5 in chord
    expect(sp.hardware).toEqual([expect.objectContaining({ qty: 2 })]);
    expect(sp.items).toHaveLength(2);
    for (const i of sp.items) expect(i.ratio).toBeGreaterThan(0);
    expect(sp.ratio).toBe(Math.max(...sp.items.map((i) => i.ratio)));
    expect(sp.ok).toBe(sp.ratio <= 1);
    // Tooth capacity by hand: 2 x VLR(SPF, along the axis and the grain) x CD x Cq x contact area (end 1/2 in, edge 1/4 in taken out).
    const aa = getPlate('mitek-mt20').lateralResistance.rows.find((r) => r.species === 'spf')!.AA;
    const area = (g.width - 0.5) * (g.length / 2 - 0.5);
    expect(g.contactArea).toBeCloseTo(area, 9);
    const teeth = sp.capacities.find((c) => /teeth/.test(c.label))!.value;
    expect(teeth).toBeCloseTo(2 * aa * sp.CD * getPlateFactors().Cq.default * area, 6);
    // The ratio of the teeth under N and M: stress N/A + M/S over the same allowance.
    const S = ((g.length / 2 - 0.5) * (g.width - 0.5) ** 2) / 6;
    const expected = (Math.abs(sp.N) / area + sp.M / S) / ((2 * aa * sp.CD * getPlateFactors().Cq.default));
    expect(sp.items[0]!.ratio).toBeCloseTo(expected, 9);
  });

  it('scab splice: bolt capacity agrees with a hand calculation of NDS 12.3 (1/2 in bolt, 1.5 / 1.5 / 1.5 in, SPF No. 2)', () => {
    const sp = scab.data.woodSplices[0]!;
    const g = sp.geometry as ScabSpliceGeom;
    expect(g.type).toBe('scab');
    // Hand calculation: Fem = Fes = 11200 G, Re = 1, K-theta = 1 at 0 degrees; yield modes of a double shear connection.
    const G = getLumber('spf-no2').G!;
    const D = 0.5;
    const lm = 1.5;
    const Fem = 11200 * G;
    const Fyb = getBoltData().bolts.Fyb;
    const Im = (D * lm * Fem) / 4;
    const Is = (2 * D * lm * Fem) / 4;
    const k3 = -1 + Math.sqrt(2 * 2 + (2 * Fyb * 3 * D * D) / (3 * Fem * lm * lm));
    const IIIs = (2 * k3 * D * lm * Fem) / (3 * 3.2);
    const IV = ((2 * D * D) / 3.2) * Math.sqrt((2 * Fem * Fyb) / (3 * 2));
    const Z = Math.min(Im, Is, IIIs, IV);
    expect(Im).toBeCloseTo(0.5 * 1.5 * 11200 * G / 4, 9);
    const b = scabBolt(g, { lumber: 'spf-no2', E: scab.data.run.ctx.members[scab.data.cutList.find((x) => x.id === sp.pieceId)!.memberIds[0]!]!.E }, sp.CD, 0);
    expect(b.Z).toBeCloseTo(Z, 6);
    expect(b.mode).toBe('Im');
    // Z' = Z x CD x Cg; the group of one side of the joint is rows x cols bolts.
    expect(b.Cg).toBeLessThanOrEqual(1);
    expect(b.Cg).toBeGreaterThan(0.9);
    expect(b.Zprime).toBeCloseTo(Z * sp.CD * b.Cg, 6);
    const groupCap = sp.capacities.find((c) => /Bolts/.test(c.label))!.value;
    expect(groupCap).toBeCloseTo(g.rows * g.cols * b.Zprime, 6);
    // The group action factor is the one of NDS 11.3.6 with wood side members.
    const E = scab.data.run.ctx.members[scab.data.cutList.find((x) => x.id === sp.pieceId)!.memberIds[0]!]!.E;
    expect(b.Cg).toBeCloseTo(groupActionFactor({ n: g.cols, D, s: 4 * D, Em: E, Am: 1.5 * 3.5, As: 2 * 1.5 * 3.5, Es: E, gammaCoefficient: 180000 }), 9);
    // Bolt group ratio under the worst combination: not over 1 for the pattern chosen.
    expect(sp.items.find((i) => /bolts/.test(i.label))!.ratio).toBeLessThanOrEqual(1);
  });

  it('scab splice: bolt spacing, end and edge distances meet NDS Table 12.5.1, scabs are in the cut list and take-off, bolts in the hardware', () => {
    const sp = scab.data.woodSplices[0]!;
    const g = sp.geometry as ScabSpliceGeom;
    expect(scabSpacingChecks(g, true).every((c) => c.ok)).toBe(true);
    expect(g.boltSpacing).toBeGreaterThanOrEqual(4 * g.D);
    expect(g.endDistance).toBeGreaterThanOrEqual(7 * g.D);
    expect(g.edgeDistance).toBeGreaterThanOrEqual(1.5 * g.D);
    expect(g.length).toBeCloseTo(2 * (g.endDistance + (g.cols - 1) * g.boltSpacing + g.scabEndDistance), 9);
    expect(sp.scabs.map((s) => s.id)).toEqual([`${sp.pieceId}s1`, `${sp.pieceId}s2`]);
    const cut = table(scab, 'cutlist')!.rows;
    expect(cut.filter((r) => /^Scab of/.test(r[1]!))).toHaveLength(2);
    const take = table(scab, 'takeoff')!.rows;
    const take0 = table(plate, 'takeoff')!.rows;
    const boards = (rows: string[][]): number => rows.reduce((s, r) => s + Number(r[3]), 0);
    // Two segment boards plus one board for both scabs.
    expect(boards(take)).toBe(boards(take0) + 1);
    const hw = table(scab, 'splice-hardware')!.rows;
    expect(hw.find((r) => /A307 bolt/.test(r[0]!))![1]).toBe(String(g.bolts));
    expect(table(plate, 'splice-hardware')!.rows[0]![0]).toMatch(/MT20/);
    expect(table(plate, 'splice-hardware')!.rows[0]![1]).toBe('2');
  });

  it('has a Splices table with type, position, size and ratios, and the cut list names both boards', () => {
    for (const [r, type] of [[plate, 'Metal truss plate'], [scab, 'Scab, bolted']] as const) {
      const t = table(r, 'splices')!;
      expect(t.rows).toHaveLength(1);
      expect(t.rows[0]![2]).toBe(type);
      expect(t.rows[0]![4]).toMatch(/P3a .* ft board \+ P3b .* ft board/);
      expect(t.rows[0]![9]).toMatch(/\d\.\d\d/);
      const stock = table(r, 'cutlist')!.rows.find((x) => x[0] === 'P3')![11]!;
      expect(stock).toMatch(/^Spliced at .* P3a .* ft board \+ P3b/);
    }
  });

  it('shows the splice on the assembly sheet and the piece sheet, with the splice detail', () => {
    const plateTexts = texts(plate);
    expect(plateTexts.some((t) => /^SPLICE P3$/.test(t))).toBe(true);
    expect(plateTexts.some((t) => /spliced .* from L/.test(t))).toBe(true);
    expect(plateTexts.some((t) => /Metal plate splice detail/.test(t))).toBe(true);
    const plateLabels = buildShopDrawing(shopInputFromReport(plate)).sheets.flatMap((s) => s.labels);
    expect(plateLabels.some((l) => l.kind === 'splice' && /MiTek MT20 plate [\d.]+ x [\d.]+ in/.test(l.text))).toBe(true);
    expect(plateTexts.some((t) => /P3a .* cut, \d+ ft board/.test(t))).toBe(true);
    const scabTexts = texts(scab);
    expect(scabTexts.some((t) => /Scab splice detail/.test(t))).toBe(true);
    expect(scabTexts.some((t) => /A307 bolts/.test(t))).toBe(true);
    expect(scabTexts.some((t) => /edge distance/.test(t))).toBe(true);
    const shop = buildShopDrawing(shopInputFromReport(scab));
    expect(shop.sheets.flatMap((s) => s.labels).some((l) => l.kind === 'splice' && /4 in|\b2\b/.test(l.text) && /Spacing/.test(l.text))).toBe(true);
    const asm = shop.sheets[0]!.commands.filter((c) => c.kind === 'text').map((c) => (c.kind === 'text' ? c.text : ''));
    expect(asm.some((t) => /SPLICE mark/.test(t))).toBe(true);
  });

  it('is in the PDF and the JSON-able data', () => {
    const pdf = ascii(buildPdf(plate).toString());
    expect(pdf).toBeTruthy();
    expect(JSON.stringify(plate.data.woodSplices)).toContain('segments');
  });
});

describe('wood splice settings', () => {
  it('no splice when no piece is longer than the stock board, and the cut list is unchanged', () => {
    const r = make({ span: 192 });
    expect(Math.max(...r.data.cutList.map((p) => p.longPoint))).toBeLessThanOrEqual(240);
    expect(r.data.woodSplices).toHaveLength(0);
    expect(table(r, 'splices')).toBeUndefined();
    expect(r.data.cutList.every((p) => !p.woodSplice && p.stockFt !== null)).toBe(true);
  });

  it('with the setting off the long piece is flagged for special order', () => {
    const r = make({ woodSplice: false });
    expect(r.data.woodSplices).toHaveLength(0);
    const bc = r.data.cutList.find((p) => p.role === 'bottomChord' && p.longPoint > 240)!;
    expect(bc.stockFt).toBeNull();
    expect(table(r, 'cutlist')!.rows.find((x) => x[0] === bc.id)![11]).toMatch(/over 20 ft: splice or special order/);
    expect(table(r, 'splices')).toBeUndefined();
  });

  it('a shorter maximum stock splices more pieces (16 ft: the 216 in top chords too)', () => {
    const r = make({ woodSpliceStockFt: '16' });
    const ids = r.data.woodSplices.map((s) => s.pieceId);
    expect(ids.length).toBeGreaterThan(1);
    for (const s of r.data.woodSplices) {
      const p = r.data.cutList.find((x) => x.id === s.pieceId)!;
      expect(p.longPoint).toBeGreaterThan(192);
      for (const g of s.segments) expect(g.length).toBeLessThanOrEqual(192 + 1e-9);
      expect(s.segments.every((g) => g.stockFt <= 16)).toBe(true);
    }
  });

  it('the settings are Template parameters, wood only, defaults on / 20 ft / plate', async () => {
    const { defaultParams, getTemplate } = await import('@/templates');
    const schema = getTemplate('fink')!.paramSchema;
    const d = defaultParams(schema);
    expect(d.woodSplice).toBe(true);
    expect(d.woodSpliceStockFt).toBe('20');
    expect(d.woodSpliceType).toBe('plate');
    expect(schema.properties.woodSplice!.visibleWhen).toEqual({ param: 'material', equals: 'wood' });
  });

  it('a steel truss has no wood splices', () => {
    const r = make({ material: 'steel' });
    expect(r.data.woodSplices).toHaveLength(0);
  });
});
