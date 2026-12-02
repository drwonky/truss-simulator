import { describe, expect, it } from 'vitest';
import { createRng, hashSeed, smoothNoise1D } from '@/render/sketch/rng';
import { BOIL_VARIANTS, boilSeed, boilStyle } from '@/render/sketch/style';
import { STYLE } from './helpers';

describe('rng', () => {
  it('is deterministic per seed and differs between seeds', () => {
    const a = createRng(5);
    const b = createRng(5);
    const c = createRng(6);
    const sa = Array.from({ length: 20 }, () => a.next());
    expect(Array.from({ length: 20 }, () => b.next())).toEqual(sa);
    expect(Array.from({ length: 20 }, () => c.next())).not.toEqual(sa);
    expect(sa.every((v) => v >= 0 && v < 1)).toBe(true);
  });

  it('range, int, gauss and u32 behave', () => {
    const r = createRng(1);
    for (let i = 0; i < 200; i++) {
      const v = r.range(2, 5);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThan(5);
      const n = r.int(4);
      expect([0, 1, 2, 3]).toContain(n);
      expect(Math.abs(r.gauss())).toBeLessThan(3.5);
      expect(Number.isInteger(r.u32())).toBe(true);
    }
  });

  it('fork is independent of the stream position and of other forks', () => {
    const r = createRng(9);
    const f1 = r.fork('x').next();
    r.next();
    r.next();
    expect(r.fork('x').next()).toBe(f1);
    expect(r.fork('y').next()).not.toBe(f1);
  });

  it('hashSeed separates numbers from strings and is order sensitive', () => {
    expect(hashSeed(1, 2)).not.toBe(hashSeed(2, 1));
    expect(hashSeed(1)).not.toBe(hashSeed('1'));
    expect(hashSeed('a', 'b')).toBe(hashSeed('a', 'b'));
  });

  it('smooth noise is bounded, continuous and slow', () => {
    let prev = smoothNoise1D(3, 0);
    for (let x = 0.01; x < 20; x += 0.01) {
      const v = smoothNoise1D(3, x);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      expect(Math.abs(v - prev)).toBeLessThan(0.12);
      prev = v;
    }
    expect(smoothNoise1D(3, 2.5)).toBe(smoothNoise1D(3, 2.5));
    expect(smoothNoise1D(3, 2.5)).not.toBe(smoothNoise1D(4, 2.5));
  });
});

describe('boil', () => {
  it('keeps the seed when disabled', () => {
    expect(boilSeed(7, 123456, false)).toBe(7);
    expect(boilStyle(STYLE, 5000, false)).toBe(STYLE);
  });

  it('re-seeds a few times per second and cycles through a few variants', () => {
    const seeds = new Set<number>();
    for (let t = 0; t < 2000; t += 10) seeds.add(boilSeed(7, t, true, 6));
    expect(seeds.size).toBe(BOIL_VARIANTS);
    expect(boilSeed(7, 0, true, 6)).toBe(boilSeed(7, 100, true, 6)); // same 1/6 s frame
    expect(boilSeed(7, 0, true, 6)).not.toBe(boilSeed(7, 200, true, 6));
    expect(boilStyle(STYLE, 200, true).seed).toBe(boilSeed(STYLE.seed, 200, true));
  });
});
