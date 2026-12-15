/**
 * Solar panel presets and the Solar tab input (inches, pounds, psf).
 *
 * The presets are typical residential modules, rounded from manufacturer datasheets (the sizes are those of
 * the common frame formats; the weight varies by brand by +-10 %, so use "Custom" for a specific model):
 *  - 60-cell, 65 x 39 in, 40 lb: 1650 x 991 x 40 mm and 18.2 kg (40.9 lb) on a retail 60-cell datasheet (Costco 100242525);
 *    EcoFlow's size guide gives about 65 x 39 in and 40 to 50 lb.
 *  - 72-cell, 77 x 39 in, 50 lb: Canadian Solar 77.17 x 39.37 in, Hyundai 77.17 x 39.29 in; the weights of 72-cell modules run from
 *    about 45 lb (LG NeON 2) to 62 lb (REC TwinPeak 72), so 50 lb is a mid value.
 *  - 108 half-cut cell, 400 W, 67.8 x 44.6 in, 47 lb: 1722 x 1134 mm; Sharp NU-JC400B 21.8 kg, LONGi LR5-54HPB-400M 20.8 kg,
 *    CertainTeed CTM10400HC11-08 20.5 kg (45 to 48 lb).
 *  - 144 half-cut cell, 540 W, 89.7 x 44.6 in, 60 lb: 2279 x 1134 mm; Huasun-type HT540W datasheet 27.4 kg (60.4 lb),
 *    Amerisolar AS-7M144-HC 27 kg.
 * Racking (rails, clamps, flashed attachments): 1 psf of panel area is a typical assumption (rail-based residential racking runs about
 * 0.5 to 1 psf; there is no code value); the user can change it.
 */

export type SolarPanelId = 'p60' | 'p72' | 'p108' | 'p144' | 'custom';

export interface SolarPanelPreset {
  id: SolarPanelId;
  label: string;
  /** Long side and short side, in, and weight, lb. */
  length: number;
  width: number;
  weight: number;
  /** Cell grid drawn on the glass in 3D: across the short side and along the long side (half-cut cells count in the long direction). */
  cells: { across: number; along: number };
  /** Where the numbers come from. */
  source: string;
}

export const SOLAR_PANELS: SolarPanelPreset[] = [
  { id: 'p60', label: '60-cell, 65 x 39 in, 40 lb', length: 65, width: 39, weight: 40, cells: { across: 6, along: 10 }, source: 'Retail 60-cell datasheet 1650 x 991 mm, 18.2 kg (40.9 lb); EcoFlow solar panel size guide (about 65 x 39 in, 40 to 50 lb)' },
  { id: 'p72', label: '72-cell, 77 x 39 in, 50 lb', length: 77, width: 39, weight: 50, cells: { across: 6, along: 12 }, source: 'Canadian Solar 77.17 x 39.37 in, Hyundai 77.17 x 39.29 in; 72-cell weights 45 to 62 lb by brand' },
  { id: 'p108', label: '108 half-cut (about 400 W), 67.8 x 44.6 in, 47 lb', length: 67.8, width: 44.6, weight: 47, cells: { across: 12, along: 9 }, source: 'Sharp NU-JC400B 1722 x 1134 mm 21.8 kg; LONGi LR5-54HPB-400M 20.8 kg; CertainTeed CTM10400HC11-08 20.5 kg' },
  { id: 'p144', label: '144 half-cut (about 540 W), 89.7 x 44.6 in, 60 lb', length: 89.7, width: 44.6, weight: 60, cells: { across: 12, along: 12 }, source: 'HT540W datasheet 2279 x 1134 mm 27.4 kg (60.4 lb); Amerisolar AS-7M144-HC 27 kg' },
  { id: 'custom', label: 'Custom (enter length, width and weight)', length: 65, width: 39, weight: 40, cells: { across: 6, along: 10 }, source: 'Entered by the user' },
];

export const DEFAULT_RACKING_PSF = 1;

export type SolarOrientation = 'portrait' | 'landscape';
export type SolarLayoutMode = 'auto' | 'manual';
export type SolarSide = 'left' | 'right';

export interface SolarInput {
  enabled: boolean;
  panel: SolarPanelId;
  /** The panel size and weight in use (the preset values when a preset is chosen; editable with "custom"), in and lb. */
  length: number;
  width: number;
  weight: number;
  /** Racking weight, psf of panel area. */
  rackingPsf: number;
  /** Number of panels (with a manual layout: rows x columns). */
  count: number;
  layout: SolarLayoutMode;
  rows: number;
  columns: number;
  orientation: SolarOrientation;
  /** Gap between panels (the clamp gap), in. */
  gap: number;
  /** Least distance from the eave, the ridge, the rakes (the gable ends) and a break in the pitch, in. */
  setbackEave: number;
  setbackRidge: number;
  setbackRake: number;
  setbackBreak: number;
  /** The roof side as drawn, and the pitch segment on it counted from the eave (0 = lowest); null = the larger plane. */
  side: SolarSide;
  segment: number | null;
}

export const DEFAULT_SOLAR_INPUT: SolarInput = {
  enabled: false,
  panel: 'p72',
  length: 77,
  width: 39,
  weight: 50,
  rackingPsf: DEFAULT_RACKING_PSF,
  count: 10,
  layout: 'auto',
  rows: 2,
  columns: 5,
  orientation: 'portrait',
  gap: 1,
  setbackEave: 18,
  setbackRidge: 18,
  setbackRake: 18,
  setbackBreak: 6,
  side: 'left',
  segment: null,
};

export function solarPreset(id: SolarPanelId): SolarPanelPreset {
  return SOLAR_PANELS.find((p) => p.id === id) ?? SOLAR_PANELS[1]!;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, def: number, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : def);
const int = (v: unknown, def: number, min: number, max: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : def);

/**
 * A solar input from untrusted data (a saved design, an older format): missing or invalid settings take their defaults, a preset
 * takes its own size and weight, and a manual layout makes the count rows times columns. `notices` collects what was changed.
 */
export function normalizeSolar(raw: unknown, notices: string[] = []): SolarInput {
  const d = DEFAULT_SOLAR_INPUT;
  if (!isObj(raw)) return { ...d };
  const panel: SolarPanelId = SOLAR_PANELS.some((p) => p.id === raw.panel) ? (raw.panel as SolarPanelId) : d.panel;
  if (raw.panel !== undefined && panel !== raw.panel) notices.push(`The solar panel "${String(raw.panel)}" is not a known size; the 72-cell panel is used.`);
  const preset = solarPreset(panel);
  const custom = panel === 'custom';
  const layout: SolarLayoutMode = raw.layout === 'manual' ? 'manual' : 'auto';
  const rows = int(raw.rows, d.rows, 1, 100);
  const columns = int(raw.columns, d.columns, 1, 100);
  const count = layout === 'manual' ? rows * columns : int(raw.count, d.count, 1, 1000);
  return {
    enabled: raw.enabled === true,
    panel,
    length: custom ? num(raw.length, preset.length, 12, 200) : preset.length,
    width: custom ? num(raw.width, preset.width, 12, 200) : preset.width,
    weight: custom ? num(raw.weight, preset.weight, 1, 500) : preset.weight,
    rackingPsf: num(raw.rackingPsf, d.rackingPsf, 0, 10),
    count,
    layout,
    rows,
    columns,
    orientation: raw.orientation === 'landscape' ? 'landscape' : 'portrait',
    gap: num(raw.gap, d.gap, 0, 12),
    setbackEave: num(raw.setbackEave, d.setbackEave, 0, 240),
    setbackRidge: num(raw.setbackRidge, d.setbackRidge, 0, 240),
    setbackRake: num(raw.setbackRake, d.setbackRake, 0, 240),
    setbackBreak: num(raw.setbackBreak, d.setbackBreak, 0, 240),
    side: raw.side === 'right' ? 'right' : 'left',
    segment: typeof raw.segment === 'number' && Number.isInteger(raw.segment) && raw.segment >= 0 && raw.segment < 10 ? raw.segment : null,
  };
}

/** True when the input differs from the defaults (a design that never touched the Solar tab saves nothing). */
export function solarIsDefault(s: SolarInput): boolean {
  return JSON.stringify(normalizeSolar(s)) === JSON.stringify(DEFAULT_SOLAR_INPUT);
}
