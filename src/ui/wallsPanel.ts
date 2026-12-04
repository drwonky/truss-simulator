/**
 * The Walls & Beams tab: what the trusses put on the wall under them and what holds it up.
 *
 * Top to bottom: the form (wall type, building length, lumber, and the options of the chosen wall
 * type), a plain-language verdict, the load on every bearing wall, the sized members and their
 * checks, the alternatives, a sketch, and the assumptions. All of it follows every change to the
 * truss or its loads (the host calls update()).
 */
import type { AnalysisRun } from '@/analysis/types';
import { getPostsFile, getWallDesignData, listLumber } from '@/data';
import { beamName, defaultWallInput, designWall, inchesText, itemOk, type Assembly, type BeamRow, type CheckItem, type WallDesign, type WallInput } from '@/design/walls';
import type { TrussModel } from '@/model/types';
import type { ParamSchema, TemplateParams } from '@/templates/types';
import { trimNumber, withThousands } from '@/units';
import { el, nextId } from './dom';
import { createSchemaForm, type SchemaForm } from './schemaForm';
import { createWallSketch } from './wallSketch';

export interface WallsPanelOptions {
  input?: WallInput;
  onChange?(input: WallInput): void;
}

export interface WallsPanel {
  /** Recompute for a new truss analysis (null clears the results). */
  update(run: AnalysisRun | null, truss: TrussModel | null): void;
  getInput(): WallInput;
  getDesign(): WallDesign | null;
  destroy(): void;
}

const n0 = (v: number): string => withThousands(trimNumber(v, 0));
const pct = (v: number): string => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : 'n/a');
const result = (ok: boolean): string => (ok ? 'OK' : 'FAILS');
const MATERIAL_NAME = { dimension: 'Dimensional lumber', lvl: 'LVL', glulam: 'Glulam' } as const;

function table(label: string, headers: { text: string; numeric?: boolean }[]): { wrap: HTMLElement; body: HTMLTableSectionElement } {
  const wrap = el('div', { class: 'ui-table-wrap' });
  const t = el('table', { class: 'ui-table', 'aria-label': label });
  const head = el('tr');
  for (const h of headers) head.append(el('th', { scope: 'col', class: h.numeric ? 'num' : '' }, h.text));
  const thead = el('thead');
  thead.append(head);
  const body = el('tbody');
  t.append(thead, body);
  wrap.append(t);
  return { wrap, body };
}

function row(body: HTMLTableSectionElement, cells: string[], numeric: number[] = [], cls = ''): HTMLTableRowElement {
  const tr = el('tr', cls ? { class: cls } : {});
  cells.forEach((c, i) => tr.append(el('td', { class: numeric.includes(i) ? 'num' : '' }, c)));
  body.append(tr);
  return tr;
}

function schemas(): { common: ParamSchema; stud: ParamSchema; post: ParamSchema } {
  const d = getWallDesignData();
  const lumber = listLumber().filter((l) => l.values?.Fv != null || l.valuesByWidth);
  const common: ParamSchema = {
    type: 'object',
    properties: {
      option: {
        type: 'string',
        title: 'Wall type',
        description: 'A stud wall under the trusses, or posts at a spacing you pick with a beam under the trusses (the beam and posts are sized for you).',
        enum: ['stud', 'postBeam'],
        enumLabels: ['Standard stud wall', 'Post and beam'],
        default: 'stud',
      },
      wallLength: { type: 'number', title: 'Building (wall) length', description: 'For the totals on the wall and the number of posts.', unit: 'length', default: 480, minimum: 48, maximum: 12000, step: 12 },
      lumber: {
        type: 'string',
        title: 'Lumber for studs, plates and beam plies',
        description: 'Dimension lumber design values (NDS Supplement 4A). Studs and plates use the grade chosen here; "Stud" grade is not in the data.',
        enum: lumber.map((l) => l.id),
        enumLabels: lumber.map((l) => `${l.species} ${l.grade}`),
        default: 'spf-no2',
      },
    },
  };
  const stud: ParamSchema = {
    type: 'object',
    properties: {
      studSize: { type: 'string', title: 'Stud size', enum: d.studWall.studs.map((s) => s.id), enumLabels: d.studWall.studs.map((s) => `${s.id} (${inchesText(s.wallDepthIn)} in wall depth)`), default: '2x6' },
      studSpacing: { type: 'string', title: 'Stud spacing, on center', enum: d.studWall.spacingsIn.map(String), enumLabels: d.studWall.spacingsIn.map((s) => `${trimNumber(s, 1)} in`), default: '16' },
      wallHeight: { type: 'number', title: 'Wall height', description: `${d.studWall.heightNote}`, unit: 'length', default: d.studWall.defaultHeightIn, minimum: 48, maximum: 240, step: 1 },
      wallWeight: { type: 'number', title: 'Wall weight (psf of wall)', description: d.studWall.wallWeightNote, unit: 'pressure', default: d.studWall.defaultWallWeightPsf, minimum: 0, maximum: 100, step: 1 },
    },
  };
  const post: ParamSchema = {
    type: 'object',
    properties: {
      connection: {
        type: 'string',
        title: 'Beam connection',
        description: 'How the beam meets the post.',
        enum: ['sandwich', 'saddle', 'top'],
        enumLabels: ['Plies on each side of the post, through-bolted (no notch)', 'Plies on each side, seated in a saddle cut (notch)', 'Beam on top of the post, bolted steel T-caps'],
        default: 'top',
      },
      material: {
        type: 'string',
        title: 'Beam material',
        enum: ['any', 'dimension', 'lvl', 'glulam'],
        enumLabels: ['Any (show the smallest of each)', 'Dimensional lumber', 'LVL', 'Glulam (beam on top only)'],
        default: 'any',
      },
      postSpacing: { type: 'number', title: 'Post spacing, center to center', unit: 'length', default: 96, minimum: 36, maximum: 360, step: 12 },
      postHeight: { type: 'number', title: 'Post height', unit: 'length', default: d.postBeam.defaultPostHeightIn, minimum: 36, maximum: 240, step: 6 },
      postSpecies: { type: 'string', title: 'Post lumber', description: '4x4 and 4x6 use dimension lumber values, 6x and larger Posts and Timbers (NDS Supplement 4D).', enum: getPostsFile().species.map((s) => s.id), enumLabels: getPostsFile().species.map((s) => s.label), default: getPostsFile().species[0]!.id },
      boltDiameter: { type: 'string', title: 'Bolt diameter', description: 'ASTM A307 bolts.', enum: d.postBeam.boltDiametersIn.map(String), enumLabels: d.postBeam.boltDiametersIn.map((b) => `${inchesText(b)} in`), default: '0.625' },
      notchDepth: { type: 'number', title: 'Saddle notch depth (each side)', description: 'Depth of the notch cut in each face of the post.', unit: 'length', default: d.postBeam.defaultNotchDepthIn, minimum: 0.25, maximum: 4, step: 0.25, visibleWhen: { param: 'connection', equals: 'saddle' } },
      lateralPercent: { type: 'number', title: 'Nominal lateral force (% of the post load)', description: d.postBeam.lateralNote, unit: 'percent', default: d.postBeam.defaultLateralPercent, minimum: 0, maximum: 50, step: 1, visibleWhen: { param: 'connection', notEquals: 'sandwich' } },
      liveLimit: { type: 'integer', title: 'Live load deflection limit, L / n', unit: 'count', default: 240, minimum: 1, maximum: 1000, step: 10 },
      totalLimit: { type: 'integer', title: 'Total load deflection limit, L / n', unit: 'count', default: 180, minimum: 1, maximum: 1000, step: 10 },
    },
  };
  return { common, stud, post };
}

export function createWallsPanel(container: HTMLElement, opts: WallsPanelOptions = {}): WallsPanel {
  const input: WallInput = opts.input ?? defaultWallInput();
  const root = el('div', { class: 'ui-walls' });
  container.append(root);
  let run: AnalysisRun | null = null;
  let truss: TrussModel | null = null;
  let design: WallDesign | null = null;
  const { common, stud, post } = schemas();

  const formHost = el('div', { class: 'ui-walls-forms' });
  const wallPick = el('div', { class: 'ui-field' });
  const wallSelectId = nextId('ui-wall');
  const wallSelect = el('select', { id: wallSelectId, class: 'ui-input' });
  wallPick.append(el('label', { for: wallSelectId, class: 'ui-label' }, 'Wall to design'), wallSelect, el('div', { class: 'ui-hint' }, 'Each bearing of the truss is a wall. Pick one, or let the app take the most heavily loaded.'));
  const commonHost = el('div');
  const studHost = el('div');
  const postHost = el('div');
  formHost.append(commonHost, wallPick, studHost, postHost);
  const results = el('div', { class: 'ui-walls-results' });
  root.append(formHost, results);

  const sync = (): void => {
    studHost.hidden = input.option !== 'stud';
    postHost.hidden = input.option !== 'postBeam';
  };
  const changed = (): void => {
    sync();
    opts.onChange?.(input);
    render();
  };
  const forms: SchemaForm[] = [];
  forms.push(
    createSchemaForm(
      commonHost,
      common,
      { option: input.option, wallLength: input.wallLength, lumber: input.stud.lumber },
      (v: TemplateParams) => {
        input.option = v.option as WallInput['option'];
        input.wallLength = v.wallLength as number;
        input.stud.lumber = v.lumber as string;
        input.postBeam.lumber = v.lumber as string;
        changed();
      },
    ),
    createSchemaForm(
      studHost,
      stud,
      { studSize: input.stud.size, studSpacing: String(input.stud.spacing), wallHeight: input.stud.height, wallWeight: input.stud.wallWeightPsf },
      (v) => {
        input.stud.size = v.studSize as string;
        input.stud.spacing = Number(v.studSpacing);
        input.stud.height = v.wallHeight as number;
        input.stud.wallWeightPsf = v.wallWeight as number;
        changed();
      },
    ),
    createSchemaForm(
      postHost,
      post,
      {
        connection: input.postBeam.connection,
        material: input.postBeam.material,
        postSpacing: input.postBeam.postSpacing,
        postHeight: input.postBeam.postHeight,
        postSpecies: input.postBeam.postSpecies,
        boltDiameter: String(input.postBeam.boltDiameter),
        notchDepth: input.postBeam.notchDepth,
        lateralPercent: input.postBeam.lateralPercent,
        liveLimit: input.postBeam.liveLimit,
        totalLimit: input.postBeam.totalLimit,
      },
      (v) => {
        const p = input.postBeam;
        p.connection = v.connection as typeof p.connection;
        p.material = v.material as typeof p.material;
        p.postSpacing = v.postSpacing as number;
        p.postHeight = v.postHeight as number;
        p.postSpecies = v.postSpecies as string;
        p.boltDiameter = Number(v.boltDiameter);
        p.notchDepth = v.notchDepth as number;
        p.lateralPercent = v.lateralPercent as number;
        p.liveLimit = v.liveLimit as number;
        p.totalLimit = v.totalLimit as number;
        changed();
      },
    ),
  );
  wallSelect.addEventListener('change', () => {
    input.wall = wallSelect.value;
    changed();
  });
  sync();

  function itemsTable(items: CheckItem[], label: string): HTMLElement {
    const { wrap, body } = table(label, [{ text: 'Check' }, { text: 'Governing load' }, { text: 'Use', numeric: true }, { text: 'Result' }, { text: 'Numbers' }]);
    for (const i of items) row(body, [i.label, i.combo ?? '', pct(i.ratio), result(itemOk(i)), i.detail], [2], itemOk(i) ? '' : 'fails');
    return wrap;
  }

  function loadsSection(d: WallDesign): HTMLElement {
    const box = el('div', { class: 'ui-walls-loads' });
    box.append(el('h4', { class: 'ui-heading' }, 'Load on the wall'));
    const { wrap, body } = table('Wall loads', [
      { text: 'Wall' },
      { text: 'Dead (plf)', numeric: true },
      { text: 'Snow (plf)', numeric: true },
      { text: 'Total (plf)', numeric: true },
      { text: 'Governs' },
      { text: 'CD', numeric: true },
      { text: 'Per truss (lb)', numeric: true },
      { text: 'Whole wall (lb)', numeric: true },
    ]);
    for (const w of d.walls) {
      const total = (w.max.plf * d.wallLength) / 12;
      row(
        body,
        [w.name, n0(w.deadPlf), n0(w.snowPlf), n0(w.max.plf), w.governing.combo, String(w.governing.CD), n0(w.max.reaction), n0(total)],
        [1, 2, 3, 5, 6, 7],
        w.node === d.selected?.node ? 'selected' : '',
      );
    }
    box.append(wrap);
    const s = d.selected;
    if (s) {
      const trusses = Math.floor(d.wallLength / s.spacing + 1e-9) + 1;
      box.append(
        el(
          'p',
          { class: 'ui-hint' },
          `Line load = truss reaction / truss spacing (${inchesText(s.spacing)} in): ${n0(s.max.reaction)} lb / ${trimNumber(s.spacing / 12, 2)} ft = ${n0(s.max.plf)} plf. A ${trimNumber(d.wallLength / 12, 1)} ft wall carries ${trusses} trusses. Design wall: ${s.name}${s.uplift > 0 ? `; this support lifts by up to ${n0(s.uplift)} lb under some loads (a hold-down matter, not checked)` : ''}.`,
        ),
      );
    }
    const thrust = d.walls.reduce((m, w) => Math.max(m, w.thrust), 0);
    if (thrust > 1) {
      box.append(
        el(
          'p',
          { class: 'ui-hint ui-walls-thrust' },
          `Rafter thrust: ${n0(thrust)} lb per rafter outward at the heels (${n0((thrust * 12) / (s?.spacing ?? 24))} plf of wall) - the walls or ties must resist it. It is not included in the checks below.`,
        ),
      );
    }
    return box;
  }

  function studSection(d: WallDesign): HTMLElement[] {
    const st = d.stud!;
    const out: HTMLElement[] = [];
    out.push(el('h4', { class: 'ui-heading' }, `${st.chosen.size} studs at ${trimNumber(st.chosen.spacing, 1)} in o.c.`), itemsTable(st.chosen.items, 'Stud wall checks'));
    out.push(
      el(
        'p',
        { class: 'ui-hint' },
        st.maxSpacing !== null
          ? `Largest stud spacing that passes for ${st.input.size}: ${trimNumber(st.maxSpacing, 1)} in o.c. (passes at ${st.passingSpacings.map((s) => trimNumber(s, 1)).join(', ')} in).`
          : `${st.input.size} studs do not pass at any listed spacing.`,
      ),
    );
    out.push(el('p', { class: 'ui-hint' }, `Top plate: ${st.chosen.placement.text}`));
    const irc = el('div', { class: 'ui-walls-irc' });
    irc.append(el('strong', {}, 'IRC prescriptive. '), st.irc.text, ' ');
    const det = el('details', {});
    det.append(el('summary', {}, `IRC ${st.irc.rule.split(':')[0] ?? ''} wording`), el('p', {}, st.irc.rule));
    irc.append(det);
    out.push(irc);
    out.push(el('h4', { class: 'ui-heading' }, 'Alternatives'));
    const { wrap, body } = table('Stud alternatives', [{ text: 'Size' }, { text: 'Spacing (in)', numeric: true }, { text: 'Stud load (lb)', numeric: true }, { text: 'Governs' }, { text: 'Use', numeric: true }, { text: 'Result' }]);
    for (const o of st.options) {
      const sel = o.size === st.chosen.size && o.spacing === st.chosen.spacing;
      row(body, [o.size, trimNumber(o.spacing, 1), n0(o.studLoad), o.governing.label, pct(o.ratio), result(o.ok)], [1, 2, 4], `${o.ok ? '' : 'fails'} ${sel ? 'selected' : ''}`.trim());
    }
    out.push(wrap);
    return out;
  }

  function assemblyFacts(a: Assembly, d: WallDesign): HTMLElement {
    const pb = d.postBeam!;
    const style = pb.input.connection === 'top' ? 'top' : 'sandwich';
    const ul = el('ul', { class: 'ui-walls-facts' });
    const add = (t: string): void => void ul.append(el('li', {}, t));
    add(`Beam: ${beamName(a.beam, style)} (${inchesText(a.beam.b)} x ${inchesText(a.beam.d)} in overall, ${trimNumber(a.beam.weight * 12, 1)} plf), spanning ${trimNumber(pb.input.postSpacing / 12, 2)} ft between posts.`);
    add(`Posts: ${a.post.label} (${inchesText(a.post.t)} x ${inchesText(a.post.w)} in), ${trimNumber(pb.input.postHeight / 12, 2)} ft high, ${d.postCount} along a ${trimNumber(d.wallLength / 12, 1)} ft wall; ${n0(a.postLoad)} lb on an interior post under ${a.postLoadCombo}.`);
    const c = a.detail;
    if (c.kind === 'sandwich') {
      const b = c.bolts;
      add(b.n > 0 ? `Bolts: ${b.n} x ${inchesText(b.D)} in A307 through-bolts per post in ${b.columns} column${b.columns > 1 ? 's' : ''} of ${b.rows}; ${inchesText(b.spacing.row)} in apart in a column, the first ${inchesText(b.spacing.top)} in below the top of the beam, ${inchesText(b.spacing.bottom)} in or more from the bottom edge${b.columns > 1 ? `, columns ${inchesText(b.spacing.col)} in apart` : ''}.` : `Bolts: ${inchesText(b.D)} in bolts do not fit this beam and post.`);
      add(`Each bolt: Z = ${n0(b.Z)} lb in yield mode ${b.mode} (post parallel to grain, plies perpendicular to grain, Kθ ${b.Kth.toFixed(2)}), group action Cg ${b.Cg.toFixed(2)}.`);
    } else if (c.kind === 'saddle') {
      add(`Saddle: ${inchesText(c.notch)} in notch on each face of the post, leaving ${inchesText(c.netThickness)} in; bearing area ${trimNumber(c.bearingArea, 1)} in2.`);
      add(`Holding bolts: ${c.bolts.n} x ${inchesText(c.bolts.D)} in per post, sized for a nominal lateral force of ${n0(c.bolts.force)} lb.`);
    } else {
      add(`Bearing: the beam bears on ${inchesText(c.contactWidth)} x ${inchesText(c.bearingLength)} in of post end grain.`);
      add(`T-caps: ${inchesText(c.plate)} in steel plates with ${c.beamBolts.n} x ${inchesText(c.beamBolts.D)} in bolts into the beam and ${c.postBolts.n} into the post, for a nominal lateral force of ${n0(c.beamBolts.force)} lb. No uplift calculation (no wind load yet).`);
    }
    return ul;
  }

  function postBeamSection(d: WallDesign): HTMLElement[] {
    const pb = d.postBeam!;
    const style = pb.input.connection === 'top' ? 'top' : 'sandwich';
    const out: HTMLElement[] = [];
    const rec = pb.recommended;
    out.push(el('h4', { class: 'ui-heading' }, rec ? 'Smallest beam and post that pass' : 'Closest to passing'));
    const focus: Assembly | undefined = rec?.assembly ?? pb.posts.reduce<Assembly | undefined>((a, p) => (!a || p.ratio < a.ratio ? p : a), undefined);
    if (focus) {
      out.push(assemblyFacts(focus, d), itemsTable(focus.items, 'Post and beam checks'));
    }
    const mats = el('ul', { class: 'ui-walls-facts' });
    for (const m of ['dimension', 'lvl', 'glulam'] as const) {
      if (pb.input.material !== 'any' && pb.input.material !== m) continue;
      if (m === 'glulam' && style === 'sandwich') continue;
      const b = pb.bestByMaterial[m];
      mats.append(el('li', {}, `${MATERIAL_NAME[m]}: ${b ? `${beamName(b.beam, style)} on ${b.assembly.post.nominal} posts (${pct(b.assembly.ratio)})` : 'nothing in the list passes'}`));
    }
    out.push(el('h4', { class: 'ui-heading' }, 'Smallest by material'), mats);

    out.push(el('h4', { class: 'ui-heading' }, 'All beams tried'));
    const { wrap, body } = table('Beam alternatives', [
      { text: 'Beam' },
      { text: 'Material' },
      { text: 'Post' },
      { text: 'Bending', numeric: true },
      { text: 'Shear', numeric: true },
      { text: 'Deflection live / total', numeric: true },
      { text: 'Connection', numeric: true },
      { text: 'Governs' },
      { text: 'Use', numeric: true },
      { text: 'Result' },
    ]);
    const find = (a: Assembly, id: string): number => a.items.find((i) => i.id === id)?.ratio ?? 0;
    const conn = (a: Assembly): number => Math.max(0, ...a.items.filter((i) => !['bending', 'shear', 'deflection-live', 'deflection-total', 'post-column'].includes(i.id)).map((i) => i.ratio));
    const rowOf = (r: BeamRow): void => {
      const a = r.assembly;
      row(
        body,
        [beamName(r.beam, style), MATERIAL_NAME[r.beam.material], a.post.nominal, pct(find(a, 'bending')), pct(find(a, 'shear')), `${pct(find(a, 'deflection-live'))} / ${pct(find(a, 'deflection-total'))}`, pct(conn(a)), a.governing.label, pct(a.ratio), result(r.ok)],
        [3, 4, 5, 6, 8],
        `${r.ok ? '' : 'fails'} ${r === rec ? 'selected' : ''}`.trim(),
      );
    };
    pb.rows.forEach(rowOf);
    out.push(wrap);
    out.push(el('p', { class: 'ui-hint' }, 'Each beam is shown on the smallest post that passes with it; a beam that fails is shown on the largest post tried. Use = the highest of its checks.'));

    out.push(el('h4', { class: 'ui-heading' }, 'Posts under that beam'));
    const pt = table('Post alternatives', [{ text: 'Post' }, { text: 'Load (lb)', numeric: true }, { text: 'Column', numeric: true }, { text: 'Connection', numeric: true }, { text: 'Governs' }, { text: 'Use', numeric: true }, { text: 'Result' }]);
    for (const a of pb.posts) {
      row(pt.body, [`${a.post.nominal} (${a.post.table})`, n0(a.postLoad), pct(find(a, 'post-column')), pct(conn(a)), a.governing.label, pct(a.ratio), result(a.ok)], [1, 2, 3, 5], `${a.ok ? '' : 'fails'} ${focus && a.post.id === focus.post.id ? 'selected' : ''}`.trim());
    }
    out.push(pt.wrap);
    return out;
  }

  function render(): void {
    results.replaceChildren();
    if (!run || !truss) {
      design = null;
      results.append(el('p', { class: 'ui-empty' }, 'No wall loads yet. Build a truss and add loads.'));
      return;
    }
    design = designWall(run, truss, input);
    // Wall picker options follow the truss.
    const keep = input.wall;
    wallSelect.replaceChildren(new Option('Most heavily loaded', 'auto'));
    for (const w of design.walls) wallSelect.append(new Option(w.name, w.node));
    wallSelect.value = design.walls.some((w) => w.node === keep) || keep === 'auto' ? keep : 'auto';
    input.wall = wallSelect.value;
    wallPick.hidden = design.walls.length < 2;

    const banner = el('div', { class: `ui-checks-banner ${design.ok ? 'ok' : 'fails'}`, role: 'status' });
    banner.append(el('span', { class: 'ui-checks-verdict' }, design.ok ? 'OK' : 'FAILS'), el('span', { class: 'ui-checks-headline' }, design.summary));
    results.append(banner, loadsSection(design));
    if (design.stud) results.append(...studSection(design));
    else if (design.postBeam) results.append(...postBeamSection(design));
    const sketch = createWallSketch(design);
    if (sketch) results.append(el('h4', { class: 'ui-heading' }, 'Sketch'), sketch);

    const notes = el('details', { class: 'ui-checks-help' });
    notes.append(el('summary', {}, 'Assumptions and simplifications'));
    const ul = el('ul', {});
    for (const t of design.stud?.notes ?? design.postBeam?.notes ?? []) ul.append(el('li', {}, t));
    ul.append(
      el('li', {}, 'Load durations: each combination uses its own CD (dead 0.9, snow 1.15, roof live 1.25) on the allowable stresses; the combination that gives the highest use is the one reported. CD does not apply to bearing (Fc,perp).'),
      el('li', {}, 'Dry service, normal temperature, no incising. Design values are from the 2024 NDS Supplement and manufacturer data (see the data sources in the reference); some inputs are illustrative and are marked in the data files.'),
      el('li', {}, 'Educational tool only: not a substitute for a sealed design.'),
    );
    notes.append(ul);
    results.append(notes);
  }

  render();

  return {
    update(r, t) {
      run = r;
      truss = t;
      render();
    },
    getInput: () => input,
    getDesign: () => design,
    destroy() {
      for (const f of forms) f.destroy();
      root.remove();
    },
  };
}
