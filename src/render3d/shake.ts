/**
 * The seismic shake animation, as pure functions. The ground moves under the building; the roof sways
 * back and forth at the building's fundamental period with an amplitude equal to the computed drift
 * times an exaggeration factor. The walls rack: the sway grows linearly from zero at the foundation to
 * the full roof displacement at the eave, and the roof (trusses) moves as a rigid body.
 */
export type ShakeDirection = 'transverse' | 'longitudinal';

/** What the lateral system design supplies. */
export interface SeismicResponse {
  /** Fundamental period T, s. */
  periodS: number;
  /** Roof displacement (drift) amplitude, in, per direction: transverse is along x, longitudinal along y. */
  driftIn: { transverse: number; longitudinal: number };
}

export const DEFAULT_EXAGGERATION = 20;
export const MIN_EXAGGERATION = 1;
export const MAX_EXAGGERATION = 100;
/** Shortest period the animation plays at real speed, s (anything faster would only flicker on a 60 Hz screen). */
export const MIN_PLAY_PERIOD_S = 0.1;

/** Roof displacement amplitude shown, in. */
export function shakeAmplitude(resp: SeismicResponse, dir: ShakeDirection, exaggeration: number): number {
  const drift = Math.max(0, resp.driftIn[dir]);
  return drift * Math.max(0, exaggeration);
}

/** Roof displacement at time t (s), in: amplitude * sin(2 pi t / T). */
export function shakeOffset(resp: SeismicResponse, dir: ShakeDirection, exaggeration: number, tSeconds: number): number {
  const period = Math.max(MIN_PLAY_PERIOD_S, resp.periodS);
  return shakeAmplitude(resp, dir, exaggeration) * Math.sin((2 * Math.PI * tSeconds) / period);
}

/** Share of the roof displacement at height z: 0 at the foundation (and below), 1 at the eave and above. */
export function swayFactor(z: number, eaveHeight: number): number {
  if (eaveHeight <= 0) return 0;
  return Math.min(1, Math.max(0, z / eaveHeight));
}
