import type { SketchStyle } from '@/viz/types';
import { hashSeed } from './rng';

/** Graphite pencil on warm paper. World units are inches (a typical truss is ~340 wide). */
export const DEFAULT_SKETCH_STYLE: SketchStyle = {
  seed: 1337,
  wobble: 0.9,
  passes: 2,
  overshoot: 2.2,
  ink: '#2b2723',
  paper: '#f4eddc',
  hatchSpacing: 1.7,
};

/** Number of distinct drawings the boil cycles through (hand-animation "on threes"). */
export const BOIL_VARIANTS = 3;

/**
 * Seed for "boiling" lines: when enabled the seed changes `fps` times per second, cycling through
 * a few variants so the lines shimmer like a hand-animated drawing. When disabled it is just `seed`.
 */
export function boilSeed(seed: number, timeMs: number, enabled: boolean, fps = 6): number {
  if (!enabled) return seed;
  const frame = Math.floor((timeMs / 1000) * fps);
  return hashSeed(seed, 'boil', ((frame % BOIL_VARIANTS) + BOIL_VARIANTS) % BOIL_VARIANTS);
}

/** Style with its seed replaced by the boil seed for the given time. */
export function boilStyle(style: SketchStyle, timeMs: number, enabled: boolean, fps = 6): SketchStyle {
  if (!enabled) return style;
  return { ...style, seed: boilSeed(style.seed, timeMs, true, fps) };
}
