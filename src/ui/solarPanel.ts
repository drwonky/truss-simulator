/**
 * The Solar tab: enable, the settings every array shares (racking, gap, setbacks), and a card for each array (panel size, count and layout,
 * orientation, roof plane) with its own fit summary. "Add array" puts another array on a free plane, "Fill both slopes of this side" makes one
 * array on each plane of a side with the most panels that fit, and "Remove" drops an array. Below the cards: the totals, the truss that is
 * analysed, a warning for arrays that overlap on one plane and the code notes. The forms are the generic schema form; they are rebuilt when
 * the roof planes or the list of arrays change.
 */
import type { ParamSchema, TemplateParams } from '@/templates/types';
import type { TrussModel } from '@/model/types';
import { defaultWallInput, type WallInput } from '@/design/walls';
import {
  DEFAULT_SOLAR_ARRAY, DEFAULT_SOLAR_INPUT, MAX_SOLAR_ARRAYS, SOLAR_PANELS, addSolarArray, choosePlane, defaultPlane, fillSide, normalizeSolar, resolveSolar, roofPlanAreaFt2, roofPlanes, solarCodeNotes, solarPreset,
  solarSummaryRows, solarTotalRows, type RoofPlane, type SolarArray, type SolarInput, type SolarPanelId, type SolarSide, type SolarSite,
} from '@/solar';
import { el } from './dom';
import { createResetButton, createSchemaForm, type SchemaForm } from './schemaForm';

export interface SolarPanelOptions {
  input: SolarInput;
  onChange(input: SolarInput): void;
}

export interface SolarPanelHandle {
  getInput(): SolarInput;
  /** Replace the input (does not fire onChange). */
  setInput(input: SolarInput): void;
  /** The truss and walls the arrays are laid out on; null when there is no truss. Redraws the summaries (does not fire onChange). */
  setRoof(truss: TrussModel | null, walls: WallInput | null): void;
  destroy(): void;
}

const planeLabel = (p: RoofPlane): string => (p.side === 'flat' ? p.label : `${p.side === 'left' ? 'Left' : 'Right'} side: ${p.label}`);

function sharedSchema(): ParamSchema {
  const d = DEFAULT_SOLAR_INPUT;
  const on = { param: 'enabled', equals: true } as const;
  return {
    type: 'object',
    properties: {
      enabled: { type: 'boolean', title: 'Put solar panels on the roof', description: 'Off: no panels, no added load. On: the panels and the racking are a dead load on the top chord over each array, and they are drawn in 3D.', default: false },
      rackingPsf: { type: 'number', title: 'Racking weight (rails, clamps, attachments)', description: 'psf of panel area, for all arrays. About 0.5 to 1 psf for rail racking; 1 psf is a typical assumption, not a code value.', unit: 'pressure', default: d.rackingPsf, minimum: 0, maximum: 10, step: 0.1, group: 'All arrays', visibleWhen: on },
      gap: { type: 'number', title: 'Gap between panels (clamp gap)', unit: 'length', default: d.gap, minimum: 0, maximum: 12, step: 0.25, group: 'Gaps and setbacks (all arrays)', visibleWhen: on },
      setbackEave: { type: 'number', title: 'Setback from the eave', unit: 'length', default: d.setbackEave, minimum: 0, maximum: 240, step: 1, group: 'Gaps and setbacks (all arrays)', visibleWhen: on },
      setbackRidge: { type: 'number', title: 'Setback from the ridge', description: 'IFC 1205.2 / IRC R324.6: 18 in on both sides of a ridge for an array covering a third or less of the roof (36 in for more); a check, not a block.', unit: 'length', default: d.setbackRidge, minimum: 0, maximum: 240, step: 1, group: 'Gaps and setbacks (all arrays)', visibleWhen: on },
      setbackRake: { type: 'number', title: 'Setback from the rakes (the gable ends)', unit: 'length', default: d.setbackRake, minimum: 0, maximum: 240, step: 1, group: 'Gaps and setbacks (all arrays)', visibleWhen: on },
      setbackBreak: { type: 'number', title: 'Clearance at a break in the pitch', description: 'A panel cannot bridge the break; this is the distance kept from it on a lower or upper plane (each array keeps it, so two arrays at a break are twice this apart). Raised automatically where the standoff of the panels at the change of slope needs more.', unit: 'length', default: d.setbackBreak, minimum: 0, maximum: 240, step: 1, group: 'Gaps and setbacks (all arrays)', visibleWhen: on },
    },
  };
}

function arraySchema(planes: RoofPlane[], defaultId: string): ParamSchema {
  const d = DEFAULT_SOLAR_ARRAY;
  const ids = planes.length > 0 ? planes.map((p) => p.id) : ['none'];
  return {
    type: 'object',
    properties: {
      panel: { type: 'string', title: 'Panel size', group: 'Panel', enum: SOLAR_PANELS.map((p) => p.id), enumLabels: SOLAR_PANELS.map((p) => p.label), default: d.panel },
      length: { type: 'number', title: 'Panel length (long side)', unit: 'length', default: d.length, minimum: 12, maximum: 200, step: 1, group: 'Panel', enabledWhen: { param: 'panel', equals: 'custom' } },
      width: { type: 'number', title: 'Panel width (short side)', unit: 'length', default: d.width, minimum: 12, maximum: 200, step: 1, group: 'Panel', enabledWhen: { param: 'panel', equals: 'custom' } },
      weight: { type: 'number', title: 'Panel weight', unit: 'force', default: d.weight, minimum: 1, maximum: 500, step: 1, group: 'Panel', enabledWhen: { param: 'panel', equals: 'custom' } },
      count: { type: 'integer', title: 'Number of panels', unit: 'count', default: d.count, minimum: 1, maximum: 1000, step: 1, group: 'Array', enabledWhen: { param: 'layout', equals: 'auto' } },
      layout: { type: 'string', title: 'Rows and columns', group: 'Array', enum: ['auto', 'manual'], enumLabels: ['Automatic (fill the plane as evenly as possible)', 'I choose the rows and columns'], default: d.layout },
      rows: { type: 'integer', title: 'Rows (up the slope)', unit: 'count', default: d.rows, minimum: 1, maximum: 100, step: 1, group: 'Array', visibleWhen: { param: 'layout', equals: 'manual' } },
      columns: { type: 'integer', title: 'Columns (along the building)', unit: 'count', default: d.columns, minimum: 1, maximum: 100, step: 1, group: 'Array', visibleWhen: { param: 'layout', equals: 'manual' } },
      orientation: { type: 'string', title: 'Orientation', group: 'Array', enum: ['portrait', 'landscape'], enumLabels: ['Portrait (long side up the slope)', 'Landscape (short side up the slope)'], default: d.orientation },
      plane: {
        type: 'string',
        title: planes.length > 1 ? `Roof plane (required: the roof has ${planes.length} planes)` : 'Roof plane',
        description: 'Left and right are the sides of the truss as drawn. A truss with a break in the pitch has a lower and an upper plane on each side; an array sits on one of them (a panel cannot span the break).',
        group: 'Roof plane',
        enum: ids,
        enumLabels: planes.length > 0 ? planes.map(planeLabel) : ['No roof plane'],
        default: defaultId,
      },
    },
  };
}

const sharedValues = (i: SolarInput): TemplateParams => ({ enabled: i.enabled, rackingPsf: i.rackingPsf, gap: i.gap, setbackEave: i.setbackEave, setbackRidge: i.setbackRidge, setbackRake: i.setbackRake, setbackBreak: i.setbackBreak });

function arrayValues(a: SolarArray, plane: RoofPlane | null): TemplateParams {
  return { panel: a.panel, length: a.length, width: a.width, weight: a.weight, count: a.count, layout: a.layout, rows: a.rows, columns: a.columns, orientation: a.orientation, plane: plane?.id ?? 'none' };
}

interface Card {
  host: HTMLElement;
  form: SchemaForm;
  summary: HTMLElement;
  lastPanel: SolarPanelId;
}

export function createSolarPanel(container: HTMLElement, opts: SolarPanelOptions): SolarPanelHandle {
  let input = normalizeSolar(opts.input);
  let truss: TrussModel | null = null;
  let walls: WallInput | null = null;
  let planes: RoofPlane[] = [];
  let signature = '';
  let status = '';
  let fillSideChoice: SolarSide = 'left';
  let sharedForm: SchemaForm | null = null;
  let cards: Card[] = [];
  let cardsEnabled = false;
  const root = el('div', { class: 'ui-solar' });
  const head = el('div', { class: 'ui-solar-head' });
  const sharedHost = el('div', { class: 'ui-solar-form' });
  const summary = el('div', { class: 'ui-solar-summary', 'aria-live': 'polite', 'data-testid': 'solar-summary' });
  head.append(createResetButton('Solar panels', () => reset()));
  root.append(head, sharedHost, summary);
  container.append(root);

  const site = (): SolarSite => {
    const w = walls ?? defaultWallInput();
    return { buildingLength: w.wallLength, spacing: truss?.spacing ?? 24, roofPlanFt2: truss ? roofPlanAreaFt2(truss, w.wallLength) : 0 };
  };
  const planeOf = (a: SolarArray): RoofPlane | null => choosePlane(planes, a);
  const emit = (): void => opts.onChange(input);

  // Totals, per-array fit summaries and the warnings: redrawn on every change without rebuilding the forms (so a field keeps its focus).
  const refresh = (): void => {
    const tail = summary.querySelector('.ui-solar-tail');
    if (!tail) return;
    tail.replaceChildren();
    if (!truss) return;
    const r = resolveSolar(truss, input, walls ?? defaultWallInput());
    if (!r) return;
    cards.forEach((c, i) => {
      const l = r.layouts[i];
      c.summary.replaceChildren();
      if (!l) return;
      const dl = el('dl', { class: 'ui-kv' });
      for (const row of solarSummaryRows(l)) dl.append(el('dt', {}, row.label), el('dd', {}, row.value));
      c.summary.append(el('p', { class: 'ui-hint', 'data-testid': 'solar-array-fit' }, `${l.plane.side === 'flat' ? 'Flat roof' : `${l.plane.side === 'left' ? 'Left' : 'Right'} side`}, ${l.plane.label}: ${l.count} panel${l.count === 1 ? '' : 's'}${l.fits ? ` fit (at most ${l.maxFit})` : ` do not fit (at most ${l.maxFit})`}, ${Math.round(l.totalLb)} lb, ${Math.round(l.psfArray * 100) / 100} psf over the array.`), dl);
      for (const w of l.warnings) c.summary.append(el('p', { class: 'ui-warning', role: 'alert', 'data-testid': 'solar-warning' }, w));
    });
    const totals = el('dl', { class: 'ui-kv', 'data-testid': 'solar-totals' });
    for (const row of solarTotalRows(r)) totals.append(el('dt', {}, row.label), el('dd', {}, row.value));
    tail.append(el('div', { class: 'ui-section-title' }, 'Totals'), totals);
    for (const w of r.warnings) tail.append(el('p', { class: 'ui-warning', role: 'alert', 'data-testid': 'solar-overlap-warning' }, w));
    const ul = el('ul', { class: 'ui-notes' });
    for (const n of solarCodeNotes()) ul.append(el('li', {}, n));
    tail.append(ul);
  };

  const destroyCards = (): void => {
    for (const c of cards) c.form.destroy();
    cards = [];
  };

  const setStatus = (text: string): void => {
    status = text;
    const node = summary.querySelector('[data-testid="solar-status"]');
    if (node) node.textContent = text;
  };

  const change = (next: SolarInput, rebuild: boolean): void => {
    input = normalizeSolar(next);
    if (rebuild) drawSummary();
    else refresh();
    emit();
  };

  const makeCard = (a: SolarArray, index: number): Card => {
    const host = el('div', { class: 'ui-solar-array', 'data-testid': 'solar-array' });
    const title = el('strong', { class: 'ui-section-title' }, `Array ${index + 1}`);
    const remove = el('button', { type: 'button', class: 'ui-button', 'aria-label': `Remove array ${index + 1}`, 'data-testid': 'solar-remove' }, 'Remove');
    if (input.arrays.length <= 1) {
      remove.setAttribute('disabled', '');
      remove.setAttribute('title', 'The last array stays: untick "Put solar panels on the roof" to remove all panels');
    }
    remove.addEventListener('click', () => {
      setStatus('');
      status = '';
      change({ ...input, arrays: input.arrays.filter((_, i) => i !== index) }, true);
    });
    const formHost = el('div', { class: 'ui-solar-array-form' });
    const sum = el('div', { class: 'ui-solar-array-summary', 'data-testid': 'solar-array-summary' });
    host.append((() => { const h = el('div', { class: 'ui-solar-array-head' }); h.append(title, remove); return h; })(), formHost, sum);
    const def = defaultPlane(planes.filter((p) => p.side === a.side || p.side === 'flat')) ?? defaultPlane(planes);
    const card: Card = { host, summary: sum, lastPanel: a.panel, form: undefined as unknown as SchemaForm };
    card.form = createSchemaForm(formHost, arraySchema(planes, def?.id ?? 'none'), arrayValues(a, planeOf(a)), (v) => {
      const cur = input.arrays[index] ?? a;
      const pickedPlane = planes.find((p) => p.id === v.plane);
      let next: SolarArray = {
        ...cur,
        panel: v.panel as SolarPanelId,
        length: v.length as number,
        width: v.width as number,
        weight: v.weight as number,
        count: v.count as number,
        layout: v.layout as SolarArray['layout'],
        rows: v.rows as number,
        columns: v.columns as number,
        orientation: v.orientation as SolarArray['orientation'],
        ...(pickedPlane && pickedPlane.side !== 'flat' ? { side: pickedPlane.side, segment: pickedPlane.index } : {}),
      };
      const patch: Partial<TemplateParams> = {};
      // A preset brings its own size and weight; "custom" keeps the numbers that are there.
      if (next.panel !== card.lastPanel) {
        card.lastPanel = next.panel;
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
      if (Object.keys(patch).length > 0) card.form.setValues(patch);
      setStatus('');
      change({ ...input, arrays: input.arrays.map((x, i) => (i === index ? next : x)) }, false);
    });
    return card;
  };

  const sidesWithPlanes = (): SolarSide[] => (['left', 'right'] as const).filter((s) => planes.some((p) => p.side === s));

  const toolbar = (): HTMLElement => {
    const bar = el('div', { class: 'ui-solar-toolbar' });
    const add = el('button', { type: 'button', class: 'ui-button', 'data-testid': 'solar-add' }, 'Add array');
    if (!truss || planes.length === 0 || input.arrays.length >= MAX_SOLAR_ARRAYS) add.setAttribute('disabled', '');
    add.addEventListener('click', () => {
      setStatus('');
      change(addSolarArray(input, planes, site()), true);
    });
    const sides = sidesWithPlanes();
    if (!sides.includes(fillSideChoice) && sides[0]) fillSideChoice = sides[0];
    const select = el('select', { 'aria-label': 'Side to fill', 'data-testid': 'solar-fill-side' });
    select.append(...(sides.length > 0 ? sides : (['left'] as SolarSide[])).map((s) => el('option', { value: s }, s === 'left' ? 'Left side' : 'Right side')));
    select.value = fillSideChoice;
    select.addEventListener('change', () => { fillSideChoice = select.value === 'right' ? 'right' : 'left'; });
    const fill = el('button', { type: 'button', class: 'ui-button', 'data-testid': 'solar-fill' }, 'Fill both slopes of this side');
    if (!truss || sides.length === 0) fill.setAttribute('disabled', '');
    fill.addEventListener('click', () => {
      const r = fillSide(input, planes, fillSideChoice, site());
      status = r.filled.length === 0
        ? `No panel of the chosen size fits on the ${fillSideChoice} side with these setbacks; nothing was changed.`
        : `${r.filled.length} array${r.filled.length === 1 ? '' : 's'} on the ${fillSideChoice} side, each with the most panels that fit (${r.filled.join('; ')}).${r.skipped.length > 0 ? ` No panel fits on: ${r.skipped.join('; ')}.` : ''} Edit the counts as needed.`;
      change(r.input, true);
    });
    const fillBox = el('span', { class: 'ui-solar-fill' });
    fillBox.append(select, fill);
    bar.append(add, fillBox);
    return bar;
  };

  // The part below the shared settings: off hint, or the toolbar, the cards and the tail (totals, warnings, notes).
  const drawSummary = (): void => {
    destroyCards();
    summary.replaceChildren();
    cardsEnabled = input.enabled;
    if (!input.enabled) {
      summary.append(el('p', { class: 'ui-hint' }, 'Solar panels are off. Tick the box above to add panels to the roof: they add dead load on the top chord, to the walls and the foundation, and show in 3D.'));
      return;
    }
    if (!truss) {
      summary.append(el('p', { class: 'ui-empty' }, 'There is no truss to put the panels on.'));
      return;
    }
    if (planes.length === 0) {
      summary.append(el('p', { class: 'ui-empty' }, 'The truss has no top chord plane to put the panels on.'));
      return;
    }
    cards = input.arrays.map((a, i) => makeCard(a, i));
    summary.append(
      el('div', { class: 'ui-section-title' }, input.arrays.length > 1 ? `The arrays (${input.arrays.length})` : 'The array'),
      toolbar(),
      el('p', { class: 'ui-hint', role: 'status', 'data-testid': 'solar-status' }, status),
      ...cards.map((c) => c.host),
      el('div', { class: 'ui-solar-tail' }),
    );
    refresh();
  };

  const buildShared = (): void => {
    sharedForm?.destroy();
    sharedHost.replaceChildren();
    sharedForm = createSchemaForm(sharedHost, sharedSchema(), sharedValues(input), (v) => {
      const wasOn = input.enabled;
      input = normalizeSolar({
        ...input,
        enabled: v.enabled === true,
        rackingPsf: v.rackingPsf as number,
        gap: v.gap as number,
        setbackEave: v.setbackEave as number,
        setbackRidge: v.setbackRidge as number,
        setbackRake: v.setbackRake as number,
        setbackBreak: v.setbackBreak as number,
      });
      if (input.enabled !== wasOn || input.enabled !== cardsEnabled) drawSummary();
      else refresh();
      emit();
    });
  };

  const reset = (): void => {
    input = normalizeSolar(DEFAULT_SOLAR_INPUT);
    status = '';
    buildShared();
    drawSummary();
    emit();
  };

  const sync = (): void => {
    planes = truss ? roofPlanes(truss) : [];
    const sig = planes.map((p) => `${p.id}|${p.label}`).join(';');
    if (sig !== signature || (input.enabled && cards.length === 0)) {
      signature = sig;
      drawSummary();
    } else refresh();
  };

  buildShared();
  drawSummary();

  return {
    getInput: () => structuredClone(input),
    setInput(next) {
      input = normalizeSolar(next);
      status = '';
      buildShared();
      drawSummary();
    },
    setRoof(t, w) {
      truss = t;
      walls = w;
      sync();
    },
    destroy() {
      destroyCards();
      sharedForm?.destroy();
      root.remove();
    },
  };
}
