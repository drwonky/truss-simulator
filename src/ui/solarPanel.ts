/**
 * The Solar tab: enable, panel size (presets and custom), racking, count and layout, orientation, gaps and setbacks, and the roof plane
 * (side and pitch segment, listed from the actual top chord of the truss). Below the form: where the array sits, its footprint, weight,
 * the dead load it adds, the fit warnings and the code notes. The form is the generic schema form; it is rebuilt when the roof planes change.
 */
import type { ParamSchema, TemplateParams } from '@/templates/types';
import type { TrussModel } from '@/model/types';
import { defaultWallInput, type WallInput } from '@/design/walls';
import { DEFAULT_SOLAR_INPUT, SOLAR_PANELS, choosePlane, defaultPlane, normalizeSolar, resolveSolar, roofPlanes, solarCodeNotes, solarPreset, solarSummaryRows, type RoofPlane, type SolarInput, type SolarPanelId } from '@/solar';
import { el } from './dom';
import { createSchemaForm, type SchemaForm } from './schemaForm';

export interface SolarPanelOptions {
  input: SolarInput;
  onChange(input: SolarInput): void;
}

export interface SolarPanelHandle {
  getInput(): SolarInput;
  /** Replace the input (does not fire onChange). */
  setInput(input: SolarInput): void;
  /** The truss and walls the array is laid out on; null when there is no truss. Redraws the summary (does not fire onChange). */
  setRoof(truss: TrussModel | null, walls: WallInput | null): void;
  destroy(): void;
}

const planeLabel = (p: RoofPlane): string => (p.side === 'flat' ? p.label : `${p.side === 'left' ? 'Left' : 'Right'} side: ${p.label}`);

function schemaFor(planes: RoofPlane[], defaultId: string): ParamSchema {
  const d = DEFAULT_SOLAR_INPUT;
  const ids = planes.length > 0 ? planes.map((p) => p.id) : ['none'];
  return {
    type: 'object',
    properties: {
      enabled: { type: 'boolean', title: 'Put solar panels on the roof', description: 'Off: no panels, no added load. On: the panels and the racking are a dead load on the top chord over the array, and they are drawn in 3D.', default: false },
      panel: { type: 'string', title: 'Panel size', group: 'Panel', enum: SOLAR_PANELS.map((p) => p.id), enumLabels: SOLAR_PANELS.map((p) => p.label), default: d.panel, visibleWhen: { param: 'enabled', equals: true } },
      length: { type: 'number', title: 'Panel length (long side)', unit: 'length', default: d.length, minimum: 12, maximum: 200, step: 1, group: 'Panel', visibleWhen: { param: 'enabled', equals: true }, enabledWhen: { param: 'panel', equals: 'custom' } },
      width: { type: 'number', title: 'Panel width (short side)', unit: 'length', default: d.width, minimum: 12, maximum: 200, step: 1, group: 'Panel', visibleWhen: { param: 'enabled', equals: true }, enabledWhen: { param: 'panel', equals: 'custom' } },
      weight: { type: 'number', title: 'Panel weight', unit: 'force', default: d.weight, minimum: 1, maximum: 500, step: 1, group: 'Panel', visibleWhen: { param: 'enabled', equals: true }, enabledWhen: { param: 'panel', equals: 'custom' } },
      rackingPsf: { type: 'number', title: 'Racking weight (rails, clamps, attachments)', description: 'psf of panel area. About 0.5 to 1 psf for rail racking; 1 psf is a typical assumption, not a code value.', unit: 'pressure', default: d.rackingPsf, minimum: 0, maximum: 10, step: 0.1, group: 'Panel', visibleWhen: { param: 'enabled', equals: true } },
      count: { type: 'integer', title: 'Number of panels', unit: 'count', default: d.count, minimum: 1, maximum: 1000, step: 1, group: 'Array', visibleWhen: { param: 'enabled', equals: true }, enabledWhen: { param: 'layout', equals: 'auto' } },
      layout: { type: 'string', title: 'Rows and columns', group: 'Array', enum: ['auto', 'manual'], enumLabels: ['Automatic (fill the plane as evenly as possible)', 'I choose the rows and columns'], default: d.layout, visibleWhen: { param: 'enabled', equals: true } },
      rows: { type: 'integer', title: 'Rows (up the slope)', unit: 'count', default: d.rows, minimum: 1, maximum: 100, step: 1, group: 'Array', visibleWhen: { param: 'layout', equals: 'manual' } },
      columns: { type: 'integer', title: 'Columns (along the building)', unit: 'count', default: d.columns, minimum: 1, maximum: 100, step: 1, group: 'Array', visibleWhen: { param: 'layout', equals: 'manual' } },
      orientation: { type: 'string', title: 'Orientation', group: 'Array', enum: ['portrait', 'landscape'], enumLabels: ['Portrait (long side up the slope)', 'Landscape (short side up the slope)'], default: d.orientation, visibleWhen: { param: 'enabled', equals: true } },
      plane: {
        type: 'string',
        title: planes.length > 1 ? `Roof plane (required: the roof has ${planes.length} planes)` : 'Roof plane',
        description: 'Left and right are the sides of the truss as drawn. A truss with a break in the pitch has a lower and an upper plane on each side; the array sits on one of them.',
        group: 'Roof plane',
        enum: ids,
        enumLabels: planes.length > 0 ? planes.map(planeLabel) : ['No roof plane'],
        default: defaultId,
        visibleWhen: { param: 'enabled', equals: true },
      },
      gap: { type: 'number', title: 'Gap between panels (clamp gap)', unit: 'length', default: d.gap, minimum: 0, maximum: 12, step: 0.25, group: 'Gaps and setbacks', visibleWhen: { param: 'enabled', equals: true } },
      setbackEave: { type: 'number', title: 'Setback from the eave', unit: 'length', default: d.setbackEave, minimum: 0, maximum: 240, step: 1, group: 'Gaps and setbacks', visibleWhen: { param: 'enabled', equals: true } },
      setbackRidge: { type: 'number', title: 'Setback from the ridge', description: 'IFC 1205.2 / IRC R324.6: 18 in on both sides of a ridge for an array covering a third or less of the roof (36 in for more); a check, not a block.', unit: 'length', default: d.setbackRidge, minimum: 0, maximum: 240, step: 1, group: 'Gaps and setbacks', visibleWhen: { param: 'enabled', equals: true } },
      setbackRake: { type: 'number', title: 'Setback from the rakes (the gable ends)', unit: 'length', default: d.setbackRake, minimum: 0, maximum: 240, step: 1, group: 'Gaps and setbacks', visibleWhen: { param: 'enabled', equals: true } },
      setbackBreak: { type: 'number', title: 'Clearance at a break in the pitch', description: 'A panel cannot bridge the break; this is the distance kept from it on a lower or upper plane.', unit: 'length', default: d.setbackBreak, minimum: 0, maximum: 240, step: 1, group: 'Gaps and setbacks', visibleWhen: { param: 'enabled', equals: true } },
    },
  };
}

/** The panel's input as the form's values, and back. */
function toValues(i: SolarInput, plane: RoofPlane | null): TemplateParams {
  return {
    enabled: i.enabled, panel: i.panel, length: i.length, width: i.width, weight: i.weight, rackingPsf: i.rackingPsf, count: i.count, layout: i.layout, rows: i.rows, columns: i.columns,
    orientation: i.orientation, plane: plane?.id ?? 'none', gap: i.gap, setbackEave: i.setbackEave, setbackRidge: i.setbackRidge, setbackRake: i.setbackRake, setbackBreak: i.setbackBreak,
  };
}

export function createSolarPanel(container: HTMLElement, opts: SolarPanelOptions): SolarPanelHandle {
  let input = normalizeSolar(opts.input);
  let truss: TrussModel | null = null;
  let walls: WallInput | null = null;
  let planes: RoofPlane[] = [];
  let signature = '';
  let form: SchemaForm | null = null;
  let lastPanel: SolarPanelId = input.panel;
  const root = el('div', { class: 'ui-solar' });
  const formHost = el('div', { class: 'ui-solar-form' });
  const summary = el('div', { class: 'ui-solar-summary', 'aria-live': 'polite', 'data-testid': 'solar-summary' });
  root.append(formHost, summary);
  container.append(root);

  const currentPlane = (): RoofPlane | null => choosePlane(planes, input);

  const drawSummary = (): void => {
    summary.replaceChildren();
    if (!input.enabled) {
      summary.append(el('p', { class: 'ui-hint' }, 'Solar panels are off. Tick the box above to add panels to the roof: they add dead load on the top chord, to the walls and the foundation, and show in 3D.'));
      return;
    }
    if (!truss) {
      summary.append(el('p', { class: 'ui-empty' }, 'There is no truss to put the panels on.'));
      return;
    }
    const r = resolveSolar(truss, input, walls ?? defaultWallInput());
    if (!r) {
      summary.append(el('p', { class: 'ui-empty' }, 'The truss has no top chord plane to put the panels on.'));
      return;
    }
    const l = r.layout;
    const dl = el('dl', { class: 'ui-kv' });
    for (const row of solarSummaryRows(l)) dl.append(el('dt', {}, row.label), el('dd', {}, row.value));
    summary.append(el('div', { class: 'ui-section-title' }, 'The array'), dl);
    for (const w of l.warnings) summary.append(el('p', { class: 'ui-warning', role: 'alert', 'data-testid': 'solar-warning' }, w));
    if (l.fits && l.warnings.length === 0) summary.append(el('p', { class: 'ui-hint' }, `The array fits the plane with the gaps and setbacks (at most ${l.maxFit} panels fit).`));
    const ul = el('ul', { class: 'ui-notes' });
    for (const n of solarCodeNotes()) ul.append(el('li', {}, n));
    summary.append(ul);
  };

  const build = (): void => {
    form?.destroy();
    formHost.replaceChildren();
    const def = defaultPlane(planes.filter((p) => p.side === input.side || p.side === 'flat')) ?? defaultPlane(planes);
    const plane = currentPlane();
    form = createSchemaForm(formHost, schemaFor(planes, def?.id ?? 'none'), toValues(input, plane), (v) => {
      let next: SolarInput = { ...input };
      const pickedPlane = planes.find((p) => p.id === v.plane);
      next = {
        ...next,
        enabled: v.enabled === true,
        panel: v.panel as SolarPanelId,
        length: v.length as number,
        width: v.width as number,
        weight: v.weight as number,
        rackingPsf: v.rackingPsf as number,
        count: v.count as number,
        layout: v.layout as SolarInput['layout'],
        rows: v.rows as number,
        columns: v.columns as number,
        orientation: v.orientation as SolarInput['orientation'],
        gap: v.gap as number,
        setbackEave: v.setbackEave as number,
        setbackRidge: v.setbackRidge as number,
        setbackRake: v.setbackRake as number,
        setbackBreak: v.setbackBreak as number,
        ...(pickedPlane && pickedPlane.side !== 'flat' ? { side: pickedPlane.side, segment: pickedPlane.index } : {}),
      };
      const patch: Partial<TemplateParams> = {};
      // A preset brings its own size and weight; "custom" keeps the numbers that are there.
      if (next.panel !== lastPanel) {
        lastPanel = next.panel;
        if (next.panel !== 'custom') {
          const pr = solarPreset(next.panel);
          next = { ...next, length: pr.length, width: pr.width, weight: pr.weight };
          Object.assign(patch, { length: pr.length, width: pr.width, weight: pr.weight });
        }
      }
      // A manual layout is the panels: rows times columns.
      if (next.layout === 'manual' && next.count !== next.rows * next.columns) {
        next = { ...next, count: next.rows * next.columns };
        patch.count = next.count;
      }
      if (Object.keys(patch).length > 0) form?.setValues(patch);
      input = normalizeSolar(next);
      drawSummary();
      opts.onChange(input);
    }, { reset: { title: 'Solar panels' } });
  };

  const sync = (): void => {
    planes = truss ? roofPlanes(truss) : [];
    const sig = planes.map((p) => `${p.id}|${p.label}`).join(';');
    if (sig !== signature || !form) {
      signature = sig;
      build();
    }
    drawSummary();
  };

  build();
  drawSummary();

  return {
    getInput: () => ({ ...input }),
    setInput(next) {
      input = normalizeSolar(next);
      lastPanel = input.panel;
      form?.setValues(toValues(input, currentPlane()));
      drawSummary();
    },
    setRoof(t, w) {
      truss = t;
      walls = w;
      sync();
    },
    destroy() {
      form?.destroy();
      root.remove();
    },
  };
}
