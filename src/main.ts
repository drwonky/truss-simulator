import Phaser from 'phaser';
import { MainScene } from '@/render/MainScene';
import type { SceneView } from '@/render/MainScene';
import { runPipeline } from '@/app';
import type { LoadInput } from '@/analysis/types';
import { getSnowRegions } from '@/data';
import { defaultLoadInputs } from '@/loads';
import { builtInTemplates, getTemplate } from '@/templates';
import type { ParamSchema, TemplateParams } from '@/templates';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';
import type { HeelFixity } from '@/model/types';
import { createLoadsPanel, createResultsTable, createSchemaForm } from '@/ui';
import '@/ui/ui.css';

const TABS = [
  'Template',
  'Geometry',
  'Webs',
  'Supports',
  'Material & Connections',
  'Loads',
  'Results',
  'Checks',
] as const;

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} missing`);
  return e;
}

type TabName = (typeof TABS)[number];

/** Build one persistent panel per tab; returns the panel for each tab name. */
function setupTabs(): Record<TabName, HTMLElement> {
  const strip = el('tab-strip');
  const content = el('tab-content');
  const buttons: HTMLButtonElement[] = [];
  const panels = {} as Record<TabName, HTMLElement>;
  const select = (i: number): void => {
    buttons.forEach((b, j) => b.setAttribute('aria-selected', String(i === j)));
    TABS.forEach((name, j) => {
      panels[name].hidden = i !== j;
    });
  };
  TABS.forEach((name, i) => {
    const b = document.createElement('button');
    b.className = 'tab';
    b.type = 'button';
    b.role = 'tab';
    b.textContent = name;
    b.addEventListener('click', () => select(i));
    strip.append(b);
    buttons.push(b);
    const panel = document.createElement('section');
    panel.className = 'tab-panel';
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-label', name);
    const h = document.createElement('h2');
    h.textContent = name;
    panel.append(h);
    content.append(panel);
    panels[name] = panel;
  });
  for (const name of ['Geometry', 'Webs', 'Supports', 'Checks'] as const) {
    const p = document.createElement('p');
    p.textContent = `${name} controls will appear here.`;
    panels[name].append(p);
  }
  select(0);
  return panels;
}

interface AppState {
  templateId: string;
  params: Partial<TemplateParams>;
  loads: LoadInput[];
  heelFixity: HeelFixity;
  heelStiffness: number;
}

function setupApp(panels: Record<TabName, HTMLElement>, show: (patch: Partial<SceneView>) => void): void {
  const state: AppState = {
    templateId: 'fink',
    params: {},
    loads: defaultLoadInputs(),
    heelFixity: 'pinned',
    heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS,
  };
  const status = document.createElement('p');
  status.className = 'app-status';
  status.setAttribute('role', 'status');

  const table = createResultsTable(panels.Results);
  table.onSelect((id) => show({ selected: id }));

  const recompute = (): void => {
    const out = runPipeline(state);
    show({ truss: out.truss ?? null, run: out.ok ? out.run : null });
    table.update(out.ok ? out.run : null);
    status.textContent = out.ok ? '' : `Cannot analyse: ${out.error}`;
  };

  // Template tab: picker + generated parameter form.
  const tplPanel = panels.Template;
  const label = document.createElement('label');
  label.textContent = 'Truss type ';
  const picker = document.createElement('select');
  for (const t of builtInTemplates) picker.append(new Option(t.name, t.id, false, t.id === state.templateId));
  label.append(picker);
  const desc = document.createElement('p');
  const formHost = document.createElement('div');
  tplPanel.append(label, desc, formHost, status);
  let form: { destroy(): void } | null = null;
  const showTemplate = (): void => {
    const t = getTemplate(state.templateId);
    if (!t) return;
    desc.textContent = t.description;
    form?.destroy();
    formHost.innerHTML = '';
    form = createSchemaForm(formHost, t.paramSchema, state.params, (values) => {
      state.params = values;
      recompute();
    });
  };
  picker.addEventListener('change', () => {
    state.templateId = picker.value;
    state.params = {};
    showTemplate();
    recompute();
  });
  showTemplate();

  // Loads tab.
  const regions = getSnowRegions()
    .filter((r) => r.psf !== null)
    .map((r) => ({ id: r.id, label: r.label, psf: r.psf as number }));
  createLoadsPanel(panels.Loads, {
    inputs: state.loads,
    snowRegions: regions,
    onChange: (inputs) => {
      state.loads = inputs;
      recompute();
    },
  });

  // Material & Connections tab: heel joint fixity.
  const heelSchema: ParamSchema = {
    type: 'object',
    properties: {
      heelFixity: {
        type: 'string',
        title: 'Heel joint',
        description: 'How the bottom chord connects to the top chord at each heel',
        enum: ['pinned', 'semiRigid', 'rigid'],
        enumLabels: ['Pinned (typical plated heel)', 'Semi-rigid (rotational spring)', 'Rigid (fully continuous)'],
        default: 'pinned',
      },
      heelStiffness: {
        type: 'number',
        title: 'Heel rotational stiffness (in-lb/rad)',
        description: 'Used only for a semi-rigid heel. Illustrative default; real values depend on the plate and lumber.',
        unit: 'none',
        default: DEFAULT_HEEL_ROTATIONAL_STIFFNESS,
        minimum: 0,
        step: 10000,
      },
    },
  };
  createSchemaForm(panels['Material & Connections'], heelSchema, {}, (values) => {
    state.heelFixity = values.heelFixity as HeelFixity;
    state.heelStiffness = values.heelStiffness as number;
    recompute();
  });

  recompute();
}

function setupSplitBar(onResize: () => void): void {
  const bar = el('split-bar');
  const area = el('canvas-area');
  const app = el('app');
  let dragging = false;

  const setHeight = (clientY: number): void => {
    const rect = app.getBoundingClientRect();
    const min = 80;
    const max = rect.height - 160;
    const h = Math.max(min, Math.min(max, clientY - rect.top));
    area.style.flex = `0 0 ${h}px`;
    onResize();
  };
  bar.addEventListener('pointerdown', (e) => {
    dragging = true;
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('dragging');
    e.preventDefault();
  });
  bar.addEventListener('pointermove', (e) => { if (dragging) setHeight(e.clientY); });
  const end = (e: PointerEvent): void => {
    dragging = false;
    bar.classList.remove('dragging');
    if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId);
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
  bar.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowUp' ? -20 : e.key === 'ArrowDown' ? 20 : 0;
    if (step) {
      setHeight(area.getBoundingClientRect().bottom - app.getBoundingClientRect().top + step);
      e.preventDefault();
    }
  });
}

function start(): void {
  document.getElementById('boot-note')?.remove();
  const host = el('game');
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: host,
    backgroundColor: '#f6f1e4',
    scale: { mode: Phaser.Scale.RESIZE, width: host.clientWidth || 800, height: host.clientHeight || 400 },
    input: { activePointers: 3, touch: { capture: true } },
    scene: [MainScene],
  });
  const refresh = (): void => {
    game.scale.resize(host.clientWidth, host.clientHeight);
  };
  const panels = setupTabs();
  setupSplitBar(refresh);
  let view: SceneView = { truss: null, run: null, selected: null };
  const show = (patch: Partial<SceneView>): void => {
    view = { ...view, ...patch };
    game.registry.set('view', view);
  };
  setupApp(panels, show);
  window.addEventListener('resize', refresh);
  new ResizeObserver(refresh).observe(host);
}

start();
