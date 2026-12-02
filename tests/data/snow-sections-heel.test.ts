import { describe, expect, it } from 'vitest';

import {
  getDefaultSnowRegion,
  getSection,
  getSnowRegions,
  heelReductionFactor,
  listSections,
} from '@/data';

describe('snow regions (PLAN.md 7.1)', () => {
  it('default is Standard 30 psf', () => {
    const r = getDefaultSnowRegion();
    expect(r.id).toBe('standard-30');
    expect(r.psf).toBe(30);
    expect(r.default).toBe(true);
  });

  it('psf values match the preset table, with a custom entry', () => {
    const regions = getSnowRegions();
    expect(regions.map((r) => r.psf)).toEqual([0, 10, 20, 25, 30, 35, 50, 70, null]);
    expect(regions.filter((r) => r.default === true)).toHaveLength(1);
    expect(regions.at(-1)?.id).toBe('custom');
  });

  it('every region has a notes field', () => {
    for (const r of getSnowRegions()) expect(typeof r.notes).toBe('string');
  });

  it('mountain entry is flagged for a local check', () => {
    const mtn = getSnowRegions().find((r) => r.id === 'mountain-high-elevation');
    expect(mtn?.psf).toBe(70);
    expect(mtn?.notes).toMatch(/check locally/i);
  });
});

describe('dressed sections', () => {
  it('lists the six sizes 2x3 through 2x12', () => {
    expect(listSections().map((s) => s.id)).toEqual(['2x3', '2x4', '2x6', '2x8', '2x10', '2x12']);
  });

  it('2x4 is 1.5 in x 3.5 in with A = 5.25, I = 5.359375, S = 3.0625', () => {
    const s = getSection('2x4');
    expect(s.b).toBe(1.5);
    expect(s.d).toBe(3.5);
    expect(s.A).toBeCloseTo(5.25, 10);
    expect(s.I).toBeCloseTo(5.359375, 10);
    expect(s.S).toBeCloseTo(3.0625, 10);
  });

  it('2x12 is 1.5 in x 11.25 in with A = 16.875', () => {
    const s = getSection('2x12');
    expect(s.d).toBe(11.25);
    expect(s.A).toBeCloseTo(16.875, 10);
  });

  it('throws for an unknown size', () => {
    expect(() => getSection('2x5')).toThrow(/Unknown section/);
  });
});

describe('heel joint reduction HR (TPI 1-2014 8.3.2.2)', () => {
  const heel = (rise: number) => heelReductionFactor(rise, true, false);

  it('worked values from PLAN.md', () => {
    expect(heel(4)).toBeCloseTo(0.75, 10);
    expect(heel(6)).toBeCloseTo(0.65, 10);
    expect(heel(3)).toBeCloseTo(0.8, 10);
    expect(heel(2)).toBeCloseTo(0.85, 10);
  });

  it('clamps: 1/12 is capped at 0.85, 8/12 is floored at 0.65', () => {
    expect(heel(1)).toBeCloseTo(0.85, 10);
    expect(heel(8)).toBeCloseTo(0.65, 10);
  });

  it('12/12 and steeper is 1.0', () => {
    expect(heel(12)).toBe(1.0);
    expect(heel(14)).toBe(1.0);
  });

  it('non-heel joints are 1.0', () => {
    expect(heelReductionFactor(4, false, false)).toBe(1.0);
  });

  it('raised heels are 1.0', () => {
    expect(heelReductionFactor(4, true, true)).toBe(1.0);
  });
});
