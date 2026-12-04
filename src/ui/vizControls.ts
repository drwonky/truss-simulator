/** Canvas overlay controls: view settings toolbar and colour legend (Phase 4). */
import type { AnalysisRun } from '@/analysis/types';
import type { LegendSpec, VizModeId, VizSettings } from '@/viz/types';
import { el, nextId } from './dom';
import { ENVELOPE_VIEW } from './csv';

export interface VizControlsOptions {
  settings: VizSettings;
  onChange(settings: VizSettings): void;
  /** Injectable for tests. */
  raf?: (cb: (t: number) => void) => number;
  caf?: (id: number) => void;
  now?: () => number;
  /** Load ramp duration, ms (default 1500). */
  rampMs?: number;
  /** Start with the panel collapsed to just the "⋯ View" button (default false). */
  collapsed?: boolean;
}

export interface VizInfo {
  exaggeration: number;
  maxDeflection: number;
}

export interface VizControls {
  update(run: AnalysisRun | null, info?: VizInfo): void;
  /** Replace the settings shown (does not emit onChange). */
  setSettings(s: VizSettings): void;
  destroy(): void;
}

export const EXAGGERATION_MIN = 1;
export const EXAGGERATION_MAX = 500;
const SLIDER_STEPS = 1000;

export const MODE_OPTIONS: { id: VizModeId; label: string }[] = [
  { id: 'tensionCompression', label: 'Tension / compression' },
  { id: 'axial', label: 'Axial stress' },
  { id: 'bending', label: 'Bending stress' },
  { id: 'combined', label: 'Combined stress' },
  { id: 'none', label: 'None' },
];

/** Slider position (0..1000) -> exaggeration (1..500, logarithmic). */
export function sliderToExaggeration(pos: number): number {
  const t = Math.min(1, Math.max(0, pos / SLIDER_STEPS));
  return EXAGGERATION_MIN * Math.pow(EXAGGERATION_MAX / EXAGGERATION_MIN, t);
}

export function exaggerationToSlider(x: number): number {
  const c = Math.min(EXAGGERATION_MAX, Math.max(EXAGGERATION_MIN, x));
  return Math.round((Math.log(c / EXAGGERATION_MIN) / Math.log(EXAGGERATION_MAX / EXAGGERATION_MIN)) * SLIDER_STEPS);
}

export function formatExaggeration(x: number): string {
  if (!Number.isFinite(x)) return '—';
  const v = x < 10 ? (Math.round(x * 10) / 10).toFixed(1) : String(Math.round(x));
  return `${v}×`;
}

export function createVizControls(container: HTMLElement, opts: VizControlsOptions): VizControls {
  const raf = opts.raf ?? ((cb) => window.requestAnimationFrame(cb));
  const caf = opts.caf ?? ((id) => window.cancelAnimationFrame(id));
  const now = opts.now ?? (() => performance.now());
  const rampMs = opts.rampMs ?? 1500;
  let settings: VizSettings = { ...opts.settings };
  let info: VizInfo | undefined;
  let playing = false;
  let rafId: number | null = null;

  const root = el('div', { class: 'ui-viz' });
  const startOpen = !opts.collapsed;
  const toggle = el('button', { type: 'button', class: 'ui-button ui-viz-toggle', 'aria-expanded': String(startOpen) }, '⋯ View');
  const panelId = nextId('viz-panel');
  const panel = el('div', { class: 'ui-viz-panel', id: panelId, role: 'group', 'aria-label': 'View controls' });
  toggle.setAttribute('aria-controls', panelId);
  panel.hidden = !startOpen;
  root.classList.toggle('collapsed', !startOpen);
  root.append(toggle);
  root.append(panel);
  container.append(root);

  const emit = (patch: Partial<VizSettings>): void => {
    settings = { ...settings, ...patch };
    opts.onChange({ ...settings });
    refresh();
  };

  const group = (): HTMLElement => {
    const g = el('div', { class: 'ui-viz-group' });
    panel.append(g);
    return g;
  };

  const select = (g: HTMLElement, label: string): HTMLSelectElement => {
    const id = nextId('viz-sel');
    const wrap = el('div', { class: 'ui-viz-field' });
    wrap.append(el('label', { class: 'ui-label', for: id }, label));
    const s = el('select', { class: 'ui-input', id });
    wrap.append(s);
    g.append(wrap);
    return s;
  };

  const toggleBtn = (g: HTMLElement, label: string, key: keyof VizSettings): HTMLButtonElement => {
    const b = el('button', { type: 'button', class: 'ui-button ui-viz-tog', 'aria-pressed': 'false' }, label);
    b.addEventListener('click', () => emit({ [key]: !settings[key] } as Partial<VizSettings>));
    g.append(b);
    return b;
  };

  // Colour + view
  const g1 = group();
  const modeSel = select(g1, 'Color by');
  for (const m of MODE_OPTIONS) modeSel.append(el('option', { value: m.id }, m.label));
  modeSel.addEventListener('change', () => emit({ mode: modeSel.value as VizModeId }));
  const viewSel = select(g1, 'View');
  viewSel.addEventListener('change', () => emit({ view: viewSel.value }));

  // Deflection
  const g2 = group();
  // Deflected shape is kept outside the collapsible panel, so it is always one tap away.
  const defBtn = toggleBtn(root, 'Deflected shape', 'showDeflected');
  defBtn.classList.add('ui-viz-quick');
  toggle.after(defBtn);
  const ghostBtn = toggleBtn(g2, 'Ghost', 'showUndeformedGhost');
  const autoBtn = el('button', { type: 'button', class: 'ui-button ui-viz-tog', 'aria-pressed': 'false' }, 'Auto');
  autoBtn.addEventListener('click', () => {
    if (settings.exaggeration === 'auto') {
      const eff = info && info.exaggeration > 0 ? info.exaggeration : 1;
      emit({ exaggeration: Math.min(EXAGGERATION_MAX, Math.max(EXAGGERATION_MIN, eff)) });
    } else emit({ exaggeration: 'auto' });
  });
  const exId = nextId('viz-ex');
  const exWrap = el('div', { class: 'ui-viz-field ui-viz-slider' });
  exWrap.append(el('label', { class: 'ui-label', for: exId }, 'Exaggeration'));
  const exRow = el('div', { class: 'ui-viz-row' });
  const exSlider = el('input', { type: 'range', id: exId, class: 'ui-viz-range', min: '0', max: String(SLIDER_STEPS), step: '1', value: '0' });
  const exValue = el('output', { class: 'ui-viz-value', for: exId });
  exRow.append(exSlider, exValue);
  exWrap.append(exRow);
  g2.append(autoBtn, exWrap);
  exSlider.addEventListener('input', () => emit({ exaggeration: sliderToExaggeration(Number(exSlider.value)) }));

  // Overlays
  const g3 = group();
  const loadsBtn = toggleBtn(g3, 'Loads', 'showLoads');
  const reactBtn = toggleBtn(g3, 'Reactions', 'showReactions');
  const labelBtn = toggleBtn(g3, 'Force labels', 'showForceLabels');
  const pointsBtn = el('button', { type: 'button', class: 'ui-button ui-viz-tog', 'aria-pressed': 'true' }, 'Point numbers');
  pointsBtn.addEventListener('click', () => emit({ showPanelPoints: settings.showPanelPoints === false }));
  g3.append(pointsBtn);

  // Load ramp
  const g4 = group();
  const playBtn = el('button', { type: 'button', class: 'ui-button ui-viz-play', 'aria-pressed': 'false' }, 'Play');
  const replayBtn = el('button', { type: 'button', class: 'ui-button ui-viz-replay' }, 'Replay');
  const lfId = nextId('viz-lf');
  const lfWrap = el('div', { class: 'ui-viz-field ui-viz-slider' });
  lfWrap.append(el('label', { class: 'ui-label', for: lfId }, 'Load'));
  const lfRow = el('div', { class: 'ui-viz-row' });
  const lfSlider = el('input', { type: 'range', id: lfId, class: 'ui-viz-range', min: '0', max: '100', step: '1', value: '100' });
  const lfValue = el('output', { class: 'ui-viz-value', for: lfId });
  lfRow.append(lfSlider, lfValue);
  lfWrap.append(lfRow);
  g4.append(playBtn, replayBtn, lfWrap);

  const stop = (): void => {
    if (rafId !== null) caf(rafId);
    rafId = null;
    playing = false;
  };

  const start = (from: number): void => {
    stop();
    playing = true;
    const t0 = now();
    const startAt = Math.min(1, Math.max(0, from));
    emit({ loadFactor: startAt });
    refresh();
    const tick = (): void => {
      rafId = null;
      if (!playing) return;
      const f = Math.min(1, startAt + (now() - t0) / (rampMs * (1 - startAt || 1)) * (1 - startAt));
      if (f >= 1) {
        playing = false;
        emit({ loadFactor: 1 });
        refresh();
        return;
      }
      emit({ loadFactor: f });
      refresh();
      rafId = raf(tick);
    };
    rafId = raf(tick);
  };

  playBtn.addEventListener('click', () => {
    if (playing) {
      stop();
      refresh();
    } else start(settings.loadFactor >= 1 ? 0 : settings.loadFactor);
  });
  replayBtn.addEventListener('click', () => start(0));
  lfSlider.addEventListener('input', () => {
    stop();
    emit({ loadFactor: Number(lfSlider.value) / 100 });
    refresh();
  });

  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    root.classList.toggle('collapsed', !open);
  });

  const setPressed = (b: HTMLElement, on: boolean): void => b.setAttribute('aria-pressed', String(on));

  function refresh(): void {
    modeSel.value = settings.mode;
    if ([...viewSel.options].some((o) => o.value === settings.view)) viewSel.value = settings.view;
    setPressed(defBtn, settings.showDeflected);
    setPressed(ghostBtn, settings.showUndeformedGhost);
    setPressed(loadsBtn, settings.showLoads);
    setPressed(reactBtn, settings.showReactions);
    setPressed(labelBtn, settings.showForceLabels);
    setPressed(pointsBtn, settings.showPanelPoints !== false);
    const auto = settings.exaggeration === 'auto';
    setPressed(autoBtn, auto);
    const eff = auto ? info?.exaggeration ?? 1 : (settings.exaggeration as number);
    exSlider.value = String(exaggerationToSlider(eff));
    exSlider.setAttribute('aria-valuetext', formatExaggeration(eff));
    exValue.textContent = auto ? `Auto ${formatExaggeration(eff)}` : formatExaggeration(eff);
    playBtn.textContent = playing ? 'Pause' : 'Play';
    setPressed(playBtn, playing);
    const pct = Math.round(settings.loadFactor * 100);
    lfSlider.value = String(pct);
    lfSlider.setAttribute('aria-valuetext', `${pct}%`);
    lfValue.textContent = `${pct}%`;
  }

  function setViews(run: AnalysisRun | null): void {
    const prev = viewSel.value || settings.view;
    viewSel.replaceChildren(el('option', { value: ENVELOPE_VIEW }, 'Envelope'));
    for (const c of run?.combos ?? []) viewSel.append(el('option', { value: c.combo.id }, c.combo.label));
    const keep = [...viewSel.options].some((o) => o.value === prev);
    viewSel.value = keep ? prev : ENVELOPE_VIEW;
    if (!keep && settings.view !== ENVELOPE_VIEW && run) emit({ view: ENVELOPE_VIEW });
  }

  setViews(null);
  refresh();

  return {
    update(run, i) {
      info = i;
      setViews(run);
      refresh();
    },
    setSettings(s) {
      settings = { ...s };
      refresh();
    },
    destroy() {
      stop();
      root.remove();
    },
  };
}

export interface Legend {
  update(legend: LegendSpec | null, info?: VizInfo & { message?: string }): void;
  destroy(): void;
}

const LEGEND_KEY = 'truss.legendOpen';

/** Whether the legend starts open: the user's last choice, else open on wide screens only. */
function legendStartsOpen(): boolean {
  try {
    const saved = localStorage.getItem(LEGEND_KEY);
    if (saved !== null) return saved === '1';
  } catch {
    /* storage unavailable (file://, privacy mode): fall back to the screen size */
  }
  return typeof window === 'undefined' || !window.matchMedia || !window.matchMedia('(max-width: 700px)').matches;
}

export function createLegend(container: HTMLElement): Legend {
  const root = el('div', { class: 'ui-legend', role: 'group', 'aria-label': 'Legend' });
  container.append(root);
  root.hidden = true;
  let open = legendStartsOpen();
  const body = el('div', { class: 'ui-legend-body', id: nextId('ui-legend-body') });
  const toggle = el('button', { type: 'button', class: 'ui-legend-toggle', 'aria-controls': body.id });
  const label = el('span', { class: 'ui-legend-title' });
  const chevron = el('span', { class: 'ui-legend-chevron', 'aria-hidden': 'true' });
  toggle.append(label, chevron);
  const apply = (): void => {
    body.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.title = open ? 'Hide the legend' : 'Show the legend';
    chevron.textContent = open ? '\u25be' : '\u25b8';
    root.classList.toggle('ui-legend-collapsed', !open);
  };
  toggle.addEventListener('click', () => {
    open = !open;
    try {
      localStorage.setItem(LEGEND_KEY, open ? '1' : '0');
    } catch {
      /* not remembered */
    }
    apply();
  });
  return {
    update(legend, info) {
      root.replaceChildren();
      body.replaceChildren();
      const defl =
        info && Number.isFinite(info.exaggeration) && Number.isFinite(info.maxDeflection)
          ? info.exaggeration > 0
            ? `Deflection ${formatExaggeration(info.exaggeration)}, max ${info.maxDeflection.toFixed(2)} in`
            : `Max deflection ${info.maxDeflection.toFixed(2)} in`
          : null;
      root.hidden = !legend && !defl && !info?.message;
      label.textContent = legend?.title ?? 'Legend';
      root.append(toggle, body);
      if (legend) {
        const list = el('ul', { class: 'ui-legend-bands' });
        for (const b of legend.bands) {
          const li = el('li', { class: 'ui-legend-band' });
          const sw = el('span', { class: 'ui-legend-swatch', 'aria-hidden': 'true' });
          sw.style.background = b.color;
          li.append(sw, el('span', {}, b.label));
          list.append(li);
        }
        body.append(list);
        if (legend.units) body.append(el('div', { class: 'ui-legend-units' }, legend.units));
        if (legend.note) body.append(el('div', { class: 'ui-legend-note' }, legend.note));
      }
      if (defl) body.append(el('div', { class: 'ui-legend-defl' }, defl));
      // Warnings stay visible even when the legend is collapsed.
      if (info?.message) root.append(el('div', { class: 'ui-legend-message', role: 'status' }, info.message));
      apply();
    },
    destroy() {
      root.remove();
    },
  };
}
