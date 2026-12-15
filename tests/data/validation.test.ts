import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';

import { getDefaultSnowRegion, getLumber, listLumber, listPlates, listSections } from '@/data';
import lumberSchema from '@/data/schemas/lumber.schema.json';
import plateSchema from '@/data/schemas/plate.schema.json';
import snowSchema from '@/data/schemas/snow-regions.schema.json';

const DATA_DIR = fileURLToPath(new URL('../../src/data', import.meta.url));

/** Every JSON data file the loader is expected to validate. */
const EXPECTED_DATA_FILES = [
  'bolts.json',
  'connectors/simpson.json',
  'lumber/adjustments.json',
  'lumber/dfl.json',
  'lumber/hem-fir.json',
  'lumber/msr.json',
  'lumber/prices.json',
  'lumber/spf.json',
  'lumber/southern-pine.json',
  'plates/mitek-mt20.json',
  'plates/tpi1-factors.json',
  'sections.json',
  'snow-regions.json',
  'walls/engineered.json',
  'walls/posts.json',
  'walls/wall-design.json',
];

describe('built-in data files validate', () => {
  it('loads every lumber, plate, section and snow file without throwing', () => {
    expect(listLumber().length).toBe(40);
    expect(listPlates().length).toBe(1);
    expect(listSections().length).toBe(6);
    expect(getDefaultSnowRegion().id).toBe('standard-30');
  });

  it('has no unvalidated JSON data files under src/data', () => {
    const found: string[] = [];
    const walk = (rel: string) => {
      for (const entry of readdirSync(`${DATA_DIR}/${rel}`, { withFileTypes: true })) {
        const path = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (entry.name !== 'schemas') walk(path);
        } else if (entry.name.endsWith('.json')) {
          found.push(path);
        }
      }
    };
    walk('');
    expect(found.sort()).toEqual([...EXPECTED_DATA_FILES].sort());
  });

  it('every lumber record carries provenance (source, edition, checked)', () => {
    for (const rec of listLumber()) {
      expect(rec.provenance.source.length, rec.id).toBeGreaterThan(0);
      expect(rec.provenance.edition, rec.id).toBe('2024');
      expect(rec.provenance.checked, rec.id).toBe('2026-12');
    }
  });
});

describe('schemas reject invalid data', () => {
  const ajv = new Ajv({ allErrors: true });

  it('rejects a lumber record with no provenance', () => {
    const validate = ajv.compile(lumberSchema);
    const bad = [{ id: 'x-no2', species: 'X', grade: 'No. 2', G: 0.5, values: getLumber('spf-no2').values }];
    expect(validate(bad)).toBe(false);
  });

  it('rejects a lumber record with both values and valuesByWidth', () => {
    const validate = ajv.compile(lumberSchema);
    const sp = getLumber('sp-no2');
    const bad = [{ ...sp, values: getLumber('spf-no2').values }];
    expect(validate(bad)).toBe(false);
  });

  it('rejects a plate shear angle outside the TPI 1 set', () => {
    const validate = ajv.compile(plateSchema);
    const plate = structuredClone(listPlates()[0]);
    if (!plate) throw new Error('no plate');
    plate.shear[0] = { angle: 45, efficiency: 0.5, allowableLbPerInPerPair: 500 } as never;
    expect(validate(plate)).toBe(false);
  });

  it('rejects a snow region file with a non-numeric psf', () => {
    const validate = ajv.compile(snowSchema);
    const bad = {
      disclaimer: 'x',
      provenance: { source: 's', basis: 'b' },
      regions: [{ id: 'a', label: 'A', psf: '30', notes: '' }],
    };
    expect(validate(bad)).toBe(false);
  });
});

describe('walls and beams data', () => {
  it('engineered products carry sources and positive values', async () => {
    const { listEngineeredProducts, getPostsFile, getWallDesignData } = await import('@/data');
    const products = listEngineeredProducts();
    expect(products.map((p) => p.kind).sort()).toEqual(['glulam', 'lvl']);
    for (const p of products) {
      expect(p.source.length).toBeGreaterThan(20);
      expect(p.depthsIn.length).toBeGreaterThan(3);
      for (const v of Object.values(p.values)) expect(v).toBeGreaterThan(0);
    }
    expect(getPostsFile().provenance.source).toContain('Table 4D');
    expect(getWallDesignData().studWall.defaultHeightIn).toBe(97.125);
  });
});
