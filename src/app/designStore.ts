/**
 * Saved designs ("profiles") in localStorage: a pure module (the storage is injected) that keeps one
 * entry per design under `truss.design.<id>`, plus a separate "last session" slot for autosave.
 *
 * A profile holds everything needed to restore a design exactly: template and parameters, loads
 * (snow calculator and unbalanced settings included), heel and connection settings, checks
 * settings and the walls input. The format is versioned ('truss-simulator-profile/1') with
 * migration hooks; corrupt entries are skipped (and reported), never deleted; storage failures
 * (quota, private mode) become a DesignStoreError with a message for the user.
 *
 * Files: a single profile, an export-all collection ('truss-simulator-profiles/1'), and the report
 * JSON ('truss-simulator-design/1', which carries the inputs) are all accepted on import.
 */
import type { LoadInput } from '@/analysis/types';
import type { HeelFixity } from '@/model/types';
import { DEFAULT_BOLT_SPEC, type BoltSpec, type ConnectionChoice } from '@/design/types';
import { DEFAULT_STEEL_JOINT_SPEC, type DoublerMode, type SteelJointSpec } from '@/design/steel/joints';
import { PLATE_GRADES } from '@/steel/grades';
import { DEFAULT_GABLE_END, GABLE_SPACING_MAX, GABLE_SPACING_MIN, STEEL_POST_SIZES, defaultWallInput, type WallInput } from '@/design/walls';
import { getPostsFile } from '@/data';
import { STEEL_WALLS } from '@/steel';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';
import { defaultLateralInput, defaultLoadInputs, type LateralInput } from '@/loads';
import { DEFAULT_FOUNDATION_INPUT, type FoundationInput } from '@/building/foundation/types';
import { normalizeFoundationInput } from '@/building/foundation/design';
import { getTemplate, migrateParams, resolveParams, type TemplateParams } from '@/templates';
import { formatLength } from '@/units';
import { normalizeSolar, type SolarInput } from '@/solar';

import { normalizeRoofCovering, type RoofCoveringInput } from '@/render3d/roofCovering';

export const PROFILE_SCHEMA = 'truss-simulator-profile/1';
export const COLLECTION_SCHEMA = 'truss-simulator-profiles/1';
export const REPORT_SCHEMA_PREFIX = 'truss-simulator-design/';
const PROFILE_PREFIX = 'truss-simulator-profile/';
const COLLECTION_PREFIX = 'truss-simulator-profiles/';
export const CURRENT_PROFILE_VERSION = 1;

export const DESIGN_KEY_PREFIX = 'truss.design.';
export const SESSION_KEY = 'truss.session';

/** The slice of the Storage interface the store uses. */
export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Every input of a design. */
export interface DesignInput {
  templateId: string;
  params: Partial<TemplateParams>;
  loads: LoadInput[];
  heelFixity: HeelFixity;
  heelStiffness: number;
  connection: ConnectionChoice;
  bolt: BoltSpec;
  /** Steel trusses: the doubler (chord face reinforcing plate) option. Older designs have none (no doubler). */
  steelJoint?: SteelJointSpec;
  checks: { liveLimit?: number; totalLimit?: number; bearingWidth?: number };
  walls: WallInput;
  /** Wind and seismic (ASCE 7-22, the Loads tab). Absent in older designs: both off. */
  lateral?: LateralInput;
  /** Foundation tab inputs (concrete, soil, frost depth, type). Absent in older designs: the defaults. */
  foundation?: FoundationInput;
  /** Solar tab: the array (panel, count, layout, plane, setbacks). Absent in older designs: solar off with the defaults. */
  solar?: SolarInput;
  /** The roof covering drawn in the 3D view (rendering only). Absent in older designs: ribbed steel panels, galvalume. */
  roofCovering?: RoofCoveringInput;
}

export interface Profile {
  schema: typeof PROFILE_SCHEMA;
  id: string;
  name: string;
  /** ISO timestamps. */
  createdAt: string;
  updatedAt: string;
  appVersion: string;
  input: DesignInput;
}

export interface ProfileCollection {
  schema: typeof COLLECTION_SCHEMA;
  exportedAt: string;
  appVersion: string;
  designs: Profile[];
}

export class DesignStoreError extends Error {
  constructor(
    message: string,
    readonly kind: 'quota' | 'storage' | 'missing' | 'invalid' = 'storage',
  ) {
    super(message);
    this.name = 'DesignStoreError';
  }
}

/* ------------------------------------------------------------------ */
/* Validation and migration of the inputs                              */
/* ------------------------------------------------------------------ */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const LOAD_TYPES = ['tcdl', 'bcdl', 'snow', 'roofLive', 'person', 'atticLive', 'solarArea', 'solarPoints', 'custom'];

/** Copy the keys of `defaults` from `raw` where the type matches (recursively); unknown keys are noted. */
function mergeKnown<T extends object>(defaults: T, raw: unknown, path: string, notices: string[]): T {
  const out = structuredClone(defaults) as Record<string, unknown>;
  if (!isObj(raw)) return out as T;
  const def = defaults as Record<string, unknown>;
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in def)) {
      notices.push(`Dropped unknown setting "${path}${k}".`);
      continue;
    }
    const d = def[k];
    if (isObj(d)) out[k] = mergeKnown(d, v, `${path}${k}.`, notices);
    else if (typeof v === typeof d && (typeof v !== 'number' || Number.isFinite(v))) out[k] = v;
    else notices.push(`Ignored "${path}${k}": expected ${typeof d}.`);
  }
  return out as T;
}

/**
 * Turn untrusted input (a saved profile, a report JSON, an older format) into a valid DesignInput.
 * Missing settings take their defaults; unknown or invalid settings are dropped with a notice. Throws
 * DesignStoreError('invalid') when the template is unknown (nothing can be restored then).
 */
export function normalizeInput(raw: unknown): { input: DesignInput; notices: string[] } {
  const notices: string[] = [];
  if (!isObj(raw)) throw new DesignStoreError('The design has no inputs.', 'invalid');
  const templateId = raw.templateId;
  const template = typeof templateId === 'string' ? getTemplate(templateId) : undefined;
  if (!template || typeof templateId !== 'string') {
    throw new DesignStoreError(`Unknown truss type ${JSON.stringify(templateId)}.`, 'invalid');
  }

  // Parameters: old names migrate; unknown or out-of-range values are dropped (the form then uses the default).
  const params: Partial<TemplateParams> = {};
  const rawParams = isObj(raw.params) ? (raw.params as Partial<TemplateParams>) : {};
  for (const [k, v] of Object.entries(migrateParams(template.paramSchema, rawParams))) {
    if (v === undefined) continue;
    if (!(k in template.paramSchema.properties)) {
      notices.push(`Dropped parameter "${k}": ${template.name} has no such setting.`);
      continue;
    }
    try {
      resolveParams(template.paramSchema, { [k]: v });
      params[k] = v;
    } catch {
      notices.push(`Dropped parameter "${template.paramSchema.properties[k]?.title ?? k}": ${JSON.stringify(v)} is not valid; the default is used.`);
    }
  }

  // Loads.
  let loads: LoadInput[];
  if (Array.isArray(raw.loads)) {
    loads = [];
    const seen = new Set<string>();
    for (const l of raw.loads) {
      if (isObj(l) && typeof l.id === 'string' && typeof l.type === 'string' && LOAD_TYPES.includes(l.type) && !seen.has(l.id)) {
        seen.add(l.id);
        loads.push(structuredClone(l) as unknown as LoadInput);
      } else notices.push('Dropped a load that could not be read.');
    }
  } else {
    loads = defaultLoadInputs();
    if (raw.loads !== undefined) notices.push('The loads could not be read; the defaults are used.');
  }

  const heelFixity: HeelFixity = raw.heelFixity === 'rigid' || raw.heelFixity === 'semiRigid' || raw.heelFixity === 'pinned' ? raw.heelFixity : 'pinned';
  const heelStiffness = isNum(raw.heelStiffness) && raw.heelStiffness >= 0 ? raw.heelStiffness : DEFAULT_HEEL_ROTATIONAL_STIFFNESS;
  const connection: ConnectionChoice = raw.connection === 'bolted' ? 'bolted' : 'plate';
  const bolt = mergeKnown({ ...DEFAULT_BOLT_SPEC }, raw.bolt ?? undefined, 'bolt.', notices);

  const steelJoint = mergeKnown(structuredClone(DEFAULT_STEEL_JOINT_SPEC), raw.steelJoint ?? undefined, 'steelJoint.', notices);
  if (!(['off', 'all', 'auto'] as DoublerMode[]).includes(steelJoint.doubler.mode)) steelJoint.doubler.mode = DEFAULT_STEEL_JOINT_SPEC.doubler.mode;
  if (!(steelJoint.doubler.thickness > 0 && steelJoint.doubler.thickness <= 1)) steelJoint.doubler.thickness = DEFAULT_STEEL_JOINT_SPEC.doubler.thickness;
  if (!PLATE_GRADES.some((g) => g.id === steelJoint.doubler.grade)) steelJoint.doubler.grade = DEFAULT_STEEL_JOINT_SPEC.doubler.grade;

  const checks: DesignInput['checks'] = {};
  if (isObj(raw.checks)) {
    for (const k of ['liveLimit', 'totalLimit', 'bearingWidth'] as const) {
      const v = raw.checks[k];
      if (isNum(v) && v > 0) checks[k] = v;
    }
  }
  const walls = mergeKnown(defaultWallInput(), raw.walls ?? undefined, 'walls.', notices);
  // Gable end posts (absent in older designs: the same spacing as the long walls): a known mode and a spacing in range.
  const gable = walls.postBeam.gableEnd ?? { ...DEFAULT_GABLE_END };
  if (!(['same', 'spacing', 'none'] as string[]).includes(gable.mode)) {
    notices.push(`Ignored "walls.postBeam.gableEnd.mode": ${JSON.stringify(gable.mode)} is not a gable end post choice; the long-wall spacing is used.`);
    gable.mode = DEFAULT_GABLE_END.mode;
  }
  if (!(gable.spacing >= GABLE_SPACING_MIN && gable.spacing <= GABLE_SPACING_MAX)) {
    if (gable.mode === 'spacing') notices.push('The gable end post spacing is out of range; it was limited to 3 to 30 ft.');
    gable.spacing = Math.min(GABLE_SPACING_MAX, Math.max(GABLE_SPACING_MIN, Number.isFinite(gable.spacing) ? gable.spacing : DEFAULT_GABLE_END.spacing));
  }
  // The gable end beam rule (absent in older designs: the same section as the eave beams).
  if (gable.beam !== undefined && gable.beam !== 'same' && gable.beam !== 'lightest') {
    notices.push(`Ignored "walls.postBeam.gableEnd.beam": ${JSON.stringify(gable.beam)} is not a gable end beam choice; the same section as the eave beams is used.`);
  }
  gable.beam = gable.beam === 'lightest' ? 'lightest' : 'same';
  walls.postBeam.gableEnd = gable;
  // Post size and wall the user fixed (absent in older designs: Auto): a size or wall that does not exist falls back to Auto.
  const pbw = walls.postBeam;
  if (pbw.postSize !== 'auto' && !getPostsFile().sizes.some((x) => x.id === pbw.postSize)) {
    notices.push(`Ignored "walls.postBeam.postSize": ${JSON.stringify(pbw.postSize)} is not a post size; Auto is used.`);
    pbw.postSize = 'auto';
  }
  const st = pbw.steel;
  if (st.postSize !== 'auto' && !STEEL_POST_SIZES.some((x) => x.id === st.postSize)) {
    notices.push(`Ignored "walls.postBeam.steel.postSize": ${JSON.stringify(st.postSize)} is not a steel post size; Auto is used.`);
    st.postSize = 'auto';
  }
  if (st.postWall !== 'auto' && !STEEL_WALLS.some((x) => x.id === st.postWall)) {
    notices.push(`Ignored "walls.postBeam.steel.postWall": ${JSON.stringify(st.postWall)} is not a steel post wall; Auto is used.`);
    st.postWall = 'auto';
  }
  // Post base choices (absent in older designs: Auto, snug-tight): an unknown value falls back.
  for (const [key, allowed] of [['plateSize', ['6', '8', '10', '12', '14']], ['plateThickness', ['0.375', '0.5', '0.625', '0.75', '1']], ['rodDiameter', ['0.5', '0.625', '0.75', '0.875', '1']]] as const) {
    if (st[key] !== 'auto' && !(allowed as readonly string[]).includes(String(st[key]))) {
      notices.push(`Ignored "walls.postBeam.steel.${key}": ${JSON.stringify(st[key])} is not a choice; Auto is used.`);
      st[key] = 'auto';
    }
  }
  if (st.anchorInstall !== 'snug' && st.anchorInstall !== 'torqued') {
    notices.push(`Ignored "walls.postBeam.steel.anchorInstall": ${JSON.stringify(st.anchorInstall)} is not an installation; snug-tight is used.`);
    st.anchorInstall = 'snug';
  }

  // Wind and seismic: absent means off (older designs); present values are merged over the defaults.
  const lateral = isObj(raw.lateral) ? normalizeLateral(raw.lateral, notices) : undefined;

  // Foundation: absent means the defaults (older designs); present values are merged over the defaults and clamped.
  const foundation = isObj(raw.foundation) ? normalizeFoundationInput(mergeKnown({ ...DEFAULT_FOUNDATION_INPUT }, raw.foundation, 'foundation.', notices)) : undefined;

  // Solar: absent means off with the defaults (older designs); present values are checked one by one.
  const solar = isObj(raw.solar) ? normalizeSolar(raw.solar, notices) : undefined;

  // Roof covering (3D view): absent means the default; an unknown type or colour falls back to it.
  const roofCovering = raw.roofCovering !== undefined ? normalizeRoofCovering(raw.roofCovering, notices) : undefined;

  return { input: { templateId, params, loads, heelFixity, heelStiffness, connection, bolt, steelJoint, checks, walls, ...(lateral ? { lateral } : {}), ...(foundation ? { foundation } : {}), ...(solar ? { solar } : {}), ...(roofCovering ? { roofCovering } : {}) }, notices };
}

/** The `lateral` input of a saved design: defaults for what is missing, a notice for what is dropped, sane ranges. */
function normalizeLateral(raw: Record<string, unknown>, notices: string[]): LateralInput {
  const out = mergeKnown(defaultLateralInput(), raw, 'lateral.', notices);
  const d = defaultLateralInput();
  const w = out.wind;
  if (!(['I', 'II', 'III', 'IV'] as string[]).includes(w.riskCategory)) w.riskCategory = d.wind.riskCategory;
  if (!(['B', 'C', 'D'] as string[]).includes(w.exposure)) w.exposure = d.wind.exposure;
  if (!(['enclosed', 'partially-enclosed', 'open'] as string[]).includes(w.enclosure)) w.enclosure = d.wind.enclosure;
  if (!(w.V >= 0)) w.V = d.wind.V;
  if (!(w.Kzt > 0)) w.Kzt = d.wind.Kzt;
  if (!(w.Ke > 0)) w.Ke = d.wind.Ke;
  const e = out.seismic;
  if (!(['I', 'II', 'III', 'IV'] as string[]).includes(e.riskCategory)) e.riskCategory = d.seismic.riskCategory;
  if (!(e.SDS >= 0)) e.SDS = d.seismic.SDS;
  if (!(e.SD1 >= 0)) e.SD1 = d.seismic.SD1;
  if (!(e.TL > 0)) e.TL = d.seismic.TL;
  if (!(e.S1 >= 0)) e.S1 = d.seismic.S1;
  if (!(typeof out.windDriftRatio === 'number' && out.windDriftRatio > 0)) out.windDriftRatio = d.windDriftRatio!;
  return out;
}

/** Truss type and key dimensions for the list. */
export function describeInput(input: DesignInput): { template: string; dimensions: string } {
  const t = getTemplate(input.templateId);
  const parts: string[] = [];
  const span = input.params.span;
  if (isNum(span)) parts.push(`${formatLength(span)} span`);
  const pitch = input.params.pitch;
  if (isNum(pitch)) parts.push(`${pitch}/12 pitch`);
  return { template: t?.name ?? input.templateId, dimensions: parts.join(', ') };
}

const pad = (n: number): string => String(n).padStart(2, '0');
export const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Default name: template, span and date. */
export function defaultName(input: DesignInput, now: Date): string {
  const d = describeInput(input);
  const span = isNum(input.params.span) ? `, ${formatLength(input.params.span)} span` : '';
  return `${d.template}${span}, ${localDate(now)}`;
}

/** Display form of an ISO timestamp in local time. */
export function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${localDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ------------------------------------------------------------------ */
/* Parsing of profiles and files, with migration                       */
/* ------------------------------------------------------------------ */

/** Migrations from version N to N+1, keyed by N. Each takes the raw object and returns the next version. */
export type ProfileMigrations = Record<number, (raw: Record<string, unknown>) => Record<string, unknown>>;
export const PROFILE_MIGRATIONS: ProfileMigrations = {};

const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/** Validate and migrate one profile object. Throws DesignStoreError('invalid'). */
export function parseProfile(raw: unknown, migrations: ProfileMigrations = PROFILE_MIGRATIONS, currentVersion = CURRENT_PROFILE_VERSION): { profile: Profile; notices: string[] } {
  if (!isObj(raw) || typeof raw.schema !== 'string' || !raw.schema.startsWith(PROFILE_PREFIX)) {
    throw new DesignStoreError('Not a saved design.', 'invalid');
  }
  const version = Number(raw.schema.slice(PROFILE_PREFIX.length));
  if (!Number.isInteger(version) || version < 1) throw new DesignStoreError(`Unknown design format "${raw.schema}".`, 'invalid');
  if (version > currentVersion) {
    throw new DesignStoreError(`This design was saved by a newer version of the app (format ${version}); update the app to open it.`, 'invalid');
  }
  let obj: Record<string, unknown> = raw;
  for (let v = version; v < currentVersion; v++) {
    const step = migrations[v];
    if (!step) throw new DesignStoreError(`No migration from design format ${v}.`, 'invalid');
    obj = step(obj);
  }
  if (typeof obj.id !== 'string' || !obj.id) throw new DesignStoreError('The design has no id.', 'invalid');
  const { input, notices } = normalizeInput(obj.input);
  const now = new Date().toISOString();
  const createdAt = isIso(obj.createdAt) ? obj.createdAt : isIso(obj.updatedAt) ? obj.updatedAt : now;
  const profile: Profile = {
    schema: PROFILE_SCHEMA,
    id: obj.id,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : defaultName(input, new Date(createdAt)),
    createdAt,
    updatedAt: isIso(obj.updatedAt) ? obj.updatedAt : createdAt,
    appVersion: typeof obj.appVersion === 'string' ? obj.appVersion : '',
    input,
  };
  return { profile, notices };
}

export interface ImportResult {
  /** Designs added to the store (as stored, with new ids where an id was taken). */
  added: Profile[];
  notices: string[];
  /** Entries that were skipped, with the reason. */
  errors: string[];
}

/* ------------------------------------------------------------------ */
/* The store                                                           */
/* ------------------------------------------------------------------ */

export interface DesignStoreOptions {
  now?: () => Date;
  newId?: () => string;
  appVersion?: string;
  migrations?: ProfileMigrations;
}

export interface SessionSlot {
  input: DesignInput;
  /** The saved design being edited, if any. */
  currentId: string | null;
  /** JSON of the inputs as last saved or loaded (to tell whether there are unsaved changes). */
  baseline: string | null;
  savedAt: string;
}

export interface ListResult {
  /** Newest first (by updatedAt). */
  designs: Profile[];
  /** Storage keys of entries that could not be read (left in place). */
  corrupt: string[];
}

function defaultNewId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export class DesignStore {
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly appVersion: string;
  private readonly migrations: ProfileMigrations;

  constructor(
    private readonly storage: StorageLike,
    opts: DesignStoreOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.newId = opts.newId ?? defaultNewId;
    this.appVersion = opts.appVersion ?? '';
    this.migrations = opts.migrations ?? PROFILE_MIGRATIONS;
  }

  private write(key: string, value: string): void {
    try {
      this.storage.setItem(key, value);
    } catch (e) {
      const err = e as { name?: string; code?: number };
      const quota = err?.name === 'QuotaExceededError' || err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err?.code === 22 || err?.code === 1014;
      throw new DesignStoreError(
        quota
          ? 'The browser storage is full, so the design was not saved. Delete some saved designs or use "Download JSON" to keep a copy as a file.'
          : 'The browser would not store the design (storage may be disabled or in private mode). Use "Download JSON" to keep a copy as a file.',
        quota ? 'quota' : 'storage',
      );
    }
  }

  private keys(): string[] {
    const out: string[] = [];
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const k = this.storage.key(i);
        if (k?.startsWith(DESIGN_KEY_PREFIX)) out.push(k);
      }
    } catch {
      /* unreadable storage: no designs */
    }
    return out;
  }

  private read(key: string): Profile | null {
    try {
      const text = this.storage.getItem(key);
      if (text === null) return null;
      const { profile } = parseProfile(JSON.parse(text), this.migrations);
      return key === DESIGN_KEY_PREFIX + profile.id ? profile : null;
    } catch {
      return null;
    }
  }

  private put(p: Profile): void {
    this.write(DESIGN_KEY_PREFIX + p.id, JSON.stringify(p));
  }

  list(): ListResult {
    const designs: Profile[] = [];
    const corrupt: string[] = [];
    for (const k of this.keys()) {
      const p = this.read(k);
      if (p) designs.push(p);
      else corrupt.push(k);
    }
    designs.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.name.localeCompare(b.name));
    return { designs, corrupt };
  }

  get(id: string): Profile | null {
    return this.read(DESIGN_KEY_PREFIX + id);
  }

  private require(id: string): Profile {
    const p = this.get(id);
    if (!p) throw new DesignStoreError('That design is no longer saved.', 'missing');
    return p;
  }

  /** Save a new design. The name defaults to the template, span and date. */
  create(input: DesignInput, name?: string): Profile {
    const t = this.now();
    const clean = normalizeInput(structuredClone(input)).input;
    const p: Profile = {
      schema: PROFILE_SCHEMA,
      id: this.newId(),
      name: name?.trim() || defaultName(clean, t),
      createdAt: t.toISOString(),
      updatedAt: t.toISOString(),
      appVersion: this.appVersion,
      input: clean,
    };
    this.put(p);
    return p;
  }

  /** Overwrite a saved design's inputs; updates updatedAt and the app version. */
  update(id: string, input: DesignInput): Profile {
    const old = this.require(id);
    const p: Profile = { ...old, input: normalizeInput(structuredClone(input)).input, updatedAt: this.now().toISOString(), appVersion: this.appVersion || old.appVersion };
    this.put(p);
    return p;
  }

  rename(id: string, name: string): Profile {
    const old = this.require(id);
    const trimmed = name.trim();
    if (!trimmed) throw new DesignStoreError('The name cannot be empty.', 'invalid');
    const p: Profile = { ...old, name: trimmed, updatedAt: this.now().toISOString() };
    this.put(p);
    return p;
  }

  duplicate(id: string): Profile {
    const old = this.require(id);
    const t = this.now().toISOString();
    const p: Profile = { ...structuredClone(old), id: this.newId(), name: `${old.name} (copy)`, createdAt: t, updatedAt: t };
    this.put(p);
    return p;
  }

  remove(id: string): void {
    try {
      this.storage.removeItem(DESIGN_KEY_PREFIX + id);
    } catch {
      throw new DesignStoreError('The browser would not delete the design.', 'storage');
    }
  }

  /* ---- files ---- */

  /** One design as a file's text. */
  exportOne(id: string): string {
    return JSON.stringify(this.require(id), null, 2);
  }

  /** Every saved design in one file's text. */
  exportAll(): string {
    const c: ProfileCollection = { schema: COLLECTION_SCHEMA, exportedAt: this.now().toISOString(), appVersion: this.appVersion, designs: this.list().designs };
    return JSON.stringify(c, null, 2);
  }

  /**
   * Add the designs in a file: a single profile, an export-all collection, or a report JSON. Never
   * overwrites: a design whose id is taken is added as a copy with a new id.
   */
  importText(text: string): ImportResult {
    const result: ImportResult = { added: [], notices: [], errors: [] };
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      result.errors.push('The file is not valid JSON.');
      return result;
    }
    const schema = isObj(raw) ? raw.schema : undefined;
    let entries: { raw: unknown; label: string }[];
    if (typeof schema === 'string' && schema.startsWith(COLLECTION_PREFIX)) {
      const v = Number(schema.slice(COLLECTION_PREFIX.length));
      if (v > CURRENT_PROFILE_VERSION) {
        result.errors.push(`The file was made by a newer version of the app (format ${v}); update the app to open it.`);
        return result;
      }
      const list = (raw as Record<string, unknown>).designs;
      if (!Array.isArray(list)) {
        result.errors.push('The file has no list of designs.');
        return result;
      }
      entries = list.map((r, i) => ({ raw: r, label: `design ${i + 1}` }));
    } else if (typeof schema === 'string' && schema.startsWith(PROFILE_PREFIX)) {
      entries = [{ raw, label: 'the design' }];
    } else if (typeof schema === 'string' && schema.startsWith(REPORT_SCHEMA_PREFIX)) {
      const r = raw as Record<string, unknown>;
      const meta = isObj(r.meta) ? r.meta : {};
      const when = isIso(meta.generatedAt) ? meta.generatedAt : this.now().toISOString();
      entries = [
        {
          raw: {
            schema: PROFILE_SCHEMA,
            id: this.newId(),
            createdAt: when,
            updatedAt: when,
            appVersion: typeof meta.appVersion === 'string' ? meta.appVersion : '',
            input: r.input,
          },
          label: 'the report data',
        },
      ];
    } else {
      result.errors.push('Not a Truss Simulator file: it is neither a saved design, an export of designs, nor design data from a report.');
      return result;
    }

    const taken = new Set(this.keys().map((k) => k.slice(DESIGN_KEY_PREFIX.length)));
    for (const e of entries) {
      let parsed: { profile: Profile; notices: string[] };
      try {
        parsed = parseProfile(e.raw, this.migrations);
      } catch (err) {
        result.errors.push(`Skipped ${e.label}: ${(err as Error).message}`);
        continue;
      }
      let { profile } = parsed;
      if (taken.has(profile.id)) {
        profile = { ...profile, id: this.newId(), name: `${profile.name} (imported copy)` };
      }
      try {
        this.put(profile);
      } catch (err) {
        result.errors.push((err as Error).message);
        break;
      }
      taken.add(profile.id);
      result.added.push(profile);
      for (const n of parsed.notices) result.notices.push(`${profile.name}: ${n}`);
    }
    return result;
  }

  /* ---- last session (autosave) ---- */

  saveSession(slot: Omit<SessionSlot, 'savedAt'>): void {
    this.write(SESSION_KEY, JSON.stringify({ ...slot, savedAt: this.now().toISOString() }));
  }

  /** The autosaved working design, or null when there is none or it cannot be read. */
  loadSession(): (SessionSlot & { notices: string[] }) | null {
    try {
      const text = this.storage.getItem(SESSION_KEY);
      if (text === null) return null;
      const raw = JSON.parse(text) as Record<string, unknown>;
      const { input, notices } = normalizeInput(raw.input);
      const currentId = typeof raw.currentId === 'string' && this.get(raw.currentId) ? raw.currentId : null;
      return { input, currentId, baseline: typeof raw.baseline === 'string' ? raw.baseline : null, savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '', notices };
    } catch {
      return null;
    }
  }

  clearSession(): void {
    try {
      this.storage.removeItem(SESSION_KEY);
    } catch {
      /* nothing to do */
    }
  }
}

/** The browser's localStorage, or null when it is unavailable (blocked or disabled). */
export function browserStorage(): StorageLike | null {
  try {
    const s = globalThis.localStorage;
    const probe = 'truss.probe';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

/** A Storage stand-in that keeps everything in memory (used when the browser's storage is blocked). */
export class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}
