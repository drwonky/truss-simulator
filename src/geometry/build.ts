import type { Diagnostic } from '@/model/diagnostics';
import { DiagnosticError, hasErrors, warningsOf } from '@/model/diagnostics';
import type {
  Point,
  MemberSection,
  TrussJoint,
  TrussMember,
  TrussModel,
  TrussNode,
  TrussSupport,
} from '@/model/types';
import { validateModel } from '@/model/validate';
import { formatLength } from '@/units';
import { BUILD_DEFAULTS, type SupportDef, type TrussDefinition } from './definition';
import type { MemberDef, NodeDef, SourceLoc } from './dsl/ast';
import { suggest } from './dsl/parser';
import { resolveNodes } from './dsl/resolver';
import { GeometryError, buildEnvelope, isInsideEnvelope, topChordNames, type Envelope } from './envelope';
import { ON_CHORD_TOL, dist, distanceToPolyline, lerp, samePoint, segmentParam } from './vec';

export interface BuildResult {
  model: TrussModel;
  envelope: Envelope;
  /** Non-fatal problems (nodes off the envelope, unconnected nodes, ...). */
  warnings: Diagnostic[];
}

export type TryBuildResult = ({ ok: true } & BuildResult) | { ok: false; diagnostics: Diagnostic[] };

const locFields = (loc?: SourceLoc) =>
  loc ? { line: loc.line, column: loc.column, endColumn: loc.endColumn } : {};

const clean = (v: number): number => {
  const r = Math.round(v * 1e9) / 1e9;
  return r === 0 ? 0 : r;
};

/**
 * Turn a TrussDefinition into a TrussModel without throwing: every problem is returned as a
 * diagnostic (with line/column for definitions that came from text).
 *
 *  - chords are split at every node that lies on them (members "TC.1", "TC.2", ... when split)
 *  - web members get both ends released; chords are continuous
 *  - joints are created at every node where two or more members meet (not at free ends such as
 *    overhang tail tips); heel joints (top + bottom chord meeting at a heel) get isHeel
 *  - default supports: pin at the left bearing, roller at the right bearing (the bearing centre on the
 *    bottom chord; see envelope.ts. The bottom chord is split there, the short piece between the heel
 *    working point and the bearing carrying the shear. In the legacy convention bearing = heel)
 *  - node names that are not defined but are envelope key points (heelL, tailL, ...) are created on demand
 */
export function tryBuildTruss(def: TrussDefinition): TryBuildResult {
  const diagnostics: Diagnostic[] = [];
  const err = (code: string, message: string, loc?: SourceLoc, ids?: string[]) =>
    diagnostics.push({ severity: 'error', code, message, ...locFields(loc), ...(ids ? { ids } : {}) });
  const warn = (code: string, message: string, loc?: SourceLoc, ids?: string[]) =>
    diagnostics.push({ severity: 'warning', code, message, ...locFields(loc), ...(ids ? { ids } : {}) });
  const fail = (): TryBuildResult => ({ ok: false, diagnostics });

  const d = { ...BUILD_DEFAULTS, ...def.defaults };
  const chordSection: MemberSection = def.defaults?.chordSection ?? d.section;
  const roleSection: Record<TrussMember['role'], MemberSection> = {
    topChord: def.defaults?.topChordSection ?? chordSection,
    bottomChord: def.defaults?.bottomChordSection ?? chordSection,
    web: def.defaults?.webSection ?? d.section,
  };
  const roleLumber: Record<TrussMember['role'], string> = {
    topChord: def.defaults?.topChordLumber ?? d.lumber,
    bottomChord: def.defaults?.bottomChordLumber ?? d.lumber,
    web: def.defaults?.webLumber ?? d.lumber,
  };

  /* 1. envelope */
  let envelope: Envelope;
  try {
    envelope = buildEnvelope(def.envelope);
  } catch (e) {
    if (!(e instanceof GeometryError)) throw e;
    err('bad-envelope', e.message);
    return fail();
  }
  for (const w of envelope.warnings) warn('envelope-warning', w);

  /* 2. node definitions, plus synthesized ones for positional supports */
  const defs: NodeDef[] = [...def.nodes];
  const takenIds = new Set(defs.map((n) => n.id));
  const synthesized = new Map<string, number>(); // node id -> index into def.supports
  const supportDefs: SupportDef[] = def.supports ?? [];
  supportDefs.forEach((s, i) => {
    if ('at' in s) {
      let n = 1;
      while (takenIds.has(`bearing${n}`)) n++;
      const id = `bearing${n}`;
      takenIds.add(id);
      const position =
        'fraction' in s.at
          ? ({ kind: 'percent', value: s.at.fraction * 100 } as const)
          : ({ kind: 'length', value: s.at.distance } as const);
      defs.push({ id, expr: { kind: 'onChord', chord: 'bottom', position } });
      synthesized.set(id, i);
    }
  });

  /* 3. resolve */
  const resolved = resolveNodes(defs, envelope);
  diagnostics.push(...resolved.diagnostics);
  if (hasErrors(diagnostics)) return fail();

  const nodes = new Map<string, Point>();
  const aliases = new Map<string, string>(); // synthesized id -> existing coincident node
  for (const nd of defs) {
    const p = resolved.points[nd.id] as Point;
    if (synthesized.has(nd.id)) {
      const twin = [...nodes.entries()].find(([, q]) => samePoint(p, q, 1e-4));
      if (twin) {
        aliases.set(nd.id, twin[0]);
        continue;
      }
    }
    nodes.set(nd.id, p);
  }
  const nodeDefById = new Map(defs.map((n) => [n.id, n]));

  const known = () => [...nodes.keys(), ...Object.keys(envelope.points)];
  /** Node by name: defined, or created on demand from an envelope key point. */
  const useNode = (name: string, loc?: SourceLoc, context = ''): string | undefined => {
    const alias = aliases.get(name);
    if (alias) return alias;
    if (nodes.has(name)) return name;
    const ep = envelope.points[name];
    if (ep) {
      nodes.set(name, { ...ep });
      return name;
    }
    const hint = suggest(name, known());
    err('unknown-node', `${context}unknown node "${name}"${hint ? ` (did you mean "${hint}"?)` : ''}`, loc, [name]);
    return undefined;
  };

  const ensureNodeAt = (p: Point, preferred: string): string => {
    for (const [id, q] of nodes) if (samePoint(p, q, 1e-4)) return id;
    let id = preferred;
    for (let n = 1; nodes.has(id); n++) id = `${preferred}_${n}`;
    nodes.set(id, { ...p });
    return id;
  };

  /* 4. members: validate references, then split chords */
  type Seg = { member: MemberDef; id: string; start: string; end: string };
  const memberIds = new Set<string>();
  const chains: { def: MemberDef; ids: string[] }[] = [];
  for (const m of def.members) {
    if (memberIds.has(m.id)) err('duplicate-member', `Member "${m.id}" is defined more than once`, m.loc, [m.id]);
    memberIds.add(m.id);
    const ids: string[] = [];
    let ok = true;
    for (const name of m.nodes) {
      const id = useNode(name, m.refs?.[name] ?? m.loc, `Member "${m.id}" refers to `);
      if (id === undefined) ok = false;
      else ids.push(id);
    }
    if (m.kind === 'web' && m.nodes.length !== 2) {
      err('bad-web', `Web "${m.id}" must connect exactly two nodes`, m.loc, [m.id]);
      ok = false;
    }
    if (m.nodes.length < 2) {
      err('short-member', `Member "${m.id}" needs at least two nodes`, m.loc, [m.id]);
      ok = false;
    }
    if (ok) chains.push({ def: m, ids });
  }

  const supports: TrussSupport[] = [];
  /* 5. supports (may add implicit heel nodes) */
  const bearing = (s: SupportDef) => s.bearingWidth ?? d.bearingWidth;
  if (def.supports === undefined) {
    // The reaction acts at the bearing centre: on the bottom chord, usually a little inside the heel
    // working point (the same node in the legacy convention).
    const support = (side: 'L' | 'R'): string => {
      const heel = envelope.points[`heel${side}`] as Point;
      const at = envelope.points[`bearing${side}`] ?? heel;
      return ensureNodeAt(at, samePoint(at, heel, 1e-4) ? `heel${side}` : `bearing${side}`);
    };
    const bearingL = support('L');
    const bearingR = support('R');
    supports.push({ node: bearingL, type: 'pin', bearingWidth: d.bearingWidth });
    supports.push({ node: bearingR, type: 'roller', bearingWidth: d.bearingWidth });
  } else {
    const synthOf = new Map([...synthesized].map(([id, idx]) => [idx, id]));
    supportDefs.forEach((s, i) => {
      let id: string | undefined;
      if ('node' in s) id = useNode(s.node, undefined, 'Support refers to ');
      else {
        const synthId = synthOf.get(i) as string;
        id = aliases.get(synthId) ?? synthId;
      }
      if (id !== undefined) supports.push({ node: id, type: s.type, bearingWidth: bearing(s) });
    });
  }
  if (hasErrors(diagnostics)) return fail();

  /* 6. split chords at every node lying on them */
  const bottomPoly = envelope.chords.bottom as Point[];
  const topPolys = topChordNames(envelope).map((n) => envelope.chords[n] as Point[]);
  const members: TrussMember[] = [];
  const memberDefOf = new Map<string, MemberDef>();
  for (const { def: m, ids } of chains) {
    const segs: { a: string; b: string }[] = [];
    for (let i = 1; i < ids.length; i++) {
      const a = ids[i - 1] as string;
      const b = ids[i] as string;
      const pa = nodes.get(a) as Point;
      const pb = nodes.get(b) as Point;
      if (m.kind === 'web') {
        segs.push({ a, b });
        continue;
      }
      const between: { id: string; t: number }[] = [];
      const len = dist(pa, pb);
      for (const [id, p] of nodes) {
        if (id === a || id === b || len === 0) continue;
        const t = segmentParam(pa, pb, p);
        if (t <= 1e-9 || t >= 1 - 1e-9) continue;
        if (dist(p, lerp(pa, pb, t)) <= ON_CHORD_TOL) between.push({ id, t });
      }
      between.sort((x, y) => x.t - y.t);
      const path = [a, ...between.map((x) => x.id), b];
      for (let k = 1; k < path.length; k++) segs.push({ a: path[k - 1] as string, b: path[k] as string });
    }
    const out: Seg[] = segs.map((s, i) => ({
      member: m,
      id: m.kind === 'chord' && segs.length > 1 ? `${m.id}.${i + 1}` : m.id,
      start: s.a,
      end: s.b,
    }));
    for (const s of out) {
      const pa = nodes.get(s.start) as Point;
      const pb = nodes.get(s.end) as Point;
      let role: TrussMember['role'] = 'web';
      if (m.kind === 'chord') {
        const mid = lerp(pa, pb, 0.5);
        const onBottom = distanceToPolyline(bottomPoly, mid) <= ON_CHORD_TOL;
        const onTop = topPolys.some((poly) => distanceToPolyline(poly, mid) <= ON_CHORD_TOL);
        if (m.role) {
          role = m.role === 'top' ? 'topChord' : 'bottomChord';
          if (!(m.role === 'top' ? onTop : onBottom)) {
            warn('chord-off-envelope', `Chord segment ${s.start} - ${s.end} of "${m.id}" does not lie on the envelope's ${m.role} chord`, m.loc, [m.id]);
          }
        } else if (onBottom) role = 'bottomChord';
        else if (onTop) role = 'topChord';
        else {
          err(
            'chord-off-envelope',
            `Chord segment ${s.start} - ${s.end} of "${m.id}" lies on neither the top nor the bottom chord of the envelope; add role=top or role=bottom to say what it is, or add the missing pitch-break node to the chain`,
            m.loc,
            [m.id],
          );
          continue;
        }
      }
      members.push({
        id: s.id,
        role,
        start: s.start,
        end: s.end,
        section: m.section ?? roleSection[role],
        lumber: m.lumber ?? roleLumber[role],
        releaseStart: m.kind === 'web',
        releaseEnd: m.kind === 'web',
      });
      memberDefOf.set(s.id, m);
    }
  }
  if (hasErrors(diagnostics)) return fail();

  /* 7. joints */
  const touching = new Map<string, Set<TrussMember['role']>>();
  const memberCount = new Map<string, number>();
  const touchingDefs = new Map<string, MemberDef[]>();
  const touchingChordOnly = new Map<string, boolean>();
  for (const m of members) {
    const md = memberDefOf.get(m.id);
    for (const n of [m.start, m.end]) {
      if (!touchingDefs.has(n)) touchingDefs.set(n, []);
      if (md) touchingDefs.get(n)?.push(md);
      touchingChordOnly.set(n, (touchingChordOnly.get(n) ?? true) && md?.kind === 'chord');
    }
    for (const n of [m.start, m.end]) {
      if (!touching.has(n)) touching.set(n, new Set());
      touching.get(n)?.add(m.role);
      memberCount.set(n, (memberCount.get(n) ?? 0) + 1);
    }
  }
  const heelPoints = [envelope.points.heelL, envelope.points.heelR].filter((p): p is Point => p !== undefined);
  const joints: TrussJoint[] = [];
  const outNodes: TrussNode[] = [];
  for (const [id, p] of nodes) {
    outNodes.push({ id, x: clean(p.x), y: clean(p.y) });
    const roles = touching.get(id);
    const isHeel =
      !!roles && roles.has('topChord') && roles.has('bottomChord') && heelPoints.some((h) => samePoint(h, p, 1e-4));
    // A free member end (e.g. the tip of an overhang tail) connects nothing: no joint there.
    if ((memberCount.get(id) ?? 0) < 2) continue;
    // A node interior to one continuous chord (all touching members are segments of the same chord
    // definition, e.g. an A-frame rafter passing over its heel) connects nothing: no joint there.
    const defsHere = new Set(touchingDefs.get(id));
    if (defsHere.size === 1 && touchingChordOnly.get(id)) continue;
    joints.push({
      node: id,
      connection: d.connection,
      ...(d.connection === 'plate' ? { plate: d.plate } : {}),
      ...(isHeel ? { isHeel: true } : {}),
    });
  }

  // The bottom chord piece between a heel joint and the bearing node (an interior support) is the heel stub.
  const heelNodes = new Set(joints.filter((j) => j.isHeel).map((j) => j.node));
  const supportNodes = new Set(supports.map((q) => q.node));
  for (const m of members) {
    if (m.role !== 'bottomChord') continue;
    if ((heelNodes.has(m.start) && supportNodes.has(m.end)) || (heelNodes.has(m.end) && supportNodes.has(m.start))) m.heelStub = true;
  }

  const model: TrussModel = {
    schemaVersion: 1,
    name: def.name,
    nodes: outNodes,
    members,
    supports,
    joints,
    spacing: d.spacing,
    ...(def.defaults?.steel ? { steel: def.defaults.steel } : {}),
  };

  /* 8. validation and geometric warnings */
  for (const dg of validateModel(model)) {
    const ref = dg.ids?.map((id) => nodeDefById.get(id)?.loc ?? memberDefOf.get(id)?.loc ?? def.members.find((m) => m.id === id)?.loc).find(Boolean);
    diagnostics.push(ref && dg.line === undefined ? { ...dg, ...locFields(ref) } : dg);
  }
  for (const [id, p] of nodes) {
    if (!isInsideEnvelope(envelope, p)) {
      warn(
        'node-off-envelope',
        `Node "${id}" at (${formatLength(p.x, { decimals: 2 })}, ${formatLength(p.y, { decimals: 2 })}) lies outside the truss envelope`,
        nodeDefById.get(id)?.loc,
        [id],
      );
    }
  }
  if (hasErrors(diagnostics)) return fail();
  return { ok: true, model, envelope, warnings: warningsOf(diagnostics) };
}

/** Build a truss or throw a DiagnosticError (message includes line/column when known). */
export function buildTruss(def: TrussDefinition): BuildResult {
  const r = tryBuildTruss(def);
  if (!r.ok) throw new DiagnosticError(r.diagnostics, `Cannot build truss "${def.name}"`);
  return r;
}

export function buildTrussModel(def: TrussDefinition): TrussModel {
  return buildTruss(def).model;
}
