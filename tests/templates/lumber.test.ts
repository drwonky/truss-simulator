import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { runChecks } from '@/design';
import { getLumberValues } from '@/data';
import { lumberShortLabel } from '@/data/lumberLabel';
import { builtInTemplates, defaultParams, getTemplate, resolveParams, type Template } from '@/templates';
import { buildTrussModel } from '@/geometry';

const MIXED = { topChordSection: '2x6', topChordLumber: 'sp-no2', bottomChordSection: '2x4', webSection: '2x4' } as const;

describe('separate top chord, bottom chord and web lumber', () => {
  it('every template exposes the six parameters, grouped, defaulting to 2x4 SPF', () => {
    for (const t of builtInTemplates) {
      const d = defaultParams(t.paramSchema);
      expect(d).toMatchObject({
        // the A-frame's rafters carry bending: 2x8 by default
        topChordSection: t.id === 'a-frame' ? '2x8' : '2x4', bottomChordSection: '2x4', webSection: '2x4',
        topChordLumber: 'spf-no2', bottomChordLumber: 'spf-no2', webLumber: 'spf-no2',
      });
      expect('chordSection' in t.paramSchema.properties).toBe(false);
      expect(t.paramSchema.properties.topChordLumber?.group).toBe('Top chord');
      expect(t.paramSchema.properties.webSection?.group).toBe('Webs');
    }
  });

  it('every template gives each role its own size and lumber (overhang tails are top chord)', () => {
    const params = {
      topChordSection: '2x6', bottomChordSection: '2x8', webSection: '2x3',
      topChordLumber: 'dfl-no2', bottomChordLumber: 'hf-no2', webLumber: 'df-msr-1650f-1.5e',
    };
    for (const t of builtInTemplates) {
      const m = t.build({ ...params, overhang: 12 });
      for (const mem of m.members) {
        const want =
          mem.role === 'topChord' ? ['2x6', 'dfl-no2'] : mem.role === 'bottomChord' ? ['2x8', 'hf-no2'] : ['2x3', 'df-msr-1650f-1.5e'];
        // the attic floor section overrides the bottom chord size
        if (t.id === 'attic' && mem.role === 'bottomChord') {
          expect(mem.lumber).toBe(want[1]);
          continue;
        }
        expect([mem.section, mem.lumber], `${t.id} ${mem.id}`).toEqual(want);
      }
      expect(m.members.some((x) => x.role === 'topChord')).toBe(true);
    }
  });

  it('defaults chord fallbacks: chordSection in TrussDefinition.defaults still sets both chords', () => {
    const def = (getTemplate('fink') as Template).definition();
    const m = buildTrussModel({ ...def, defaults: { chordSection: '2x8', webSection: '2x3' } });
    expect(new Set(m.members.filter((x) => x.role !== 'web').map((x) => x.section))).toEqual(new Set(['2x8']));
  });

  it('saved parameters with chordSection load as both chords', () => {
    const t = getTemplate('fink') as Template;
    const p = resolveParams(t.paramSchema, { chordSection: '2x6' });
    expect(p).toMatchObject({ topChordSection: '2x6', bottomChordSection: '2x6', webSection: '2x4' });
    expect('chordSection' in p).toBe(false);
    const m = t.build({ chordSection: '2x6' });
    expect(new Set(m.members.filter((x) => x.role !== 'web').map((x) => x.section))).toEqual(new Set(['2x6']));
    // explicit new names win over the legacy key
    expect(resolveParams(t.paramSchema, { chordSection: '2x6', bottomChordSection: '2x8' })).toMatchObject({
      topChordSection: '2x6',
      bottomChordSection: '2x8',
    });
  });

  it('a mixed truss analyses and each member is checked with its own values', () => {
    const out = runPipeline({ templateId: 'fink', params: { ...MIXED }, loads: defaultLoadInputs() });
    if (!out.ok) throw new Error(out.error);
    const checks = runChecks(out.run, out.truss);
    const base = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!base.ok) throw new Error(base.error);
    for (const mem of out.truss.members) {
      const info = out.run.ctx.members[mem.id]!;
      expect(info.lumber).toBe(mem.lumber);
      expect(info.section).toBe(mem.section);
    }
    const top = checks.members.envelope.find((m) => m.role === 'topChord')!;
    const web = checks.members.envelope.find((m) => m.role === 'web')!;
    expect([top.section, top.lumber]).toEqual(['2x6', 'sp-no2']);
    expect([web.section, web.lumber]).toEqual(['2x4', 'spf-no2']);
    // allowable bending stress follows the member's own species and size
    const FbTop = getLumberValues('sp-no2', 6).Fb as number;
    const FbWeb = getLumberValues('spf-no2', 4).Fb as number;
    expect(FbTop).not.toBe(FbWeb);
    expect(top.Fb).toBeGreaterThan(0);
    expect(top.Fb / FbTop).not.toBeCloseTo(web.Fb / FbWeb, 6);
    // each member's modulus comes from its own lumber record
    expect(out.run.ctx.members[top.member]!.E).toBe(getLumberValues('sp-no2', 6).E);
    expect(out.run.ctx.members[web.member]!.E).toBe(getLumberValues('spf-no2', 4).E);
    const dfl = runPipeline({ templateId: 'fink', params: { topChordLumber: 'df-msr-2100f-1.8e', webLumber: 'dfl-no2' }, loads: defaultLoadInputs() });
    if (!dfl.ok) throw new Error(dfl.error);
    const tm = dfl.truss.members.find((m) => m.role === 'topChord')!.id;
    const wm = dfl.truss.members.find((m) => m.role === 'web')!.id;
    const bm = dfl.truss.members.find((m) => m.role === 'bottomChord')!.id;
    expect(dfl.run.ctx.members[tm]!.E).toBe(getLumberValues('df-msr-2100f-1.8e').E);
    expect(dfl.run.ctx.members[wm]!.E).toBe(getLumberValues('dfl-no2', 4).E);
    expect(dfl.run.ctx.members[bm]!.E).toBe(getLumberValues('spf-no2', 4).E);
    expect(dfl.run.ctx.members[tm]!.E).not.toBe(dfl.run.ctx.members[bm]!.E);
    // plate and bearing checks ran with mixed species
    expect(checks.plates?.joints.length).toBeGreaterThan(0);
    // changing the top chord lumber changes the results
    const flat = runPipeline({ templateId: 'fink', params: { ...MIXED, topChordSection: '2x4', topChordLumber: 'spf-no2' }, loads: defaultLoadInputs() });
    if (!flat.ok) throw new Error(flat.error);
    expect(runChecks(flat.run, flat.truss).members.envelope.find((m) => m.role === 'topChord')!.csi).not.toBeCloseTo(top.csi, 6);
  });

  it('a mixed bolted truss checks each member with its own specific gravity', () => {
    const out = runPipeline({ templateId: 'fink', params: { ...MIXED }, loads: defaultLoadInputs(), connection: 'bolted' });
    if (!out.ok) throw new Error(out.error);
    const checks = runChecks(out.run, out.truss, { bolted: out.joints! });
    expect(checks.bolted).not.toBeNull();
    expect(checks.boltedRows.length).toBeGreaterThan(0);
  });

  it('short labels read like "SYP No.2"', () => {
    expect(lumberShortLabel('sp-no2')).toBe('SYP No.2');
    expect(lumberShortLabel('spf-no2')).toBe('SPF No.2');
    expect(lumberShortLabel('df-msr-1650f-1.5e')).toBe('DF 1650f-1.5E MSR');
  });
});
