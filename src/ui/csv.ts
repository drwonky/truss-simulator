import { memberName } from '@/model/numbering';
import type { AnalysisRun, ComboResult, EnvelopeRow, MemberResult } from '@/analysis/types';
import type { MemberRole } from '@/model/types';

export const ENVELOPE_VIEW = 'envelope';

export const ROLE_LABEL: Record<MemberRole, string> = { topChord: 'TC', bottomChord: 'BC', web: 'Web' };

/** Quote a CSV field when it holds a comma, quote, CR or LF. */
export function csvEscape(v: string | number): string {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Governing combination label(s) for an envelope row. */
export function governing(run: AnalysisRun, row: MemberResult | EnvelopeRow): string {
  const r = row as EnvelopeRow;
  const id = r.axial < 0 ? (r.governsCompression ?? r.governsMoment) : (r.governsTension ?? r.governsMoment);
  if (!id) return '';
  return run.combos.find((c) => c.combo.id === id)?.combo.label ?? id;
}

export function findCombo(run: AnalysisRun, view: string): ComboResult | undefined {
  return run.combos.find((c) => c.combo.id === view);
}

/** Member rows for a view ('envelope' or a combination id). Empty for a failed combination. */
export function rowsForView(run: AnalysisRun, view: string): (MemberResult | EnvelopeRow)[] {
  if (view === ENVELOPE_VIEW) return run.envelope;
  const c = findCombo(run, view);
  if (!c) throw new Error(`Unknown view "${view}"`);
  return c.members;
}

const HEADER = [
  'Member',
  'Type',
  'Section',
  'Length (in)',
  'Axial (lb, + tension)',
  'Max moment (in-lb)',
  'Max shear (lb)',
  'fa (psi)',
  'fb (psi)',
  'Governing combination',
];

/** CSV of the member table for a view; numbers are raw internal units (in, lb, psi). */
export function toCsv(run: AnalysisRun, view: string = ENVELOPE_VIEW): string {
  const lines = [HEADER.map(csvEscape).join(',')];
  for (const r of rowsForView(run, view)) {
    const gov = view === ENVELOPE_VIEW ? governing(run, r) : (findCombo(run, view)?.combo.label ?? '');
    lines.push(
      [memberName(run.ctx.truss, r.member), ROLE_LABEL[r.role], r.section, r.length, r.axial, r.moment, r.shear, r.fa, r.fb, gov]
        .map(csvEscape)
        .join(','),
    );
  }
  return lines.join('\r\n') + '\r\n';
}

/** Trigger a browser download of text content. */
export function downloadText(filename: string, text: string, mime = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
