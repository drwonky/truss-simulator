import { describe, expect, it } from 'vitest';

import { getPlate, getPlateFactors } from '@/data';

const mt20 = getPlate('mitek-mt20');

function lateral(species: string) {
  const row = mt20.lateralResistance.rows.find((r) => r.species === species);
  if (!row) throw new Error(`no lateral row for ${species}`);
  return row;
}

function tension(id: string) {
  const row = mt20.tension.find((r) => r.id === id);
  if (!row) throw new Error(`no tension row ${id}`);
  return row;
}

function shear(angle: number) {
  const row = mt20.shear.find((r) => r.angle === angle);
  if (!row) throw new Error(`no shear row ${angle}`);
  return row;
}

describe('MT20 plate steel (ESR-1988 Table 4)', () => {
  it('is 20 gauge, G60, ASTM A653 SS Grade 40, 8 teeth per sq in', () => {
    expect(mt20.gauge).toBe(20);
    expect(mt20.thickness.minBaseSteelIn).toBe(0.0346);
    expect(mt20.thickness.totalIn).toBe(0.0356);
    expect(mt20.steelGrade).toBe('ASTM A653 SS Grade 40');
    expect(mt20.finish).toBe('G60 galvanized');
    expect(mt20.teethPerSqIn).toBe(8);
  });
});

describe('MT20 lateral resistance (ESR-1988 Table 1, lb/in2 per plate)', () => {
  it('SPF AA is 203', () => {
    expect(lateral('spf').AA).toBe(203);
    expect(lateral('spf').SG).toBe(0.42);
  });

  it('matches all species rows', () => {
    expect(lateral('sp')).toMatchObject({ SG: 0.55, AA: 266, EA: 220, AE: 183, EE: 177 });
    expect(lateral('dfl')).toMatchObject({ SG: 0.5, AA: 242, EA: 200, AE: 166, EE: 161 });
    expect(lateral('hf')).toMatchObject({ SG: 0.43, AA: 208, EA: 172, AE: 143, EE: 138 });
    expect(lateral('spf')).toMatchObject({ SG: 0.42, AA: 203, EA: 168, AE: 140, EE: 135 });
  });
});

describe('MT20 tension (ESR-1988 Table 2, lb/in/pair)', () => {
  it('minimum net section 0 deg: efficiency 0.499, 873 lb/in', () => {
    expect(tension('t0-min-net')).toMatchObject({ efficiency: 0.499, allowableLbPerInPerPair: 873 });
  });

  it('minimum net section 90 deg: efficiency 0.492, 860 lb/in', () => {
    expect(tension('t90-min-net')).toMatchObject({ efficiency: 0.492, allowableLbPerInPerPair: 860 });
  });

  it('maximum net section 0 deg: 1100 at SG 0.42 and 1144 at SG 0.50', () => {
    expect(tension('t0-max-net-sg0.42')).toMatchObject({ efficiency: 0.629, allowableLbPerInPerPair: 1100 });
    expect(tension('t0-max-net-sg0.50')).toMatchObject({ efficiency: 0.654, allowableLbPerInPerPair: 1144 });
  });
});

describe('MT20 shear (ESR-1988 Table 2, lb/in/pair)', () => {
  it('90 deg: 534 lb/in, efficiency 0.46', () => {
    expect(shear(90)).toMatchObject({ efficiency: 0.46, allowableLbPerInPerPair: 534 });
  });

  it('all listed angles match PLAN.md', () => {
    expect(shear(0).allowableLbPerInPerPair).toBe(637);
    expect(shear(30).allowableLbPerInPerPair).toBe(888);
    expect(shear(60).allowableLbPerInPerPair).toBe(941);
    expect(shear(120).allowableLbPerInPerPair).toBe(509);
    expect(shear(150).allowableLbPerInPerPair).toBe(596);
  });
});

describe('MT20 provenance', () => {
  it('cites ESR-1988 with its validity window', () => {
    expect(mt20.provenance.source).toContain('ESR-1988');
    expect(mt20.provenance.validThrough).toBe('December 2027');
    expect(mt20.provenance.revised).toBe('August 2026');
  });
});

describe('TPI 1 adjustment factors (PLAN.md 4.5)', () => {
  const f = getPlateFactors();

  it('CM for lateral resistance is 0.8 above 19% moisture content', () => {
    expect(f.CM.VLR.wetFactor).toBe(0.8);
    expect(f.CM.VLR.wetAbovePercentMC).toBe(19);
    expect(f.CM.VLR.dryFactor).toBe(1.0);
  });

  it('Cq at 20% tolerance is 0.80, and the default is 0.80', () => {
    const row = f.Cq.table.find((r) => r.tolerancePct === 20);
    expect(row?.factor).toBe(0.8);
    expect(f.Cq.default).toBe(0.8);
    expect(f.Cq.defaultTolerancePct).toBe(20);
  });

  it('Cq table matches PLAN.md (0% -> 1.00 ... 30% -> 0.70) and never exceeds 1.00', () => {
    expect(f.Cq.table.map((r) => [r.tolerancePct, r.factor])).toEqual([
      [0, 1.0], [5, 0.95], [10, 0.9], [15, 0.85], [20, 0.8], [25, 0.75], [30, 0.7],
    ]);
    for (const r of f.Cq.table) expect(r.factor).toBeLessThanOrEqual(1.0);
  });

  it('heel reduction parameters match TPI 1-2014 8.3.2.2', () => {
    expect(f.heelReduction).toMatchObject({
      base: 0.85, slopeCoef: 0.05, offset: 2.0, min: 0.65, max: 0.85, steepSlopeRise: 12,
    });
    expect(f.provenance.sections.heelReduction).toContain('8.3.2.2');
  });
});
