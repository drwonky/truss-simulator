import type { Diagnostic } from '@/model/diagnostics';
import { DiagnosticError, hasErrors } from '@/model/diagnostics';
import { SECTION_IDS } from '@/model/validate';
import type { SectionId } from '@/model/types';
import { UnitParseError, parseAngle, parseLength, parsePercent } from '@/units';
import type { DslProgram, MemberDef, NodeDef, NodeExpr, Position, Primitive, SourceLoc } from './ast';
import { NODE_FUNCTIONS } from './ast';

export interface ParseResult {
  /** Everything that parsed; lines with errors are skipped. */
  program: DslProgram;
  diagnostics: Diagnostic[];
}

class LineError extends Error {
  constructor(
    message: string,
    /** 0-based start offset in the line. */
    readonly start: number,
    readonly end: number,
    readonly code = 'syntax',
  ) {
    super(message);
  }
}

const IDENT = /[A-Za-z_][A-Za-z0-9_]*/y;

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) (dp[0] as number[])[j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      (dp[i] as number[])[j] = Math.min(
        (dp[i - 1] as number[])[j]! + 1,
        (dp[i] as number[])[j - 1]! + 1,
        (dp[i - 1] as number[])[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return (dp[a.length] as number[])[b.length] as number;
}

/** Closest candidate to `word` (case-insensitive edit distance <= 2), or undefined. */
export function suggest(word: string, candidates: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestD = 3;
  for (const c of candidates) {
    const d = levenshtein(word.toLowerCase(), c.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

const didYouMean = (word: string, candidates: readonly string[]): string => {
  const s = suggest(word, candidates);
  return s ? ` (did you mean "${s}"?)` : '';
};

class LineParser {
  i = 0;
  readonly refs: Record<string, SourceLoc> = {};

  constructor(
    readonly s: string,
    readonly lineNo: number,
  ) {}

  loc(start: number, end: number): SourceLoc {
    return { line: this.lineNo, column: start + 1, endColumn: end + 1 };
  }

  fail(message: string, start = this.i, end = Math.max(start + 1, this.i + 1), code?: string): never {
    throw new LineError(message, start, end, code);
  }

  skipWs(): void {
    while (this.i < this.s.length && /[ \t]/.test(this.s[this.i] as string)) this.i++;
  }

  atEnd(): boolean {
    this.skipWs();
    return this.i >= this.s.length;
  }

  peek(): string {
    return this.s[this.i] ?? '';
  }

  describeHere(): string {
    return this.i >= this.s.length ? 'end of line' : `"${this.s.slice(this.i).split(/[\s,()]/)[0] || this.s[this.i]}"`;
  }

  ident(what: string): { name: string; start: number } {
    this.skipWs();
    IDENT.lastIndex = this.i;
    const m = IDENT.exec(this.s);
    if (!m) this.fail(`Expected ${what} but found ${this.describeHere()}`);
    const start = this.i;
    this.i += m[0].length;
    return { name: m[0], start };
  }

  /** A node or chord name reference; remembers where it was written. */
  ref(what: string): string {
    const { name, start } = this.ident(what);
    if (!(name in this.refs)) this.refs[name] = this.loc(start, this.i);
    return name;
  }

  expect(ch: string, context: string): void {
    this.skipWs();
    if (this.peek() !== ch) this.fail(`Expected "${ch}" ${context} but found ${this.describeHere()}`);
    this.i++;
  }

  tryChar(ch: string): boolean {
    this.skipWs();
    if (this.peek() === ch) {
      this.i++;
      return true;
    }
    return false;
  }

  /** Raw text up to the next top-level "," or ")" (not consumed). */
  raw(what: string): { text: string; start: number; end: number } {
    this.skipWs();
    const start = this.i;
    let depth = 0;
    while (this.i < this.s.length) {
      const ch = this.s[this.i] as string;
      if (ch === '(') depth++;
      else if (ch === ')') {
        if (depth === 0) break;
        depth--;
      } else if (ch === ',' && depth === 0) break;
      this.i++;
    }
    const text = this.s.slice(start, this.i).trim();
    if (text === '') this.fail(`Expected ${what} but found ${this.describeHere()}`, start);
    return { text, start, end: start + text.length };
  }

  length(noun: string): number {
    const r = this.raw(`a ${noun}`);
    return this.convert(r, () => parseLength(r.text), noun);
  }

  convert<T>(r: { text: string; start: number; end: number }, fn: () => T, what: string): T {
    try {
      return fn();
    } catch (e) {
      if (e instanceof UnitParseError) {
        const at = Math.min(r.end - 1, r.start + e.position);
        throw new LineError(`Invalid ${what} "${r.text}": ${e.message}`, at, Math.max(at + 1, r.end), 'bad-quantity');
      }
      throw e;
    }
  }

  position(): Position {
    const r = this.raw('a position (a percentage like 50% or a length like 6\'-0")');
    if (r.text.endsWith('%')) {
      return { kind: 'percent', value: this.convert(r, () => parsePercent(r.text), 'percentage') };
    }
    if (/^[+-]?[\d.]+$/.test(r.text)) {
      this.fail(
        `Position "${r.text}" needs a unit: write ${r.text}% for a percentage of the chord, or a length such as ${r.text}" or ${r.text}'`,
        r.start,
        r.end,
        'missing-unit',
      );
    }
    return { kind: 'length', value: this.convert(r, () => parseLength(r.text), 'position') };
  }

  primitive(): Primitive {
    const { name, start } = this.ident('ray(...), line(...) or chord(...)');
    this.expect('(', `after "${name}"`);
    let prim: Primitive;
    switch (name) {
      case 'ray': {
        const from = this.ref('a node name');
        this.expect(',', 'after the ray origin');
        const r = this.raw('an angle such as 60°');
        const angle = this.convert(r, () => parseAngle(r.text), 'angle');
        prim = { kind: 'ray', from, angle };
        break;
      }
      case 'line': {
        const a = this.ref('a node name');
        this.expect(',', 'between the two nodes of line(...)');
        const b = this.ref('a node name');
        prim = { kind: 'line', a, b };
        break;
      }
      case 'chord': {
        prim = { kind: 'chord', name: this.ref('a chord name') };
        break;
      }
      default:
        this.fail(`Unknown shape "${name}"; use ray(...), line(...) or chord(...)${didYouMean(name, ['ray', 'line', 'chord'])}`, start, start + name.length, 'unknown-function');
    }
    this.expect(')', `to close ${name}(...)`);
    return prim;
  }

  expr(): NodeExpr {
    const { name, start } = this.ident(`a node definition such as ${NODE_FUNCTIONS.join(', ')}`);
    const nameEnd = this.i;
    this.skipWs();
    const hasParen = this.peek() === '(';
    switch (name) {
      case 'apex': {
        if (hasParen) {
          this.i++;
          this.expect(')', 'to close apex()');
        }
        return { kind: 'apex' };
      }
      case 'support': {
        this.expect('(', 'after "support"');
        const { name: side, start: sStart } = this.ident('left or right');
        if (side !== 'left' && side !== 'right') {
          this.fail(`support(...) takes left or right, not "${side}"${didYouMean(side, ['left', 'right'])}`, sStart, sStart + side.length);
        }
        this.expect(')', 'to close support(...)');
        return { kind: 'support', side };
      }
      case 'onChord': {
        this.expect('(', 'after "onChord"');
        const chord = this.ref('a chord name');
        this.expect(',', 'after the chord name');
        this.skipWs();
        let from: string | undefined;
        const save = this.i;
        IDENT.lastIndex = this.i;
        const key = IDENT.exec(this.s);
        if (key) {
          const after = this.s.slice(this.i + key[0].length).trimStart();
          if (after.startsWith('=')) {
            if (key[0] !== 'from') {
              this.fail(`Unknown option "${key[0]}" in onChord(...); the only option is from=<node>`, this.i, this.i + key[0].length, 'unknown-option');
            }
            this.i += key[0].length;
            this.expect('=', 'after "from"');
            from = this.ref('a node name');
            this.expect(',', 'after from=<node>');
          } else {
            this.i = save;
          }
        }
        const position = this.position();
        this.expect(')', 'to close onChord(...)');
        return { kind: 'onChord', chord, ...(from !== undefined ? { from } : {}), position };
      }
      case 'intersect': {
        this.expect('(', 'after "intersect"');
        const a = this.primitive();
        this.expect(',', 'between the two shapes of intersect(...)');
        const b = this.primitive();
        this.expect(')', 'to close intersect(...)');
        return { kind: 'intersect', a, b };
      }
      case 'at': {
        this.expect('(', 'after "at"');
        const vals: Partial<Record<'x' | 'y', number>> = {};
        for (let n = 0; n < 2; n++) {
          const { name: axis, start: aStart } = this.ident('x or y');
          if (axis !== 'x' && axis !== 'y') this.fail(`at(...) takes x=... and y=..., not "${axis}"`, aStart, aStart + axis.length);
          if (vals[axis] !== undefined) this.fail(`"${axis}" given twice in at(...)`, aStart, aStart + 1);
          this.expect('=', `after "${axis}"`);
          vals[axis] = this.length(`length for ${axis}`);
          if (n === 0) this.expect(',', 'between x=... and y=...');
        }
        this.expect(')', 'to close at(...)');
        return { kind: 'at', x: vals.x as number, y: vals.y as number };
      }
      default:
        this.fail(
          `Unknown node definition "${name}"; use ${NODE_FUNCTIONS.join(', ')}${didYouMean(name, NODE_FUNCTIONS)}`,
          start,
          nameEnd,
          'unknown-function',
        );
    }
  }

  nodeDef(id: string, idStart: number): NodeDef {
    const expr = this.expr();
    if (!this.atEnd()) this.fail(`Unexpected ${this.describeHere()} after the definition of "${id}"`, this.i, this.s.length);
    return { id, expr, loc: this.loc(idStart, this.s.trimEnd().length), refs: this.refs };
  }

  memberDef(kind: 'web' | 'chord', kwStart: number): MemberDef {
    const { name: id } = this.ident('a member name');
    this.expect(':', `after member name "${id}"`);
    const nodes: string[] = [this.ref('a node name')];
    for (;;) {
      this.skipWs();
      if (this.peek() !== '-') break;
      this.i++;
      nodes.push(this.ref('a node name after "-"'));
    }
    const chainEnd = this.i;
    if (nodes.length < 2) this.fail(`Member "${id}" needs at least two nodes joined by "-"`, this.i, this.i + 1);
    if (kind === 'web' && nodes.length > 2) {
      this.fail(`A web connects exactly two nodes; "${id}" lists ${nodes.length}. Use "chord" for a chain of nodes`, kwStart, chainEnd);
    }
    const member: MemberDef = { id, kind, nodes };
    const seen = new Set<string>();
    while (!this.atEnd()) {
      const { name: key, start } = this.ident('an option such as section=2x4');
      this.expect('=', `after "${key}"`);
      this.skipWs();
      const vStart = this.i;
      const m = /[A-Za-z0-9_.-]+/y;
      m.lastIndex = this.i;
      const v = m.exec(this.s);
      if (!v) this.fail(`Expected a value after "${key}=" but found ${this.describeHere()}`);
      this.i += v[0].length;
      const value = v[0];
      if (seen.has(key)) this.fail(`Option "${key}" given twice`, start, this.i);
      seen.add(key);
      switch (key) {
        case 'section':
          if (!SECTION_IDS.includes(value as SectionId)) {
            this.fail(`Unknown section "${value}"; use one of ${SECTION_IDS.join(', ')}`, vStart, this.i, 'bad-section');
          }
          member.section = value as SectionId;
          break;
        case 'lumber':
          member.lumber = value;
          break;
        case 'role':
          if (kind !== 'chord') this.fail('role=... only applies to chords', start, this.i);
          if (value !== 'top' && value !== 'bottom') this.fail(`role must be top or bottom, not "${value}"`, vStart, this.i);
          member.role = value;
          break;
        default:
          this.fail(`Unknown option "${key}"; use section=, lumber= or role=${didYouMean(key, ['section', 'lumber', 'role'])}`, start, start + key.length, 'unknown-option');
      }
    }
    return { ...member, loc: this.loc(kwStart, this.s.trimEnd().length), refs: this.refs };
  }
}

function parseLine(text: string, lineNo: number): { node?: NodeDef; member?: MemberDef } | null {
  const hash = text.indexOf('#');
  const code = hash >= 0 ? text.slice(0, hash) : text;
  if (code.trim() === '') return null;
  const p: LineParser = new LineParser(code.replace(/\r$/, ''), lineNo);
  p.skipWs();
  const { name: first, start } = p.ident('a node name, "web" or "chord"');
  p.skipWs();
  if (p.peek() === '=') {
    p.i++;
    return { node: p.nodeDef(first, start) };
  }
  if (first === 'web' || first === 'chord') return { member: p.memberDef(first, start) };
  p.fail(
    `Expected "=" after node name "${first}" (to define a node) — or start the line with "web" or "chord" to define a member${didYouMean(first, ['web', 'chord'])}`,
    p.i,
    p.i + 1,
  );
}

/**
 * Parse node-language text. Errors do not stop parsing: every bad line yields a diagnostic with
 * 1-based line/column and the remaining lines are still parsed.
 */
export function parseDsl(text: string): ParseResult {
  const program: DslProgram = { nodes: [], members: [] };
  const diagnostics: Diagnostic[] = [];
  text.split('\n').forEach((line, idx) => {
    try {
      const r = parseLine(line, idx + 1);
      if (r?.node) program.nodes.push(r.node);
      if (r?.member) program.members.push(r.member);
    } catch (e) {
      if (!(e instanceof LineError)) throw e;
      diagnostics.push({
        severity: 'error',
        code: e.code,
        message: e.message,
        line: idx + 1,
        column: e.start + 1,
        endColumn: e.end + 1,
      });
    }
  });
  return { program, diagnostics };
}

/** Parse and throw a DiagnosticError (message includes line and column) if there are errors. */
export function parseDslOrThrow(text: string): DslProgram {
  const { program, diagnostics } = parseDsl(text);
  if (hasErrors(diagnostics)) throw new DiagnosticError(diagnostics, 'Cannot parse node description');
  return program;
}
