import { CURRENT_SCHEMA_VERSION } from './validate';

/** Upgrades a saved document from schema version `from` to `from + 1`. Must not mutate its input. */
export interface Migration {
  from: number;
  /** Always from + 1. */
  to: number;
  description: string;
  migrate(doc: Record<string, unknown>): Record<string, unknown>;
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

export interface MigrationResult {
  doc: Record<string, unknown>;
  /** Versions visited, e.g. [0, 1, 2]. */
  path: number[];
}

/**
 * Registry of vN -> vN+1 migrations. `migrate` walks the chain from the document's version to
 * the target version. Documents newer than the target, or with no path, are rejected.
 */
export class MigrationRegistry {
  private readonly byFrom = new Map<number, Migration>();

  register(migration: Migration): Migration {
    if (!Number.isInteger(migration.from) || migration.to !== migration.from + 1) {
      throw new MigrationError(`Migration must go from vN to vN+1 (got ${migration.from} -> ${migration.to})`);
    }
    if (this.byFrom.has(migration.from)) {
      throw new MigrationError(`A migration from version ${migration.from} is already registered`);
    }
    this.byFrom.set(migration.from, migration);
    return migration;
  }

  has(from: number): boolean {
    return this.byFrom.has(from);
  }

  list(): Migration[] {
    return [...this.byFrom.values()].sort((a, b) => a.from - b.from);
  }

  migrate(raw: unknown, target: number = CURRENT_SCHEMA_VERSION): MigrationResult {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new MigrationError('Saved truss must be a JSON object');
    }
    let doc = raw as Record<string, unknown>;
    const version = doc.schemaVersion;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
      throw new MigrationError('Saved truss has no valid schemaVersion');
    }
    if (version > target) {
      throw new MigrationError(
        `Saved truss has schemaVersion ${version}, newer than this app supports (${target}). Update the app to open it.`,
      );
    }
    const path = [version];
    let current = version;
    while (current < target) {
      const step = this.byFrom.get(current);
      if (!step) throw new MigrationError(`No migration registered from schemaVersion ${current} to ${current + 1}`);
      doc = step.migrate(doc);
      if (doc.schemaVersion !== step.to) doc = { ...doc, schemaVersion: step.to };
      current = step.to;
      path.push(current);
    }
    return { doc, path };
  }
}

/** The app's migrations for saved TrussModel documents. Only v1 exists so far. */
export const modelMigrations = new MigrationRegistry();
