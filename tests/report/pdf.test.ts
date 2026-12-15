import { describe, expect, it } from 'vitest';
import { defaultLoadInputs } from '@/loads';
import { builtInTemplates } from '@/templates';
import { buildReport, type ReportInput } from '@/report/data';
import { ascii, buildPdf } from '@/report/pdf';
import type { Report } from '@/report/types';

function make(input: Partial<ReportInput> = {}): Report {
  const r = buildReport({ templateId: 'fink', params: {}, loads: defaultLoadInputs(), appVersion: '9.9.9', appCommit: 'abc1234', generatedAt: new Date('2026-03-05T12:00:00'), ...input });
  if (!r.ok) throw new Error(r.error);
  return r.report;
}

/** The PDF as text, with the string escapes of parentheses undone. */
const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1').replace(/\\([()])/g, '$1');
const pageCount = (pdf: string): number => (pdf.match(/\/Type \/Page\b(?!s)/g) ?? []).length;

describe('buildPdf', () => {
  it('makes a non-empty Letter landscape PDF with page numbers, the title block and every section', async () => {
    const bytes = await buildPdf(make(), { compress: false });
    const pdf = text(bytes);
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(bytes.length).toBeGreaterThan(50_000);
    const pages = pageCount(pdf);
    expect(pages).toBeGreaterThanOrEqual(15);
    expect(pdf).toMatch(/\/MediaBox \[0 0 792\.? 612\.?\]/);
    expect(pdf.includes(`Page 1 of ${pages}`)).toBe(true);
    expect(pdf.includes(`Page ${pages} of ${pages}`)).toBe(true);
    for (const t of [
      'Fink truss design report',
      'Roof Truss Simulator, version 9.9.9 (build abc1234). Generated 2026-03-05.',
      'NOT a sealed',
      'Design inputs',
      'Dimensioned drawing',
      'Dimensions and cut list',
      'Analysis results',
      'Design checks',
      'Member calculations',
      'Walls & Beams',
      'Progressive failure',
      'Method, limits and code references',
      'NDS 2024',
      'ANSI/TPI 1',
      'ASCE/SEI 7-22',
      'Material take-off for one truss',
    ]) {
      expect(pdf.includes(t), t).toBe(true);
    }
  }, 60_000);

  it('compressed output is smaller and still a PDF', async () => {
    const r = make();
    const plain = await buildPdf(r, { compress: false });
    const packed = await buildPdf(r);
    expect(packed.length).toBeLessThan(plain.length);
    expect(text(packed).startsWith('%PDF-')).toBe(true);
  }, 60_000);

  it('draws the drawings as vectors (path operators), not images', async () => {
    const pdf = text(await buildPdf(make(), { compress: false }));
    expect(pdf).not.toMatch(/\/Subtype \/Image/);
    expect((pdf.match(/ l\n/g) ?? []).length).toBeGreaterThan(500);
  }, 60_000);

  it('long tables continue on the next page and repeat their header', async () => {
    const r = make({ templateId: 'fink', params: { webs: 9 } });
    const pdf = text(await buildPdf(r, { compress: false }));
    expect(pdf.includes('Member forces by load combination (continued)')).toBe(true);
    // The header row is drawn again on every continuation page.
    const heads = pdf.match(/\(Max shear \(lb\)\) Tj/g) ?? [];
    expect(heads.length).toBeGreaterThanOrEqual(2);
  }, 60_000);

  it('every template makes a PDF', async () => {
    for (const t of builtInTemplates) {
      const bytes = await buildPdf(make({ templateId: t.id }));
      expect(text(bytes).startsWith('%PDF-'), t.id).toBe(true);
      expect(bytes.length, t.id).toBeGreaterThan(30_000);
    }
  }, 120_000);

  it('bolted design and its failure sequence are in the PDF', async () => {
    const r = make({ connection: 'bolted', bolt: { diameter: 0.5, perPiece: 1, plateThickness: 0.1875 } });
    const pdf = text(await buildPdf(r, { compress: false }));
    expect(pdf.includes('Bolted joints')).toBe(true);
    expect(pdf).toMatch(/lets go|breaks in|snaps in|crushes in/);
  }, 60_000);
});

describe('ascii', () => {
  it('keeps Latin-1 and replaces what the standard PDF fonts cannot show', () => {
    expect(ascii('3 ° × ≤ ∞ Kθ →')).toBe('3 ° × <= inf Ktheta ->');
    expect(ascii('中')).toBe('?');
  });
});
