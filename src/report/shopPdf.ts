/**
 * PDF output of the shop drawing (shopDrawing.ts): one Letter landscape page per sheet, drawn from
 * the sheets' DrawCommands, either as a document of its own (the "Shop drawing (PDF)" button) or
 * appended to the full report (pdf.ts). jsPDF and the command renderer are loaded on demand.
 */
import type { jsPDF } from 'jspdf';
import { PAGE_H, PAGE_W } from './shopCanvas';
import { buildShopDrawing, shopInputFromReport, type ShopDrawing } from './shopDrawing';
import type { Report, ReportDrawing } from './types';

/** drawCommandsPdf of pdf.ts, passed in so the two modules do not import each other. */
export type DrawCommandsFn = (doc: jsPDF, d: ReportDrawing, box: { x: number; y: number; w: number; h: number }) => void;

/**
 * Draw every sheet; the first on the current page of `doc` (which must be empty), each further one
 * on the page `nextPage()` adds.
 */
export function drawShopSheets(doc: jsPDF, shop: ShopDrawing, draw: DrawCommandsFn, nextPage: () => void): void {
  shop.sheets.forEach((sheet, i) => {
    if (i > 0) nextPage();
    // Sheets are in page points: a box 4 pt larger than the page on every side draws them at scale 1.
    draw(doc, { commands: sheet.commands, bounds: { x0: 0, y0: 0, x1: PAGE_W, y1: PAGE_H } }, { x: -4, y: -4, w: PAGE_W + 8, h: PAGE_H + 8 });
  });
}

/** The shop drawing of a report as a PDF of its own. */
export async function buildShopPdf(report: Report, options: { compress?: boolean } = {}): Promise<Uint8Array> {
  const { jsPDF: JsPDF } = await import('jspdf');
  const { drawCommandsPdf } = await import('./pdf');
  const doc = new JsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter', compress: options.compress ?? true, floatPrecision: 3 });
  doc.setProperties({
    title: `${report.meta.templateName} truss shop drawing`,
    subject: 'Truss shop drawing: assembly, piece schedule and piece details',
    author: report.meta.appName,
    creator: `${report.meta.appName} ${report.meta.appVersion}`,
    keywords: 'truss, shop drawing, cut list',
  });
  const shop = buildShopDrawing(shopInputFromReport(report));
  if (shop.sheets.length === 0) throw new Error('There are no pieces to draw');
  drawShopSheets(doc, shop, drawCommandsPdf, () => doc.addPage('letter', 'landscape'));
  return new Uint8Array(doc.output('arraybuffer'));
}
