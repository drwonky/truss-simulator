import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { templateRegistry } from '@/core/registries';
import { buildTruss, parseDslOrThrow, printDsl } from '@/geometry';
import { deserializeModel, serializeModel, validateModel } from '@/model';
import type { TrussModel } from '@/model/types';
import {
  TemplateParamError,
  builtInTemplates,
  defaultParams,
  getTemplate,
  registerTemplates,
  resolveParams,
  type ParamSchema,
  type Template,
  type TemplateParams,
} from '@/templates';
import { riseToAngle } from '@/units';
import { memberKeys, mirrorMap, pinJointedRigidity } from './helpers';

const IDS = ['king-post', 'queen-post', 'fink', 'howe', 'pratt', 'fan', 'scissor', 'mono', 'dual-pitch', 'gambrel', 'attic', 'a-frame'];
const node = (m: TrussModel, id: string) => m.nodes.find((n) => n.id === id) as { id: string; x: number; y: number };

describe('catalog and registry', () => {
  beforeAll(() => registerTemplates());

  it('lists all twelve templates in catalog order', () => {
    expect(builtInTemplates.map((t) => t.id)).toEqual(IDS);
    for (const t of builtInTemplates) {
      expect(getTemplate(t.id)).toBe(t);
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.description.length).toBeGreaterThan(10);
    }
    expect(getTemplate('nope')).toBeUndefined();
  });

  it('registers into templateRegistry, idempotently', () => {
    registerTemplates();
    registerTemplates();
    expect(templateRegistry.list().map((t) => t.id)).toEqual(expect.arrayContaining(IDS));
    expect(templateRegistry.get('fink')).toBe(getTemplate('fink'));
  });
});

describe('parameter schemas', () => {
  it.each(IDS)('%s: every property is well formed and its default is valid', (id) => {
    const t = getTemplate(id) as Template;
    expect(t.paramSchema.type).toBe('object');
    const keys = Object.keys(t.paramSchema.properties);
    expect(keys.length).toBeGreaterThanOrEqual(6);
    for (const [key, spec] of Object.entries(t.paramSchema.properties)) {
      expect(spec.title, key).toBeTruthy();
      if (spec.type === 'number' || spec.type === 'integer') {
        expect(['length', 'pitch', 'percent', 'count']).toContain(spec.unit);
        expect(spec.minimum, key).toBeDefined();
        expect(spec.maximum, key).toBeDefined();
        expect(spec.default).toBeGreaterThanOrEqual(spec.minimum as number);
        expect(spec.default).toBeLessThanOrEqual(spec.maximum as number);
        expect(spec.minimum).toBeLessThan(spec.maximum as number);
        if (spec.type === 'integer') expect(Number.isInteger(spec.default)).toBe(true);
      } else if (spec.type === 'string') {
        expect(spec.enum).toContain(spec.default);
      } else {
        expect(typeof spec.default).toBe('boolean');
      }
    }
    // resolve(defaults) is the identity, and build() with no arguments equals build(defaults)
    expect(resolveParams(t.paramSchema, defaultParams(t.paramSchema))).toEqual(defaultParams(t.paramSchema));
    expect(t.build()).toEqual(t.build(defaultParams(t.paramSchema)));
  });

  it('shares the default envelope: 28 ft span, 6/12, 24" overhang, 3.5" heel, 24" spacing', () => {
    for (const id of ['queen-post', 'fink', 'howe', 'pratt', 'fan']) {
      const d = defaultParams((getTemplate(id) as Template).paramSchema);
      expect(d).toMatchObject({ span: 336, overhang: 24, heelHeight: 3.5, spacing: 24, topChordSection: '2x4', bottomChordSection: '2x4', webSection: '2x4', topChordLumber: 'spf-no2' });
      expect(d.pitch).toBeCloseTo(riseToAngle(6), 12);
    }
  });

  it('exposes units so forms can be generated', () => {
    const fink = (getTemplate('fink') as Template).paramSchema.properties;
    expect(fink.span).toMatchObject({ unit: 'length', default: 336 });
    expect(fink.pitch).toMatchObject({ unit: 'pitch' });
    expect(fink.point1).toMatchObject({ unit: 'percent', visibleWhen: { param: 'webs', min: 2 } });
    expect(fink.point4).toMatchObject({ unit: 'percent', visibleWhen: { param: 'webs', min: 8 } });
    const howe = (getTemplate('howe') as Template).paramSchema.properties;
    expect(howe.panels).toMatchObject({ type: 'integer', unit: 'count', default: 6 });
  });

  const schema: ParamSchema = {
    type: 'object',
    properties: {
      n: { type: 'integer', title: 'N', unit: 'count', default: 4, minimum: 2, maximum: 8 },
      x: { type: 'number', title: 'X', unit: 'length', default: 10, minimum: 0 },
      e: { type: 'string', title: 'E', enum: ['a', 'b'], default: 'a' },
      b: { type: 'boolean', title: 'B', default: false },
    },
  };

  it.each([
    [{ n: 1 }, /N must be at least 2/, 'n'],
    [{ n: 9 }, /N must be at most 8/, 'n'],
    [{ n: 3.5 }, /whole number/, 'n'],
    [{ n: NaN }, /must be a number/, 'n'],
    [{ x: -1 }, /X must be at least 0/, 'x'],
    [{ x: '5' as unknown as number }, /must be a number/, 'x'],
    [{ e: 'c' }, /E must be one of a, b/, 'e'],
    [{ b: 1 as unknown as boolean }, /true or false/, 'b'],
    [{ zzz: 1 }, /Unknown parameter "zzz"; known parameters: n, x, e, b/, 'zzz'],
  ] as [Partial<TemplateParams>, RegExp, string][])('resolveParams rejects %j', (input, message, param) => {
    try {
      resolveParams(schema, input);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(TemplateParamError);
      expect((e as Error).message).toMatch(message);
      expect((e as TemplateParamError).param).toBe(param);
    }
  });

  it('resolveParams fills defaults and keeps given values', () => {
    expect(resolveParams(schema, { n: 6, b: true })).toEqual({ n: 6, x: 10, e: 'a', b: true });
  });

  it('templates reject bad parameters when building', () => {
    expect(() => getTemplate('fink')?.build({ span: 10 })).toThrow(TemplateParamError);
    expect(() => getTemplate('fink')?.build({ bogus: 1 })).toThrow(/Unknown parameter/);
    expect(() => getTemplate('howe')?.build({ panels: 5 })).toThrow(/even number/);
    expect(() => getTemplate('scissor')?.build({ bottomPitch: riseToAngle(10), pitch: riseToAngle(4) })).toThrow(TemplateParamError);
    expect(() => getTemplate('scissor')?.build({ bottomPitch: riseToAngle(10), pitch: riseToAngle(4) })).toThrow(/Scissor: .*bottom chord is only/);
    expect(() => getTemplate('attic')?.build({ roomWidth: 300 })).toThrow(/Room width/);
    expect(() => getTemplate('attic')?.build({ roomHeight: 120 })).toThrow(/does not fit under the top chords/);
  });
});

describe('default models', () => {
  it.each(IDS)('%s builds a valid model with the documented defaults', (id) => {
    const t = getTemplate(id) as Template;
    const result = buildTruss(t.definition());
    const m = result.model;
    expect(validateModel(m)).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(m.schemaVersion).toBe(1);
    expect(m.name).toMatch(new RegExp(`^${t.name}`));
    expect(m.spacing).toBe(24);
    // supports: pin left, roller right (pin both for the A-frame, which thrusts), both at heel nodes
    expect(m.supports.map((s) => s.type)).toEqual(id === 'a-frame' ? ['pin', 'pin'] : ['pin', 'roller']);
    const [left, right] = m.supports.map((s) => node(m, s.node));
    expect(left?.x).toBe(0);
    expect(right?.x).toBe(t.paramSchema.properties.span?.default);
    expect(m.supports.every((s) => s.bearingWidth === 3.5)).toBe(true);
    // lumber and sections
    for (const mem of m.members) {
      expect(mem.lumber).toBe('spf-no2');
      expect(mem.section).toBe(
        (id === 'attic' && mem.id.startsWith('BC')) || (id === 'a-frame' && mem.role === 'topChord') ? '2x8' : '2x4',
      );
      expect(mem.releaseStart).toBe(mem.role === 'web');
      expect(mem.releaseEnd).toBe(mem.role === 'web');
    }
    // a joint at every node, plates by default, heels marked
    // A joint wherever two or more members meet; none at free ends (overhang tail tips).
    // Nor where one continuous chord passes through (A-frame rafter over its heel).
    const count = (id: string) => {
      const here = m.members.filter((x) => x.start === id || x.end === id);
      const chordBase = (mid: string) => mid.replace(/\.\d+$/, '');
      const sameChord = here.length > 0 && here.every((x) => x.role === 'topChord' && chordBase(x.id) === chordBase(here[0]!.id));
      return sameChord ? 1 : here.length;
    };
    expect(m.joints.map((j) => j.node)).toEqual(m.nodes.filter((n) => count(n.id) >= 2).map((n) => n.id));
    for (const n of m.nodes.filter((x) => count(x.id) < 2)) expect(m.joints.some((j) => j.node === n.id)).toBe(false);
    expect(m.joints.every((j) => j.connection === 'plate' && j.plate === 'mitek-mt20')).toBe(true);
    const heels = m.joints.filter((j) => j.isHeel).map((j) => node(m, j.node).x);
    expect(heels.sort((a, b) => a - b)).toEqual(id === 'a-frame' ? [] : id === 'mono' ? [0] : [0, t.paramSchema.properties.span?.default]);
    // roles
    expect(new Set(m.members.map((x) => x.role))).toEqual(
      new Set(id === 'a-frame' ? ['topChord', 'web'] : ['topChord', 'bottomChord', 'web']),
    );
  });

  // The A-frame is not a pin-jointed truss: its continuous rafters carry bending (see aFrame.test.ts).
  it.each(IDS.filter((id) => id !== 'queen-post' && id !== 'a-frame'))('%s is a rigid pin-jointed truss once overhangs are ignored', (id) => {
    const r = pinJointedRigidity(getTemplate(id)?.build() as TrussModel);
    expect(r.rank).toBe(r.equations);
    expect(r.unknowns).toBeGreaterThanOrEqual(r.equations);
  });

  it('queen post is rigid only with its cross bracing (then indeterminate by one)', () => {
    const braced = pinJointedRigidity(getTemplate('queen-post')?.build() as TrussModel);
    expect(braced.rank).toBe(braced.equations);
    expect(braced.unknowns).toBe(braced.equations + 1);
    const classic = pinJointedRigidity(getTemplate('queen-post')?.build({ crossBracing: false }) as TrussModel);
    expect(classic.rank).toBeLessThan(classic.equations);
  });

  it('determinate templates have exactly 2j unknowns', () => {
    for (const id of ['king-post', 'fink', 'howe', 'pratt', 'fan', 'scissor', 'mono', 'dual-pitch', 'gambrel']) {
      const r = pinJointedRigidity(getTemplate(id)?.build() as TrussModel);
      expect(r.unknowns, id).toBe(r.equations);
    }
    const attic = pinJointedRigidity(getTemplate('attic')?.build() as TrussModel);
    expect(attic.unknowns).toBe(attic.equations + 1);
  });
});

describe('hand-computed geometry', () => {
  it('Fink 28 ft, 6/12, 24" overhang', () => {
    const m = getTemplate('fink')?.build() as TrussModel;
    const at = (id: string) => node(m, id);
    expect(at('heelL')).toMatchObject({ x: 0, y: 3.5 });
    expect(at('heelR')).toMatchObject({ x: 336, y: 3.5 });
    expect(at('peak')).toMatchObject({ x: 168, y: 87.5 });
    expect(at('tailL')).toMatchObject({ x: -24, y: -8.5 });
    expect(at('tailR')).toMatchObject({ x: 360, y: -8.5 });
    // Bottom chord panel points at the third points of the 336 in span: 336/3 = 112 and 2*336/3 = 224.
    expect(at('bcL')).toMatchObject({ x: 112, y: 3.5 });
    expect(at('bcR')).toMatchObject({ x: 224, y: 3.5 });
    // Top chord panel points at mid-slope: half of the 168 in heel-to-peak run is 84 in (mirrored: 336 - 84 = 252),
    // and rise = 84 * 6/12 = 42 above the heel, so y = 3.5 + 42 = 45.5. (Check: peak y = 3.5 + 168/2 = 87.5.)
    expect(at('tcL')).toMatchObject({ x: 84, y: 45.5 });
    expect(at('tcR')).toMatchObject({ x: 252, y: 45.5 });
    expect(m.members.map((x) => x.id)).toEqual([
      'TCL.1', 'TCL.2', 'TCL.3', 'TCR.1', 'TCR.2', 'TCR.3', 'BC.1', 'BC.2', 'BC.3', 'W1', 'W2', 'W3', 'W4',
    ]);
    expect(m.members.find((x) => x.id === 'TCL.1')).toMatchObject({ start: 'tailL', end: 'heelL', role: 'topChord' });
    expect(m.members.find((x) => x.id === 'W2')).toMatchObject({ start: 'bcL', end: 'peak', role: 'web', releaseStart: true, releaseEnd: true });
  });

  it('Fink without overhang has no tail nodes or members', () => {
    const m = getTemplate('fink')?.build({ overhang: 0 }) as TrussModel;
    expect(m.nodes.map((n) => n.id)).toEqual(['heelL', 'heelR', 'peak', 'tcL', 'tcR', 'bcL', 'bcR']);
    expect(m.members.map((x) => x.id).filter((id) => id.startsWith('TC'))).toEqual(['TCL.1', 'TCL.2', 'TCR.1', 'TCR.2']);
  });

  it('King post: the bottom chord chain is split at mid-span', () => {
    const m = getTemplate('king-post')?.build({ overhang: 0 }) as TrussModel;
    expect(m.members.map((x) => x.id)).toEqual(['TCL', 'TCR', 'BC.1', 'BC.2', 'KP']);
    expect(node(m, 'bcMid')).toMatchObject({ x: 96, y: 3.5 });
    expect(node(m, 'peak')).toMatchObject({ x: 96, y: 51.5 });
  });

  it('Queen post: posts at a third of the span, up to the top chords', () => {
    const m = getTemplate('queen-post')?.build() as TrussModel;
    expect(node(m, 'tcL')).toMatchObject({ x: 112, y: 59.5 });
    expect(node(m, 'tcR')).toMatchObject({ x: 224, y: 59.5 });
    expect(m.members.map((x) => x.id)).toEqual(expect.arrayContaining(['DL', 'DR']));
    expect(getTemplate('queen-post')?.build({ crossBracing: false }).members.map((x) => x.id)).not.toContain('DL');
    const moved = getTemplate('queen-post')?.build({ postPosition: 25 }) as TrussModel;
    expect(node(moved, 'bcL').x).toBeCloseTo(84, 6);
    expect(node(moved, 'tcL').y).toBeCloseTo(3.5 + 42, 6);
  });

  it('Howe vs Pratt: opposite diagonals', () => {
    const howe = getTemplate('howe')?.build({ panels: 4, overhang: 0 }) as TrussModel;
    const pratt = getTemplate('pratt')?.build({ panels: 4, overhang: 0 }) as TrussModel;
    const web = (m: TrussModel, id: string) => m.members.find((x) => x.id === id);
    // Howe: bottom node near the bearing to the top node toward the peak
    expect(web(howe, 'D2')).toMatchObject({ start: 'b1', end: 'peak' });
    expect(web(howe, 'D3')).toMatchObject({ start: 'b3', end: 'peak' });
    // Pratt: top node near the bearing to the bottom node toward the center
    expect(web(pratt, 'D2')).toMatchObject({ start: 't1', end: 'b2' });
    expect(web(pratt, 'D3')).toMatchObject({ start: 't3', end: 'b2' });
    expect(howe.members.filter((x) => x.role === 'web')).toHaveLength(5);
  });

  it('Fan: webs radiate from the fan node', () => {
    const m = getTemplate('fan')?.build({ fanWebs: 4, overhang: 0 }) as TrussModel;
    const fromBcL = m.members.filter((x) => x.role === 'web' && (x.start === 'bcL' || x.end === 'bcL'));
    expect(fromBcL).toHaveLength(4);
    expect(m.nodes.filter((n) => n.id.startsWith('tcL'))).toHaveLength(3);
  });

  it('Scissor: vaulted bottom chord, angled Fink-style webs and a center post', () => {
    const m = getTemplate('scissor')?.build({ overhang: 0 }) as TrussModel;
    // default 7/12 top, 3/12 bottom, 5 webs: apex (168, 3.5 + 42) under peak (168, 3.5 + 98)
    expect(node(m, 'bmid')).toMatchObject({ x: 168, y: 45.5 });
    expect(node(m, 'peak')).toMatchObject({ x: 168, y: 101.5 });
    // W layout: top panel point at mid-slope, bottom panel point at a third of the span
    expect(node(m, 'tcL')).toMatchObject({ x: 84, y: 52.5 });
    expect(node(m, 'bcL').x).toBeCloseTo(112, 9);
    expect(m.members.find((x) => x.id === 'W5')).toMatchObject({ start: 'peak', end: 'bmid' });
    expect(m.members.filter((x) => x.role === 'web')).toHaveLength(5);
  });

  it('Mono: high end on either side', () => {
    const right = getTemplate('mono')?.build({ overhang: 0 }) as TrussModel;
    expect(node(right, 'peak')).toMatchObject({ x: 192, y: 67.5 });
    expect(right.members.find((x) => x.id === 'EP')).toMatchObject({ start: 'heelR', end: 'peak', role: 'web' });
    // 5 webs: t1 on the top chord (first gap 1.5 of 6.5 units), b2 on the bottom chord, ..., last web to the high heel
    const x1 = (192 * 1.5) / 6.5;
    expect(node(right, 't1').x).toBeCloseTo(x1, 9);
    expect(node(right, 't1').y).toBeCloseTo(3.5 + x1 / 3, 9);
    expect(node(right, 'b2')).toMatchObject({ y: 3.5 });
    expect(right.members.find((x) => x.id === 'W5')).toMatchObject({ start: 't5', end: 'heelR' });
    expect(right.members.filter((x) => x.role === 'web')).toHaveLength(6); // 5 webs + the end post
    const left = getTemplate('mono')?.build({ overhang: 0, highEnd: 'left' }) as TrussModel;
    expect(node(left, 'peak')).toMatchObject({ x: 0, y: 67.5 });
    expect(node(left, 't1').x).toBeCloseTo(192 - x1, 9);
    expect(left.members.find((x) => x.id === 'EP')).toMatchObject({ start: 'heelL', end: 'peak' });
  });

  it('Dual-pitch: flat 3/12 lower slope, 6/12 above a break at 35% of the run, a W from the break', () => {
    const m = getTemplate('dual-pitch')?.build({ overhang: 0 }) as TrussModel;
    // break at 35% of the 168" half span: 58.8" from the bearing
    expect(node(m, 'breakL1').x).toBeCloseTo(58.8, 9);
    expect(node(m, 'breakL1').y).toBeCloseTo(3.5 + 58.8 / 4, 9);
    expect(node(m, 'peak').x).toBe(168);
    expect(node(m, 'peak').y).toBeCloseTo(3.5 + 58.8 / 4 + (168 - 58.8) / 2, 9);
    expect(m.members.map((x) => x.id)).toEqual([
      'TCL.1', 'TCL.2', 'TCR.1', 'TCR.2', 'BC.1', 'BC.2', 'BC.3', 'W1', 'W2', 'W3', 'W4',
    ]);
  });

  it('Gambrel: 21/12 lower slope, 7/12 above a break at 35%, knee posts and a W', () => {
    const m = getTemplate('gambrel')?.build({ overhang: 0 }) as TrussModel;
    expect(node(m, 'breakL1').x).toBeCloseTo(58.8, 9);
    expect(node(m, 'breakL1').y).toBeCloseTo(3.5 + (58.8 * 21) / 12, 9);
    expect(node(m, 'bcL')).toMatchObject({ y: 3.5 });
    expect(node(m, 'bcL').x).toBeCloseTo(58.8, 9);
    expect(m.members.find((x) => x.id === 'KL')).toMatchObject({ start: 'breakL1', end: 'bcL', role: 'web' });
    expect(m.members.filter((x) => x.role === 'web')).toHaveLength(6);
  });

  it('Attic: floor, knee-wall posts and a ceiling joist', () => {
    const m = getTemplate('attic')?.build({ overhang: 0 }) as TrussModel;
    expect(node(m, 'bcL')).toMatchObject({ x: 96, y: 3.5 });
    expect(node(m, 'tcL')).toMatchObject({ x: 96, y: 99.5 });
    expect(node(m, 'cL')).toMatchObject({ x: 96, y: 75.5 });
    expect(node(m, 'cR')).toMatchObject({ x: 240, y: 75.5 });
    expect(m.members.filter((x) => x.id.startsWith('BC')).every((x) => x.section === '2x8')).toBe(true);
    expect(m.members.find((x) => x.id === 'CJ')).toMatchObject({ start: 'cL', end: 'cR', role: 'web' });
    const custom = getTemplate('attic')?.build({ overhang: 0, floorSection: '2x10', roomWidth: 120, roomHeight: 60 }) as TrussModel;
    expect(node(custom, 'bcL').x).toBe(108);
    expect(node(custom, 'cL').y).toBe(63.5);
    expect(custom.members.find((x) => x.id === 'BC.1')?.section).toBe('2x10');
  });

  it('applies spacing, sections and heel height', () => {
    const m = getTemplate('fink')?.build({ spacing: 16, topChordSection: '2x6', bottomChordSection: '2x6', webSection: '2x3', heelHeight: 12 }) as TrussModel;
    expect(m.spacing).toBe(16);
    expect(new Set(m.members.filter((x) => x.role !== 'web').map((x) => x.section))).toEqual(new Set(['2x6']));
    expect(new Set(m.members.filter((x) => x.role === 'web').map((x) => x.section))).toEqual(new Set(['2x3']));
    expect(node(m, 'heelL').y).toBe(12);
    expect(node(m, 'peak').y).toBe(96);
  });
});

describe('templates use the node language', () => {
  it.each(IDS)('%s: definition text round-trips and rebuilds the same model', (id) => {
    const t = getTemplate(id) as Template;
    const def = t.definition();
    const text = printDsl({ nodes: def.nodes, members: def.members });
    expect(text).toMatch(/support\(left\)/);
    const again = parseDslOrThrow(text);
    const rebuilt = buildTruss({ ...def, nodes: again.nodes, members: again.members }).model;
    const original = t.build();
    expect(rebuilt.members.map((m) => m.id)).toEqual(original.members.map((m) => m.id));
    expect(memberKeys(rebuilt)).toEqual(memberKeys(original));
    for (const n of original.nodes) {
      expect(node(rebuilt, n.id).x).toBeCloseTo(n.x, 3);
      expect(node(rebuilt, n.id).y).toBeCloseTo(n.y, 3);
    }
  });

  it('every template uses at least one of the onChord/intersect forms; some use at()', () => {
    const kinds = new Set<string>();
    for (const t of builtInTemplates) for (const n of t.definition().nodes) kinds.add(n.expr.kind);
    expect([...kinds].sort()).toEqual(['apex', 'at', 'intersect', 'onChord', 'support']);
  });
});

/* ------------------------------------------------------------------ */
/* Property-based                                                      */
/* ------------------------------------------------------------------ */

/** Generate parameters from a template's schema, narrowed where the template has cross-parameter limits. */
function paramsArb(t: Template): fc.Arbitrary<TemplateParams> {
  const props = t.paramSchema.properties;
  const arbs: Record<string, fc.Arbitrary<number | string | boolean>> = {};
  for (const [key, spec] of Object.entries(props)) {
    if (spec.type === 'integer') {
      let min = spec.minimum as number;
      const max = spec.maximum as number;
      if (t.id === 'howe' || t.id === 'pratt') min = Math.ceil(min / 2);
      arbs[key] =
        (t.id === 'howe' || t.id === 'pratt') && key === 'panels'
          ? fc.integer({ min, max: max / 2 }).map((k) => k * 2)
          : fc.integer({ min, max });
    } else if (spec.type === 'number') {
      const lo = spec.minimum as number;
      const hi = spec.maximum as number;
      let min = lo;
      let max = hi;
      if (key === 'span') {
        min = Math.max(lo, t.id === 'attic' ? 240 : 120);
        max = Math.min(hi, 720);
      }
      if (key === 'overhang') {
        arbs[key] = fc.oneof(fc.constant(0), fc.double({ min: 0.5, max: 60, noNaN: true }));
        continue;
      }
      if (key === 'heelHeight') max = 12;
      arbs[key] = fc.double({ min, max, noNaN: true, noDefaultInfinity: true });
    } else if (spec.type === 'string') {
      arbs[key] = fc.constantFrom(...spec.enum);
    } else {
      arbs[key] = fc.boolean();
    }
  }
  return fc.record(arbs).map((p) => {
    const out: TemplateParams = { ...p };
    if (t.id === 'scissor') {
      // keep the bottom chord comfortably below the top chord
      const top = Math.tan(out.pitch as number);
      out.bottomPitch = Math.min(out.bottomPitch as number, Math.atan(top * 0.45));
      if ((out.bottomPitch as number) < (props.bottomPitch as { minimum: number }).minimum) out.bottomPitch = (props.bottomPitch as { minimum: number }).minimum;
    }
    if (t.id === 'scissor' && (out.webs as number) % 2 === 0) out.webs = (out.webs as number) - 1; // odd only
    if (t.id === 'fink' || t.id === 'scissor' || t.id === 'mono') {
      // web panel points must be in order and apart: either all automatic, or an evenly stepped run
      const count = t.id === 'mono' ? 9 : 4;
      const stepPct = t.id === 'mono' ? 10 : 20;
      const base = Math.min(Math.max(out.point1 as number, 6), 15);
      const explicit = (out[`point${count}`] as number) > 47;
      for (let i = 1; i <= count; i++) out[`point${i}`] = explicit ? base + (i - 1) * stepPct : 0;
    }
    if (t.id === 'dual-pitch' || t.id === 'gambrel') {
      // the lower slope is flatter (dual-pitch) or steeper (gambrel) than the upper one; web points automatic
      const lower = Math.tan(out.lowerPitch as number);
      const upper = Math.tan(out.upperPitch as number);
      if (t.id === 'dual-pitch') out.upperPitch = Math.atan(Math.max(upper, lower + 0.1));
      if (t.id === 'dual-pitch') {
        // keep the chords at least 2" apart at the break (flat lower slope, short span)
        const need = (100 * 2.2) / (Math.tan(out.lowerPitch as number) * ((out.span as number) / 2));
        out.breakPosition = Math.min(70, Math.max(out.breakPosition as number, need));
      }
      else out.upperPitch = Math.atan(Math.min(upper, lower - 0.1));
      out.autoPoints = true;
      if (t.id === 'gambrel') out.overhang = Math.min(out.overhang as number, 36);
      for (let i = 1; i <= 3; i++) if (`point${i}` in out) out[`point${i}`] = 0;
    }
    if (t.id === 'attic') {
      const span = out.span as number;
      out.roomWidth = Math.min(Math.max(out.roomWidth as number, 48), span - 170);
      const edge = Math.tan(out.pitch as number) * ((span - (out.roomWidth as number)) / 2);
      out.roomHeight = Math.min(out.roomHeight as number, edge - 6);
    }
    return out;
  });
}

function checkModel(t: Template, params: TemplateParams, m: TrussModel): void {
  const span = params.span as number;
  const result = buildTruss(t.definition(params));
  // valid, nothing to warn about
  expect(validateModel(m)).toEqual([]);
  expect(result.warnings).toEqual([]);

  // no duplicate nodes (ids or places)
  expect(new Set(m.nodes.map((n) => n.id)).size).toBe(m.nodes.length);
  expect(new Set(m.nodes.map((n) => `${n.x.toFixed(5)},${n.y.toFixed(5)}`)).size).toBe(m.nodes.length);
  expect(new Set(m.members.map((x) => x.id)).size).toBe(m.members.length);

  // every node connected; all members have length
  const used = new Set(m.members.flatMap((x) => [x.start, x.end]));
  for (const n of m.nodes) expect(used.has(n.id), `node ${n.id} connected`).toBe(true);
  for (const mem of m.members) {
    const a = node(m, mem.start);
    const b = node(m, mem.end);
    expect(Math.hypot(a.x - b.x, a.y - b.y), `member ${mem.id}`).toBeGreaterThan(1e-3);
  }

  // the bottom chord spans the full span as one connected path (the A-frame has none)
  const bottom = m.members.filter((x) => x.role === 'bottomChord');
  const xs = bottom.flatMap((x) => [node(m, x.start).x, node(m, x.end).x]);
  if (t.id !== 'a-frame') checkBottomChord(m, bottom, xs, span);
  checkRest(t, m, span);
}

function checkBottomChord(m: TrussModel, bottom: TrussModel['members'], xs: number[], span: number): void {
  expect(Math.min(...xs)).toBeCloseTo(0, 6);
  expect(Math.max(...xs)).toBeCloseTo(span, 6);
  const dx = bottom.reduce((acc, x) => acc + Math.abs(node(m, x.end).x - node(m, x.start).x), 0);
  expect(dx).toBeCloseTo(span, 5);
  const adj = new Map<string, string[]>();
  for (const x of bottom) {
    adj.set(x.start, [...(adj.get(x.start) ?? []), x.end]);
    adj.set(x.end, [...(adj.get(x.end) ?? []), x.start]);
  }
  const start = m.supports[0]?.node as string;
  const seen = new Set<string>([start]);
  const stack = [start];
  while (stack.length) {
    for (const nb of adj.get(stack.pop() as string) ?? []) {
      if (!seen.has(nb)) {
        seen.add(nb);
        stack.push(nb);
      }
    }
  }
  expect(seen.size).toBe(adj.size);
}

function checkRest(t: Template, m: TrussModel, span: number): void {
  // supports at the heels
  expect(node(m, m.supports[0]?.node as string).x).toBeCloseTo(0, 9);
  expect(node(m, m.supports[1]?.node as string).x).toBeCloseTo(span, 9);

  // symmetric parameters give a symmetric model (mono is asymmetric by nature)
  if (t.id !== 'mono') {
    const mirror = mirrorMap(m, span);
    expect(mirror, 'mirror image of every node exists').toBeDefined();
    const map = (id: string) => mirror?.get(id) as string;
    expect(memberKeys(m, map)).toEqual(memberKeys(m));
    for (const mem of m.members) {
      const twin = m.members.find((o) => [o.start, o.end].sort().join() === [map(mem.start), map(mem.end)].sort().join());
      expect(twin?.role).toBe(mem.role);
      expect(twin?.section).toBe(mem.section);
    }
  }

  // round trip through JSON
  expect(deserializeModel(serializeModel(m))).toEqual(m);
}

describe('every template, property-based', () => {
  it.each(IDS)('%s builds valid, connected, symmetric models over random parameters', (id) => {
    const t = getTemplate(id) as Template;
    fc.assert(
      fc.property(paramsArb(t), (params) => {
        const m = t.build(params);
        checkModel(t, params, m);
      }),
      { numRuns: 60 },
    );
  });

  it('every template, at several spans and pitches', () => {
    for (const t of builtInTemplates) {
      for (const span of [240, 336, 480, 720]) {
        for (const rise of [4, 6, 9, 12]) {
          const params = { ...defaultParams(t.paramSchema) };
          const spec = t.paramSchema.properties.span as { minimum: number; maximum: number };
          params.span = Math.min(spec.maximum, Math.max(spec.minimum, span));
          if ('pitch' in params) params.pitch = riseToAngle(t.id === 'a-frame' ? Math.max(rise, 6) : rise);
          if (t.id === 'scissor') params.bottomPitch = riseToAngle(rise / 3);
          if (t.id === 'attic') {
            params.span = Math.max(336, params.span as number);
            params.pitch = riseToAngle(Math.max(rise, 12));
            params.roomWidth = Math.min(144, (params.span as number) - 240);
            params.roomHeight = 60;
          }
          checkModel(t, params, t.build(params));
        }
      }
    }
  });

  it('mono-pitch high-left is the mirror image of high-right', () => {
    fc.assert(
      fc.property(paramsArb(getTemplate('mono') as Template), (params) => {
        const mono = getTemplate('mono') as Template;
        const r = mono.build({ ...params, highEnd: 'right' });
        const l = mono.build({ ...params, highEnd: 'left' });
        const span = params.span as number;
        expect(l.nodes).toHaveLength(r.nodes.length);
        for (const n of r.nodes) {
          const twin = l.nodes.find((o) => Math.abs(o.x - (span - n.x)) < 1e-6 && Math.abs(o.y - n.y) < 1e-6);
          expect(twin, `mirror of ${n.id}`).toBeDefined();
        }
      }),
      { numRuns: 40 },
    );
  });
});
