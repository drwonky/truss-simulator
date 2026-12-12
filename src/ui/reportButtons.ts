/**
 * "Download report (PDF)", "Shop drawing (PDF)" and "Download data (JSON)" buttons, and a preview of the shop drawing's assembly sheet. The report is built from the app's
 * current inputs when a button is pressed (buildReport is pure), the PDF code is loaded on demand,
 * and the file goes to the browser's download as a Blob (works on touch devices too).
 */
import { buildReport, reportFileName, type ReportInput } from '@/report/data';
import { reportToJson } from '@/report/json';
import { buildShopDrawing, shopFileName, shopInputFromReport } from '@/report/shopDrawing';
import { commandsToSvg } from '@/report/svg';
import type { Report } from '@/report/types';
import { el } from './dom';

export interface ReportButtonsOptions {
  /** The current design, as the panels hold it. */
  getInput(): ReportInput;
}

export interface ReportButtons {
  destroy(): void;
}

declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;

/** Hand a Blob to the browser as a download. */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  // Give the browser time to start the download before the URL goes away.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function createReportButtons(container: HTMLElement, opts: ReportButtonsOptions): ReportButtons {
  const root = el('div', { class: 'report-buttons' });
  const pdf = el('button', { type: 'button', class: 'ui-button report-pdf', title: 'A PDF with the drawings, dimensions, cut list, every calculation and the checks' }, 'Download report (PDF)');
  const json = el('button', { type: 'button', class: 'ui-button report-json', title: 'The whole design as JSON: inputs, model, analysis, checks, walls' }, 'Download data (JSON)');
  const shop = el('button', { type: 'button', class: 'ui-button report-shop', title: 'The dimensioned assembly drawing and a detail sheet for every piece (lengths, saw angles, layout marks), as a PDF' }, 'Shop drawing (PDF)');
  const status = el('span', { class: 'report-status', role: 'status' });
  root.append(pdf, shop, json, status);
  container.append(root);
  // Preview of the assembly sheet, made when the section is opened (it runs the whole design once).
  const preview = el('details', { class: 'shop-preview' });
  const view = el('div', { class: 'shop-preview-view' });
  const refresh = el('button', { type: 'button', class: 'ui-button shop-preview-refresh', title: 'Draw the assembly sheet again from the current design' }, 'Refresh preview');
  preview.append(el('summary', {}, 'Preview the shop drawing (assembly sheet)'), refresh, view);
  container.append(preview);

  const make = (): { report: Report; input: ReportInput } | null => {
    const input = { ...opts.getInput(), appVersion: __APP_VERSION__, appCommit: __APP_COMMIT__ };
    const result = buildReport(input);
    if (!result.ok) {
      status.textContent = `Cannot make a report: ${result.error}`;
      return null;
    }
    return { report: result.report, input };
  };

  let busy = false;
  const run = async (button: HTMLButtonElement, work: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    pdf.disabled = true;
    shop.disabled = true;
    refresh.disabled = true;
    json.disabled = true;
    button.setAttribute('aria-busy', 'true');
    status.textContent = 'Preparing the report...';
    // Let the browser paint the message before the (synchronous) calculation starts.
    await new Promise<void>((r) => setTimeout(r, 30));
    try {
      await work();
    } catch (e) {
      status.textContent = `The report could not be made: ${(e as Error).message}`;
    } finally {
      busy = false;
      pdf.disabled = false;
      shop.disabled = false;
      refresh.disabled = false;
      json.disabled = false;
      button.removeAttribute('aria-busy');
    }
  };

  pdf.addEventListener('click', () =>
    void run(pdf, async () => {
      const made = make();
      if (!made) return;
      const { buildPdf } = await import('@/report/pdf');
      const bytes = await buildPdf(made.report);
      downloadBlob(reportFileName(made.report, 'pdf'), new Blob([bytes as BlobPart], { type: 'application/pdf' }));
      status.textContent = `Downloaded ${reportFileName(made.report, 'pdf')}`;
    }),
  );
  shop.addEventListener('click', () =>
    void run(shop, async () => {
      const made = make();
      if (!made) return;
      const { buildShopPdf } = await import('@/report/shopPdf');
      const bytes = await buildShopPdf(made.report);
      downloadBlob(shopFileName(made.report), new Blob([bytes as BlobPart], { type: 'application/pdf' }));
      status.textContent = `Downloaded ${shopFileName(made.report)}`;
    }),
  );
  const draw = (): Promise<void> =>
    run(refresh, async () => {
      const made = make();
      if (!made) return;
      const drawing = buildShopDrawing(shopInputFromReport(made.report));
      const sheet = drawing.sheets[0];
      view.innerHTML = sheet ? commandsToSvg(sheet.commands, drawing.width, drawing.height) : '';
      status.textContent = sheet ? `Shop drawing preview: assembly sheet 1 of ${drawing.sheets.length}` : 'Nothing to draw';
    });
  preview.addEventListener('toggle', () => {
    if (preview.open) void draw();
  });
  refresh.addEventListener('click', () => void draw());
  json.addEventListener('click', () =>
    void run(json, async () => {
      const made = make();
      if (!made) return;
      downloadBlob(reportFileName(made.report, 'json'), new Blob([reportToJson(made.report, made.input)], { type: 'application/json' }));
      status.textContent = `Downloaded ${reportFileName(made.report, 'json')}`;
    }),
  );
  return {
    destroy() {
      root.remove();
    },
  };
}
