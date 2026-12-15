import { describe, expect, it } from 'vitest';
import {
  STEEL_GRADES,
  STEEL_SIZES,
  STEEL_WALLS,
  isSteelSection,
  nearestWall,
  parseSteelSection,
  steelLabel,
  steelSectionFromForm,
  steelSizeText,
  wallsForSize,
} from '@/steel';

describe('steel catalog', () => {
  it('offers the requested sizes', () => {
    const ids = STEEL_SIZES.map((s) => s.id);
    for (const id of ['1x1', '1x2', '1.5x1.5', '2x2', '2x3', '2x4', '3x3', '3x4', '4x4', '4x6', '6x6']) expect(ids).toContain(id);
  });

  it('offers gauge and plate-like wall thicknesses', () => {
    const t = STEEL_WALLS.map((w) => w.t);
    for (const v of [0.065, 0.083, 0.095, 0.12, 0.1875, 0.25, 0.3125, 0.375, 0.5]) expect(t).toContain(v);
  });

  it('shows only sensible walls for a size', () => {
    const small = wallsForSize('1x1').map((w) => w.t);
    expect(small).toContain(0.065);
    expect(small).not.toContain(0.5);
    const big = wallsForSize('6x6').map((w) => w.t);
    expect(big).toContain(0.5);
    expect(big).not.toContain(0.065); // 6/0.065 is far too slender
  });

  it('snaps a wall to the nearest one the size comes in', () => {
    expect(nearestWall('1x1', '0.5')).not.toBe('0.5');
    expect(wallsForSize('1x1').some((w) => w.id === nearestWall('1x1', '0.5'))).toBe(true);
    expect(nearestWall('4x4', '0.25')).toBe('0.25');
  });

  it('builds a section id from the form: long side in the plane unless turned flat', () => {
    expect(steelSectionFromForm('2x3', '0.12')).toBe('HSS3x2x0.12');
    expect(steelSectionFromForm('2x3', '0.12', true)).toBe('HSS2x3x0.12');
    expect(steelSectionFromForm('4x4', '0.25')).toBe('HSS4x4x0.25');
  });

  it('parses ids and labels them', () => {
    expect(isSteelSection('HSS3x2x0.12')).toBe(true);
    expect(isSteelSection('2x4')).toBe(false);
    expect(parseSteelSection('HSS3x2x0.12')).toEqual({ H: 3, B: 2, t: 0.12 });
    expect(steelSizeText('HSS3x2x0.12')).toBe('2x3x11ga');
    expect(steelLabel('HSS3x2x0.12', 'a500c')).toBe('HSS 2x3x11ga A500C');
    expect(steelLabel('HSS2x1x0.083', 'a500c')).toBe('HSS 1x2x14ga A500C');
  });

  it('has the grades asked for and flags the typical A513 values', () => {
    const byId = Object.fromEntries(STEEL_GRADES.map((g) => [g.id, g]));
    expect(byId.a500c).toMatchObject({ Fy: 50, Fu: 62, tdesFactor: 0.93 });
    expect(byId.a500b).toMatchObject({ Fy: 46, Fu: 58 });
    expect(byId.a1085).toMatchObject({ Fy: 50, Fu: 65, tdesFactor: 1 });
    expect(byId.a513?.typical).toBe(true);
  });
});
