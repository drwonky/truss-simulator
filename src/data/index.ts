// Built-in data loader. Every JSON file under src/data is validated against its
// JSON Schema (src/data/schemas) when this module loads; invalid data throws
// a DataValidationError naming the file and the failing paths.
//
// All values come from PLAN.md (sections 4.5, 6.5, 7.1) and the sources cited in
// each file's provenance block. Nothing here is a code value for a specific site.

import Ajv, { type ValidateFunction } from 'ajv';

import spfJson from './lumber/spf.json';
import dflJson from './lumber/dfl.json';
import hemFirJson from './lumber/hem-fir.json';
import southernPineJson from './lumber/southern-pine.json';
import msrJson from './lumber/msr.json';
import lumberPricesJson from './lumber/prices.json';
import lumberAdjustmentsJson from './lumber/adjustments.json';
import sectionsJson from './sections.json';
import mt20Json from './plates/mitek-mt20.json';
import tpi1FactorsJson from './plates/tpi1-factors.json';
import snowRegionsJson from './snow-regions.json';
import boltsJson from './bolts.json';
import engineeredJson from './walls/engineered.json';
import postsJson from './walls/posts.json';
import wallDesignJson from './walls/wall-design.json';

import lumberSchema from './schemas/lumber.schema.json';
import adjustmentsSchema from './schemas/adjustments.schema.json';
import sectionsSchema from './schemas/sections.schema.json';
import lumberPricesSchema from './schemas/lumber-prices.schema.json';
import plateSchema from './schemas/plate.schema.json';
import tpi1FactorsSchema from './schemas/tpi1-factors.schema.json';
import snowRegionsSchema from './schemas/snow-regions.schema.json';
import boltsSchema from './schemas/bolts.schema.json';
import engineeredSchema from './schemas/engineered-beams.schema.json';
import postsSchema from './schemas/posts.schema.json';
import wallDesignSchema from './schemas/wall-design.schema.json';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Design values in psi (E and Emin in psi). Null where PLAN.md gives no value. */
export interface LumberValues {
  Fb: number | null;
  Ft: number | null;
  Fv: number | null;
  Fc_perp: number | null;
  Fc: number | null;
  E: number | null;
  Emin: number | null;
}

/** Width bands used by Southern Pine values (Table 4B). */
export type WidthBand = '2-4' | '5-6' | '8' | '10' | '12';

export interface SizeFactor {
  Fb: number;
  Ft: number;
  Fc: number;
}

export interface Provenance {
  source: string;
  tables?: string;
  edition: string;
  checked: string;
}

export interface LumberRecord {
  id: string;
  species: string;
  grade: string;
  G: number | null;
  /** Single value set (visually graded and MSR records). */
  values?: LumberValues;
  /** Value set per width band (Southern Pine). */
  valuesByWidth?: Record<WidthBand, LumberValues>;
  sizeFactors?: {
    byWidth: Partial<Record<string, SizeFactor>>;
    notes?: string[];
  };
  notes?: string[];
  provenance: Provenance;
}

export interface TrussChordFactors {
  source: string;
  repetitive: { Fb: number; Fc: number; Ft: number; Emin: number; maxSpacingIn: number; note?: string };
  bucklingStiffness: {
    KM: number;
    kVisual: number;
    kMachine: number;
    maxEffectiveLengthIn: number;
    maxNominalWidthIn: number;
    note?: string;
  };
  chordEffectiveLength: {
    minK: number;
    minKInteriorContinuous: number;
    interiorPanels: number;
    overhangK: number;
    webFactor: number;
    note?: string;
  };
}

export interface LumberAdjustments {
  trussChord: TrussChordFactors;
  provenance: { source: string; edition: string; checked: string };
  repetitiveMember: { Cr: number; appliesTo: string[]; note?: string };
  wetService: {
    thresholdMoisturePct: number;
    note?: string;
    factors: Record<
      'Fb' | 'Ft' | 'Fv' | 'Fc_perp' | 'Fc' | 'E' | 'Emin',
      {
        CM: number;
        exception?: { product: 'Fb*CF' | 'Fc*CF'; atMost: number; CM: number };
      }
    >;
  };
}

export interface Section {
  id: string;
  nominal: string;
  /** Strong-axis breadth b (in). */
  b: number;
  /** Strong-axis depth d (in), the dressed width in the truss plane. */
  d: number;
  /** Area (in^2) = b * d. */
  A: number;
  /** Strong-axis moment of inertia (in^4) = b * d^3 / 12. */
  I: number;
  /** Strong-axis section modulus (in^3) = b * d^2 / 6. */
  S: number;
}

export interface PlateLateralRow {
  species: 'sp' | 'dfl' | 'hf' | 'spf';
  name: string;
  SG: number;
  AA: number;
  EA: number;
  AE: number;
  EE: number;
}

export interface PlateEfficiencyRow {
  efficiency: number;
  allowableLbPerInPerPair: number;
}

export interface PlateRecord {
  id: string;
  product: string;
  gauge: number;
  thickness: { minBaseSteelIn: number; totalIn: number };
  steelGrade: string;
  finish: string;
  teethPerSqIn: number;
  lateralResistance: {
    unit: string;
    embedment: string;
    rows: PlateLateralRow[];
    notes: string[];
  };
  /** Stock plate sizes (inches) the automatic sizing chooses from; the long side is the plate axis. */
  standardSizes?: { widthsIn: number[]; lengthsIn: number[]; note?: string };
  /** Distances from member ends and edges inside which teeth are not counted (TPI 1 8.3.2.1). */
  netArea?: { endDistanceIn: number; edgeDistanceIn: number; note?: string };
  tension: Array<PlateEfficiencyRow & {
    id: string;
    label: string;
    orientation: 0 | 90;
    netSection: 'minimum' | 'maximum';
    SG: number | null;
  }>;
  shear: Array<PlateEfficiencyRow & { angle: 0 | 30 | 60 | 90 | 120 | 150 }>;
  notes: string[];
  provenance: {
    source: string;
    reportIssued?: string;
    revised?: string;
    validThrough: string;
    tpiEditions?: string;
  };
}

export interface Tpi1Factors {
  provenance: { source: string; sections: Record<string, string>; note?: string };
  CM: { VLR: { wetFactor: number; wetAbovePercentMC: number; dryFactor: number; note?: string } };
  Cq: {
    defaultTolerancePct: number;
    default: number;
    note?: string;
    table: Array<{ tolerancePct: number; factor: number }>;
  };
  heelReduction: {
    base: number;
    slopeCoef: number;
    offset: number;
    min: number;
    max: number;
    steepSlopeRise: number;
    formula: string;
    note?: string;
  };
}

export interface SnowRegion {
  id: string;
  label: string;
  /** Roof snow load in psf; null for the 'custom' entry (user enters it). */
  psf: number | null;
  default?: boolean;
  notes: string;
}

export interface SnowRegionsFile {
  disclaimer: string;
  provenance: { source: string; basis: string };
  regions: SnowRegion[];
}

/** Bolted connection data (bolts.json): A307 bolts, A36 side plates, group action constants. */
export interface BoltData {
  source: string;
  bolts: {
    grade: string;
    diameters: number[];
    /** Dowel bending yield strength, psi. */
    Fyb: number;
    FybSource: string;
    /** Allowable bolt shear on the gross area, psi. */
    allowableShear: number;
    allowableShearSource: string;
  };
  sidePlates: {
    grade: string;
    /** Steel side member bearing strength, psi. */
    Fes: number;
    FesSource: string;
    /** Steel modulus, psi. */
    Es: number;
    EsSource: string;
  };
  groupAction: { gammaCoefficient: number; gammaSource: string };
  /** Group action constant for wood side members (NDS 11.3.6). */
  woodGroupAction: { gammaCoefficient: number; gammaSource: string };
  /** Bolt spacing, end and edge distance multipliers of D (NDS Tables 12.5.1A-D). */
  spacing: {
    source: string;
    parallel: { inRowD: number; betweenRowsD: number; edgeD: number; endCompressionD: number; endTensionD: number };
    perpendicular: {
      inRowD: number;
      loadedEdgeD: number;
      unloadedEdgeD: number;
      endD: number;
      betweenRows: { lowRatio: number; lowD: number; highRatio: number; highD: number };
    };
  };
}

/** Reference design values (psi) of an engineered beam product or of timber posts. */
export interface BeamValues {
  Fb: number;
  Ft: number;
  Fv: number;
  FcPerp: number;
  Fc: number;
  E: number;
  Emin: number;
  G: number;
}

/** An engineered beam product (LVL or glulam) from walls/engineered.json. */
export interface EngineeredProduct {
  id: string;
  kind: 'lvl' | 'glulam';
  label: string;
  source: string;
  layup?: string;
  values: BeamValues;
  /** LVL: Fb x (referenceDepth / d)^exponent. */
  depthAdjustment?: { referenceDepthIn: number; exponent: number };
  /** Glulam: volume factor CV (NDS 5.3.6). */
  volumeFactor?: { exponent: number; referenceWidthIn: number; referenceDepthIn: number; referenceLengthFt: number };
  /** Whether the NDS bearing area factor Cb applies to Fc,perp. */
  bearingAreaFactor: boolean;
  unitWeightPcf: number;
  unitWeightSource: string;
  plyThicknessIn?: number;
  plyCounts?: number[];
  widthsIn?: number[];
  depthsIn: number[];
  notes?: string[];
}

export interface EngineeredFile {
  provenance: { source: string; checked: string; illustrative: string };
  products: EngineeredProduct[];
}

export interface PostSpecies {
  id: string;
  label: string;
  /** Lumber record used for the dimension lumber sizes (4x4, 4x6). */
  dimensionLumber: string;
  /** Posts and Timbers values (NDS Supplement Table 4D) for 5x5 and larger. */
  timbers: {
    grade: string;
    G: number;
    values: Omit<BeamValues, 'G'>;
    sizeFactorFc: number;
    tables: string;
  };
}

export interface PostSize {
  id: string;
  nominal: string;
  /** Dimension through which bolts pass when a beam sandwiches the post (in). */
  thicknessIn: number;
  /** Dimension along the beam (in). */
  widthIn: number;
  kind: 'dimension' | 'timber';
}

export interface PostsFile {
  provenance: { source: string; checked: string; illustrative: string };
  species: PostSpecies[];
  sizes: PostSize[];
}

export interface WallDesignData {
  provenance: { source: string; checked: string; illustrative: string };
  studWall: {
    studs: { id: string; wallDepthIn: number; flatUseFactor: number }[];
    flatUseSource: string;
    spacingsIn: number[];
    defaultHeightIn: number;
    heightNote: string;
    plateCount: number;
    plateThicknessIn: number;
    defaultWallWeightPsf: number;
    wallWeightNote: string;
    irc: {
      source: string;
      tableNote: string;
      table: { id: string; maxHeightFt: number; maxSpacingRoofOnlyIn: number; maxSpacingRoofAndOneFloorIn: number }[];
      bearingRule: {
        section: string;
        text: string;
        trussSpacingOverIn: number;
        studSpacingIn: number;
        withinIn: number;
        /** A double top plate at least this wide (two 2x6) is exempt. */
        exemptWallDepthIn: number;
        reading: string;
      };
    };
  };
  postBeam: {
    defaultPostHeightIn: number;
    defaultNotchDepthIn: number;
    defaultLateralPercent: number;
    lateralNote: string;
    boltDiametersIn: number[];
    steelCapThicknessIn: number;
    dimensionBeam: { nominalSizes: string[]; pliesPerSide: number[]; pliesTop: number[]; unitWeightPcf: number; unitWeightSource: string };
    maxBoltsPerRow: number;
    maxBoltColumns: number;
    maxCapBolts: number;
  };
}

export class DataValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataValidationError';
  }
}

// ---------------------------------------------------------------------------
// Validation (runs at module load)
// ---------------------------------------------------------------------------

const ajv = new Ajv({ allErrors: true });

function compileSchema(name: string, schema: object): ValidateFunction {
  try {
    return ajv.compile(schema);
  } catch (err) {
    throw new DataValidationError(`Schema ${name} failed to compile: ${String(err)}`);
  }
}

const validateLumberFile = compileSchema('lumber', lumberSchema);
const validateAdjustments = compileSchema('adjustments', adjustmentsSchema);
const validateSections = compileSchema('sections', sectionsSchema);
const validateLumberPrices = compileSchema('lumber-prices', lumberPricesSchema);
const validatePlate = compileSchema('plate', plateSchema);
const validateTpi1 = compileSchema('tpi1-factors', tpi1FactorsSchema);
const validateSnow = compileSchema('snow-regions', snowRegionsSchema);
const validateBolts = compileSchema('bolts', boltsSchema);
const validateEngineered = compileSchema('engineered-beams', engineeredSchema);
const validatePosts = compileSchema('posts', postsSchema);
const validateWallDesign = compileSchema('wall-design', wallDesignSchema);

function check<T>(file: string, validate: ValidateFunction, data: unknown): T {
  if (!validate(data)) {
    throw new DataValidationError(`Invalid built-in data in ${file}: ${ajv.errorsText(validate.errors)}`);
  }
  return data as T;
}

function assertUniqueIds(kind: string, ids: string[]): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new DataValidationError(`Duplicate ${kind} id "${id}"`);
    seen.add(id);
  }
}

const LUMBER: LumberRecord[] = [
  ...check<LumberRecord[]>('lumber/spf.json', validateLumberFile, spfJson),
  ...check<LumberRecord[]>('lumber/dfl.json', validateLumberFile, dflJson),
  ...check<LumberRecord[]>('lumber/hem-fir.json', validateLumberFile, hemFirJson),
  ...check<LumberRecord[]>('lumber/southern-pine.json', validateLumberFile, southernPineJson),
  ...check<LumberRecord[]>('lumber/msr.json', validateLumberFile, msrJson),
];
assertUniqueIds('lumber', LUMBER.map((r) => r.id));

const LUMBER_ADJUSTMENTS = check<LumberAdjustments>(
  'lumber/adjustments.json',
  validateAdjustments,
  lumberAdjustmentsJson,
);

/** Rough relative lumber prices (No. 2 SPF = 1): only used to rank choices in the automatic lumber selection. */
export interface LumberPrices {
  note: string;
  visual: Record<string, number>;
  msrByGrade: Record<string, number>;
  msrSpeciesFactor: Record<string, number>;
}
const LUMBER_PRICES = check<LumberPrices>('lumber/prices.json', validateLumberPrices, lumberPricesJson);
export function getLumberPrices(): LumberPrices {
  return LUMBER_PRICES;
}

const SECTIONS_FILE = check<{
  provenance: { source: string; note?: string };
  sections: Array<{ id: string; nominal: string; thicknessIn: number; widthIn: number }>;
}>('sections.json', validateSections, sectionsJson);
assertUniqueIds('section', SECTIONS_FILE.sections.map((s) => s.id));

const PLATES: PlateRecord[] = [
  check<PlateRecord>('plates/mitek-mt20.json', validatePlate, mt20Json),
];
assertUniqueIds('plate', PLATES.map((p) => p.id));

const PLATE_FACTORS = check<Tpi1Factors>('plates/tpi1-factors.json', validateTpi1, tpi1FactorsJson);

const SNOW = check<SnowRegionsFile>('snow-regions.json', validateSnow, snowRegionsJson);
assertUniqueIds('snow region', SNOW.regions.map((r) => r.id));
if (SNOW.regions.filter((r) => r.default === true).length !== 1) {
  throw new DataValidationError('snow-regions.json must mark exactly one region as default');
}

// ---------------------------------------------------------------------------
// Lumber
// ---------------------------------------------------------------------------

export function listLumber(): LumberRecord[] {
  return [...LUMBER];
}

/** Ids of the first MSR records (generic species, no Fv/Fc_perp/G); saved designs map to the SPF record. */
const LEGACY_LUMBER_IDS: Record<string, string> = {
  'msr-1650f-1.5e': 'spf-msr-1650f-1.5e',
  'msr-2100f-1.8e': 'spf-msr-2100f-1.8e',
};

export function getLumber(id: string): LumberRecord {
  const rec = LUMBER.find((r) => r.id === (LEGACY_LUMBER_IDS[id] ?? id));
  if (!rec) throw new Error(`Unknown lumber id "${id}"`);
  return rec;
}

/** Keys that can match a nominal width (in), most specific first. */
function widthKeys(nominalWidth: number): string[] {
  const keys = [String(nominalWidth)];
  if (nominalWidth >= 2 && nominalWidth <= 4) keys.push('2-4');
  if (nominalWidth === 5 || nominalWidth === 6) keys.push('5-6');
  return keys;
}

/**
 * Design values for a lumber record. Records with one value set ignore the width;
 * Southern Pine records require it (values are per width band).
 */
export function getLumberValues(id: string, nominalWidth?: number): LumberValues {
  const rec = getLumber(id);
  if (rec.values) return rec.values;
  if (rec.valuesByWidth) {
    if (nominalWidth === undefined) {
      throw new Error(`Lumber "${id}" has values per width band; a nominal width is required`);
    }
    for (const key of widthKeys(nominalWidth)) {
      const v = rec.valuesByWidth[key as WidthBand];
      if (v) return v;
    }
  }
  throw new Error(`No values for lumber "${id}" at nominal width ${nominalWidth}`);
}

/** Size factor (CF) for a record at a nominal width. Null when the record has none (e.g. MSR). */
export function getLumberSizeFactor(id: string, nominalWidth: number): SizeFactor | null {
  const rec = getLumber(id);
  if (!rec.sizeFactors) return null;
  for (const key of widthKeys(nominalWidth)) {
    const f = rec.sizeFactors.byWidth[key];
    if (f) return f;
  }
  throw new Error(`No size factor for lumber "${id}" at nominal width ${nominalWidth}`);
}

export function getLumberAdjustments(): LumberAdjustments {
  return LUMBER_ADJUSTMENTS;
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function toSection(s: { id: string; nominal: string; thicknessIn: number; widthIn: number }): Section {
  const b = s.thicknessIn;
  const d = s.widthIn;
  return {
    id: s.id,
    nominal: s.nominal,
    b,
    d,
    A: b * d,
    I: (b * d ** 3) / 12,
    S: (b * d ** 2) / 6,
  };
}

export function listSections(): Section[] {
  return SECTIONS_FILE.sections.map(toSection);
}

/** Section properties for a dressed size such as '2x4'. A, I and S are computed from b and d. */
export function getSection(id: string): Section {
  const s = SECTIONS_FILE.sections.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown section "${id}"`);
  return toSection(s);
}

// ---------------------------------------------------------------------------
// Truss connector plates and TPI 1 factors
// ---------------------------------------------------------------------------

export function listPlates(): PlateRecord[] {
  return [...PLATES];
}

export function getPlate(id: string): PlateRecord {
  const p = PLATES.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown plate id "${id}"`);
  return p;
}

export function getPlateFactors(): Tpi1Factors {
  return PLATE_FACTORS;
}

/**
 * TPI 1 heel joint reduction HR (Section 8.3.2.2, E8.3-1).
 * @param riseOver12 rise per 12 in of run of the top chord (12 * tan(theta))
 * @param isHeel true for the heel joints in TPI 1 Figure 8.3-2
 * @param isRaisedHeel true for energy / raised heels (not covered by the reduction)
 */
export function heelReductionFactor(riseOver12: number, isHeel: boolean, isRaisedHeel: boolean): number {
  const f = PLATE_FACTORS.heelReduction;
  if (!isHeel || isRaisedHeel) return 1.0;
  if (riseOver12 >= f.steepSlopeRise) return 1.0;
  const hr = f.base - f.slopeCoef * (riseOver12 - f.offset);
  return Math.min(f.max, Math.max(f.min, hr));
}

// ---------------------------------------------------------------------------
// Bolted connections
// ---------------------------------------------------------------------------

const BOLTS = check<BoltData>('bolts.json', validateBolts, boltsJson);

export function getBoltData(): BoltData {
  return BOLTS;
}

// ---------------------------------------------------------------------------
// Walls and beams: engineered beams, posts, wall design inputs
// ---------------------------------------------------------------------------

const ENGINEERED = check<EngineeredFile>('walls/engineered.json', validateEngineered, engineeredJson);
assertUniqueIds('engineered beam product', ENGINEERED.products.map((p) => p.id));
const POSTS = check<PostsFile>('walls/posts.json', validatePosts, postsJson);
assertUniqueIds('post species', POSTS.species.map((p) => p.id));
assertUniqueIds('post size', POSTS.sizes.map((p) => p.id));
const WALL_DESIGN = check<WallDesignData>('walls/wall-design.json', validateWallDesign, wallDesignJson);
for (const sp of POSTS.species) getLumber(sp.dimensionLumber);

export function getEngineeredFile(): EngineeredFile {
  return ENGINEERED;
}

export function listEngineeredProducts(): EngineeredProduct[] {
  return [...ENGINEERED.products];
}

export function getEngineeredProduct(id: string): EngineeredProduct {
  const p = ENGINEERED.products.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown engineered beam product "${id}"`);
  return p;
}

export function getPostsFile(): PostsFile {
  return POSTS;
}

export function getPostSpecies(id: string): PostSpecies {
  const s = POSTS.species.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown post species "${id}"`);
  return s;
}

export function getWallDesignData(): WallDesignData {
  return WALL_DESIGN;
}

// ---------------------------------------------------------------------------
// Snow regions
// ---------------------------------------------------------------------------

export function getSnowRegionsFile(): SnowRegionsFile {
  return SNOW;
}

export function getSnowRegions(): SnowRegion[] {
  return [...SNOW.regions];
}

export function getDefaultSnowRegion(): SnowRegion {
  const r = SNOW.regions.find((x) => x.default === true);
  if (!r) throw new DataValidationError('No default snow region');
  return r;
}
