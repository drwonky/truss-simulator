/**
 * The "Wind (ASCE 7-22)" and "Seismic (ASCE 7-22)" sections of the Loads tab: an enable checkbox, the inputs, the
 * computed outputs (qh, pressures, forces; SDC, Cs, W) and the notes. Both are off by default.
 */
import {
  HAZARD_TOOL_URL,
  WIND_ENCLOSURES,
  DEFAULT_WIND_DRIFT_RATIO,
  defaultLateralInput,
  seismicResultRows,
  windResultRows,
  type LateralDemandDetail,
  type LateralInput,
  type RiskCategory,
  type WindEnclosure,
  type WindExposure,
} from '@/loads';
import { el, nextId } from './dom';
import { createQuantityField } from './fields';

export interface LateralSections {
  getInput(): LateralInput;
  /** Replace the input (does not fire onChange). */
  setInput(input: LateralInput): void;
  /** Show the computed outputs (null: nothing to show, e.g. the analysis failed). */
  setDemand(d: LateralDemandDetail | null): void;
  destroy(): void;
}

const RISK: [RiskCategory, string][] = [['I', 'I'], ['II', 'II'], ['III', 'III'], ['IV', 'IV']];

export function createLateralSections(container: HTMLElement, initial: LateralInput | undefined, onChange: (l: LateralInput) => void): LateralSections {
  let input: LateralInput = structuredClone(initial ?? defaultLateralInput());
  let demand: LateralDemandDetail | null = null;
  const root = el('div', { class: 'ui-lateral' });
  container.append(root);

  const emit = (): void => onChange(structuredClone(input));

  function checkbox(parent: HTMLElement, label: string, checked: boolean, onSet: (v: boolean) => void, attr: string): void {
    const wrap = el('div', { class: 'ui-field ui-check' });
    const cid = nextId('ui-chk');
    const box = el('input', { id: cid, type: 'checkbox', class: 'ui-checkbox', 'data-lateral': attr });
    box.checked = checked;
    box.addEventListener('change', () => onSet(box.checked));
    wrap.append(box, el('label', { for: cid, class: 'ui-label' }, label));
    parent.append(wrap);
  }

  function select<T extends string>(parent: HTMLElement, label: string, options: [T, string][], value: T, onSel: (v: T) => void): void {
    const wrap = el('div', { class: 'ui-field' });
    const id = nextId('ui-sel');
    const sel = el('select', { id, class: 'ui-input' });
    for (const [v, t] of options) sel.append(el('option', { value: v }, t));
    sel.value = value;
    sel.addEventListener('change', () => onSel(sel.value as T));
    wrap.append(el('label', { for: id, class: 'ui-label' }, label), sel);
    parent.append(wrap);
  }

  function number(parent: HTMLElement, label: string, value: number, minimum: number, onValue: (v: number) => void, maximum?: number): void {
    parent.append(createQuantityField({ label, kind: 'none', value, minimum, ...(maximum !== undefined ? { maximum } : {}), onValue }).el);
  }

  function outputs(kind: 'wind' | 'seismic'): HTMLElement {
    const box = el('div', { class: 'ui-snow-steps ui-lateral-out', 'data-lateral-out': kind, 'aria-live': 'polite' });
    const d = kind === 'wind' ? demand?.wind : demand?.seismic;
    if (!d) return box;
    const rows = kind === 'wind' ? windResultRows(demand!.wind!) : seismicResultRows(demand!.seismic!);
    const list = el('ul', { class: 'ui-snow-step-list' });
    for (const r of rows) list.append(el('li', {}, `${r.label}: ${r.value}`));
    box.append(list);
    if (kind === 'seismic') {
      const s = demand!.seismic!;
      const ev = el('li', {}, `Vertical seismic effect on the truss: Ev = 0.2 SDS D = ${(0.2 * s.SDS).toFixed(3)} D (E case, combinations with 0.7E, 0.525E).`);
      list.append(ev);
    }
    for (const n of d.notes) box.append(el('p', { class: 'ui-hint' }, n));
    return box;
  }

  function render(): void {
    root.replaceChildren();
    const w = input.wind;
    const s = input.seismic;

    const wind = el('section', { class: 'ui-load-row ui-lateral-section', 'data-lateral-section': 'wind' });
    wind.append(el('h3', { class: 'ui-lateral-title' }, 'Wind (ASCE 7-22)'));
    checkbox(wind, 'Include wind load (W on the truss, base shear and uplift)', w.enabled, (v) => {
      input = { ...input, wind: { ...input.wind, enabled: v } };
      emit();
      render();
    }, 'wind-enabled');
    if (w.enabled) {
      const set = (patch: Partial<typeof w>, rerender = false): void => {
        input = { ...input, wind: { ...input.wind, ...patch } };
        emit();
        if (rerender) render();
      };
      wind.append(el('p', { class: 'ui-hint' }, 'Chapter 28 envelope procedure (low-rise, h up to 60 ft) for the building and the truss roof pressures; Chapter 30 Part 1 components and cladding for the truss ties and the wall members. Take V for the risk category from the ASCE 7 Hazard Tool.'));
      number(wind, 'Basic wind speed V (mph)', w.V, 0, (v) => set({ V: v }), 300);
      select<RiskCategory>(wind, 'Risk category', RISK, w.riskCategory, (v) => set({ riskCategory: v }));
      select<WindExposure>(wind, 'Exposure category', [['B', 'B (suburban, wooded)'], ['C', 'C (open terrain)'], ['D', 'D (flat, unobstructed, water)']], w.exposure, (v) => set({ exposure: v }));
      number(wind, 'Topographic factor Kzt', w.Kzt, 1, (v) => set({ Kzt: v }));
      number(wind, 'Ground elevation factor Ke (1 is always permitted)', w.Ke, 0.01, (v) => set({ Ke: v }), 1);
      select<WindEnclosure>(wind, 'Enclosure (internal pressure GCpi)', WIND_ENCLOSURES.map((e): [WindEnclosure, string] => [e.id, e.label]), w.enclosure, (v) => set({ enclosure: v }));
      checkbox(wind, 'Truss at a gable end (use end zone coefficients 2E / 3E)', w.endZoneTruss, (v) => set({ endZoneTruss: v }), 'wind-end-zone');
      number(wind, 'Wind drift limit h / (service wind drift of the knee-braced frames, a warning only; 400 to 600 is usual)', input.windDriftRatio ?? DEFAULT_WIND_DRIFT_RATIO, 50, (v) => {
        input = { ...input, windDriftRatio: v };
        emit();
      }, 5000);
      wind.append(outputs('wind'));
    }

    const seismic = el('section', { class: 'ui-load-row ui-lateral-section', 'data-lateral-section': 'seismic' });
    seismic.append(el('h3', { class: 'ui-lateral-title' }, 'Seismic (ASCE 7-22)'));
    checkbox(seismic, 'Include seismic load (E on the truss, seismic weight and Cs)', s.enabled, (v) => {
      input = { ...input, seismic: { ...input.seismic, enabled: v } };
      emit();
      render();
    }, 'seismic-enabled');
    if (s.enabled) {
      const set = (patch: Partial<typeof s>): void => {
        input = { ...input, seismic: { ...input.seismic, ...patch } };
        emit();
      };
      const hint = el('p', { class: 'ui-hint' }, 'Enter SDS and SD1 for your site and site class from the ASCE 7 Hazard Tool: ');
      hint.append(el('a', { href: HAZARD_TOOL_URL, target: '_blank', rel: 'noopener noreferrer' }, HAZARD_TOOL_URL), ' (ASCE 7-22 uses its multi-period spectra; the 7-16 Fa and Fv tables are not used). The truss feels the vertical effect Ev = 0.2 SDS D; the horizontal force is for the shear walls or braced frames.');
      seismic.append(hint);
      number(seismic, 'SDS (g)', s.SDS, 0, (v) => set({ SDS: v }), 4);
      number(seismic, 'SD1 (g)', s.SD1, 0, (v) => set({ SD1: v }), 4);
      number(seismic, 'Long-period transition TL (s)', s.TL, 1, (v) => set({ TL: v }), 20);
      number(seismic, 'S1 (g), optional: 0 = not entered (for S1 of 0.6 g or more and 0.75 g or more)', s.S1, 0, (v) => set({ S1: v }), 4);
      select<RiskCategory>(seismic, 'Risk category (Ie, Table 1.5-2)', RISK, s.riskCategory, (v) => set({ riskCategory: v }));
      seismic.append(outputs('seismic'));
    }
    root.append(wind, seismic);
  }

  render();

  return {
    getInput: () => structuredClone(input),
    setInput(next) {
      input = structuredClone(next);
      render();
    },
    setDemand(d) {
      demand = d;
      for (const kind of ['wind', 'seismic'] as const) {
        const old = root.querySelector(`[data-lateral-out="${kind}"]`);
        if (old) old.replaceWith(outputs(kind));
      }
    },
    destroy() {
      root.remove();
    },
  };
}
