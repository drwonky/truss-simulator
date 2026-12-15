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
import { STEEL_GRADES } from '@/steel/grades';
import { nearestWall, STEEL_WALLS, wallsForSize } from '@/steel';
import { assemblyFactLines, beamName, STEEL_POST_SIZES, DEFAULT_GABLE_END, GABLE_SPACING_MAX, GABLE_SPACING_MIN, gableEndOf, type GableEndMode, steelAssemblyFactLines, type SteelAssembly, type SteelBeamRow, type SteelWallInput, defaultWallInput, designWall, withBuiltAssembly, inchesText, itemOk, type Assembly, type BeamRow, type BuiltSpec, type CheckItem, type WallDesign, type WallInput, wallLoadNotes } from '@/design/walls';
import type { TrussModel } from '@/model/types';
import type { ParamSchema, TemplateParams } from '@/templates/types';
import { trimNumber, withThousands } from '@/units';
import { el, nextId } from './dom';
import { createSchemaForm, type SchemaForm } from './schemaForm';
import { PLATE_SIZE_CHOICES, PLATE_THICKNESS_CHOICES, ROD_DIAMETER_CHOICES, plateSizeFits } from '@/building/connectors';
import { createWallSketch } from './wallSketch';
import { BRACE_LEG_MAX, BRACE_LEG_MIN, defaultLateralInput, SHEAR_WALL_SHEATHING, type LateralWallInput } from '@/building/lateral';

export interface WallsPanelOptions {
  input?: WallInput;
  onChange?(input: WallInput): void;
}

export interface WallsPanel {
  /** Recompute for a new truss analysis (null clears the results). */
  update(run: AnalysisRun | null, truss: TrussModel | null): void;
  getInput(): WallInput;
  /** Replace the inputs (does not fire onChange) and recompute. */
  setInput(next: WallInput): void;
  getDesign(): WallDesign | null;
  /** The post and beam as built when the knee-braced frames upsize the gravity post or beam (null: the gravity design is built). The headline, the cap plate, the post and beam checks and the ratios are then those of what is built; `getDesign()` stays the gravity design. */
  setBuiltPost(post: BuiltSpec | null): void;
  /** Wind wall pressure, psf, from the lateral loads (null: no wind; the studs and posts carry no bending). Does nothing when unchanged; `rerender` false defers the redraw to the next update(). */
  setWindPressure(psf: number | null, rerender?: boolean): void;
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

function schemas(): { common: ParamSchema; lumber: ParamSchema; stud: ParamSchema; post: ParamSchema; postSystem: ParamSchema; postSteel: ParamSchema; postShared: ParamSchema } {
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
    },
  };
  const lumberSchema: ParamSchema = {
    type: 'object',
    properties: {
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
  const woodPostIds = getPostsFile().sizes.map((x) => x.id);
  const woodPostLabels = getPostsFile().sizes.map((x) => `${x.nominal} (${inchesText(x.thicknessIn)} x ${inchesText(x.widthIn)} in)`);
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
      postSize: {
        type: 'string',
        title: 'Post size',
        description: 'Auto picks the smallest post that passes. A size you pick is the one used: the wall design, the lateral design and the base plates all use it, and the checks report a pass or a fail instead of changing it.',
        enum: ['auto', ...woodPostIds],
        enumLabels: ['Auto (smallest that passes)', ...woodPostLabels],
        default: 'auto',
      },
      postSpecies: { type: 'string', title: 'Post lumber', description: '4x4 and 4x6 use dimension lumber values, 6x and larger Posts and Timbers (NDS Supplement 4D).', enum: getPostsFile().species.map((s) => s.id), enumLabels: getPostsFile().species.map((s) => s.label), default: getPostsFile().species[0]!.id },
      boltDiameter: { type: 'string', title: 'Bolt diameter', description: 'ASTM A307 bolts.', enum: d.postBeam.boltDiametersIn.map(String), enumLabels: d.postBeam.boltDiametersIn.map((b) => `${inchesText(b)} in`), default: '0.625' },
      notchDepth: { type: 'number', title: 'Saddle notch depth (each side)', description: 'Depth of the notch cut in each face of the post.', unit: 'length', default: d.postBeam.defaultNotchDepthIn, minimum: 0.25, maximum: 4, step: 0.25, visibleWhen: { param: 'connection', equals: 'saddle' } },
      lateralPercent: { type: 'number', title: 'Nominal lateral force (% of the post load)', description: d.postBeam.lateralNote, unit: 'percent', default: d.postBeam.defaultLateralPercent, minimum: 0, maximum: 50, step: 1, visibleWhen: { param: 'connection', notEquals: 'sandwich' } },
    },
  };
  const postSystem: ParamSchema = {
    type: 'object',
    properties: {
      system: {
        type: 'string',
        title: 'Post and beam construction',
        description: 'Wood: lumber, LVL or glulam beam on wood posts. Steel: an HSS or light W-shape beam on square HSS posts with a cap plate, checked to AISC 360 (the lightest section that passes is chosen).',
        enum: ['wood', 'steel'],
        enumLabels: ['Wood', 'Steel (HSS and W-shapes)'],
        default: 'wood',
      },
    },
  };
  const postSteel: ParamSchema = {
    type: 'object',
    properties: {
      beamShape: {
        type: 'string',
        title: 'Steel beam shape',
        description: 'Rectangular HSS (long side vertical) or a light wide-flange shape (W6x9 to W12x26, A992). "Any" shows the lightest of each.',
        enum: ['any', 'hss', 'w'],
        enumLabels: ['Any (show the lightest of each)', 'Rectangular HSS tube', 'W-shape (wide flange)'],
        default: 'any',
      },
      grade: {
        type: 'string',
        title: 'HSS steel grade',
        description: 'For the HSS beams and the square HSS posts. W-shapes are A992 (Fy 50 ksi).',
        enum: STEEL_GRADES.map((g) => g.id),
        enumLabels: STEEL_GRADES.map((g) => `${g.label} (Fy ${g.Fy} ksi${g.typical ? ', typical' : ''}${g.note ? `; ${g.note}` : ''})`),
        default: 'a500c',
      },
      postSize: {
        type: 'string',
        title: 'Post size',
        description: 'Square HSS. Auto picks the lightest post that passes. A size you pick is the one used by the wall design, the lateral design and the base plates; the checks report a pass or a fail instead of changing it.',
        enum: ['auto', ...STEEL_POST_SIZES.map((x) => x.id)],
        enumLabels: ['Auto (lightest that passes)', ...STEEL_POST_SIZES.map((x) => x.label)],
        default: 'auto',
      },
      postWall: {
        type: 'string',
        title: 'Post wall thickness',
        description: 'Gauge or fractional wall; only the walls made for the chosen size are listed. Auto picks the lightest wall that passes (for the size above, or for any size). For example HSS 2x2x3/16: size 2 x 2 in, wall 3/16 in.',
        enum: ['auto', ...STEEL_WALLS.map((w) => w.id)],
        enumLabels: ['Auto (lightest that passes)', ...STEEL_WALLS.map((w) => w.label)],
        default: 'auto',
        optionsFor: { param: 'postSize', allowed: (size) => ['auto', ...(size === 'auto' ? STEEL_WALLS.filter((w) => STEEL_POST_SIZES.some((z) => wallsForSize(z.id).some((x) => x.id === w.id))) : wallsForSize(size)).map((w) => w.id)] },
      },
    },
  };
  const postShared: ParamSchema = {
    type: 'object',
    properties: {
      postSpacing: { type: 'number', title: 'Post spacing, center to center', unit: 'length', default: 96, minimum: 36, maximum: 360, step: 12 },
      postHeight: { type: 'number', title: 'Post height', unit: 'length', default: d.postBeam.defaultPostHeightIn, minimum: 36, maximum: 240, step: 6 },
      liveLimit: { type: 'integer', title: 'Live load deflection limit, L / n', unit: 'count', default: 240, minimum: 1, maximum: 1000, step: 10 },
      totalLimit: { type: 'integer', title: 'Total load deflection limit, L / n', unit: 'count', default: 180, minimum: 1, maximum: 1000, step: 10 },
    },
  };
  return { common, lumber: lumberSchema, stud, post, postSystem, postSteel, postShared };
}

/** Post-and-beam sheathing, and the lateral system (shear walls, knee braces, roof diaphragm). */
function lateralSchemas(): { postSheathing: ParamSchema; lateral: ParamSchema; gable: ParamSchema } {
  const def = defaultLateralInput();
  const braceIds = ['2x4', '2x6', ...getPostsFile().sizes.map((s) => s.id)];
  const postSheathing: ParamSchema = {
    type: 'object',
    properties: {
      sheathing: {
        type: 'string',
        title: 'Walls between the posts',
        description: 'Sheathed: wood structural panels nailed to the posts, beam and sill make shear walls (SDPWS 2021). Open: no sheathing; knee braces at every post-to-beam corner resist racking.',
        enum: ['open', 'sheathed'],
        enumLabels: ['Open (knee-braced frames)', 'Sheathed (shear walls)'],
        default: 'open',
      },
    },
  };
  const gable: ParamSchema = {
    type: 'object',
    properties: {
      mode: {
        type: 'string',
        title: 'Gable end wall posts',
        description: 'The posts of the gable end walls are the transverse braced frames and hold up the gable wall. They are spaced evenly between the corner posts and the count is rounded up so that no bay is wider than the spacing (a 28 ft wall at 10 ft: 3 bays of 9 ft 4 in, 2 posts between the corners). None: corner posts only, one long bay, a heavier end beam and often more brace force.',
        enum: ['same', 'spacing', 'none'],
        enumLabels: ['Same spacing as the long walls', 'Spacing of their own', 'None (corner posts only)'],
        default: 'same',
      },
      beam: {
        type: 'string',
        title: 'Gable end beam',
        description: 'The beam along each gable end wall, between the long beams. Same as the eave beams (default): the section of the long beams, one beam size to buy; it is checked for the gable wall and the gable post loads and only a heavier section of the same family is used when it fails. Lightest that passes: the lightest section of the same family (same material, grade and shape or ply construction as the eave beams) that passes the gable end checks, which may be smaller than the eave beams.',
        enum: ['same', 'lightest'],
        enumLabels: ['Same as the eave beams', 'Lightest that passes (same material)'],
        default: 'same',
      },
      spacing: { type: 'number', title: 'Gable end post spacing (largest bay)', description: 'Center to center, at most. The posts are spaced evenly between the corner posts, the count rounded up.', unit: 'length', default: DEFAULT_GABLE_END.spacing, minimum: GABLE_SPACING_MIN, maximum: GABLE_SPACING_MAX, step: 12, visibleWhen: { param: 'mode', equals: 'spacing' } },
    },
  };
  const lateral: ParamSchema = {
    type: 'object',
    properties: {
      sheathing: {
        type: 'string',
        title: 'Shear wall sheathing',
        description: 'Stud walls and sheathed post-and-beam walls (SDPWS 2021 Table 4.3A, Sheathing grade).',
        enum: SHEAR_WALL_SHEATHING.map((x) => x.id),
        enumLabels: SHEAR_WALL_SHEATHING.map((x) => x.label),
        default: def.sheathing,
      },
      nailSpacing: {
        type: 'string',
        title: 'Shear wall edge nailing',
        description: 'Nail spacing at the panel edges (12 in in the field). Auto picks the widest spacing that passes.',
        enum: ['auto', '6', '4', '3', '2'],
        enumLabels: ['Auto (widest that passes)', '6 in', '4 in', '3 in', '2 in'],
        default: def.nailSpacing,
      },
      openingPercent: { type: 'number', title: 'Openings (% of each wall line)', description: 'Doors and windows: only the full-height wall at the ends of the line counts as shear wall (segmented method).', unit: 'percent', default: def.openingPercent, minimum: 0, maximum: 80, step: 5 },
      diaphragm: {
        type: 'string',
        title: 'Roof diaphragm',
        description: '7/16 in OSB roof sheathing, 8d nails at 6 in at the edges (SDPWS 2021 Table 4.2A).',
        enum: ['unblocked', 'blocked'],
        enumLabels: ['Unblocked', 'Blocked (nails at 6 in, 6 in)'],
        default: def.diaphragm,
      },
      braceLeg: { type: 'number', title: 'Knee brace leg (open walls)', description: 'Horizontal and vertical leg of the 45 degree knee brace, centre line to centre line.', unit: 'length', default: def.braceLeg, minimum: BRACE_LEG_MIN, maximum: BRACE_LEG_MAX, step: 1 },
      braceDetail: {
        type: 'string',
        title: 'Steel brace end detail',
        description: 'Direct weld: the brace tube cut on the face of the post and the beam and welded all round (light shop-welded braces). Knife plate: the tube slotted over a plate welded across the face (a bolted or field-fitted brace, or a post wall too thin for a direct weld).',
        enum: ['direct', 'knife'],
        enumLabels: ['Direct weld (HSS to HSS, Chapter K)', 'Knife plate (slotted tube)'],
        default: def.braceDetail ?? 'direct',
      },
      braceSize: {
        type: 'string',
        title: 'Knee brace size (wood)',
        description: 'Auto picks the lightest brace that passes. Steel frames always use the lightest square HSS that passes.',
        enum: ['auto', ...braceIds],
        enumLabels: ['Auto (lightest that passes)', ...braceIds],
        default: def.braceSize,
      },
    },
  };
  return { postSheathing, lateral, gable };
}

export function createWallsPanel(container: HTMLElement, opts: WallsPanelOptions = {}): WallsPanel {
  const input: WallInput = opts.input ?? defaultWallInput();
  const root = el('div', { class: 'ui-walls' });
  container.append(root);
  let run: AnalysisRun | null = null;
  let truss: TrussModel | null = null;
  let design: WallDesign | null = null;
  const { common, lumber, stud, post, postSystem, postSteel, postShared } = schemas();
  const { postSheathing, lateral, gable } = lateralSchemas();
  input.lateral = { ...defaultLateralInput(), ...input.lateral };
  input.postBeam.sheathing ??= 'open';
  input.postBeam.gableEnd = gableEndOf(input.postBeam);
  let windPressure: number | null = null;

  const formHost = el('div', { class: 'ui-walls-forms' });
  const wallPick = el('div', { class: 'ui-field' });
  const wallSelectId = nextId('ui-wall');
  const wallSelect = el('select', { id: wallSelectId, class: 'ui-input' });
  wallPick.append(el('label', { for: wallSelectId, class: 'ui-label' }, 'Wall to design'), wallSelect, el('div', { class: 'ui-hint' }, 'Each bearing of the truss is a wall. Pick one, or let the app take the most heavily loaded.'));
  const commonHost = el('div');
  const lumberHost = el('div');
  const studHost = el('div');
  const postHost = el('div');
  const systemHost = el('div');
  const woodHost = el('div');
  const steelHost = el('div');
  const baseHost = el('div');
  const sharedHost = el('div');
  const gableHost = el('div');
  const sheathingHost = el('div');
  const lateralHost = el('details', { class: 'ui-walls-lateral' });
  lateralHost.append(el('summary', {}, 'Lateral system: shear walls, knee braces, roof diaphragm'));
  postHost.append(systemHost, woodHost, steelHost, baseHost, sharedHost, gableHost, sheathingHost);
  formHost.append(commonHost, lumberHost, wallPick, studHost, postHost, lateralHost);
  const results = el('div', { class: 'ui-walls-results' });
  root.append(formHost, results);

  const sync = (): void => {
    studHost.hidden = input.option !== 'stud';
    postHost.hidden = input.option !== 'postBeam';
    woodHost.hidden = input.postBeam.system === 'steel';
    steelHost.hidden = input.postBeam.system !== 'steel';
    baseHost.hidden = input.postBeam.system !== 'steel';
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
      { option: input.option, wallLength: input.wallLength },
      (v: TemplateParams) => {
        input.option = v.option as WallInput['option'];
        input.wallLength = v.wallLength as number;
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
      { reset: { title: 'Stud wall' } },
    ),
    createSchemaForm(
      systemHost,
      postSystem,
      { system: input.postBeam.system },
      (v) => {
        input.postBeam.system = v.system as 'wood' | 'steel';
        changed();
      },
      { reset: { title: 'Wood or steel construction' } },
    ),
    createSchemaForm(
      woodHost,
      post,
      {
        connection: input.postBeam.connection,
        material: input.postBeam.material,
        postSpecies: input.postBeam.postSpecies,
        postSize: input.postBeam.postSize ?? 'auto',
        boltDiameter: String(input.postBeam.boltDiameter),
        notchDepth: input.postBeam.notchDepth,
        lateralPercent: input.postBeam.lateralPercent,
      },
      (v) => {
        const p = input.postBeam;
        p.connection = v.connection as typeof p.connection;
        p.material = v.material as typeof p.material;
        p.postSpecies = v.postSpecies as string;
        p.postSize = v.postSize as string;
        p.boltDiameter = Number(v.boltDiameter);
        p.notchDepth = v.notchDepth as number;
        p.lateralPercent = v.lateralPercent as number;
        changed();
      },
      { reset: { title: 'Wood post and beam' } },
    ),
    createSchemaForm(
      steelHost,
      postSteel,
      { beamShape: input.postBeam.steel.beamShape, grade: input.postBeam.steel.grade, postSize: input.postBeam.steel.postSize ?? 'auto', postWall: input.postBeam.steel.postWall ?? 'auto' },
      (v) => {
        const size = v.postSize as string;
        let wall = v.postWall as string;
        // A wall the chosen size is not made with becomes the nearest one it is made with.
        if (size !== 'auto' && wall !== 'auto' && !wallsForSize(size).some((w) => w.id === wall)) {
          wall = nearestWall(size, wall);
          steelForm()?.setValues({ postWall: wall });
        }
        input.postBeam.steel = { ...input.postBeam.steel, beamShape: v.beamShape as SteelWallInput['beamShape'], grade: v.grade as string, postSize: size, postWall: wall };
        keepPlateFit();
        changed();
      },
      { reset: { title: 'Steel post and beam' } },
    ),
    createSchemaForm(
      sharedHost,
      postShared,
      { postSpacing: input.postBeam.postSpacing, postHeight: input.postBeam.postHeight, liveLimit: input.postBeam.liveLimit, totalLimit: input.postBeam.totalLimit },
      (v) => {
        const p = input.postBeam;
        p.postSpacing = v.postSpacing as number;
        p.postHeight = v.postHeight as number;
        p.liveLimit = v.liveLimit as number;
        p.totalLimit = v.totalLimit as number;
        changed();
      },
    ),
  );
  // Post base (steel): the plate sizes offered are those that hold the four rods of the chosen diameter on the post (the smallest post when the post is Auto).
  const baseRod = (): number => (input.postBeam.steel.rodDiameter && input.postBeam.steel.rodDiameter !== 'auto' ? Number(input.postBeam.steel.rodDiameter) : 0.625);
  const basePost = (): { H: number; B: number; tNom: number } => {
    const size = STEEL_POST_SIZES.find((x) => x.id === input.postBeam.steel.postSize);
    const wall = input.postBeam.steel.postWall && input.postBeam.steel.postWall !== 'auto' ? Number(input.postBeam.steel.postWall) : 0.1875;
    return { H: size?.short ?? 2, B: size?.short ?? 2, tNom: Number.isFinite(wall) ? wall : 0.1875 };
  };
  const platesFor = (rod: number): number[] => PLATE_SIZE_CHOICES.filter((sz) => plateSizeFits(basePost(), rod, sz));
  const postBase: ParamSchema = {
    type: 'object',
    properties: {
      rodDiameter: {
        type: 'string',
        title: 'Anchor rod diameter',
        description: 'Auto steps up from 5/8 in until the rods pass. A diameter you pick is used exactly (four rods; OSHA 1926.755(a)(1)) and checked: the result says pass or fail, it is never enlarged. AISC Design Guide 1 suggests 3/4 in as the smallest column rod, but 5/8 in is common for light posts.',
        enum: ['auto', ...ROD_DIAMETER_CHOICES.map(String)],
        enumLabels: ['Auto (smallest that passes)', '1/2 in', '5/8 in', '3/4 in', '7/8 in', '1 in'],
        default: 'auto',
      },
      plateSize: {
        type: 'string',
        title: 'Base plate size',
        description: 'Square plate. Auto sizes it from the post, the rods and the bearing on the concrete. Only the sizes that hold the post and the four rods are listed. A size you pick is used exactly and checked (bearing, plate thickness); it is never enlarged.',
        enum: ['auto', ...PLATE_SIZE_CHOICES.map(String)],
        enumLabels: ['Auto', ...PLATE_SIZE_CHOICES.map((x) => `${x} x ${x} in`)],
        default: 'auto',
        optionsFor: { param: 'rodDiameter', allowed: (rod) => ['auto', ...platesFor(rod === 'auto' ? 0.625 : Number(rod)).map(String)] },
      },
      plateThickness: {
        type: 'string',
        title: 'Base plate thickness',
        description: 'Auto picks the thinnest standard plate that passes. A thickness you pick is used exactly and checked.',
        enum: ['auto', ...PLATE_THICKNESS_CHOICES.map(String)],
        enumLabels: ['Auto', '3/8 in', '1/2 in', '5/8 in', '3/4 in', '1 in'],
        default: 'auto',
      },
      anchorInstall: {
        type: 'string',
        title: 'Anchor installation',
        description: 'Snug-tight (not torqued, the default for light post bases): the edge distance of the rods needs only the specified cover (ACI 318-19 17.9.2 with 20.5.1.3). Torqued: ca,min = 6 da. Breakout and blowout are checked with the actual edge distances either way.',
        enum: ['snug', 'torqued'],
        enumLabels: ['Snug-tight (not torqued)', 'Torqued (ca,min = 6 da)'],
        default: 'snug',
      },
    },
  };
  const baseValues = (): TemplateParams => ({ rodDiameter: input.postBeam.steel.rodDiameter ?? 'auto', plateSize: input.postBeam.steel.plateSize ?? 'auto', plateThickness: input.postBeam.steel.plateThickness ?? 'auto', anchorInstall: input.postBeam.steel.anchorInstall ?? 'snug' });
  const baseForm: SchemaForm = createSchemaForm(
    baseHost,
    postBase,
    baseValues(),
    (v) => {
      const st = input.postBeam.steel;
      st.rodDiameter = v.rodDiameter as string;
      st.plateSize = v.plateSize as string;
      st.plateThickness = v.plateThickness as string;
      st.anchorInstall = v.anchorInstall as 'snug' | 'torqued';
      keepPlateFit();
      changed();
    },
    { reset: { title: 'Steel post base' } },
  );
  /** A plate size that no longer holds the post and the rods goes back to Auto. */
  function keepPlateFit(): void {
    const st = input.postBeam.steel;
    if (st.plateSize && st.plateSize !== 'auto' && !platesFor(baseRod()).includes(Number(st.plateSize))) {
      st.plateSize = 'auto';
      baseForm.setValues(baseValues());
    } else baseForm.setValues({ plateSize: st.plateSize ?? 'auto' });
  }
  const steelForm = (): SchemaForm | undefined => forms[4];
  const lat = (): LateralWallInput => (input.lateral ??= defaultLateralInput());
  const lateralValues = (l: LateralWallInput): TemplateParams => ({ sheathing: l.sheathing, nailSpacing: l.nailSpacing, openingPercent: l.openingPercent, diaphragm: l.diaphragm, braceLeg: l.braceLeg, braceDetail: l.braceDetail ?? 'direct', braceSize: l.braceSize });
  const gableForm: SchemaForm = createSchemaForm(gableHost, gable, { ...gableEndOf(input.postBeam) }, (v) => {
    const prev = gableEndOf(input.postBeam);
    const mode = v.mode as GableEndMode;
    // Switching to a spacing of its own starts from the long-wall spacing.
    const spacing = mode === 'spacing' && prev.mode !== 'spacing' ? input.postBeam.postSpacing : (v.spacing as number);
    input.postBeam.gableEnd = { mode, spacing, beam: v.beam === 'lightest' ? 'lightest' : 'same' };
    if (spacing !== v.spacing) gableForm.setValues({ mode, spacing });
    changed();
  }, { reset: { title: 'Gable end walls' } });
  forms.push(
    gableForm,
    createSchemaForm(sheathingHost, postSheathing, { sheathing: input.postBeam.sheathing ?? 'open' }, (v) => {
      input.postBeam.sheathing = v.sheathing as 'open' | 'sheathed';
      changed();
    }),
    createSchemaForm(lateralHost, lateral, lateralValues(lat()), (v) => {
      const l = lat();
      l.sheathing = v.sheathing as LateralWallInput['sheathing'];
      l.nailSpacing = v.nailSpacing as LateralWallInput['nailSpacing'];
      l.openingPercent = v.openingPercent as number;
      l.diaphragm = v.diaphragm as LateralWallInput['diaphragm'];
      l.braceLeg = v.braceLeg as number;
      l.braceSize = v.braceSize as string;
      l.braceDetail = (v.braceDetail as LateralWallInput['braceDetail']) ?? 'direct';
      changed();
    }, { reset: { title: 'Lateral system' } }),
    // The wall lumber (its own form so that it has its own reset; the host sits right under the wall type and length).
    createSchemaForm(
      lumberHost,
      lumber,
      { lumber: input.stud.lumber },
      (v) => {
        input.stud.lumber = v.lumber as string;
        input.postBeam.lumber = v.lumber as string;
        changed();
      },
      { reset: { title: 'Wall lumber' } },
    ),
  );
  forms.push(baseForm); // index 10: after the forms that setInput addresses by position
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
    const notes = wallLoadNotes(d);
    if (notes.line) box.append(el('p', { class: 'ui-hint' }, notes.line));
    if (notes.thrust) box.append(el('p', { class: 'ui-hint ui-walls-thrust' }, notes.thrust));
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
    const ul = el('ul', { class: 'ui-walls-facts' });
    for (const t of assemblyFactLines(a, d)) ul.append(el('li', {}, t));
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

  function steelSection(d: WallDesign): HTMLElement[] {
    const pb = d.steelPostBeam!;
    const out: HTMLElement[] = [];
    const rec = pb.recommended;
    out.push(el('h4', { class: 'ui-heading' }, rec ? 'Lightest steel beam and post that pass' : 'Closest to passing'));
    const focus: SteelAssembly | undefined = rec?.assembly ?? pb.posts.reduce<SteelAssembly | undefined>((a, p) => (!a || p.ratio < a.ratio ? p : a), undefined);
    if (focus) {
      const ul = el('ul', { class: 'ui-walls-facts' });
      for (const t of steelAssemblyFactLines(focus, d)) ul.append(el('li', {}, t));
      out.push(ul, itemsTable(focus.items, 'Steel post and beam checks'));
    }
    const kinds = el('ul', { class: 'ui-walls-facts' });
    for (const k of ['hss', 'w'] as const) {
      if (pb.input.steel.beamShape !== 'any' && pb.input.steel.beamShape !== k) continue;
      const b = pb.bestByKind[k];
      kinds.append(el('li', {}, `${k === 'hss' ? 'Rectangular HSS' : 'W-shape'}: ${b ? `${b.beam.label}, ${trimNumber(b.beam.weightPlf, 1)} plf, on ${b.assembly.post.label} posts (${pct(b.assembly.ratio)})` : 'nothing in the list passes'}`));
    }
    out.push(el('h4', { class: 'ui-heading' }, 'Lightest by shape'), kinds);

    out.push(el('h4', { class: 'ui-heading' }, 'Steel beams tried (lightest first)'));
    const { wrap, body } = table('Steel beam alternatives', [
      { text: 'Beam' },
      { text: 'Weight (plf)', numeric: true },
      { text: 'Post' },
      { text: 'Bending', numeric: true },
      { text: 'Shear', numeric: true },
      { text: 'Deflection live / total', numeric: true },
      { text: 'Bearing and post', numeric: true },
      { text: 'Governs' },
      { text: 'Use', numeric: true },
      { text: 'Result' },
    ]);
    const find = (a: SteelAssembly, id: string): number => a.items.find((i) => i.id === id)?.ratio ?? 0;
    const conn = (a: SteelAssembly): number => Math.max(0, ...a.items.filter((i) => !['bending', 'shear', 'deflection-live', 'deflection-total'].includes(i.id)).map((i) => i.ratio));
    const shown = pb.rows.filter((r) => r.ok || r === rec || pb.rows.indexOf(r) < 40);
    for (const r of shown as SteelBeamRow[]) {
      const a = r.assembly;
      row(
        body,
        [r.beam.label, trimNumber(r.beam.weightPlf, 1), a.post.label, pct(find(a, 'bending')), pct(find(a, 'shear')), `${pct(find(a, 'deflection-live'))} / ${pct(find(a, 'deflection-total'))}`, pct(conn(a)), a.governing.label, pct(a.ratio), result(r.ok)],
        [1, 3, 4, 5, 6, 8],
        `${r.ok ? '' : 'fails'} ${r === rec ? 'selected' : ''}`.trim(),
      );
    }
    out.push(wrap, el('p', { class: 'ui-hint' }, `Each beam is shown on the lightest post that passes with it; a beam that fails is shown on the heaviest post tried. The ${shown.length} lightest beams and every beam that passes are listed (${pb.rows.length} tried).`));

    out.push(el('h4', { class: 'ui-heading' }, 'Posts under that beam'));
    const pt = table('Steel post alternatives', [{ text: 'Post' }, { text: 'Weight (plf)', numeric: true }, { text: 'Load (lb)', numeric: true }, { text: 'Column', numeric: true }, { text: 'Governs' }, { text: 'Use', numeric: true }, { text: 'Result' }]);
    for (const a of pb.posts) {
      row(pt.body, [a.post.label, trimNumber(a.post.weightPlf, 1), n0(a.postLoad), pct(find(a, 'post-column')), a.governing.label, pct(a.ratio), result(a.ok)], [1, 2, 3, 5], `${a.ok ? '' : 'fails'} ${focus && a.post.id === focus.post.id ? 'selected' : ''}`.trim());
    }
    out.push(pt.wrap);
    return out;
  }

  let builtPost: BuiltSpec | null = null;

  function render(): void {
    results.replaceChildren();
    if (!run || !truss) {
      design = null;
      results.append(el('p', { class: 'ui-empty' }, 'No wall loads yet. Build a truss and add loads.'));
      return;
    }
    design = designWall(run, truss, input, windPressure ? { windPressurePsf: windPressure } : {});
    // Wall picker options follow the truss.
    const keep = input.wall;
    wallSelect.replaceChildren(new Option('Most heavily loaded', 'auto'));
    for (const w of design.walls) wallSelect.append(new Option(w.name, w.node));
    wallSelect.value = design.walls.some((w) => w.node === keep) || keep === 'auto' ? keep : 'auto';
    input.wall = wallSelect.value;
    wallPick.hidden = design.walls.length < 2;

    // The post and beam that are built (the knee-braced frames may need a larger post or a heavier beam than gravity does): the headline, the checks and the sketch describe it.
    const shown = builtPost ? withBuiltAssembly(design, input, builtPost, windPressure) : design;
    const banner = el('div', { class: `ui-checks-banner ${shown.ok ? 'ok' : 'fails'}`, role: 'status' });
    banner.append(el('span', { class: 'ui-checks-verdict' }, shown.ok ? 'OK' : 'FAILS'), el('span', { class: 'ui-checks-headline' }, shown.summary));
    results.append(banner, loadsSection(shown));
    if (shown.stud) results.append(...studSection(shown));
    else if (shown.steelPostBeam) results.append(...steelSection(shown));
    else if (shown.postBeam) results.append(...postBeamSection(shown));
    const sketch = createWallSketch(shown);
    if (sketch) results.append(el('h4', { class: 'ui-heading' }, 'Sketch'), sketch);

    const notes = el('details', { class: 'ui-checks-help' });
    notes.append(el('summary', {}, 'Assumptions and simplifications'));
    const ul = el('ul', {});
    for (const t of design.stud?.notes ?? design.steelPostBeam?.notes ?? design.postBeam?.notes ?? []) ul.append(el('li', {}, t));
    if (design.steelPostBeam) {
      ul.append(
        el('li', {}, 'Steel: ASD (Omega) strengths of AISC 360-22; there is no load duration factor for steel, so the combination with the largest load governs.'),
        el('li', {}, 'Educational tool only: not a substitute for a sealed design.'),
      );
    } else {
      ul.append(
        el('li', {}, 'Load durations: each combination uses its own CD (dead 0.9, snow 1.15, roof live 1.25) on the allowable stresses; the combination that gives the highest use is the one reported. CD does not apply to bearing (Fc,perp).'),
        el('li', {}, 'Dry service, normal temperature, no incising. Design values are from the 2024 NDS Supplement and manufacturer data (see the data sources in the reference); some inputs are illustrative and are marked in the data files.'),
        el('li', {}, 'Educational tool only: not a substitute for a sealed design.'),
      );
    }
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
    setInput(next) {
      const n = structuredClone(next);
      input.option = n.option;
      input.wall = n.wall;
      input.wallLength = n.wallLength;
      Object.assign(input.stud, n.stud);
      Object.assign(input.postBeam, n.postBeam);
      input.postBeam.steel = { ...n.postBeam.steel };
      input.postBeam.gableEnd = gableEndOf(n.postBeam);
      forms[0]?.setValues({ option: n.option, wallLength: n.wallLength });
      forms[9]?.setValues({ lumber: n.stud.lumber });
      forms[1]?.setValues({ studSize: n.stud.size, studSpacing: String(n.stud.spacing), wallHeight: n.stud.height, wallWeight: n.stud.wallWeightPsf });
      const p = n.postBeam;
      forms[2]?.setValues({ system: p.system });
      forms[3]?.setValues({
        connection: p.connection,
        material: p.material,
        postSpecies: p.postSpecies,
        postSize: p.postSize ?? 'auto',
        boltDiameter: String(p.boltDiameter),
        notchDepth: p.notchDepth,
        lateralPercent: p.lateralPercent,
      });
      forms[4]?.setValues({ beamShape: p.steel.beamShape, grade: p.steel.grade, postSize: p.steel.postSize ?? 'auto', postWall: p.steel.postWall ?? 'auto' });
      baseForm.setValues(baseValues());
      forms[5]?.setValues({ postSpacing: p.postSpacing, postHeight: p.postHeight, liveLimit: p.liveLimit, totalLimit: p.totalLimit });
      input.postBeam.sheathing = p.sheathing ?? 'open';
      input.lateral = { ...defaultLateralInput(), ...n.lateral };
      forms[6]?.setValues({ ...gableEndOf(input.postBeam) });
      forms[7]?.setValues({ sheathing: input.postBeam.sheathing });
      forms[8]?.setValues(lateralValues(input.lateral));
      sync();
      render();
    },
    getDesign: () => design,
    setBuiltPost(post) {
      if (post?.section === builtPost?.section && post?.gravityLabel === builtPost?.gravityLabel && post?.beam?.label === builtPost?.beam?.label) return;
      builtPost = post;
      render();
    },
    setWindPressure(psf, rerender = true) {
      const next = psf && psf > 0 ? psf : null;
      if (next === windPressure) return;
      windPressure = next;
      if (rerender) render();
    },
    destroy() {
      for (const f of forms) f.destroy();
      root.remove();
    },
  };
}
