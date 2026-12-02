import type { Diagnostic } from '@/model/diagnostics';
import { DiagnosticError, hasErrors } from '@/model/diagnostics';
import type { Point } from '@/model/types';
import { formatAngle, formatLength } from '@/units';
import type { Envelope } from '../envelope';
import {
  GEOM_TOL,
  ON_CHORD_TOL,
  dist,
  intersectLines,
  pointAtDistance,
  polylineLength,
  projectOnPolyline,
  sub,
} from '../vec';
import type { NodeDef, NodeExpr, Primitive, SourceLoc } from './ast';
import { suggest } from './parser';

export interface ResolveResult {
  /** Resolved coordinates by node id (user definitions only; see `implicit` for envelope points). */
  points: Record<string, Point>;
  /** Ids in the order they were evaluated (dependencies first). */
  order: string[];
  diagnostics: Diagnostic[];
}

const fmt = (v: number): string => formatLength(v, { decimals: 3 });

class ResolveError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly loc?: SourceLoc,
  ) {
    super(message);
  }
}

/** Node names an expression depends on (not including chord names). */
export function expressionDependencies(e: NodeExpr): string[] {
  const prim = (p: Primitive): string[] => (p.kind === 'ray' ? [p.from] : p.kind === 'line' ? [p.a, p.b] : []);
  switch (e.kind) {
    case 'onChord':
      return e.from !== undefined ? [e.from] : [];
    case 'intersect':
      return [...prim(e.a), ...prim(e.b)];
    default:
      return [];
  }
}

type Scope = (name: string, def: NodeDef) => Point;

function chordOf(env: Envelope, name: string, def: NodeDef): Point[] {
  const poly = env.chords[name];
  if (poly) return poly;
  const names = Object.keys(env.chords);
  const hint = suggest(name, names);
  throw new ResolveError(
    `Unknown chord "${name}"${hint ? ` (did you mean "${hint}"?)` : ''}; this envelope has: ${names.join(', ')}`,
    'unknown-chord',
    def.refs?.[name] ?? def.loc,
  );
}

type Shape =
  | { kind: 'ray'; o: Point; d: Point; label: string }
  | { kind: 'line'; o: Point; d: Point; label: string }
  | { kind: 'chord'; poly: Point[]; label: string };

function shapeOf(p: Primitive, env: Envelope, scope: Scope, def: NodeDef): Shape {
  switch (p.kind) {
    case 'ray': {
      const o = scope(p.from, def);
      return {
        kind: 'ray',
        o,
        d: { x: Math.cos(p.angle), y: Math.sin(p.angle) },
        label: `ray from "${p.from}" at ${formatAngle(p.angle, 3)}`,
      };
    }
    case 'line': {
      const a = scope(p.a, def);
      const b = scope(p.b, def);
      if (dist(a, b) <= GEOM_TOL) {
        throw new ResolveError(`line(${p.a}, ${p.b}) is degenerate: both nodes are at the same point`, 'degenerate-line', def.loc);
      }
      return { kind: 'line', o: a, d: sub(b, a), label: `line(${p.a}, ${p.b})` };
    }
    case 'chord':
      return { kind: 'chord', poly: chordOf(env, p.name, def), label: `chord "${p.name}"` };
  }
}

const EPS_T = 1e-9;

interface Hit {
  point: Point;
  /** Ordering key: smaller is preferred. */
  key: number;
}

function hitsLinear(a: Shape & { kind: 'ray' | 'line' }, b: Shape & { kind: 'ray' | 'line' }): Hit[] {
  const h = intersectLines(a.o, a.d, b.o, b.d);
  if (!h) return [];
  const aLen = Math.hypot(a.d.x, a.d.y);
  const bLen = Math.hypot(b.d.x, b.d.y);
  if (a.kind === 'ray' && h.t * aLen <= GEOM_TOL) return [];
  if (b.kind === 'ray' && h.u * bLen <= GEOM_TOL) return [];
  return [{ point: h.point, key: h.t }];
}

function hitsLinearChord(l: Shape & { kind: 'ray' | 'line' }, poly: Point[]): Hit[] {
  const out: Hit[] = [];
  let acc = 0;
  const lLen = Math.hypot(l.d.x, l.d.y);
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1] as Point;
    const b = poly[i] as Point;
    const segLen = dist(a, b);
    const h = intersectLines(l.o, l.d, a, sub(b, a));
    if (h && h.u >= -EPS_T && h.u <= 1 + EPS_T && !(l.kind === 'ray' && h.t * lLen <= GEOM_TOL)) {
      out.push({ point: h.point, key: l.kind === 'ray' ? h.t * lLen : acc + Math.max(0, Math.min(1, h.u)) * segLen });
    }
    acc += segLen;
  }
  return out;
}

function hitsChordChord(pa: Point[], pb: Point[]): Hit[] {
  const out: Hit[] = [];
  let acc = 0;
  for (let i = 1; i < pa.length; i++) {
    const a = pa[i - 1] as Point;
    const b = pa[i] as Point;
    const segLen = dist(a, b);
    for (let j = 1; j < pb.length; j++) {
      const c = pb[j - 1] as Point;
      const d = pb[j] as Point;
      const h = intersectLines(a, sub(b, a), c, sub(d, c));
      if (h && h.t >= -EPS_T && h.t <= 1 + EPS_T && h.u >= -EPS_T && h.u <= 1 + EPS_T) {
        out.push({ point: h.point, key: acc + Math.max(0, Math.min(1, h.t)) * segLen });
      }
    }
    acc += segLen;
  }
  return out;
}

function intersectShapes(a: Shape, b: Shape): Hit[] {
  if (a.kind !== 'chord' && b.kind !== 'chord') return hitsLinear(a, b);
  if (a.kind === 'chord' && b.kind === 'chord') return hitsChordChord(a.poly, b.poly);
  if (a.kind === 'chord') return hitsLinearChord(b as Shape & { kind: 'ray' | 'line' }, a.poly);
  return hitsLinearChord(a as Shape & { kind: 'ray' | 'line' }, (b as Shape & { kind: 'chord' }).poly);
}

/** Evaluate one node expression. `scope` returns the coordinates of an already-known node. */
export function evaluateExpr(def: NodeDef, env: Envelope, scope: Scope): Point {
  const e = def.expr;
  switch (e.kind) {
    case 'support': {
      const p = env.points[e.side === 'left' ? 'heelL' : 'heelR'];
      if (!p) throw new ResolveError(`The envelope has no ${e.side} heel`, 'no-heel', def.loc);
      return { ...p };
    }
    case 'apex':
      return { ...(env.points.peak as Point) };
    case 'at':
      return { x: e.x, y: e.y };
    case 'onChord': {
      const poly = chordOf(env, e.chord, def);
      const total = polylineLength(poly);
      let s0 = 0;
      if (e.from !== undefined) {
        const origin = scope(e.from, def);
        const proj = projectOnPolyline(poly, origin);
        if (proj.distance > ON_CHORD_TOL) {
          throw new ResolveError(
            `Node "${e.from}" is not on chord "${e.chord}" (it is ${fmt(proj.distance)} away), so onChord(..., from=${e.from}, ...) cannot measure from it`,
            'from-not-on-chord',
            def.refs?.[e.from] ?? def.loc,
          );
        }
        s0 = proj.s;
      }
      const offset = e.position.kind === 'percent' ? (e.position.value / 100) * total : e.position.value;
      const s = s0 + offset;
      if (s < -ON_CHORD_TOL || s > total + ON_CHORD_TOL) {
        throw new ResolveError(
          `Position ${fmt(s)} along chord "${e.chord}" is outside the chord (length ${fmt(total)})${
            e.from !== undefined ? `, measuring from "${e.from}"` : ''
          }`,
          'position-out-of-range',
          def.loc,
        );
      }
      return pointAtDistance(poly, Math.max(0, Math.min(total, s)));
    }
    case 'intersect': {
      const a = shapeOf(e.a, env, scope, def);
      const b = shapeOf(e.b, env, scope, def);
      const hits = intersectShapes(a, b).sort((x, y) => x.key - y.key);
      const first = hits[0];
      if (!first) {
        throw new ResolveError(`${a.label} does not intersect ${b.label}`, 'no-intersection', def.loc);
      }
      return first.point;
    }
  }
}

/**
 * Evaluate node definitions against an envelope, in dependency order.
 *  - Names not defined in `defs` resolve to the envelope's named key points (heelL, peak, tailL,
 *    bottomApex, breakL1, ...). A user definition with the same name shadows the key point.
 *  - Duplicate ids, unknown names, circular definitions and geometry that cannot be evaluated
 *    (a ray that misses a chord, parallel lines, a position beyond a chord's end) are reported
 *    with the line/column of the offending definition when it came from text.
 */
export function resolveNodes(defs: readonly NodeDef[], env: Envelope): ResolveResult {
  const diagnostics: Diagnostic[] = [];
  const byId = new Map<string, NodeDef>();
  const diag = (severity: Diagnostic['severity'], code: string, message: string, loc?: SourceLoc, ids?: string[]) =>
    diagnostics.push({
      severity,
      code,
      message,
      ...(loc ? { line: loc.line, column: loc.column, endColumn: loc.endColumn } : {}),
      ...(ids ? { ids } : {}),
    });

  for (const d of defs) {
    if (byId.has(d.id)) {
      diag('error', 'duplicate-node', `Node "${d.id}" is defined more than once`, d.loc, [d.id]);
      continue;
    }
    byId.set(d.id, d);
  }

  const points: Record<string, Point> = {};
  const state = new Map<string, 'visiting' | 'done' | 'failed'>();
  const order: string[] = [];
  const known = () => [...byId.keys(), ...Object.keys(env.points)];

  const visit = (id: string, stack: string[]): void => {
    const def = byId.get(id) as NodeDef;
    state.set(id, 'visiting');
    const scope: Scope = (name, from) => {
      if (byId.has(name)) {
        const st = state.get(name);
        if (st === 'visiting') {
          // `stack` holds the ancestors of `id`; the cycle runs from `name` back to itself.
          const chain = [...stack, id];
          const path = [...chain.slice(chain.indexOf(name)), name];
          throw new ResolveError(
            `Circular node definitions: ${path.join(' -> ')}`,
            'circular-definition',
            (byId.get(name) as NodeDef).loc ?? from.loc,
          );
        }
        if (st === undefined) visit(name, [...stack, id]);
        if (state.get(name) === 'failed') {
          throw new ResolveError(`Node "${name}" (needed by "${id}") could not be resolved`, 'dependency-failed', from.refs?.[name] ?? from.loc);
        }
        return points[name] as Point;
      }
      const ep = env.points[name];
      if (ep) return ep;
      const hint = suggest(name, known());
      throw new ResolveError(
        `Node "${id}" refers to unknown node "${name}"${hint ? ` (did you mean "${hint}"?)` : ''}`,
        'unknown-node',
        from.refs?.[name] ?? from.loc,
      );
    };
    try {
      points[id] = evaluateExpr(def, env, scope);
      state.set(id, 'done');
      order.push(id);
    } catch (e) {
      state.set(id, 'failed');
      if (!(e instanceof ResolveError)) throw e;
      // Report each root cause once; cascading "could not be resolved" notes are noise.
      if (e.code !== 'dependency-failed') {
        const dup = diagnostics.some((d) => d.code === e.code && d.message === e.message);
        if (!dup) diag('error', e.code, e.message, e.loc, [id]);
      }
    }
  };

  for (const id of byId.keys()) {
    if (state.get(id) === undefined) visit(id, []);
  }
  return { points, order, diagnostics };
}

/** Resolve or throw a DiagnosticError. */
export function resolveNodesOrThrow(defs: readonly NodeDef[], env: Envelope): ResolveResult {
  const r = resolveNodes(defs, env);
  if (hasErrors(r.diagnostics)) throw new DiagnosticError(r.diagnostics, 'Cannot resolve nodes');
  return r;
}
