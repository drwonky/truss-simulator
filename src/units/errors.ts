/** Thrown by the parse* functions when text is not a valid quantity. */
export class UnitParseError extends Error {
  constructor(
    message: string,
    /** The original input text. */
    readonly input: string,
    /** Zero-based character offset in `input` where the problem was found. */
    readonly position = 0,
  ) {
    super(message);
    this.name = 'UnitParseError';
  }
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: UnitParseError };

/** Wrap a throwing parser into a Result-returning one. */
export function tryParse<T>(fn: () => T): ParseResult<T> {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    if (e instanceof UnitParseError) return { ok: false, error: e };
    throw e;
  }
}
