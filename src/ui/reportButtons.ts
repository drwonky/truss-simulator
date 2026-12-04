/**
 * "Download report (PDF)" and "Download data (JSON)" buttons. The report is built from the app's
 * current inputs when a button is pressed (buildReport is pure), the PDF code is loaded on demand,
 * and the file goes to the browser's download as a Blob (works on touch devices too).
 */
import { buildReport, reportFileName, type ReportInput } from '@/report/data';
import { reportToJson } from '@/report/json';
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
  const status = el('span', { class: 'report-status', role: 'status' });
  root.append(pdf, json, status);
  container.append(root);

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
