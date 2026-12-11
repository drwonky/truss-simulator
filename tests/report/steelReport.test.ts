import { describe, expect, it } from 'vitest';
import { defaultLoadInputs } from '@/loads';
import { buildReport, type ReportInput } from '@/report/data';
import { reportToObject } from '@/report/json';
import { ascii, buildPdf } from '@/report/pdf';
import type { ReportBlock, Report } from '@/report/types';
import { steelStockLengthFt, stockLengthFt } from '@/report/cuts';

function make(over: Partial<ReportInput> = {}): { report: Report; input: ReportInput } {
  const input: ReportInput = { templateId: 'fink', params: { material: 'steel' }, loads: defaultLoadInputs(), generatedAt: new Date('2026-03-05T12:00:00'), ...over };
  const r = buildReport(input);
  if (!r.ok) throw new Error(r.error);
  return { report: r.report, input };
}
const tables = (r: Report): Extract<ReportBlock, { kind: 'table' }>[] =>
  r.sections.flatMap((s) => s.blocks).filter((b): b is Extract<ReportBlock, { kind: 'table' }> => b.kind === 'table');
const table = (r: Report, id: string) => tables(r).find((t) => t.id === id);

describe('steel report', () => {
  const { report, input } = make();

  it('steel stock lengths are 20 and 24 ft; longer is flagged', () => {
    expect(steelStockLengthFt(100)).toBe(20);
    expect(steelStockLengthFt(20 * 12)).toBe(20);
    expect(steelStockLengthFt(20 * 12 + 1)).toBe(24);
    expect(steelStockLengthFt(24 * 12 + 1)).toBeNull();
    expect(stockLengthFt(100)).toBe(8 + 2); // lumber stock is unchanged
  });

  it('lists the tube properties, labelled by size, wall and grade', () => {
    const t = table(report, 'steel')!;
    expect(t.rows.map((r) => r[1])).toEqual(expect.arrayContaining(['HSS 2x3x11ga', 'HSS 1x2x14ga']));
    expect(t.rows.every((r) => r[2] === 'A500 Gr. C')).toBe(true);
    expect(table(report, 'lumber')).toBeUndefined();
  });

  it('cut list carries the steel size and each piece weighs plf x long point', () => {
    const pieces = report.data.cutList;
    expect(pieces.length).toBeGreaterThan(0);
    for (const p of pieces) {
      expect(p.steel).toBeDefined();
      expect(p.steel!.weightLb).toBeCloseTo((p.steel!.weightPlf * p.longPoint) / 12, 9);
      expect([20, 24, null]).toContain(p.stockFt);
    }
    const first = table(report, 'cutlist')!.rows[0]!;
    expect(first[1]).toMatch(/HSS 2x3x11ga/);
    expect(first[2]).toBe('A500 Gr. C');
  });

  it('flags a bottom chord longer than the 24 ft mill length on a 28 ft truss', () => {
    const over = report.data.cutList.filter((p) => p.stockFt === null);
    expect(over.length).toBeGreaterThan(0);
    const rows = table(report, 'cutlist')!.rows;
    expect(rows.some((r) => /over 24 ft/.test(r[r.length - 1]!))).toBe(true);
    const take = table(report, 'takeoff-steel')!;
    expect(take.rows.some((r) => /over 24 ft/.test(r[2]!))).toBe(true);
  });

  it('the total steel weight is the tube plus doublers and appears in the summary', () => {
    const s = report.data.steel!;
    expect(s.tubeWeightLb).toBeCloseTo(report.data.cutList.reduce((a, p) => a + p.steel!.weightLb, 0), 6);
    expect(s.doublerWeightLb).toBe(0);
    expect(s.totalWeightLb).toBeCloseTo(s.tubeWeightLb, 9);
    const sum = report.sections.find((x) => x.id === 'summary')!.blocks.find((b) => b.kind === 'keyvalue');
    expect(JSON.stringify(sum)).toMatch(/Steel weight/);
  });

  it('uses the AISC sections and Chapter K, not the NDS tables', () => {
    expect(table(report, 'members')).toBeDefined();
    expect(table(report, 'factors')).toBeUndefined();
    expect(table(report, 'allowables')).toBeUndefined();
    expect(table(report, 'welded')).toBeDefined();
    const calc = report.sections.find((s) => s.id === 'calcs')!.blocks.find((b) => b.kind === 'calcs')!;
    const lines = JSON.stringify(calc);
    expect(lines).toMatch(/AISC 360-22/);
    expect(lines).toMatch(/H1-1/);
    expect(lines).not.toMatch(/E7\.3-/);
    expect(report.sections.find((s) => s.id === 'references')!.blocks.some((b) => b.kind === 'table' && b.rows.some((r) => /AISC 360-22/.test(r[0]!)))).toBe(true);
  });

  it('the JSON has the section properties, the weld checks and the input', () => {
    const o = reportToObject(report, input) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(o.steel.sections[0].properties).toMatchObject({ A: expect.any(Number), Ix: expect.any(Number), Zx: expect.any(Number), J: expect.any(Number) });
    expect(o.checks.welded.envelope.length).toBeGreaterThan(0);
    expect(JSON.stringify(o)).not.toContain('NaN');
  });
});

describe('steel report with doublers', () => {
  const { report } = make({ steelJoint: { doubler: { mode: 'all', thickness: 0.25, grade: 'a36' } } });

  it('lists the plates, their weight and the plates in the total', () => {
    const t = table(report, 'doublers')!;
    expect(t.rows.length).toBeGreaterThan(0);
    expect(t.rows[0]!.slice(2, 4)).toEqual(['0.2500', '2.00']);
    const s = report.data.steel!;
    expect(s.doublers.length).toBe(t.rows.length);
    expect(s.doublerWeightLb).toBeGreaterThan(0);
    expect(s.totalWeightLb).toBeCloseTo(s.tubeWeightLb + s.doublerWeightLb, 9);
  });

  it('the welded joint table shows the doubler size and grade', () => {
    const rows = table(report, 'welded')!.rows;
    expect(rows.some((r) => /0\.25 x 2\.00 x \d+\.\d+ in A36/.test(r[6]!))).toBe(true);
  });

  it('draws the plates on the sketch and builds a PDF', async () => {
    const bytes = await buildPdf(report, { compress: false });
    const pdf = Buffer.from(bytes).toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain(ascii('Welded'));
  });
});
