import { formatAngle, formatLength, formatPercent } from '@/units';
import type { DslProgram, MemberDef, NodeDef, NodeExpr, Position, Primitive } from './ast';

/** Print a length precisely enough to survive a round trip (6 decimals of an inch). */
const len = (inches: number): string => formatLength(inches, { decimals: 6 });

function printPosition(p: Position): string {
  return p.kind === 'percent' ? formatPercent(p.value, 8) : len(p.value);
}

function printPrimitive(p: Primitive): string {
  switch (p.kind) {
    case 'ray':
      return `ray(${p.from}, ${formatAngle(p.angle, 8)})`;
    case 'line':
      return `line(${p.a}, ${p.b})`;
    case 'chord':
      return `chord(${p.name})`;
  }
}

export function printNodeExpr(e: NodeExpr): string {
  switch (e.kind) {
    case 'support':
      return `support(${e.side})`;
    case 'apex':
      return 'apex';
    case 'onChord':
      return `onChord(${e.chord}, ${e.from !== undefined ? `from=${e.from}, ` : ''}${printPosition(e.position)})`;
    case 'intersect':
      return `intersect(${printPrimitive(e.a)}, ${printPrimitive(e.b)})`;
    case 'at':
      return `at(x=${len(e.x)}, y=${len(e.y)})`;
  }
}

export function printNodeDef(n: NodeDef, pad = 0): string {
  return `${n.id.padEnd(pad)} = ${printNodeExpr(n.expr)}`;
}

export function printMemberDef(m: MemberDef, pad = 0): string {
  const opts: string[] = [];
  if (m.section) opts.push(`section=${m.section}`);
  if (m.lumber) opts.push(`lumber=${m.lumber}`);
  if (m.role) opts.push(`role=${m.role}`);
  return `${m.kind.padEnd(5)} ${`${m.id}:`.padEnd(pad + 1)} ${m.nodes.join(' - ')}${opts.length ? ' ' + opts.join(' ') : ''}`;
}

/**
 * Print a program as node-language text: node definitions, a blank line, then members.
 * parseDsl(printDsl(p)) gives back an equal program (comments and locations are not kept).
 */
export function printDsl(program: DslProgram): string {
  const nodePad = Math.max(0, ...program.nodes.map((n) => n.id.length));
  const memberPad = Math.max(0, ...program.members.map((m) => m.id.length));
  const nodes = program.nodes.map((n) => printNodeDef(n, nodePad));
  const members = program.members.map((m) => printMemberDef(m, memberPad));
  return [...nodes, ...(nodes.length && members.length ? [''] : []), ...members].join('\n') + '\n';
}

/** Strip parser-only fields (locations, references) so two programs can be compared by value. */
export function stripLocations(program: DslProgram): DslProgram {
  return {
    nodes: program.nodes.map(({ id, expr }) => ({ id, expr })),
    members: program.members.map(({ loc: _loc, refs: _refs, ...rest }) => rest),
  };
}
