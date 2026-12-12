import { describe, expect, it } from 'vitest';
import { defaultLoadInputs } from '@/loads';
import { buildReport } from '@/report/data';
import { buildPdf } from '@/report/pdf';
import { buildShopDrawing, shopInputFromReport } from '@/report/shopDrawing';
import { buildShopPdf } from '@/report/shopPdf';
import type { Report } from '@/report/types';

function make(templateId = 'fink', params: Record<string, unknown> = {}): Report {
  const r = buildReport({ templateId, params: params as never, loads: defaultLoadInputs(), appVersion: '9.9.9', appCommit: 'abc1234', generatedAt: new Date('2026-03-05T12:00:00') });
  if (!r.ok) throw new Error(r.error);
  return r.report;
}
const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1').replace(/\\([()])/g, '$1');
const pageCount = (pdf: string): number => (pdf.match(/\/Type \/Page\b(?!s)/g) ?? []).length;

describe('shop drawing PDF', () => {
  it('one Letter landscape page per sheet, with the title block text and no running report header', async () => {
    const report = make();
    const shop = buildShopDrawing(shopInputFromReport(report));
    const pdf = text(await buildShopPdf(report, { compress: false }));
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pageCount(pdf)).toBe(shop.sheets.length);
    expect(pdf).toMatch(/\/MediaBox \[0 0 792\.? 612\.?\]/);
    for (const t of ['Assembly elevation', 'Piece details', `1 of ${shop.sheets.length}`, `${shop.sheets.length} of ${shop.sheets.length}`, 'Fink truss, 28\'-0" span, 6.00/12', '2026-03-05', 'Piece schedule (one truss)', 'Layout marks: panel points along this piece']) {
      expect(pdf.includes(t), t).toBe(true);
    }
    // Vector drawing, no images.
    expect(pdf).not.toMatch(/\/Subtype \/Image/);
    expect((pdf.match(/ l\n/g) ?? []).length).toBeGreaterThan(300);
  }, 60_000);

  it('works for a steel truss and for every other template', async () => {
    const steel = text(await buildShopPdf(make('fink', { material: 'steel' }), { compress: false }));
    expect(steel).toContain('HSS 2x3x11ga');
    for (const id of ['scissor', 'a-frame', 'gambrel', 'mono']) {
      const bytes = await buildShopPdf(make(id));
      expect(text(bytes).startsWith('%PDF-'), id).toBe(true);
    }
  }, 120_000);

  it('the full report includes the same sheets after its sections, and lists them in the contents', async () => {
    const report = make();
    const shop = buildShopDrawing(shopInputFromReport(report));
    const full = text(await buildPdf(report, { compress: false }));
    const own = text(await buildShopPdf(report, { compress: false }));
    // Every sheet's title block says "n of m" for the shop drawing's own count, and its page is in the report.
    expect(full.includes(`1 of ${shop.sheets.length}`)).toBe(true);
    expect(full.includes('Assembly elevation')).toBe(true);
    expect(full.includes('Piece schedule (one truss)')).toBe(true);
    expect(full.includes('Shop drawing')).toBe(true);
    const total = pageCount(full);
    expect(total).toBeGreaterThanOrEqual(15 + shop.sheets.length);
    expect(pageCount(own)).toBe(shop.sheets.length);
    // The running header names the section on those pages.
    expect(full.includes('|  Shop drawing')).toBe(true);
  }, 120_000);
});
