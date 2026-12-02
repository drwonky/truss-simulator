/**
 * Visualisation modes (PLAN.md section 8.2): each maps a member (or one centreline station) to a
 * quantized colour band and describes its legend. Registered in vizModeRegistry.
 */
import { vizModeRegistry } from '@/core/registries';
import type { AnalysisRun, ComboResult, MemberResult } from '@/analysis/types';
import { formatForce, formatStress } from '@/units';
import type { ColorBand, LegendSpec, VizModeId } from './types';
import {
  COMPRESSION_ORANGES,
  NEUTRAL_COLOR,
  SEQ_GREENS,
  SEQ_PURPLES,
  SEQ_REDS,
  TC_BANDS_PER_HUE,
  TENSION_BLUES,
} from './palette';

/** What a colour is computed from: a member result or one station along a member. */
export interface VizSample {
  /** Axial force, lb (+ tension). */
  axial: number;
  /** Axial stress N/A, psi (signed). */
  fa: number;
  /** Bending stress |M|/S, psi (>= 0). */
  fb: number;
}

export interface VizMode {
  id: VizModeId;
  label: string;
  /** True when the colour varies along a member (bending, combined), so stations matter. */
  alongMember: boolean;
  /** Colour for zero / unknown results (failed combinations). */
  neutral: ColorBand;
  /** Magnitude the scale is built on (a signed axial force for tension/compression). */
  value(s: VizSample): number;
  /** Full-scale value for a set of rows: the largest |value|. */
  scale(rows: readonly MemberResult[] | null): number;
  /** Colour band of a sample against a scale. */
  colorFor(s: VizSample, scale: number): ColorBand;
  /** Legend for the given view ('envelope' or a combination id); null for 'none'. */
  legend(run: AnalysisRun | null, view: string): LegendSpec | null;
}

/** Rows a view colours from: the envelope, or one solved combination's members. */
export function viewRows(run: AnalysisRun | null, view: string): readonly MemberResult[] | null {
  if (!run) return null;
  if (view === 'envelope') return run.envelope;
  const c: ComboResult | undefined = run.combos.find((x) => x.combo.id === view);
  return c && c.outcome.ok ? c.members : null;
}

const asSample = (r: MemberResult): VizSample => ({ axial: r.axial, fa: r.fa, fb: r.fb });

function maxOver(rows: readonly MemberResult[] | null, value: (s: VizSample) => number): number {
  let m = 0;
  for (const r of rows ?? []) m = Math.max(m, Math.abs(value(asSample(r))));
  return m;
}

/** Fraction of full scale below which a force counts as zero (neutral band). */
export const ZERO_FORCE_FRACTION = 0.02;

/* ------------------------------------------------------------------ */
/* Tension / compression                                               */
/* ------------------------------------------------------------------ */

/** Band indices: 0..2 compression strong -> weak, 3 neutral, 4..6 tension weak -> strong. */
export const TC_NEUTRAL_BAND = TC_BANDS_PER_HUE;

export function tcBand(axial: number, scale: number): number {
  if (!(scale > 0)) return TC_NEUTRAL_BAND;
  const u = Math.abs(axial) / scale;
  if (u < ZERO_FORCE_FRACTION) return TC_NEUTRAL_BAND;
  const k = Math.min(TC_BANDS_PER_HUE, Math.max(1, Math.ceil(u * TC_BANDS_PER_HUE - 1e-9)));
  return axial > 0 ? TC_NEUTRAL_BAND + k : TC_NEUTRAL_BAND - k;
}

function tcColor(band: number): string {
  if (band === TC_NEUTRAL_BAND) return NEUTRAL_COLOR;
  return band > TC_NEUTRAL_BAND
    ? TENSION_BLUES[band - TC_NEUTRAL_BAND - 1]!
    : COMPRESSION_ORANGES[TC_NEUTRAL_BAND - band - 1]!;
}

const lb = (x: number): string => formatForce(Math.round(x));

const tensionCompression: VizMode = {
  id: 'tensionCompression',
  label: 'Tension / compression',
  alongMember: false,
  neutral: { band: TC_NEUTRAL_BAND, color: NEUTRAL_COLOR },
  value: (s) => s.axial,
  scale: (rows) => maxOver(rows, (s) => s.axial),
  colorFor(s, scale) {
    const band = tcBand(s.axial, scale);
    return { band, color: tcColor(band) };
  },
  legend(run, view) {
    const scale = this.scale(viewRows(run, view));
    const edge = (k: number): number => (scale * k) / TC_BANDS_PER_HUE;
    const bands: LegendSpec['bands'] = [];
    for (let k = TC_BANDS_PER_HUE; k >= 1; k--) {
      const lo = k === 1 ? scale * ZERO_FORCE_FRACTION : edge(k - 1);
      bands.push({ color: tcColor(TC_NEUTRAL_BAND - k), label: `→ ←  ${lb(edge(k))} - ${lb(lo)}` });
    }
    bands.push({ color: NEUTRAL_COLOR, label: 'about zero' });
    for (let k = 1; k <= TC_BANDS_PER_HUE; k++) {
      const lo = k === 1 ? scale * ZERO_FORCE_FRACTION : edge(k - 1);
      bands.push({ color: tcColor(TC_NEUTRAL_BAND + k), label: `← →  ${lb(lo)} - ${lb(edge(k))}` });
    }
    return {
      title: 'Force in each member',
      bands,
      units: 'lb',
      note: '→ ← orange: squeezed (compression). ← → blue: pulled (tension). Darker = more force.',
    };
  },
};

/* ------------------------------------------------------------------ */
/* Sequential single-hue modes                                         */
/* ------------------------------------------------------------------ */

export const SEQ_BANDS = 5;

export function seqBand(value: number, scale: number): number {
  if (!(scale > 0) || !(value > 0)) return 0;
  return Math.min(SEQ_BANDS - 1, Math.floor((value / scale) * SEQ_BANDS));
}

function sequential(
  id: VizModeId,
  label: string,
  palette: readonly string[],
  value: (s: VizSample) => number,
  alongMember: boolean,
  title: string,
  note: string,
): VizMode {
  return {
    id,
    label,
    alongMember,
    neutral: { band: 0, color: NEUTRAL_COLOR },
    value,
    scale: (rows) => maxOver(rows, value),
    colorFor(s, scale) {
      const band = seqBand(Math.abs(value(s)), scale);
      return { band, color: palette[band]! };
    },
    legend(run, view) {
      const scale = this.scale(viewRows(run, view));
      const bands = palette.map((color, k) => ({
        color,
        label: `${formatStress(Math.round((scale * k) / SEQ_BANDS))} - ${formatStress(Math.round((scale * (k + 1)) / SEQ_BANDS))}`,
      }));
      return { title, bands, units: 'psi', note };
    },
  };
}

const axial = sequential(
  'axial',
  'Axial stress',
  SEQ_PURPLES,
  (s) => Math.abs(s.fa),
  false,
  'Axial stress |fa|',
  'fa = N / A, tension or compression; darker = larger stress.',
);
const bending = sequential(
  'bending',
  'Bending stress',
  SEQ_GREENS,
  (s) => s.fb,
  true,
  'Bending stress fb',
  'fb = |M| / S, evaluated along each member; darker = larger stress.',
);
const combined = sequential(
  'combined',
  'Combined stress',
  SEQ_REDS,
  (s) => Math.abs(s.fa) + s.fb,
  true,
  'Combined stress |fa| + fb',
  'Stress index |fa| + fb, a stand-in until the design checks (Phase 7) provide the CSI.',
);

const none: VizMode = {
  id: 'none',
  label: 'None',
  alongMember: false,
  neutral: { band: 0, color: NEUTRAL_COLOR },
  value: () => 0,
  scale: () => 0,
  colorFor: () => ({ band: 0, color: NEUTRAL_COLOR }),
  legend: () => null,
};

export const vizModes: readonly VizMode[] = [tensionCompression, axial, bending, combined, none];

/** Register the built-in modes in vizModeRegistry. Safe to call more than once. */
export function registerVizModes(): void {
  for (const m of vizModes) if (!vizModeRegistry.has(m.id)) vizModeRegistry.register(m);
}

/** A registered mode by id (registers the built-ins first). */
export function getVizMode(id: string): VizMode | undefined {
  registerVizModes();
  return vizModeRegistry.get(id) as VizMode | undefined;
}
