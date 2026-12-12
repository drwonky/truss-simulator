import { describe, expect, it } from 'vitest';
import { defaultLoadInputs } from '@/loads';
import { buildReport, type ReportInput } from '@/report/data';
import { reportToObject } from '@/report/json';
import { ascii, buildPdf } from '@/report/pdf';
import type { ReportBlock, Report } from '@/report/types';
import { stockLengthFt } from '@/report/cuts';
import { riseToAngle } from '@/units';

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

  it('lumber stock lengths are unchanged', () => {
    expect(stockLengthFt(100)).toBe(8 + 2);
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
      expect([20, null]).toContain(p.stockFt);
      expect(p.steel!.bar).toBeGreaterThan(0);
    }
    const first = table(report, 'cutlist')!.rows[0]!;
    expect(first[1]).toMatch(/HSS 2x3x11ga/);
    expect(first[2]).toBe('A500 Gr. C');
  });

  it('flags a bottom chord longer than the stock on a 28 ft truss, with the 24 ft hint at 20 ft stock', () => {
    const over = report.data.cutList.filter((p) => p.stockFt === null);
    expect(over.length).toBeGreaterThan(0);
    const rows = table(report, 'cutlist')!.rows;
    expect(rows.some((r) => /longer than 20 ft stock, use 24 ft stock or splice|splice or special order/.test(r[r.length - 1]!))).toBe(true);
    const plan = table(report, 'cutting-plan')!;
    expect(plan.rows.some((r) => /use 24 ft stock or splice|splice or special order/.test(r[r.length - 1]!))).toBe(true);
    expect(plan.status!.some((s) => s === 'fail')).toBe(true);
  });

  it('the cut list names the bar of each piece; the summary adds up the plan', () => {
    const rows = table(report, 'cutlist')!.rows;
    expect(rows.some((r) => /^Bar \d+ \(20 ft\)$/.test(r[r.length - 1]!))).toBe(true);
    const st = report.data.steel!;
    const plan = table(report, 'cutting-plan')!;
    expect(plan.rows.length).toBe(st.bars.length);
    const take = table(report, 'takeoff-steel')!;
    expect(take.rows.reduce((a, r) => a + Number(r[3]), 0)).toBe(st.bars.length);
    expect(st.bars.flatMap((b) => b.pieceIds).sort()).toEqual(report.data.cutList.map((p) => p.id).sort());
    const o = reportToObject(report, input) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(o.steel.weights.bars.length).toBe(st.bars.length);
    expect(o.steel.weights.kerfIn).toBe(0.125);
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

describe('steel cutting plan: scissor, 20 ft span, 8.5/12 top, 4/12 bottom, HSS 2x3 chords, 1x2 webs', () => {
  const plan = (stock: string, over: Record<string, unknown> = {}) => {
    const { report, input } = make({ templateId: 'scissor', params: { material: 'steel', span: 240, pitch: riseToAngle(8.5), bottomPitch: riseToAngle(4), steelStockFt: stock, ...over } });
    return { report, input, bars: report.data.steel!.bars };
  };

  it('20 ft stock: two top chord pieces and two bottom chord pieces need 4 bars of 2x3, all webs fit one bar of 1x2', () => {
    const { report, bars } = plan('20');
    const pieces = report.data.cutList;
    expect(pieces.filter((p) => p.role === 'topChord')).toHaveLength(2);
    expect(pieces.filter((p) => p.role === 'bottomChord')).toHaveLength(2);
    const chordBars = bars.filter((b) => b.tube.startsWith('HSS 2x3'));
    const webBars = bars.filter((b) => b.tube.startsWith('HSS 1x2'));
    expect(chordBars).toHaveLength(4);
    expect(chordBars.every((b) => b.pieceIds.length === 1)).toBe(true);
    expect(webBars).toHaveLength(1);
    expect(webBars[0]!.pieceIds).toHaveLength(5);
    expect(webBars[0]!.usedIn).toBeLessThan(240);
  });

  it('24 ft stock: the two bottom chord pieces share a bar', () => {
    const { bars } = plan('24');
    const chordBars = bars.filter((b) => b.tube.startsWith('HSS 2x3'));
    expect(chordBars).toHaveLength(3);
    expect(chordBars.some((b) => b.pieceIds.length === 2)).toBe(true);
    for (const b of bars) expect(b.stockIn).toBe(288);
  });

  it('stock length and kerf do not change the geometry or the analysis', () => {
    const a = plan('20', { steelKerf: 0 }).report;
    const b = plan('24', { steelKerf: 0.25 }).report;
    expect(b.data.cutList.map((p) => p.longPoint)).toEqual(a.data.cutList.map((p) => p.longPoint));
    expect(b.data.steel!.tubeWeightLb).toBeCloseTo(a.data.steel!.tubeWeightLb, 9);
    expect(JSON.stringify(b.data.checks.members)).toBe(JSON.stringify(a.data.checks.members));
  });

  it('round-trips the settings through the report JSON', () => {
    const { report, input } = plan('24', { steelKerf: 0.1875 });
    const o = reportToObject(report, input) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(o.input.params.steelStockFt).toBe('24');
    expect(o.input.params.steelKerf).toBe(0.1875);
    expect(o.steel.weights.stockFt).toBe(24);
    expect(o.steel.weights.kerfIn).toBe(0.1875);
  });
});
