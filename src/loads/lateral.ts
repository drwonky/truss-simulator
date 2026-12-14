/**
 * Wind and seismic as one input: the `lateral` field of a design, and the LateralDemand of the building
 * contract (src/building/contract.ts). Both loads are off by default; an absent `lateral` means off.
 */
import type { BuildingGeometry, LateralDemand } from '@/building/contract';
import { DEFAULT_SEISMIC_INPUT, seismicDemand, type SeismicDemandDetail, type SeismicInput, type SeismicWeights } from './seismic';
import { DEFAULT_WIND_INPUT, windDemand, type WindDemandDetail, type WindInput, type WindOptions } from './wind';

export interface WindSettings extends WindInput {
  enabled: boolean;
}
export interface SeismicSettings extends SeismicInput {
  enabled: boolean;
}

/** The wind and seismic inputs of a design (the Loads tab). */
export interface LateralInput {
  wind: WindSettings;
  seismic: SeismicSettings;
  /** Serviceability wind drift limit of the knee-braced frames, h / this number (a warning, never sizing). Absent in older designs: 400. */
  windDriftRatio?: number;
}

/** Default wind drift limit h / 400 (the same number as WIND_DRIFT_RATIO_DEFAULT of the lateral design). */
export const DEFAULT_WIND_DRIFT_RATIO = 400;

export function defaultLateralInput(): LateralInput {
  return { wind: { ...DEFAULT_WIND_INPUT, enabled: false }, seismic: { ...DEFAULT_SEISMIC_INPUT, enabled: false }, windDriftRatio: DEFAULT_WIND_DRIFT_RATIO };
}

/** True when wind or seismic is switched on. */
export function lateralActive(l: LateralInput | undefined | null): boolean {
  return Boolean(l && (l.wind.enabled || l.seismic.enabled));
}

export interface LateralDemandDetail extends LateralDemand {
  wind: WindDemandDetail | null;
  seismic: SeismicDemandDetail | null;
}

/** Wind and seismic demand of a building; null for a load that is turned off (or when `lateral` is absent). */
export function lateralDemand(g: BuildingGeometry, lateral: LateralInput | undefined | null, weights: SeismicWeights, options: WindOptions = {}): LateralDemandDetail {
  if (!lateral) return { wind: null, seismic: null };
  const { enabled: windOn, ...wind } = lateral.wind;
  const { enabled: seismicOn, ...seismic } = lateral.seismic;
  return {
    wind: windOn ? windDemand(g, wind, options) : null,
    seismic: seismicOn ? seismicDemand(g, seismic, weights) : null,
  };
}
