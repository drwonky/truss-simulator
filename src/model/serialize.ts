import type { TrussJoint, TrussMember, TrussModel, TrussNode, TrussSupport } from './types';
import { DiagnosticError, hasErrors } from './diagnostics';
import { MigrationError, modelMigrations, type MigrationRegistry } from './migrations';
import { CURRENT_SCHEMA_VERSION, validateModel } from './validate';

/** Plain-object copy with a fixed key order (stable diffs, stable golden files). */
export function modelToJSON(model: TrussModel): TrussModel {
  const nodes: TrussNode[] = model.nodes.map((n) => ({
    id: n.id,
    x: n.x,
    y: n.y,
    ...(n.point !== undefined ? { point: n.point } : {}),
  }));
  const members: TrussMember[] = model.members.map((m) => ({
    id: m.id,
    role: m.role,
    ...(m.name !== undefined ? { name: m.name } : {}),
    start: m.start,
    end: m.end,
    section: m.section,
    lumber: m.lumber,
    releaseStart: m.releaseStart,
    releaseEnd: m.releaseEnd,
    ...(m.heelStub ? { heelStub: true } : {}),
  }));
  const supports: TrussSupport[] = model.supports.map((s) => ({
    node: s.node,
    type: s.type,
    bearingWidth: s.bearingWidth,
  }));
  const joints: TrussJoint[] = model.joints.map((j) => ({
    node: j.node,
    connection: j.connection,
    ...(j.plate !== undefined ? { plate: j.plate } : {}),
    ...(j.isHeel !== undefined ? { isHeel: j.isHeel } : {}),
  }));
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION as 1,
    name: model.name,
    spacing: model.spacing,
    nodes,
    members,
    supports,
    joints,
    ...(model.steel ? { steel: { braceTop: model.steel.braceTop, braceBottom: model.steel.braceBottom } } : {}),
  };
}

/** Serialize a model to JSON text (pretty-printed with 2 spaces by default). */
export function serializeModel(model: TrussModel, options: { pretty?: boolean } = {}): string {
  return JSON.stringify(modelToJSON(model), null, options.pretty === false ? undefined : 2);
}

export class ModelFormatError extends DiagnosticError {
  constructor(diagnostics: ConstructorParameters<typeof DiagnosticError>[0], summary: string) {
    super(diagnostics, summary);
    this.name = 'ModelFormatError';
  }
}

/**
 * Turn an untrusted document (parsed JSON) into a TrussModel: migrate it to the current schema
 * version, then validate. Throws MigrationError for version problems, ModelFormatError for
 * structural problems.
 */
export function loadModel(raw: unknown, registry: MigrationRegistry = modelMigrations): TrussModel {
  const { doc } = registry.migrate(raw, CURRENT_SCHEMA_VERSION);
  const diagnostics = validateModel(doc);
  if (hasErrors(diagnostics)) throw new ModelFormatError(diagnostics, 'Saved truss is invalid');
  return modelToJSON(doc as unknown as TrussModel);
}

/** Parse JSON text and load it (see loadModel). */
export function deserializeModel(json: string, registry: MigrationRegistry = modelMigrations): TrussModel {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (e) {
    throw new MigrationError(`Saved truss is not valid JSON: ${(e as Error).message}`);
  }
  return loadModel(raw, registry);
}
