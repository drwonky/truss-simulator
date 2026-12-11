import { describe, expect, it } from 'vitest';

import { getLumber, getLumberSizeFactor, getLumberValues, listLumber } from '@/data';
import { lumberChoices, lumberLabel, lumberShortLabel } from '@/data/lumberLabel';
import { adjustedValues } from '@/design';

type MemberInfo = Parameters<typeof adjustedValues>[0];

const info = (lumber: string, E: number): MemberInfo => ({
  member: 'T', role: 'topChord', elements: ['T:1'], length: 48, section: '2x4', lumber,
  b: 1.5, d: 3.5, A: 5.25, I: 5.359375, S: 3.0625, E,
});

describe('MSR lumber (NDS Supplement Table 4C)', () => {
  it('DF 2400f-2.0E: Table 4C row plus footnote 2 species values', () => {
    expect(getLumberValues('df-msr-2400f-2.0e')).toEqual({
      Fb: 2400, Ft: 1925, Fv: 180, Fc_perp: 670, Fc: 1975, E: 2_000_000, Emin: 1_020_000,
    });
    expect(getLumber('df-msr-2400f-2.0e').G).toBe(0.51);
  });

  it('common truss grades for DF, SP and SPF', () => {
    const rows: Array<[string, number, number, number, number, number]> = [
      ['1650f-1.5E', 1650, 1020, 1700, 1_500_000, 760_000],
      ['1800f-1.6E', 1800, 1175, 1750, 1_600_000, 810_000],
      ['2100f-1.8E', 2100, 1575, 1875, 1_800_000, 910_000],
      ['2400f-2.0E', 2400, 1925, 1975, 2_000_000, 1_020_000],
      ['2850f-2.3E', 2850, 2300, 2150, 2_300_000, 1_170_000],
    ];
    for (const pre of ['df', 'sp', 'spf']) {
      for (const [g, Fb, Ft, Fc, E, Emin] of rows) {
        const v = getLumberValues(`${pre}-msr-${g.toLowerCase()}`);
        expect([v.Fb, v.Ft, v.Fc, v.E, v.Emin]).toEqual([Fb, Ft, Fc, E, Emin]);
        expect(v.Fv).not.toBeNull();
        expect(v.Fc_perp).not.toBeNull();
      }
    }
  });

  it('Fv, Fc_perp and G follow the species group (footnote 2)', () => {
    const f = (id: string) => [getLumber(id).G, getLumberValues(id).Fv, getLumberValues(id).Fc_perp];
    expect(f('df-msr-1650f-1.5e')).toEqual([0.5, 180, 625]);
    expect(f('df-msr-2850f-2.3e')).toEqual([0.54, 185, 735]);
    expect(f('sp-msr-1650f-1.5e')).toEqual([0.55, 175, 565]);
    expect(f('sp-msr-2100f-1.8e')).toEqual([0.57, 190, 805]);
    expect(f('spf-msr-1650f-1.5e')).toEqual([0.42, 135, 425]);
    expect(f('spf-msr-2100f-1.8e')).toEqual([0.46, 160, 525]);
    expect(f('spf-msr-2400f-2.0e')).toEqual([0.5, 170, 615]);
  });

  it('size factor CF does not apply: no record has one, CF = 1.0 at every width', () => {
    for (const r of listLumber().filter((x) => /machine stress rated/i.test(x.species))) {
      expect(r.sizeFactors).toBeUndefined();
      for (const w of [2, 3, 4, 6, 8, 10, 12]) expect(getLumberSizeFactor(r.id, w)).toBeNull();
    }
    const av = adjustedValues(info('df-msr-2400f-2.0e', 2_000_000), 24, 1);
    expect([av.CFb, av.CFt, av.CFc]).toEqual([1, 1, 1]);
    expect(av.Fb).toBeCloseTo(2400 * 1.15, 6); // Cr only
    expect(av.Ft).toBeCloseTo(1925 * 1.1, 6);
  });

  it('a 2400f-2.0E chord has higher adjusted capacity than DF No.2', () => {
    const msr = adjustedValues(info('df-msr-2400f-2.0e', 2_000_000), 24, 1);
    const no2 = adjustedValues(info('dfl-no2', 1_600_000), 24, 1);
    expect(msr.Fb).toBeGreaterThan(no2.Fb);
    expect(msr.Ft).toBeGreaterThan(no2.Ft);
    expect(msr.FcStar).toBeGreaterThan(no2.FcStar);
    expect(msr.Emin).toBeGreaterThan(no2.Emin);
  });

  it('old generic MSR ids resolve to the SPF records', () => {
    expect(getLumber('msr-1650f-1.5e').id).toBe('spf-msr-1650f-1.5e');
    expect(getLumber('msr-2100f-1.8e').G).toBe(0.46);
  });

  it('labels and choices', () => {
    expect(lumberShortLabel('df-msr-2400f-2.0e')).toBe('DF 2400f-2.0E MSR');
    expect(lumberShortLabel('sp-msr-1650f-1.5e')).toBe('SP 1650f-1.5E MSR');
    expect(lumberLabel('spf-msr-1650f-1.5e')).toBe('Spruce-Pine-Fir 1650f-1.5E MSR');
    expect(lumberChoices().ids).toContain('df-msr-2400f-2.0e');
  });
});
