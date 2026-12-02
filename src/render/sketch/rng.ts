/**
 * Small deterministic random sources for the sketch renderer.
 * Everything here is a pure function of its seed, so a frame is identical for a given seed.
 */

/** Mix any number / string parts into one well-scrambled unsigned 32-bit seed. */
export function hashSeed(...parts: Array<number | string>): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    const s = typeof p === 'number' ? `n${p}` : `s${p}`;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0xff;
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export interface Rng {
  /** Scrambled seed this generator started from (stable; not the running state). */
  readonly seed: number;
  /** Uniform in [0, 1). */
  next(): number;
  /** Uniform in [lo, hi). */
  range(lo: number, hi: number): number;
  /** Uniform integer in [0, n). */
  int(n: number): number;
  /** Unsigned 32-bit integer. */
  u32(): number;
  /** Approximately normal, mean 0, sd 1 (sum of uniforms), bounded to about +-3. */
  gauss(): number;
  /** Independent generator derived from this seed and a key; does not consume this stream. */
  fork(...key: Array<number | string>): Rng;
}

/** mulberry32 generator. */
export function createRng(seed: number): Rng {
  const start = hashSeed(seed);
  let a = start;
  const u32 = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const next = (): number => u32() / 4294967296;
  return {
    seed: start,
    next,
    u32,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (n) => Math.floor(next() * n),
    gauss: () => (next() + next() + next() + next() - 2) * 1.7320508,
    fork: (...key) => createRng(hashSeed(start, ...key)),
  };
}

function lattice(seed: number, i: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(seed | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967296) * 2 - 1;
}

/** Smooth 1-D value noise in [-1, 1]; one lattice cell per unit of x (so low frequency = slow x). */
export function smoothNoise1D(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = lattice(seed, i);
  const b = lattice(seed, i + 1);
  return a + (b - a) * u;
}
