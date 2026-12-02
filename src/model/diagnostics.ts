/** A located problem found while parsing, resolving, building or validating a truss. */
export interface Diagnostic {
  severity: 'error' | 'warning';
  /** Stable machine-readable code, e.g. 'duplicate-node'. */
  code: string;
  message: string;
  /** 1-based source position when the problem comes from node-language text. */
  line?: number;
  column?: number;
  endColumn?: number;
  /** Ids of the nodes/members/supports involved, when known. */
  ids?: string[];
}

export const hasErrors = (diagnostics: readonly Diagnostic[]): boolean =>
  diagnostics.some((d) => d.severity === 'error');

export const errorsOf = (diagnostics: readonly Diagnostic[]): Diagnostic[] =>
  diagnostics.filter((d) => d.severity === 'error');

export const warningsOf = (diagnostics: readonly Diagnostic[]): Diagnostic[] =>
  diagnostics.filter((d) => d.severity === 'warning');

/** "Line 3, column 12: message" (location prefix only when known). */
export function formatDiagnostic(d: Diagnostic): string {
  const where =
    d.line !== undefined ? `Line ${d.line}${d.column !== undefined ? `, column ${d.column}` : ''}: ` : '';
  return `${where}${d.message}`;
}

/** Thrown when text/definition/model has errors. Carries every diagnostic found. */
export class DiagnosticError extends Error {
  constructor(
    readonly diagnostics: Diagnostic[],
    summary?: string,
  ) {
    const errs = errorsOf(diagnostics);
    const first = errs[0] ?? diagnostics[0];
    const head = summary ?? 'Invalid truss';
    const detail = first ? `${formatDiagnostic(first)}${errs.length > 1 ? ` (and ${errs.length - 1} more)` : ''}` : '';
    super(detail ? `${head}: ${detail}` : head);
    this.name = 'DiagnosticError';
  }
}
