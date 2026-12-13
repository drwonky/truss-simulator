import { numberTruss } from '@/model/numbering';
import { DiagnosticError } from '@/model/diagnostics';
import {
  buildEnvelope,
  buildTruss,
  parseDslOrThrow,
  type Envelope,
  type EnvelopeParams,
  type SupportDef,
  type TrussDefinition,
} from '@/geometry';
import { lumberChoices } from '@/data/lumberLabel';
import { AUTO_SPECIES, AUTO_SPECIES_LABELS, DEFAULT_AUTO_TARGET, MAX_AUTO_TARGET, MIN_AUTO_TARGET } from '@/app/autoLumber';
import { getSection } from '@/data';
import { SECTION_IDS } from '@/model/validate';
import type { MemberSection } from '@/model/types';
import {
  STEEL_GRADES,
  PLATE_GRADES,
  STEEL_SIZES,
  STEEL_WALLS,
  isSteelSection,
  nearestWall,
  parseSteelSection,
  steelSectionFromForm,
  wallsForSize,
} from '@/steel';
import { formatLength, formatPitch, riseToAngle, trimNumber } from '@/units';
import { resolveParams } from './schema';
import {
  TemplateParamError,
  type NumberParamSpec,
  type ParamSchema,
  type ParamSpec,
  type Template,
  type TemplateParams,
} from './types';

/* ------------------------------------------------------------------ */
/* Shared parameters                                                   */
/* ------------------------------------------------------------------ */

const sectionEnum = SECTION_IDS as readonly string[];
const LUMBER = lumberChoices();

/** The three roles that carry a section, with their parameter prefixes. */
export const ROLE_KEYS = ['topChord', 'bottomChord', 'web'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

const STEEL_ON = { param: 'material', equals: 'steel' } as const;
const WOOD_ON = { param: 'material', equals: 'wood' } as const;
const AUTO_ON = { param: 'autoLumber', equals: true } as const;
const AUTO_OFF = { param: 'autoLumber', equals: false } as const;

/** Steel parameters of one role: size, wall thickness (only the walls that exist for the size) and grade. */
function steelRoleParams(role: RoleKey, group: string, size: string, wall: string): Record<string, ParamSpec> {
  return {
    [`${role}SteelSize`]: {
      type: 'string',
      title: 'Tube dimensions',
      description: 'Nominal outside dimensions of the rectangular tube, short x long side. The long side goes in the plane of the truss.',
      group,
      enum: STEEL_SIZES.map((s) => s.id),
      enumLabels: STEEL_SIZES.map((s) => s.label),
      default: size,
      visibleWhen: STEEL_ON,
    },
    [`${role}SteelWall`]: {
      type: 'string',
      title: 'Wall thickness',
      description: 'Gauge or fractional wall; only the thicknesses made for the chosen size are listed.',
      group,
      enum: STEEL_WALLS.map((w) => w.id),
      enumLabels: STEEL_WALLS.map((w) => w.label),
      default: wall,
      visibleWhen: STEEL_ON,
      optionsFor: { param: `${role}SteelSize`, allowed: (v) => wallsForSize(v).map((w) => w.id) },
    },
    [`${role}SteelFlat`]: {
      type: 'boolean',
      title: 'Turn the tube flat',
      description: 'Unticked: the long side is in the plane of the truss (stiffest in the plane, the usual way). Ticked: the long side is across the truss, which makes the joints compact and lets two diagonals sit side by side.',
      group,
      default: false,
      visibleWhen: STEEL_ON,
    },
    [`${role}SteelGrade`]: {
      type: 'string',
      title: 'Steel grade',
      group,
      enum: STEEL_GRADES.map((g) => g.id),
      enumLabels: STEEL_GRADES.map((g) => `${g.label} (Fy ${g.Fy} / Fu ${g.Fu} ksi${g.typical ? ', typical' : ''}${g.note ? `; ${g.note}` : ''})`),
      default: 'a500c',
      visibleWhen: STEEL_ON,
    },
  };
}

/** True when the parameters describe a steel truss. */
export const isSteel = (p: TemplateParams): boolean => p.material === 'steel';

/** Section id and lumber / steel grade id of a role, for wood or steel. */
export function roleSpec(p: TemplateParams, role: RoleKey): { section: MemberSection; lumber: string } {
  if (isSteel(p)) {
    return { section: steelSectionFromForm(p[`${role}SteelSize`] as string, p[`${role}SteelWall`] as string, p[`${role}SteelFlat`] === true), lumber: p[`${role}SteelGrade`] as string };
  }
  return { section: p[`${role}Section`] as MemberSection, lumber: p[`${role}Lumber`] as string };
}

/** Depth in the plane of the truss of any section id (lumber or steel), inches. */
export function memberDepth(section: string): number {
  return isSteelSection(section) ? parseSteelSection(section).H : getSection(section).d;
}

/** Parameters every template shares: the envelope basics and member sections. */
export function commonParams(overrides: {
  span?: Partial<NumberParamSpec>;
  pitch?: Partial<NumberParamSpec>;
  heelHeight?: Partial<NumberParamSpec>;
  overhangRight?: Partial<NumberParamSpec>;
  omit?: string[];
} = {}): Record<string, ParamSpec> {
  const all: Record<string, ParamSpec> = {
    span: {
      type: 'number',
      title: 'Span',
      description: 'Out to out of the bearing walls, measured at the bottom edge of the bottom chord',
      unit: 'length',
      default: 336,
      minimum: 96,
      maximum: 960,
      step: 6,
      ...overrides.span,
    },
    pitch: {
      type: 'number',
      title: 'Top chord pitch',
      description: 'Roof pitch (rise per 12 of run)',
      unit: 'pitch',
      default: riseToAngle(6),
      minimum: riseToAngle(2),
      maximum: riseToAngle(16),
      step: 0.005,
      ...overrides.pitch,
    },
    overhang: {
      type: 'number',
      title: 'Overhang',
      description: 'Horizontal overhang beyond each bearing, measured from the outside face of the wall (the left one when the right differs)',
      unit: 'length',
      default: 24,
      minimum: 0,
      maximum: 96,
      step: 1,
    },
    separateOverhangs: {
      type: 'boolean',
      title: 'Different overhang on the right',
      description: 'Untick for the same overhang at both ends',
      default: false,
    },
    overhangRight: {
      type: 'number',
      title: 'Overhang, right',
      description: 'Horizontal overhang beyond the right bearing (0 for none)',
      unit: 'length',
      default: 24,
      minimum: 0,
      maximum: 96,
      step: 1,
      visibleWhen: { param: 'separateOverhangs', equals: true },
      ...overrides.overhangRight,
    },
    heelHeight: {
      type: 'number',
      title: 'Heel height',
      description:
        'Vertical distance at the outside face of the wall from the bottom of the bottom chord to the top of the top chord (never less than the bottom chord depth, and raised automatically if the chords need more; raise it for an energy heel)',
      unit: 'length',
      default: 3.5,
      minimum: 0,
      maximum: 48,
      step: 0.5,
      ...overrides.heelHeight,
    },
    bearingWidth: {
      type: 'number',
      title: 'Bearing (wall plate) width',
      description:
        'Width of the wall plate the truss sits on (3.5 in for a 2x4 wall, 5.5 in for a 2x6 wall). The reaction acts at its centre, half this width inside the outside face of the wall, and the bearing check uses it',
      unit: 'length',
      default: 3.5,
      minimum: 1.5,
      maximum: 12,
      step: 0.5,
    },
    spacing: {
      type: 'number',
      title: 'Truss spacing',
      description: 'On center; converts area loads to line loads',
      unit: 'length',
      default: 24,
      minimum: 12,
      maximum: 48,
      step: 1,
    },
    material: {
      type: 'string',
      title: 'Material',
      description:
        'Wood: lumber chords and webs joined with truss plates or bolts. Steel: rectangular hollow structural section (HSS) tube, members welded together.',
      enum: ['wood', 'steel'],
      enumLabels: ['Wood (lumber)', 'Steel (HSS tube, welded)'],
      default: 'wood',
    },
    autoLumber: {
      type: 'boolean',
      title: 'Choose lumber automatically',
      description:
        'The program picks, for the top chord, bottom chord and webs, the cheapest size and grade of the chosen lumber that keeps every member at or below the target CSI and passes deflection, bearing and the truss plates. The size and grade fields below then show the choice and cannot be edited. Wood only (steel is not sized automatically).',
      group: 'Lumber selection',
      default: false,
      visibleWhen: WOOD_ON,
    },
    autoPool: {
      type: 'string',
      title: 'Lumber to choose from',
      description:
        'Conventional: visually graded lumber (the grades in the data). Machine stress rated: MSR chords (higher design values, higher price) with visually graded webs, the usual practice.',
      group: 'Lumber selection',
      enum: ['conventional', 'msr'],
      enumLabels: ['Conventional lumber (visually graded)', 'Machine stress rated (MSR) chords, conventional webs'],
      default: 'conventional',
      visibleWhen: AUTO_ON,
    },
    autoSpecies: {
      type: 'string',
      title: 'Species',
      description: 'Restrict the choice to one species group, or let the program use whichever passes at the lowest price.',
      group: 'Lumber selection',
      enum: AUTO_SPECIES as readonly string[],
      enumLabels: AUTO_SPECIES.map((s) => AUTO_SPECIES_LABELS[s]),
      default: 'any',
      visibleWhen: AUTO_ON,
    },
    autoTarget: {
      type: 'number',
      title: 'Target CSI',
      description: 'The highest combined stress index any member may have: 1.00 is the limit, 0.85 to 0.95 is typical for a cheapest-passing truss.',
      group: 'Lumber selection',
      unit: 'none',
      default: DEFAULT_AUTO_TARGET,
      minimum: MIN_AUTO_TARGET,
      maximum: MAX_AUTO_TARGET,
      step: 0.05,
      visibleWhen: AUTO_ON,
    },
    topChordSection: {
      type: 'string',
      title: 'Size',
      group: 'Top chord',
      enum: sectionEnum,
      default: '2x4',
      visibleWhen: WOOD_ON,
      enabledWhen: AUTO_OFF,
    },
    topChordLumber: {
      type: 'string',
      title: 'Species / grade',
      group: 'Top chord',
      enum: LUMBER.ids,
      enumLabels: LUMBER.labels,
      default: 'spf-no2',
      visibleWhen: WOOD_ON,
      enabledWhen: AUTO_OFF,
    },
    ...steelRoleParams('topChord', 'Top chord', '2x3', '0.12'),
    bottomChordSection: {
      type: 'string',
      title: 'Size',
      group: 'Bottom chord',
      enum: sectionEnum,
      default: '2x4',
      visibleWhen: WOOD_ON,
      enabledWhen: AUTO_OFF,
    },
    bottomChordLumber: {
      type: 'string',
      title: 'Species / grade',
      group: 'Bottom chord',
      enum: LUMBER.ids,
      enumLabels: LUMBER.labels,
      default: 'spf-no2',
      visibleWhen: WOOD_ON,
      enabledWhen: AUTO_OFF,
    },
    ...steelRoleParams('bottomChord', 'Bottom chord', '2x3', '0.12'),
    webSection: {
      type: 'string',
      title: 'Size',
      group: 'Webs',
      enum: sectionEnum,
      default: '2x4',
      visibleWhen: WOOD_ON,
      enabledWhen: AUTO_OFF,
    },
    webLumber: {
      type: 'string',
      title: 'Species / grade',
      group: 'Webs',
      enum: LUMBER.ids,
      enumLabels: LUMBER.labels,
      default: 'spf-no2',
      visibleWhen: WOOD_ON,
      enabledWhen: AUTO_OFF,
    },
    ...steelRoleParams('web', 'Webs', '1x2', '0.083'),
    steelBraceTop: {
      type: 'number',
      title: 'Top chord bracing spacing',
      description: 'Steel: spacing of the purlins or sheathing clips that brace the top chord out of the plane of the truss (the unbraced length for out-of-plane buckling)',
      group: 'Steel bracing',
      unit: 'length',
      default: 24,
      minimum: 6,
      maximum: 240,
      step: 6,
      visibleWhen: STEEL_ON,
    },
    steelBraceBottom: {
      type: 'number',
      title: 'Bottom chord bracing spacing',
      description: 'Steel: spacing of the ceiling battens, bridging or ties that brace the bottom chord out of the plane of the truss',
      group: 'Steel bracing',
      unit: 'length',
      default: 120,
      minimum: 6,
      maximum: 480,
      step: 6,
      visibleWhen: STEEL_ON,
    },
    steelStockFt: {
      type: 'string',
      title: 'Steel stock length',
      description: 'Steel: length of the tube bars the cut list is nested into (20 ft is what local yards usually sell). Affects the cut list and take-off only.',
      group: 'Steel cut list',
      enum: ['20', '24'],
      enumLabels: ['20 ft', '24 ft'],
      default: '20',
      visibleWhen: STEEL_ON,
    },
    steelSplice: {
      type: 'boolean',
      title: 'Splice pieces longer than the stock length',
      description:
        'Steel: a chord piece longer than the stock bar is cut in two, a long segment and a short filler, and joined with a fabricated weld splice (a side plate on each face of the tube and a short bar on the edge away from the webs) instead of buying longer stock. Affects the cut list and take-off only.',
      group: 'Steel cut list',
      default: true,
      visibleWhen: STEEL_ON,
    },
    steelSpliceThickness: {
      type: 'string',
      title: 'Splice plate thickness',
      description: 'Steel: thickness of the splice plates. Automatic = the tube wall rounded up to a standard plate thickness, at least 3/16 in.',
      group: 'Steel cut list',
      enum: ['auto', '0.125', '0.1875', '0.25', '0.3125', '0.375', '0.5'],
      enumLabels: ['Automatic', '1/8 in', '3/16 in', '1/4 in', '5/16 in', '3/8 in', '1/2 in'],
      default: 'auto',
      visibleWhen: STEEL_ON,
    },
    steelSpliceGrade: {
      type: 'string',
      title: 'Splice plate grade',
      description: 'Steel: grade of the splice plates (E70XX fillet welds).',
      group: 'Steel cut list',
      enum: PLATE_GRADES.map((g) => g.id),
      enumLabels: PLATE_GRADES.map((g) => `${g.label} (Fy ${g.Fy} ksi)`),
      default: 'a36',
      visibleWhen: STEEL_ON,
    },
    woodSplice: {
      type: 'boolean',
      title: 'Splice chords longer than the stock',
      description:
        'Wood: a chord piece longer than the largest stock board is cut in two with a square butt joint and joined with a splice (plates or scabs), checked for the force and moment at the splice, instead of being flagged for special order. Affects the cut list, take-off and shop drawing only.',
      group: 'Wood cut list',
      default: true,
      visibleWhen: WOOD_ON,
    },
    woodSpliceStockFt: {
      type: 'string',
      title: 'Max stock length',
      description: 'Wood: the longest board you can buy; a chord piece longer than this is spliced.',
      group: 'Wood cut list',
      enum: ['16', '18', '20'],
      enumLabels: ['16 ft', '18 ft', '20 ft'],
      default: '20',
      visibleWhen: WOOD_ON,
    },
    woodSpliceType: {
      type: 'string',
      title: 'Splice type',
      description: 'Wood: a metal truss plate on each face (the usual truss splice), or a lumber scab of the same size and grade on each face, through-bolted (NDS Chapter 12).',
      group: 'Wood cut list',
      enum: ['plate', 'scab'],
      enumLabels: ['Metal truss plate', 'Scab, bolted'],
      default: 'plate',
      visibleWhen: WOOD_ON,
    },
    steelKerf: {
      type: 'number',
      title: 'Saw kerf',
      description: 'Steel: width of the saw cut lost between two pieces cut from one bar. Affects the cut list and take-off only.',
      group: 'Steel cut list',
      unit: 'length',
      default: 0.125,
      minimum: 0,
      maximum: 0.25,
      step: 0.0625,
      visibleWhen: STEEL_ON,
    },
  };
  for (const k of overrides.omit ?? []) delete all[k];
  return all;
}

/* ------------------------------------------------------------------ */
/* Node-language text helpers                                          */
/* ------------------------------------------------------------------ */

/** A length as node-language text, precise to a billionth of an inch. */
export const L = (inches: number): string => formatLength(inches, { decimals: 9 });
/** A percentage as node-language text (precise enough that 100/3 % lands within 1e-10 of a third). */
export const pct = (value: number): string => `${trimNumber(value, 12)}%`;

/** Left and right overhang of a template's parameters (the right one follows the left unless "different overhang on the right" is ticked). */
export function overhangs(p: TemplateParams): { overhang: number; overhangRight: number } {
  const left = p.overhang as number;
  return { overhang: left, overhangRight: p.separateOverhangs === true ? (p.overhangRight as number) : left };
}

export interface CommonValues {
  span: number;
  overhang: number;
  heelHeight: number;
}

/** The three key-point definitions every template starts with, plus overhang tails when present. */
export function baseNodes(p: { overhang: number; overhangRight?: number }): string[] {
  return [
    'heelL = support(left)',
    'heelR = support(right)',
    'peak = apex',
    ...(p.overhang > 0 ? ['tailL = onChord(tailLeft, 100%)'] : []),
    ...((p.overhangRight ?? p.overhang) > 0 ? ['tailR = onChord(tailRight, 100%)'] : []),
  ];
}

/**
 * Top chord lines for a symmetric gable. `leftMid` are the nodes between heelL and peak (ordered
 * from the heel); `rightMid` the nodes between peak and heelR (ordered from the peak).
 */
export function topChordLines(p: { overhang: number; overhangRight?: number }, leftMid: string[], rightMid: string[]): string[] {
  const tailL = p.overhang > 0;
  const tailR = (p.overhangRight ?? p.overhang) > 0;
  return [
    `chord TCL: ${[...(tailL ? ['tailL'] : []), 'heelL', ...leftMid, 'peak'].join(' - ')}`,
    `chord TCR: ${['peak', ...rightMid, 'heelR', ...(tailR ? ['tailR'] : [])].join(' - ')}`,
  ];
}

/** Envelope for the common case: one pitch, symmetric overhangs, flat bottom chord. */
export function baseEnvelope(p: { span: number; pitch: number; overhang: number; overhangRight?: number; heelHeight: number }): EnvelopeParams {
  return {
    span: p.span,
    leftPitch: p.pitch,
    leftOverhang: p.overhang,
    rightOverhang: p.overhangRight ?? p.overhang,
    heelHeight: p.heelHeight,
  };
}

/** Actual (dressed) depth of a section in the plane of the truss, inches: 3.5 for a 2x4. */
export const sectionDepth = (section: string): number => memberDepth(section);

let centreLine = false;

/**
 * Run `fn` with templates building the legacy CENTRE-LINE envelope (heel joints at x = 0 and x = span, the
 * supports on them, no chord depths). The truss-industry convention is the default; this exists for hand
 * calculations that assume the reaction at the heel (the analysis tests) and for comparing the two.
 */
export function withCentreLineConvention<T>(fn: () => T): T {
  const before = centreLine;
  centreLine = true;
  try {
    return fn();
  } finally {
    centreLine = before;
  }
}

/**
 * Put the envelope in the truss-industry convention (see geometry/envelope.ts): the chord depths
 * of the template's top and bottom chord sections and the bearing (wall plate) width. Anything the
 * template already set explicitly is kept.
 */
export function completeEnvelope(env: EnvelopeParams, p: TemplateParams): EnvelopeParams {
  if (centreLine) return env;
  return {
    topChordDepth: memberDepth(roleSpec(p, 'topChord').section),
    bottomChordDepth: memberDepth(roleSpec(p, 'bottomChord').section),
    bearingWidth: typeof p.bearingWidth === 'number' ? p.bearingWidth : 3.5,
    ...env,
  };
}

/** Heights of the chord working lines at a horizontal distance x from the left outside wall face. */
export interface ChordHeights {
  span: number;
  top(x: number): number;
  bottom(x: number): number;
}

const heightOn = (poly: readonly { x: number; y: number }[], x: number): number => {
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1]!;
    const b = poly[i]!;
    if (x <= b.x + 1e-9 || i === poly.length - 1) return b.x === a.x ? b.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
  }
  return poly[0]?.y ?? 0;
};

/**
 * Chord heights of a gable envelope. Web panel points are placed by their horizontal distance from the
 * outside face of the wall (a percentage of the half span, as the truss drawings dimension them), at the
 * height of the working line there.
 */
export function chordHeights(env: Envelope): ChordHeights {
  const left = env.chords.topLeft ?? [];
  const right = [...(env.chords.topRight ?? [])].reverse();
  const bottom = env.chords.bottom ?? [];
  return {
    span: env.span,
    top: (x) => heightOn(x <= env.peakX ? left : right, x),
    bottom: (x) => heightOn(bottom, x),
  };
}

/** Node-language `at(...)` text for a point on the top or bottom working line at horizontal position x. */
export const atTop = (h: ChordHeights, x: number): string => `at(x=${L(x)}, y=${L(h.top(x))})`;
export const atBottom = (h: ChordHeights, x: number): string => `at(x=${L(x)}, y=${L(h.bottom(x))})`;

/** The envelope a template's parameters produce, for templates that place nodes by coordinates. */
export function envelopeOf(env: EnvelopeParams, p: TemplateParams): Envelope {
  try {
    return buildEnvelope(completeEnvelope(env, p));
  } catch (e) {
    throw new TemplateParamError(e instanceof Error ? e.message : String(e));
  }
}

/* ------------------------------------------------------------------ */
/* Template factory                                                    */
/* ------------------------------------------------------------------ */

export interface TemplateSpec {
  id: string;
  name: string;
  description: string;
  properties: Record<string, ParamSpec>;
  /** Check combinations of parameters; throw TemplateParamError with a helpful message. */
  validate?(p: TemplateParams): void;
  /** See Template.normalize; defaults to the identity. */
  normalize?(next: TemplateParams, prev?: Partial<TemplateParams>): TemplateParams;
  /** Produce the envelope, node-language text and (optionally) non-default supports. */
  define(p: TemplateParams): { envelope: EnvelopeParams; dsl: string[]; supports?: SupportDef[]; title?: string };
}

export const num = (p: TemplateParams, key: string): number => p[key] as number;

/** A steel truss must use wall thicknesses that exist for the chosen tube sizes. */
function validateSteel(p: TemplateParams): void {
  if (!isSteel(p)) return;
  for (const role of ROLE_KEYS) {
    const size = p[`${role}SteelSize`] as string;
    const wall = p[`${role}SteelWall`] as string;
    if (!wallsForSize(size).some((w) => w.id === wall)) {
      throw new TemplateParamError(`A ${size} tube is not made with a ${wall} in wall; choose another thickness or size`, `${role}SteelWall`);
    }
  }
}

/** When a tube size changes, move a wall thickness the new size does not come in to the nearest one that it does. */
function normalizeSteel(p: TemplateParams): TemplateParams {
  for (const role of ROLE_KEYS) {
    const size = p[`${role}SteelSize`];
    const wall = p[`${role}SteelWall`];
    if (typeof size === 'string' && typeof wall === 'string') p[`${role}SteelWall`] = nearestWall(size, wall);
  }
  return p;
}

/** Steel trusses are not sized automatically: the box is cleared when the material is steel. */
function normalizeAuto(p: TemplateParams): TemplateParams {
  if (p.material === 'steel' && p.autoLumber === true) p.autoLumber = false;
  return p;
}

/** Build a Template from a spec. Every template is defined through the node language. */
export function defineTemplate(spec: TemplateSpec): Template {
  const paramSchema: ParamSchema = { type: 'object', properties: spec.properties };

  const definition = (input: Partial<TemplateParams> = {}): TrussDefinition => {
    const p = resolveParams(paramSchema, input);
    validateSteel(p);
    spec.validate?.(p);
    let defined: ReturnType<TemplateSpec['define']>;
    try {
      defined = spec.define(p);
    } catch (e) {
      // define() may build the envelope to place nodes (envelopeOf): name the template in the message.
      if (e instanceof TemplateParamError && e.param === undefined && !e.message.startsWith(`${spec.name}:`)) {
        throw new TemplateParamError(`${spec.name}: ${e.message}`);
      }
      throw e;
    }
    const { dsl, supports, title } = defined;
    const envelope = completeEnvelope(defined.envelope, p);
    const program = parseDslOrThrow(dsl.join('\n'));
    const label =
      title ??
      `${spec.name} ${formatLength(num(p, 'span'))}${'pitch' in p ? ` ${formatPitch(num(p, 'pitch'))}` : ''}`;
    return {
      name: label,
      envelope,
      nodes: program.nodes,
      members: program.members,
      ...(supports ? { supports } : {}),
      defaults: {
        spacing: num(p, 'spacing'),
        topChordSection: roleSpec(p, 'topChord').section,
        bottomChordSection: roleSpec(p, 'bottomChord').section,
        webSection: roleSpec(p, 'web').section,
        topChordLumber: roleSpec(p, 'topChord').lumber,
        bottomChordLumber: roleSpec(p, 'bottomChord').lumber,
        webLumber: roleSpec(p, 'web').lumber,
        bearingWidth: typeof p.bearingWidth === 'number' ? p.bearingWidth : 3.5,
        ...(isSteel(p)
          ? { connection: 'welded' as const, steel: { braceTop: num(p, 'steelBraceTop'), braceBottom: num(p, 'steelBraceBottom') } }
          : {}),
      },
    };
  };

  return {
    id: spec.id,
    name: spec.name,
    description: spec.description,
    paramSchema,
    definition,
    normalize: (next, prev) => normalizeAuto(normalizeSteel(spec.normalize ? spec.normalize({ ...next }, prev) : { ...next })),
    build(input = {}) {
      const def = definition(input);
      try {
        return numberTruss(buildTruss(def).model);
      } catch (e) {
        if (e instanceof DiagnosticError) throw new TemplateParamError(`${spec.name}: ${e.message}`);
        throw e;
      }
    },
  };
}
