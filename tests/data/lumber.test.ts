import { describe, expect, it } from 'vitest';

import { getLumber, getLumberAdjustments, getLumberSizeFactor, getLumberValues, listLumber } from '@/data';

describe('lumber records (PLAN.md 6.5)', () => {
  it('lists the visually graded records and the MSR records', () => {
    const ids = listLumber().map((r) => r.id);
    expect(ids.filter((i) => !i.includes('-msr-')).sort()).toEqual(['dfl-no2', 'hf-no2', 'sp-no2', 'spf-no2']);
    expect(ids).toContain('df-msr-2400f-2.0e');
    expect(ids).toContain('sp-msr-2850f-2.3e');
    expect(ids).toContain('spf-msr-1650f-1.5e');
  });

  it('spf-no2 matches Table 4A values', () => {
    const v = getLumberValues('spf-no2');
    expect(v).toEqual({ Fb: 875, Ft: 450, Fv: 135, Fc_perp: 425, Fc: 1150, E: 1400000, Emin: 510000 });
    expect(getLumber('spf-no2').G).toBe(0.42);
  });

  it('dfl-no2 and hf-no2 match Table 4A values', () => {
    expect(getLumberValues('dfl-no2')).toEqual({
      Fb: 900, Ft: 575, Fv: 180, Fc_perp: 625, Fc: 1350, E: 1600000, Emin: 580000,
    });
    expect(getLumber('dfl-no2').G).toBe(0.5);
    expect(getLumberValues('hf-no2')).toEqual({
      Fb: 850, Ft: 525, Fv: 150, Fc_perp: 405, Fc: 1300, E: 1300000, Emin: 470000,
    });
    expect(getLumber('hf-no2').G).toBe(0.43);
  });

  it('sp-no2 is per width band: width 12 Fb is 750, width 2 Fb is 1100', () => {
    expect(getLumberValues('sp-no2', 12).Fb).toBe(750);
    expect(getLumberValues('sp-no2', 12).Ft).toBe(450);
    expect(getLumberValues('sp-no2', 2).Fb).toBe(1100);
    expect(getLumberValues('sp-no2', 3).Fb).toBe(1100);
    expect(getLumberValues('sp-no2', 5).Fb).toBe(1000);
    expect(getLumberValues('sp-no2', 6).Fb).toBe(1000);
    expect(getLumberValues('sp-no2', 8).Fb).toBe(925);
    expect(getLumberValues('sp-no2', 10).Fb).toBe(800);
    expect(getLumberSizeFactor('sp-no2', 12)).toEqual({ Fb: 1.0, Ft: 1.0, Fc: 1.0 });
    expect(getLumber('sp-no2').G).toBe(0.55);
  });

  it('sp-no2 without a width throws', () => {
    expect(() => getLumberValues('sp-no2')).toThrow(/nominal width/);
  });

  it('MSR records match Table 4C', () => {
    expect(getLumberValues('df-msr-1650f-1.5e')).toEqual({
      Fb: 1650, Ft: 1020, Fv: 180, Fc_perp: 625, Fc: 1700, E: 1500000, Emin: 760000,
    });
    expect(getLumberValues('df-msr-2100f-1.8e')).toEqual({
      Fb: 2100, Ft: 1575, Fv: 180, Fc_perp: 625, Fc: 1875, E: 1800000, Emin: 910000,
    });
    expect(getLumber('df-msr-1650f-1.5e').G).toBe(0.5);
    expect(getLumberSizeFactor('df-msr-1650f-1.5e', 4)).toBeNull();
  });

  it('visually graded size factors follow Table 4A bands', () => {
    expect(getLumberSizeFactor('spf-no2', 2)).toEqual({ Fb: 1.5, Ft: 1.5, Fc: 1.15 });
    expect(getLumberSizeFactor('spf-no2', 4)).toEqual({ Fb: 1.5, Ft: 1.5, Fc: 1.15 });
    expect(getLumberSizeFactor('spf-no2', 5)).toEqual({ Fb: 1.4, Ft: 1.4, Fc: 1.1 });
    expect(getLumberSizeFactor('spf-no2', 6)).toEqual({ Fb: 1.3, Ft: 1.3, Fc: 1.1 });
    expect(getLumberSizeFactor('dfl-no2', 8)).toEqual({ Fb: 1.2, Ft: 1.2, Fc: 1.05 });
    expect(getLumberSizeFactor('hf-no2', 10)).toEqual({ Fb: 1.1, Ft: 1.1, Fc: 1.0 });
    expect(getLumberSizeFactor('hf-no2', 12)).toEqual({ Fb: 1.0, Ft: 1.0, Fc: 1.0 });
  });

  it('every record has provenance with the 2024 NDS edition', () => {
    for (const rec of listLumber()) {
      expect(rec.provenance.source).toBe('2024 NDS Supplement, Chapter 4, Table 4A/4B/4C');
      expect(rec.provenance.edition).toBe('2024');
      expect(rec.provenance.checked).toBe('2026-12');
    }
  });
});

describe('lumber adjustments (PLAN.md 6.5)', () => {
  const adj = getLumberAdjustments();

  it('repetitive member factor Cr is 1.15 on Fb', () => {
    expect(adj.repetitiveMember.Cr).toBe(1.15);
    expect(adj.repetitiveMember.appliesTo).toEqual(['Fb']);
  });

  it('wet service factors match PLAN.md', () => {
    expect(adj.wetService.thresholdMoisturePct).toBe(19);
    expect(adj.wetService.factors.Fb.CM).toBe(0.85);
    expect(adj.wetService.factors.Fb.exception).toEqual({ product: 'Fb*CF', atMost: 1150, CM: 1.0 });
    expect(adj.wetService.factors.Ft.CM).toBe(1.0);
    expect(adj.wetService.factors.Fv.CM).toBe(0.97);
    expect(adj.wetService.factors.Fc_perp.CM).toBe(0.67);
    expect(adj.wetService.factors.Fc.CM).toBe(0.8);
    expect(adj.wetService.factors.Fc.exception).toEqual({ product: 'Fc*CF', atMost: 750, CM: 1.0 });
    expect(adj.wetService.factors.E.CM).toBe(0.9);
    expect(adj.wetService.factors.Emin.CM).toBe(0.9);
  });
});
