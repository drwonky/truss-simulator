import type { SectionId, TrussModel } from './types';
import { isSteelSection } from '@/steel/catalog';
import type { Diagnostic } from './diagnostics';
import { DiagnosticError, hasErrors } from './diagnostics';

export const CURRENT_SCHEMA_VERSION = 1;
export const SECTION_IDS: readonly SectionId[] = ['2x3', '2x4', '2x6', '2x8', '2x10', '2x12'];
const ROLES = ['topChord', 'bottomChord', 'web'];
const SUPPORT_TYPES = ['pin', 'roller'];
const CONNECTIONS = ['plate', 'bolted', 'welded'];

/** Nodes closer than this (inches) are considered the same point. */
export const COINCIDENT_TOLERANCE = 1e-6;
/** Members shorter than this (inches) are zero length. */
export const ZERO_LENGTH_TOLERANCE = 1e-6;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Validate a TrussModel. Works on untrusted input (e.g. parsed JSON): structural problems are
 * reported as diagnostics rather than thrown. Errors make the model unusable; warnings do not.
 */
export function validateModel(model: unknown): Diagnostic[] {
  const out: Diagnostic[] = [];
  const err = (code: string, message: string, ids?: string[]) =>
    out.push({ severity: 'error', code, message, ...(ids ? { ids } : {}) });
  const warn = (code: string, message: string, ids?: string[]) =>
    out.push({ severity: 'warning', code, message, ...(ids ? { ids } : {}) });

  if (!isObj(model)) {
    err('not-an-object', 'Model must be an object');
    return out;
  }
  if (model.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    err('bad-schema-version', `schemaVersion must be ${CURRENT_SCHEMA_VERSION} (found ${JSON.stringify(model.schemaVersion)})`);
  }
  if (typeof model.name !== 'string') err('bad-name', 'name must be a string');
  if (!isNum(model.spacing) || model.spacing <= 0) err('bad-spacing', 'spacing must be a positive number of inches');

  for (const key of ['nodes', 'members', 'supports', 'joints'] as const) {
    if (!Array.isArray(model[key])) err('bad-collection', `${key} must be an array`);
  }
  if (!Array.isArray(model.nodes) || !Array.isArray(model.members) || !Array.isArray(model.supports) || !Array.isArray(model.joints)) {
    return out;
  }

  /* nodes */
  const nodes = new Map<string, { x: number; y: number }>();
  for (const [i, n] of model.nodes.entries()) {
    if (!isObj(n) || !isStr(n.id)) {
      err('bad-node', `nodes[${i}] needs a non-empty string id`);
      continue;
    }
    if (!isNum(n.x) || !isNum(n.y)) {
      err('bad-node-coordinates', `Node "${n.id}" needs finite x and y`, [n.id]);
      continue;
    }
    if (nodes.has(n.id)) {
      err('duplicate-node', `Duplicate node id "${n.id}"`, [n.id]);
      continue;
    }
    nodes.set(n.id, { x: n.x, y: n.y });
  }
  const nodeList = [...nodes.entries()];
  for (let i = 0; i < nodeList.length; i++) {
    for (let j = i + 1; j < nodeList.length; j++) {
      const [ia, a] = nodeList[i] as [string, { x: number; y: number }];
      const [ib, b] = nodeList[j] as [string, { x: number; y: number }];
      if (Math.hypot(a.x - b.x, a.y - b.y) <= COINCIDENT_TOLERANCE) {
        err('coincident-nodes', `Nodes "${ia}" and "${ib}" are at the same point`, [ia, ib]);
      }
    }
  }

  /* members */
  const memberIds = new Set<string>();
  const connected = new Set<string>();
  const pairs = new Map<string, string>();
  for (const [i, m] of model.members.entries()) {
    if (!isObj(m) || !isStr(m.id)) {
      err('bad-member', `members[${i}] needs a non-empty string id`);
      continue;
    }
    const id = m.id;
    if (memberIds.has(id)) err('duplicate-member', `Duplicate member id "${id}"`, [id]);
    memberIds.add(id);
    if (!ROLES.includes(m.role as string)) err('bad-role', `Member "${id}" has invalid role ${JSON.stringify(m.role)}`, [id]);
    if (!SECTION_IDS.includes(m.section as SectionId) && !(typeof m.section === 'string' && isSteelSection(m.section))) {
      err('bad-section', `Member "${id}" has unknown section ${JSON.stringify(m.section)}`, [id]);
    }
    if (!isStr(m.lumber)) err('bad-lumber', `Member "${id}" needs a lumber id`, [id]);
    if (typeof m.releaseStart !== 'boolean' || typeof m.releaseEnd !== 'boolean') {
      err('bad-release', `Member "${id}" needs boolean releaseStart and releaseEnd`, [id]);
    }
    const a = isStr(m.start) ? nodes.get(m.start) : undefined;
    const b = isStr(m.end) ? nodes.get(m.end) : undefined;
    if (!a) err('unknown-node', `Member "${id}" starts at unknown node ${JSON.stringify(m.start)}`, [id]);
    if (!b) err('unknown-node', `Member "${id}" ends at unknown node ${JSON.stringify(m.end)}`, [id]);
    if (isStr(m.start)) connected.add(m.start);
    if (isStr(m.end)) connected.add(m.end);
    if (m.start === m.end) {
      err('zero-length-member', `Member "${id}" starts and ends at the same node`, [id]);
    } else if (a && b) {
      if (Math.hypot(a.x - b.x, a.y - b.y) <= ZERO_LENGTH_TOLERANCE) {
        err('zero-length-member', `Member "${id}" has zero length`, [id]);
      }
      const key = [m.start, m.end].sort().join('\u0000');
      const prev = pairs.get(key);
      if (prev !== undefined) {
        warn('duplicate-member-span', `Members "${prev}" and "${id}" connect the same two nodes`, [prev, id]);
      } else {
        pairs.set(key, id);
      }
    }
  }
  for (const id of nodes.keys()) {
    if (!connected.has(id)) warn('unconnected-node', `Node "${id}" is not connected to any member`, [id]);
  }

  /* supports */
  const supported = new Set<string>();
  let pins = 0;
  for (const [i, s] of model.supports.entries()) {
    if (!isObj(s) || !isStr(s.node)) {
      err('bad-support', `supports[${i}] needs a node id`);
      continue;
    }
    if (!nodes.has(s.node)) err('unknown-node', `Support at unknown node "${s.node}"`, [s.node]);
    if (supported.has(s.node)) err('duplicate-support', `More than one support at node "${s.node}"`, [s.node]);
    supported.add(s.node);
    if (!SUPPORT_TYPES.includes(s.type as string)) {
      err('bad-support-type', `Support at "${s.node}" has invalid type ${JSON.stringify(s.type)}`, [s.node]);
    }
    if (s.type === 'pin') pins++;
    if (!isNum(s.bearingWidth) || s.bearingWidth < 0) {
      err('bad-bearing-width', `Support at "${s.node}" needs a non-negative bearingWidth`, [s.node]);
    }
  }
  if (model.supports.length === 0) {
    warn('no-supports', 'The truss has no supports');
  } else {
    if (model.supports.length < 2) warn('few-supports', 'The truss has fewer than two supports');
    if (pins === 0) warn('no-pin-support', 'No pin support: the truss can slide horizontally');
  }

  /* joints */
  const jointNodes = new Set<string>();
  for (const [i, j] of model.joints.entries()) {
    if (!isObj(j) || !isStr(j.node)) {
      err('bad-joint', `joints[${i}] needs a node id`);
      continue;
    }
    if (!nodes.has(j.node)) err('unknown-node', `Joint at unknown node "${j.node}"`, [j.node]);
    if (jointNodes.has(j.node)) err('duplicate-joint', `More than one joint at node "${j.node}"`, [j.node]);
    jointNodes.add(j.node);
    if (!CONNECTIONS.includes(j.connection as string)) {
      err('bad-connection', `Joint at "${j.node}" has invalid connection ${JSON.stringify(j.connection)}`, [j.node]);
    } else if (j.connection === 'plate' && !isStr(j.plate)) {
      warn('missing-plate', `Plate joint at "${j.node}" has no plate product`, [j.node]);
    }
    if (j.isHeel !== undefined && typeof j.isHeel !== 'boolean') {
      err('bad-heel-flag', `Joint at "${j.node}" has non-boolean isHeel`, [j.node]);
    }
  }
  return out;
}

/** Narrowing check: true if validateModel finds no errors. */
export function isValidModel(model: unknown): model is TrussModel {
  return !hasErrors(validateModel(model));
}

/** Throw a DiagnosticError listing every error if the model is invalid; returns the model. */
export function assertValidModel(model: unknown): TrussModel {
  const diagnostics = validateModel(model);
  if (hasErrors(diagnostics)) throw new DiagnosticError(diagnostics, 'Invalid truss model');
  return model as TrussModel;
}
