import Phaser from 'phaser';
import { MainScene } from '@/render/MainScene';
import type { FitInsets, FrameInfo, SceneView } from '@/render/MainScene';
import type { VizSettings } from '@/viz';
import { runPipeline, resolveLateral, designBuilding, windPressureOf, browserStorage, DesignStore, MemoryStorage, type BuildingDesign, type DesignInput } from '@/app';
import { DEFAULT_FOUNDATION_INPUT, normalizeFoundationInput, renderFoundation, type FoundationInput } from '@/building/foundation';
import { renderConnectors } from '@/building/connectors';
import type { LoadInput } from '@/analysis/types';
import type { AutoLumberResult } from '@/app/autoLumber';
import { getSnowRegions } from '@/data';
import { defaultLateralInput, defaultLoadInputs, lateralActive, roofSides, roofWidthFt, topChordSlopesDeg, type LateralInput } from '@/loads';
import { builtInTemplates, defaultParams, getTemplate } from '@/templates';
import type { ParamSchema, TemplateParams } from '@/templates';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';
import type { HeelFixity, TrussModel } from '@/model/types';
import type { AnalysisRun } from '@/analysis/types';
import { DEFAULT_BOLT_SPEC, type BoltSpec, type ConnectionChoice } from '@/design/types';
import { runChecks, walls as wallsDesign, DEFAULT_STEEL_JOINT_SPEC, type DoublerMode, type SteelJointSpec } from '@/design';
import { PLATE_GRADES } from '@/steel';
import { renderAutoLumber, renderLateralDesign, createChecksPanel, createDesignsPanel, createFailureSequence, createJointTable, createSteelJointTable, createLegend, createLoadsPanel, createReportButtons, createResultsTable, createSchemaForm, createSolarPanel, createVizControls, createWallsPanel, DEFAULT_CHECKS_SETTINGS } from '@/ui';
import { DEFAULT_ROOF_COVERING, normalizeRoofCovering, type RoofCoveringInput } from '@/render3d/roofCovering';
import { createView3D, type View3DHandle } from '@/render3d';
import { DEFAULT_SOLAR_INPUT, normalizeSolar, resolveSolar, solarIsDefault, type SolarInput } from '@/solar';
import '@/ui/ui.css';

const TABS = [
  'Template',
  'Geometry',
  'Webs',
  'Supports',
  'Walls & Beams',
  'Lateral',
  'Foundation',
  'Material & Connections',
  'Loads',
  'Solar',
  'Results',
  'Checks',
  'Designs',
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
    content.scrollTop = 0;
    // Panels that draw lazily (the building design tabs) redraw when they come into view.
    panels[TABS[i]!].dispatchEvent(new Event('tabshown'));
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
  for (const name of ['Geometry', 'Webs', 'Supports'] as const) {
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
  connection: ConnectionChoice;
  bolt: BoltSpec;
  steelJoint: SteelJointSpec;
  /** Wind and seismic (Loads tab); both off by default. */
  lateral: LateralInput;
  /** Foundation tab inputs (concrete, soil, frost depth, type). */
  foundation: FoundationInput;
  /** Solar tab: the array (off by default). */
  solar: SolarInput;
  /** Roof covering of the 3D view (rendering only). */
  roofCovering: RoofCoveringInput;
}

/** Pause before the building-level designs (lateral system, connectors, foundation) run after the last change, so a slider drag stays smooth. */
const BUILDING_DEBOUNCE_MS = 150;

/** Partial update of what the canvas shows; `selected` goes into the viz settings. */
type ViewPatch = Partial<Omit<SceneView, 'settings'>> & { selected?: string | null };

const DEFAULT_VIZ_SETTINGS: VizSettings = {
  mode: 'tensionCompression',
  view: 'envelope',
  exaggeration: 'auto',
  showDeflected: false,
  showUndeformedGhost: true,
  showLoads: true,
  showReactions: true,
  showForceLabels: true,
  loadFactor: 1,
  selected: null,
};

declare const __APP_VERSION__: string;

/** The lines the Loads tab shows for the solar arrays: the dead load they add to the top chord. */
function solarLoadLines(r: NonNullable<ReturnType<typeof resolveSolar>>): string[] {
  const f = (v: number): string => String(Math.round(v * 100) / 100);
  const lines: string[] = [];
  const many = r.layouts.length > 1;
  if (many) lines.push(`${r.totals.count} panels in ${r.layouts.length} arrays, ${Math.round(r.totals.totalLb)} lb with racking, ${f(r.totals.psfRoofPlan)} psf averaged over the plan area of the whole roof. ${r.governing.text}`);
  r.layouts.forEach((l, i) => {
    const on = r.governing.arrays.includes(i);
    const tag = many ? `Array ${i + 1}: ` : '';
    lines.push(
      `${tag}Dead load: ${f(l.psfArray)} psf of roof surface over the array (${l.count} panels and racking, ${Math.round(l.totalLb)} lb)${many ? '' : `, ${f(l.psfRoofPlan)} psf averaged over the plan area of the whole roof`}.`,
      `${tag}On the truss: ${f(l.psfLoad)} psf along the slope over ${f((l.loaded.s1 - l.loaded.s0) / 12)} ft of the top chord of the ${l.plane.label} plane, ${Math.round(l.lbPerTruss)} lb per truss; the ${l.trussesLoaded} trusses under the array carry it, the others none${on ? '' : '. It is not over the analysed truss, so it is not in the analysis'}. It is part of the dead load (D) in every combination.`,
      ...l.warnings.map((w) => `${tag}${w}`),
    );
  });
  return [...lines, ...r.warnings];
}

function setupApp(panels: Record<TabName, HTMLElement>, show: (patch: ViewPatch) => void, view3d: View3DHandle): void {
  let scheduleAutosave: () => void = () => undefined;
  const state: AppState = {
    templateId: 'fink',
    params: {},
    loads: defaultLoadInputs(),
    heelFixity: 'pinned',
    heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS,
    connection: 'plate',
    bolt: { ...DEFAULT_BOLT_SPEC },
    steelJoint: structuredClone(DEFAULT_STEEL_JOINT_SPEC),
    lateral: defaultLateralInput(),
    foundation: { ...DEFAULT_FOUNDATION_INPUT },
    solar: { ...DEFAULT_SOLAR_INPUT },
    roofCovering: { ...DEFAULT_ROOF_COVERING },
  };
  view3d.onRoofCoveringChange((c) => {
    state.roofCovering = c;
    designsPanel?.notifyChanged();
    scheduleAutosave();
  });
  const status = document.createElement('p');
  status.className = 'app-status';
  status.setAttribute('role', 'status');

  // Results tab: the report downloads sit at the top, above the results table and its CSV download.
  const reportBox = document.createElement('div');
  reportBox.className = 'report-bar';
  const tableBox = document.createElement('div');
  panels.Results.append(reportBox, tableBox);
  const table = createResultsTable(tableBox);
  const checksPanel = createChecksPanel(panels.Checks, {
    settings: DEFAULT_CHECKS_SETTINGS,
    onSettings: () => recompute(),
  });
  // The wall height and length set the building for wind and seismic: recompute when they are on.
  const wallsPanel = createWallsPanel(panels['Walls & Beams'], { onChange: () => { if (lateralActive(state.lateral) || state.solar.enabled) recompute(); else scheduleBuilding(); } });
  /** Every input of the working design (what a saved design holds). */
  const currentInput = (): DesignInput => ({
    templateId: state.templateId,
    params: state.params,
    loads: state.loads,
    heelFixity: state.heelFixity,
    heelStiffness: state.heelStiffness,
    connection: state.connection,
    bolt: state.bolt,
    steelJoint: state.steelJoint,
    checks: checksPanel.getSettings(),
    walls: wallsPanel.getInput(),
    // Absent in a design that never touched wind or seismic (older designs open with both off).
    ...(JSON.stringify(state.lateral) !== JSON.stringify(defaultLateralInput()) ? { lateral: state.lateral } : {}),
    // Absent in a design that never touched the foundation (older designs open with the defaults).
    ...(JSON.stringify(normalizeFoundationInput(state.foundation)) !== JSON.stringify(normalizeFoundationInput(DEFAULT_FOUNDATION_INPUT)) ? { foundation: state.foundation } : {}),
    // Absent in a design that never touched the Solar tab.
    ...(!solarIsDefault(state.solar) ? { solar: state.solar } : {}),
  // Absent in a design that never changed the roof covering (older designs open with the default).
  ...(JSON.stringify(state.roofCovering) !== JSON.stringify(DEFAULT_ROOF_COVERING) ? { roofCovering: state.roofCovering } : {}),
  });
  // Report downloads (PDF and JSON): built from the same inputs the panels hold.
  createReportButtons(reportBox, {
    getInput: () => currentInput(),
  });
  // Bolted joint results (placed in the Material & Connections tab below the bolt options).
  const jointPanel = document.createElement('div');
  const jointTable = createJointTable(jointPanel);
  const steelJointPanel = document.createElement('div');
  const steelJointTable = createSteelJointTable(steelJointPanel);
  const failures = createFailureSequence(jointPanel);
  // Selecting a member in either table highlights it on the canvas and in the other table.
  table.onSelect((id) => {
    show({ selected: id });
    view3d.select(id);
    checksPanel.select(id);
  });
  checksPanel.onSelect((id) => {
    show({ selected: id });
    view3d.select(id);
    table.select(id);
  });

  type BuildingInputOf = Parameters<typeof designBuilding>[3];
  let lastOut: { truss: TrussModel; run: AnalysisRun } | null = null;
  let building: BuildingDesign | null = null;
  let buildingError: string | null = null;
  let buildingTimer: ReturnType<typeof setTimeout> | undefined;
  const lateralBox = document.createElement('div');
  const lateralHint = document.createElement('p');
  lateralHint.className = 'ui-hint ui-lateral-hint';
  lateralHint.textContent = 'Wind and seismic are off. Switch them on in the Loads tab to design the lateral system (shear walls or knee-braced frames), the hold-downs and the base shear path. The Foundation tab already designs the footings and connectors for the gravity loads.';
  const lateralView = document.createElement('div');
  lateralBox.append(lateralHint, lateralView);
  panels.Lateral.append(lateralBox);
  const foundationView = document.createElement('div');
  const connectorsView = document.createElement('div');
  connectorsView.className = 'ui-connectors';
  panels.Foundation.append(foundationView, connectorsView);
  const shown = (name: TabName): boolean => !panels[name].hidden;

  /** Draw the lateral and foundation tabs from the current building design (only the ones in view; the others redraw when shown). */
  const drawBuilding = (): void => {
    if (shown('Lateral')) {
      const on = building?.lateralOn === true;
      lateralHint.hidden = on;
      lateralView.hidden = !on && buildingError === null;
      if (buildingError) lateralView.replaceChildren(Object.assign(document.createElement('p'), { className: 'ui-empty', textContent: `Cannot design the lateral system: ${buildingError}` }));
      else if (on) renderLateralDesign(lateralView, building!.lateral);
      else lateralView.replaceChildren();
    }
    if (shown('Foundation')) {
      renderFoundation(foundationView, building?.foundation ?? null, state.foundation, (next) => {
        state.foundation = normalizeFoundationInput(next);
        designNow();
        designsPanel?.notifyChanged();
        scheduleAutosave();
      }, building ? { connectors: building.extras.connectors ?? [], reactions: building.extras.reactions ?? { points: [], lines: [] } } : undefined);
      if (building) renderConnectors(connectorsView, building.connectors);
      else connectorsView.replaceChildren();
      if (buildingError) foundationView.append(Object.assign(document.createElement('p'), { className: 'ui-empty', textContent: `Cannot design the foundation: ${buildingError}` }));
    }
  };
  panels.Lateral.addEventListener('tabshown', drawBuilding);
  panels.Foundation.addEventListener('tabshown', drawBuilding);

  /** The building designs from the last analysis: lateral system, connectors, foundation; then the tabs and the 3D view. */
  const designNow = (): void => {
    clearTimeout(buildingTimer);
    buildingTimer = undefined;
    building = null;
    buildingError = null;
    if (lastOut) {
      try {
        building = designBuilding(lastOut.truss, lastOut.run, wallsPanel.getDesign(), { templateId: state.templateId, params: state.params, loads: state.loads, walls: wallsPanel.getInput(), lateral: state.lateral, foundation: state.foundation, solar: state.solar });
      } catch (e) {
        buildingError = (e as Error).message;
      }
    }
    wallsPanel.setBuiltPost(building?.assembly?.upsized ? building.assembly.spec : null);
    view3d.setBuildingExtras(building?.extras ?? null);
    view3d.setSeismicResponse(building?.response ?? null);
    drawBuilding();
  };
  const scheduleBuilding = (): void => {
    clearTimeout(buildingTimer);
    buildingTimer = setTimeout(designNow, BUILDING_DEBOUNCE_MS);
  };

  const recompute = (): void => {
    const lateralOn = lateralActive(state.lateral);
    const out = runPipeline({ ...state, checks: checksPanel.getSettings(), ...(lateralOn || state.solar.enabled ? { walls: wallsPanel.getInput() } : {}), lateral: state.lateral });
    show({ truss: out.truss ?? null, run: out.ok ? out.run : null, joints: out.ok ? (out.joints ?? null) : null, steelJoints: out.ok ? (out.steelJoints ?? null) : null, progressive: out.ok ? out.progressive : null });
    jointTable.update(out.ok ? (out.joints ?? null) : null, out.truss ?? null);
    steelJointTable.update(out.ok ? (out.steelJoints ?? null) : null);
    syncMaterial();
    failures.update(out.ok ? out.progressive : null, out.truss ?? null);
    table.update(out.ok ? out.run : null);
    checksPanel.update(
      out.ok ? runChecks(out.run, out.truss, { ...checksPanel.getSettings(), support: wallsDesign.bearingSupportOf(out.run, out.truss, wallsPanel.getInput()), ...(out.joints ? { bolted: out.joints } : {}), ...(out.steelJoints ? { steelJoints: out.steelJoints } : {}) }) : null,
      out.auto,
    );
    showAuto(out.auto);
    // The wind pressure on the walls bends the studs and posts: set before the walls panel redraws, so it redraws once.
    const buildingInput = (): BuildingInputOf => ({ templateId: state.templateId, params: state.params, loads: state.loads, walls: wallsPanel.getInput(), lateral: state.lateral, foundation: state.foundation, solar: state.solar });
    wallsPanel.setWindPressure(out.ok && lateralOn ? windPressureOf(out.truss, buildingInput()) : null, false);
    wallsPanel.update(out.ok ? out.run : null, out.ok ? out.truss : null);
    lastOut = out.ok ? { truss: out.truss, run: out.run } : null;
    scheduleBuilding();
    // Solar tab: the roof planes of the truss, the array and the dead load it adds (shown in the Loads tab), and the panels in 3D.
    solarPanel.setRoof(out.truss ?? null, wallsPanel.getInput());
    const solarResult = out.truss ? resolveSolar(out.truss, state.solar, wallsPanel.getInput()) : null;
    loadsPanel.setSolar(solarResult ? solarLoadLines(solarResult) : null);
    if (out.truss) view3d.update({ truss: out.truss, params: state.params, walls: wallsPanel.getInput(), wallDesign: wallsPanel.getDesign(), solar: solarResult?.layouts ?? null });
    if (out.ok) loadsPanel.setRoof(topChordSlopesDeg(out.run.ctx), roofWidthFt(out.run.ctx), roofSides(out.run.ctx));
    loadsPanel.setLateralDemand(out.ok && lateralOn ? (resolveLateral(out.truss, { templateId: state.templateId, params: state.params, loads: state.loads, walls: wallsPanel.getInput(), lateral: state.lateral, solar: state.solar })?.demand ?? null) : null);
    status.textContent = out.ok ? '' : `Cannot analyse: ${out.error}`;
    designsPanel?.notifyChanged();
    scheduleAutosave();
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
  let form: { destroy(): void; setValues(v: Partial<TemplateParams>): void } | null = null;
  const autoBox = document.createElement('div');
  tplPanel.append(autoBox);
  /** Show what the automatic selection chose, and put the choice in the size and grade fields (they are read-only while it is on). */
  const showAuto = (auto: AutoLumberResult | undefined): void => {
    const view = renderAutoLumber(auto);
    autoBox.replaceChildren(...(view ? [view] : []));
    if (!auto || auto.error) return;
    const set: Partial<TemplateParams> = {
      topChordSection: auto.chosen.topChord.section,
      topChordLumber: auto.chosen.topChord.lumber,
      bottomChordSection: auto.chosen.bottomChord.section,
      bottomChordLumber: auto.chosen.bottomChord.lumber,
      webSection: auto.chosen.web.section,
      webLumber: auto.chosen.web.lumber,
    };
    state.params = { ...state.params, ...set };
    form?.setValues(set);
  };
  /** The form sections that pick materials, sizes, stock lengths and kerf: each has its own "Reset to defaults". */
  const MATERIAL_GROUPS = ['Lumber selection', 'Top chord', 'Bottom chord', 'Webs', 'Steel bracing', 'Steel cut list', 'Wood cut list'];
  const showTemplate = (): void => {
    const t = getTemplate(state.templateId);
    if (!t) return;
    desc.textContent = t.description;
    form?.destroy();
    formHost.innerHTML = '';
    // Show explicit values (e.g. the actual web panel point positions, never "0 = automatic").
    const set = Object.fromEntries(Object.entries(state.params).filter(([, v]) => v !== undefined)) as TemplateParams;
    state.params = t.normalize({ ...defaultParams(t.paramSchema), ...set });
    const f = createSchemaForm(formHost, t.paramSchema, state.params, (values) => {
      const next = t.normalize(values, state.params);
      state.params = next;
      const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => values[k] !== v));
      if (Object.keys(changed).length) f.setValues(changed);
      recompute();
    }, { resetGroups: MATERIAL_GROUPS });
    form = f;
  };
  picker.addEventListener('change', () => {
    state.templateId = picker.value;
    state.params = {};
    // The planes of another truss are not the planes of this one: back to the larger plane.
    state.solar = { ...state.solar, arrays: state.solar.arrays.map((a) => ({ ...a, segment: null })) };
    solarPanel.setInput(state.solar);
    showTemplate();
    recompute();
  });
  showTemplate();

  // Loads tab.
  const regions = getSnowRegions()
    .filter((r) => r.psf !== null)
    .map((r) => ({ id: r.id, label: r.label, psf: r.psf as number }));
  const loadsPanel = createLoadsPanel(panels.Loads, {
    inputs: state.loads,
    snowRegions: regions,
    onChange: (inputs) => {
      state.loads = inputs;
      recompute();
    },
    lateral: state.lateral,
    onLateralChange: (lateral) => {
      state.lateral = lateral;
      recompute();
    },
  });

  // Solar tab.
  const solarPanel = createSolarPanel(panels.Solar, {
    input: state.solar,
    onChange: (solar) => {
      state.solar = solar;
      recompute();
    },
  });

  // Material & Connections tab: joint type (truss plates or bolted steel plates), bolts, heel fixity.
  const connSchema: ParamSchema = {
    type: 'object',
    properties: {
      connection: {
        type: 'string',
        title: 'Joints',
        description:
          'Truss connector plates (toothed steel plates pressed in at a truss plant), or dark steel side plates on both faces with through-bolts.',
        enum: ['plate', 'bolted'],
        enumLabels: ['Truss connector plates (MT20)', 'Bolted steel side plates'],
        default: 'plate',
      },
      boltDiameter: {
        type: 'string',
        title: 'Bolt diameter',
        description: 'ASTM A307 through-bolts in double shear (one steel plate on each face).',
        enum: ['0.5', '0.625', '0.75', '0.875', '1'],
        enumLabels: ['1/2 in', '5/8 in', '3/4 in', '7/8 in', '1 in'],
        default: String(DEFAULT_BOLT_SPEC.diameter),
      },
      boltsPerPiece: {
        type: 'integer',
        title: 'Bolts per member',
        description: 'Bolts in a row along each member where it meets a joint.',
        unit: 'count',
        default: DEFAULT_BOLT_SPEC.perPiece,
        minimum: 1,
        maximum: 6,
        step: 1,
      },
      plateThickness: {
        type: 'string',
        title: 'Steel plate thickness',
        description: 'Each side plate (A36 steel).',
        enum: ['0.1875', '0.25', '0.3125', '0.375'],
        enumLabels: ['3/16 in', '1/4 in', '5/16 in', '3/8 in'],
        default: String(DEFAULT_BOLT_SPEC.plateThickness),
      },
    },
  };
  const woodConn = document.createElement('div');
  const steelConn = document.createElement('div');
  steelConn.hidden = true;
  panels['Material & Connections'].append(woodConn, steelConn);
  const connPanel = document.createElement('div');
  woodConn.append(connPanel);
  const connForm = createSchemaForm(connPanel, connSchema, {}, (values) => {
    state.connection = values.connection as ConnectionChoice;
    state.bolt = {
      diameter: Number(values.boltDiameter),
      perPiece: values.boltsPerPiece as number,
      plateThickness: Number(values.plateThickness),
    };
    recompute();
  }, { reset: { title: 'Bolt and plate settings' } });
  woodConn.append(jointPanel);

  // Steel truss: welded joints and the chord face reinforcing plate (doubler).
  const steelSchema: ParamSchema = {
    type: 'object',
    properties: {
      doublerMode: {
        type: 'string',
        title: 'Reinforcing plate (doubler) on the chord face',
        description:
          'A flat plate welded all round to the chord face under the web welds. It stiffens the chord wall, so the chord wall plastification, punching shear and branch local yielding limit states are computed with the plate (the plate alone is credited, never less than the bare chord, per CIDECT Design Guide 3 section 9.1.1). The chord side wall and shear checks keep the chord wall.',
        enum: ['off', 'all', 'auto'],
        enumLabels: ['None', 'On every joint with webs', 'Automatic: only where the bare chord face fails'],
        default: 'off',
      },
      doublerThickness: {
        type: 'string',
        title: 'Plate thickness',
        description: 'Recommended at least twice the web wall thickness (CIDECT Dutta and Wurker). Width = chord width; length by the CIDECT rule: 1.5 x (web footprints + gap) for K joints, at least 2 x chord width for single webs; the plate weld throat is at least the web wall.',
        enum: ['0.125', '0.1875', '0.25', '0.3125', '0.375', '0.5'],
        enumLabels: ['1/8 in', '3/16 in', '1/4 in', '5/16 in', '3/8 in', '1/2 in'],
        default: String(DEFAULT_STEEL_JOINT_SPEC.doubler.thickness),
        visibleWhen: { param: 'doublerMode', notEquals: 'off' },
      },
      doublerGrade: {
        type: 'string',
        title: 'Plate grade',
        enum: PLATE_GRADES.map((g) => g.id),
        enumLabels: PLATE_GRADES.map((g) => `${g.label} (Fy ${g.Fy} ksi)`),
        default: DEFAULT_STEEL_JOINT_SPEC.doubler.grade,
        visibleWhen: { param: 'doublerMode', notEquals: 'off' },
      },
    },
  };
  steelConn.append(
    Object.assign(document.createElement('p'), {
      className: 'ui-hint',
      textContent:
        'Steel trusses are welded: the webs are welded all round to the chord (AISC 360-22 Chapter K), the chords are mitred and welded at the heels and the peak.',
    }),
  );
  const steelForm = createSchemaForm(steelConn, steelSchema, {}, (values) => {
    state.steelJoint = {
      doubler: { mode: values.doublerMode as DoublerMode, thickness: Number(values.doublerThickness), grade: values.doublerGrade as string },
    };
    recompute();
  }, { reset: { title: 'Steel doubler plate' } });
  steelConn.append(steelJointPanel);
  /** Wood: truss plates / bolts. Steel: welded joints and the doubler. */
  function syncMaterial(): void {
    const steel = state.params.material === 'steel';
    woodConn.hidden = steel;
    steelConn.hidden = !steel;
  }

  // Heel joint fixity.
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
  const heelForm = createSchemaForm(panels['Material & Connections'], heelSchema, {}, (values) => {
    state.heelFixity = values.heelFixity as HeelFixity;
    state.heelStiffness = values.heelStiffness as number;
    recompute();
  }, { reset: { title: 'Heel fixity' } });

  // Designs tab: saved designs in localStorage, and the autosaved last session.
  const real = browserStorage();
  const store = new DesignStore(real ?? new MemoryStorage(), { appVersion: __APP_VERSION__ });
  let designsPanel: ReturnType<typeof createDesignsPanel> | null = null;

  /** Put a design into every panel; the caller recomputes. */
  const applyInput = (input: DesignInput): void => {
    state.templateId = input.templateId;
    state.params = { ...input.params };
    picker.value = input.templateId;
    showTemplate();
    state.loads = structuredClone(input.loads);
    loadsPanel.setInputs(state.loads);
    state.lateral = structuredClone(input.lateral ?? defaultLateralInput());
    loadsPanel.setLateral(state.lateral);
    state.foundation = normalizeFoundationInput(input.foundation);
    state.solar = normalizeSolar(input.solar);
    solarPanel.setInput(state.solar);
    state.roofCovering = normalizeRoofCovering(input.roofCovering);
    view3d.setRoofCovering(state.roofCovering);
    state.heelFixity = input.heelFixity;
    state.heelStiffness = input.heelStiffness;
    state.connection = input.connection;
    state.bolt = { ...input.bolt };
    state.steelJoint = structuredClone(input.steelJoint ?? DEFAULT_STEEL_JOINT_SPEC);
    steelForm.setValues({
      doublerMode: state.steelJoint.doubler.mode,
      doublerThickness: String(state.steelJoint.doubler.thickness),
      doublerGrade: state.steelJoint.doubler.grade,
    });
    connForm.setValues({
      connection: input.connection,
      boltDiameter: String(input.bolt.diameter),
      boltsPerPiece: input.bolt.perPiece,
      plateThickness: String(input.bolt.plateThickness),
    });
    heelForm.setValues({ heelFixity: input.heelFixity, heelStiffness: input.heelStiffness });
    checksPanel.setSettings(input.checks);
    wallsPanel.setInput(input.walls);
    recompute();
  };

  const session = store.loadSession();
  let autosave: ReturnType<typeof setTimeout> | undefined;
  const writeSession = (): void => {
    const cur = designsPanel?.getCurrent() ?? null;
    try {
      store.saveSession({ input: currentInput(), currentId: cur?.id ?? null, baseline: cur?.baseline ?? null });
    } catch {
      /* the autosave is best effort; the Designs tab reports real save failures */
    }
  };
  scheduleAutosave = (): void => {
    clearTimeout(autosave);
    autosave = setTimeout(writeSession, 400);
  };
  window.addEventListener('pagehide', () => {
    clearTimeout(autosave);
    if (designsPanel) writeSession();
  });

  designsPanel = createDesignsPanel(panels.Designs, {
    store,
    getInput: currentInput,
    applyInput,
    memoryOnly: real === null,
    current: session?.currentId ? { id: session.currentId, baseline: session.baseline } : null,
    onCurrentChange: () => scheduleAutosave(),
  });
  if (session) applyInput(session.input);
  else recompute();
  designsPanel.notifyChanged();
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
  let view: SceneView = { truss: null, run: null, settings: { ...DEFAULT_VIZ_SETTINGS } };
  const area = el('canvas-area');
  const controls = createVizControls(area, {
    collapsed: true,
    settings: view.settings,
    onChange: (settings) => {
      view = { ...view, settings };
      game.registry.set('view', view);
    },
  });
  const legend = createLegend(area);
  // Tell the scene which parts of the canvas the HTML overlays cover, so fitting avoids them.
  const overlayInsets = (): void => {
    const box = area.getBoundingClientRect();
    const inset = (e: Element | null): DOMRect | null => {
      if (!(e instanceof HTMLElement) || e.hidden || !e.offsetWidth) return null;
      return e.getBoundingClientRect();
    };
    const bar = inset(area.querySelector('.ui-viz'));
    let leg = inset(area.querySelector('.ui-legend'));
    // A short canvas (phone with the split bar dragged up): the legend would sit on top of the toolbar.
    // Hide it (visibility keeps its size, so this does not flicker) until there is room for both.
    const legendNode = area.querySelector('.ui-legend');
    if (legendNode instanceof HTMLElement && leg) {
      const squeezed = bar !== null && leg.top < bar.bottom + 4;
      legendNode.classList.toggle('ui-legend-squeezed', squeezed);
      if (squeezed) leg = null;
    }
    const next: FitInsets = { top: bar ? bar.bottom - box.top + 4 : 0, right: 0, bottom: 0, left: 0 };
    // Wide canvas: keep the legend's column clear. Narrow: keep its rows clear instead.
    if (leg && box.width >= 2.5 * leg.width) next.left = leg.right - box.left + 4;
    else if (leg) next.bottom = box.bottom - leg.top + 4;
    const prev = game.registry.get('fitInsets') as FitInsets | undefined;
    if (!prev || (Object.keys(next) as (keyof FitInsets)[]).some((k) => Math.abs(prev[k] - next[k]) > 2)) {
      game.registry.set('fitInsets', next);
    }
  };
  new ResizeObserver(overlayInsets).observe(area);
  for (const sel of ['.ui-viz', '.ui-legend']) {
    const node = area.querySelector(sel);
    if (node) new ResizeObserver(overlayInsets).observe(node);
  }
  game.registry.events.on('changedata-frameInfo', (_p: unknown, info: FrameInfo) => {
    const { frame } = info;
    const d = { exaggeration: frame.exaggeration, maxDeflection: frame.maxDeflection };
    const shownD = view.settings.showDeflected ? d : { ...d, exaggeration: 0 };
    controls.update(view.run, d);
    legend.update(frame.legend, { ...shownD, ...(frame.message ? { message: frame.message } : {}) });
  });
  const show = (patch: ViewPatch): void => {
    const { selected, ...rest } = patch;
    const settings = selected === undefined ? view.settings : { ...view.settings, selected };
    view = { ...view, ...rest, settings };
    controls.setSettings(settings);
    game.registry.set('view', view);
  };
  // 2D / 3D switch: the 3D view stops the Phaser loop while it is shown and restarts it, with the
  // camera and zoom untouched, when 2D comes back.
  const view3d = createView3D(area, {
    pause2D: () => game.loop.sleep(),
    resume2D: () => {
      refresh();
      game.loop.wake();
    },
  });
  (window as unknown as { __view3d?: View3DHandle }).__view3d = view3d;
  setupApp(panels, show, view3d);
  window.addEventListener('resize', refresh);
  new ResizeObserver(refresh).observe(host);
}

start();
