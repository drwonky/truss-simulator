/**
 * Foundation design: strip footings under wall lines, then under the posts either a continuous footing with a stem wall
 * along each post line (the default), a spread footing (pad) at every post, or a round pier in a cardboard form at every
 * post; hold-down pads where a strip cannot hold the uplift. Inputs come from the lateral system (BaseReactions) and the
 * connector design (FoundationConnector[]); the output is FootingShape[] for the 3D view plus the checks, quantities and
 * a global equilibrium check.
 */
import type { BaseReactionPoint, BaseReactions, BuildingGeometry, FoundationConnector, LoadsByType, SeismicDesignCategory } from '../contract';
import { sumLoads } from './combos';
import { soilClass } from './codes';
import { FOOTING_MINIMUMS, TUBE_DIAMETERS, TUBE_STOCK_LENGTH, type FootingMinimums } from './codes2';
import { designBeam } from './beam';
import { lineLength, lineOfPoint, makeCtx, type Ctx } from './common';
import { designPier } from './pier';
import { designPad } from './spread';
import { designStrip } from './strip';
import { DEFAULT_FOUNDATION_INPUT, type FoundationDesignOptions, type FoundationInput, type FoundationResult, type FootingDesign, type MinimumsId, type PierFooting, type SoilClassId } from './types';

/** The input with the four soil numbers filled in from an IBC Table 1806.2 class (a 'custom' class keeps the numbers as they are). */
export function withSoilClass(input: FoundationInput, id: SoilClassId): FoundationInput {
  const c = soilClass(id);
  if (!c || id === 'custom') return { ...input, soilClass: id };
  return { ...input, soilClass: id, soilBearing: c.bearingPsf, friction: c.friction, cohesion: c.cohesionPsf, passivePsfPerFt: c.lateralPsfPerFt };
}

/** Fill in defaults and clamp a (possibly partial or saved) input. A saved 'grade-beam' type becomes the continuous footing. */
export function normalizeFoundationInput(raw: Partial<FoundationInput> | undefined): FoundationInput {
  const d = DEFAULT_FOUNDATION_INPUT;
  const r = (raw ?? {}) as Partial<FoundationInput> & { type?: string };
  const num = (v: unknown, def: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  const type: FoundationInput['type'] = r.type === 'strip-and-spread' ? 'strip-and-spread' : r.type === 'sonotube' ? 'sonotube' : r.type === 'continuous' || r.type === 'grade-beam' ? 'continuous' : d.type;
  const tube = typeof r.tubeDiameter === 'number' && TUBE_DIAMETERS.includes(r.tubeDiameter) ? r.tubeDiameter : 0;
  const pierFootings: PierFooting[] = ['auto', 'none', 'pad', 'bell'];
  return {
    fc: r.fc === 4000 || r.fc === 5000 ? r.fc : 3000,
    rebarGrade: 60,
    soilClass: (['crystalline-rock', 'sedimentary-rock', 'gravel', 'sand', 'clay', 'custom'] as const).includes(r.soilClass as SoilClassId) ? (r.soilClass as SoilClassId) : d.soilClass,
    soilBearing: num(r.soilBearing, d.soilBearing, 500, 20000),
    frostDepth: num(r.frostDepth, d.frostDepth, 0, 96),
    reveal: num(r.reveal, d.reveal, 0, 48),
    soilUnitWeight: num(r.soilUnitWeight, d.soilUnitWeight, 60, 150),
    friction: num(r.friction, d.friction, 0, 1),
    cohesion: num(r.cohesion, d.cohesion, 0, 2000),
    passivePsfPerFt: num(r.passivePsfPerFt, d.passivePsfPerFt, 0, 2000),
    soilWedge: r.soilWedge === true,
    stemJoint: r.stemJoint === true,
    type,
    minimums: r.minimums === 'irc' || r.minimums === 'aci' ? r.minimums : 'auto',
    subgradeModulus: num(r.subgradeModulus, d.subgradeModulus, 0, 2000),
    tubeDiameter: tube,
    pierFooting: pierFootings.includes(r.pierFooting as PierFooting) ? (r.pierFooting as PierFooting) : d.pierFooting,
    skinFriction: num(r.skinFriction, d.skinFriction, 0, 1000),
    pierConstrained: r.pierConstrained === true,
  };
}

/**
 * The footing minimums in force. 'auto': the IRC prescriptive minimums for a wood-framed building (light-frame
 * construction, within the scope of the IRC for detached houses and townhouses of up to three stories, here taken as
 * the convention for one- and two-story wood buildings); the ACI 318 plain concrete minimums for a steel-framed one
 * (a steel post-and-beam building with seismic frames is engineered, outside the IRC prescriptive scope).
 */
export function resolveMinimums(setting: FoundationInput['minimums'], material: 'wood' | 'steel' | undefined, sdc: SeismicDesignCategory): { id: MinimumsId; mins: FootingMinimums; reason: string } {
  const steel = material === 'steel';
  const id: MinimumsId = setting === 'irc' ? 'irc' : setting === 'aci' ? 'aci' : steel ? 'aci' : 'irc';
  const how = setting === 'auto' ? (steel ? 'Automatic: a steel-framed building is engineered, outside the IRC prescriptive scope (light-frame construction), so ACI 318 / IBC minimums apply.' : 'Automatic: a wood-framed (light-frame) building of one or two stories is within the IRC prescriptive scope, so the IRC minimums apply.') : 'Chosen in the settings.';
  let reason = how;
  if (id === 'irc' && steel) reason += ' The IRC applies to light-frame construction: a steel frame is outside its scope.';
  if (id === 'irc' && (sdc === 'E' || sdc === 'F')) reason += ` SDC ${sdc} is outside the seismic scope of the IRC (R301.2.2): the engineer of record decides.`;
  return { id, mins: FOOTING_MINIMUMS[id], reason };
}

/** Cluster values within tol. */
function cluster(points: BaseReactionPoint[], key: (p: BaseReactionPoint) => number, tol: number): BaseReactionPoint[][] {
  const sorted = points.slice().sort((a, b) => key(a) - key(b));
  const out: BaseReactionPoint[][] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(key(p) - key(last[0]!)) <= tol) last.push(p);
    else out.push([p]);
  }
  return out;
}

/** Post lines: groups of two or more posts sharing an x or a y (within 6 in), each post in one group. */
export function postLines(posts: BaseReactionPoint[]): BaseReactionPoint[][] {
  const candidates = [...cluster(posts, (p) => p.x, 6), ...cluster(posts, (p) => p.y, 6)].filter((g) => g.length >= 2).sort((a, b) => b.length - a.length);
  const taken = new Set<string>();
  const out: BaseReactionPoint[][] = [];
  for (const g of candidates) {
    const free = g.filter((p) => !taken.has(p.id));
    if (free.length < 2) continue;
    for (const p of free) taken.add(p.id);
    out.push(free);
  }
  return out;
}

function addLoads(into: LoadsByType, l: LoadsByType): void {
  const s = sumLoads([into, l]);
  for (const k of Object.keys(into) as (keyof LoadsByType)[]) delete into[k];
  Object.assign(into, s);
}

/** A copy of a footing designed for another post with the same loads and connectors, at this post. */
function relocate(f: FootingDesign, id: string, label: string, p: BaseReactionPoint): FootingDesign {
  const c = structuredClone(f);
  c.id = id;
  c.label = label;
  c.carries = [p.id];
  c.shape = { ...c.shape, id, x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  return c;
}

export function designFoundation(
  inputRaw: FoundationInput,
  reactions: BaseReactions,
  connectors: FoundationConnector[],
  geometry?: BuildingGeometry,
  options: FoundationDesignOptions = {},
): FoundationResult {
  const input = normalizeFoundationInput(inputRaw);
  const sdc: SeismicDesignCategory = options.sdc ?? 'B';
  const minimums = resolveMinimums(input.minimums, geometry?.wallMaterial, sdc);
  const ctx: Ctx = makeCtx(input, sdc, options.SDS ?? 0, minimums.mins);
  const footings: FootingDesign[] = [];
  const warnings: string[] = [];

  const lines = reactions.lines;
  const strips: Map<string, BaseReactionPoint[]> = new Map(lines.map((l) => [l.id, []]));
  const free: BaseReactionPoint[] = [];
  for (const p of reactions.points) {
    const l = lineOfPoint(p, lines);
    if (l) strips.get(l.id)!.push(p);
    else free.push(p);
  }

  // Strip footings, with hold-down pads where the strip cannot hold the uplift.
  const padPoints: { p: BaseReactionPoint; alsoIds: string[]; strip: { weightPlf: number; deadPlf: number; leff: number } | undefined }[] = [];
  for (const l of lines) {
    const pts = strips.get(l.id)!;
    const out = designStrip(l, pts, connectors, ctx);
    footings.push(out.footing);
    for (const id of out.padPointIds) padPoints.push({ p: pts.find((q) => q.id === id)!, alsoIds: [l.id], strip: out.padInfo.get(id) });
  }
  for (const f of padPoints) {
    footings.push(designPad({ id: `pad-${f.p.id}`, label: `Hold-down pad at ${f.p.id}`, point: f.p, moment: options.moments?.[f.p.id], connectors, alsoIds: f.alsoIds, strip: f.strip }, ctx));
  }

  // Posts: continuous footings under post lines, pads, or tube piers.
  const posts = free.filter((p) => p.kind === 'post');
  const others = free.filter((p) => p.kind !== 'post');
  const groups = postLines(posts);
  const grouped = new Set(groups.flat().map((p) => p.id));
  const cache = new Map<string, FootingDesign>();
  const key = (kind: string, p: BaseReactionPoint): string =>
    JSON.stringify([kind, p.loads, p.loadsReversed ?? null, options.moments?.[p.id] ?? null, connectors.filter((c) => c.at === p.id).map((c) => [c.embedment, c.footprint, c.edge ?? null, c.caMin ?? null, c.rodRadius ?? null])]);
  const makePad = (p: BaseReactionPoint): FootingDesign => {
    const id = `pad-${p.id}`;
    const label = `Spread footing at ${p.id}`;
    const k = key('pad', p);
    const hit = cache.get(k);
    if (hit) return relocate(hit, id, label, p);
    const f = designPad({ id, label, point: p, moment: options.moments?.[p.id], connectors }, ctx);
    cache.set(k, f);
    return f;
  };
  const makePier = (p: BaseReactionPoint): FootingDesign => {
    const id = `pier-${p.id}`;
    const label = `Tube pier at ${p.id}`;
    const k = key('pier', p);
    const hit = cache.get(k);
    if (hit) return relocate(hit, id, label, p);
    const f = designPier({ id, label, point: p, moment: options.moments?.[p.id], connectors }, ctx);
    cache.set(k, f);
    return f;
  };
  const post = input.type === 'sonotube' ? makePier : makePad;
  let beamNo = 0;
  const makeBeam = (g: BaseReactionPoint[]): FootingDesign => {
    beamNo += 1;
    const alongX = Math.abs(g[0]!.x - g[g.length - 1]!.x) >= Math.abs(g[0]!.y - g[g.length - 1]!.y);
    const at = alongX ? g[0]!.y : g[0]!.x;
    return designBeam({ id: `beam-${beamNo}`, label: `Continuous footing along ${alongX ? 'x' : 'y'} at ${alongX ? 'y' : 'x'} = ${(at / 12).toFixed(1)} ft`, points: g, connectors }, ctx);
  };
  for (const g of groups) {
    if (input.type === 'continuous') {
      footings.push(makeBeam(g));
      continue;
    }
    const pads = g.map(post);
    const alongX = Math.abs(g[0]!.x - g[g.length - 1]!.x) >= Math.abs(g[0]!.y - g[g.length - 1]!.y);
    const order = g.map((_, i) => i).sort((a, b) => (alongX ? g[a]!.x - g[b]!.x : g[a]!.y - g[b]!.y));
    let touching = false;
    for (let i = 1; i < order.length; i++) {
      const a = g[order[i - 1]!]!;
      const b = g[order[i]!]!;
      const gap = (alongX ? b.x - a.x : b.y - a.y) - (pads[order[i - 1]!]!.dims.width + pads[order[i]!]!.dims.width) / 2;
      if (gap < 6) touching = true;
    }
    if (touching) {
      warnings.push(`The ${input.type === 'sonotube' ? 'piers' : 'pads'} along ${alongX ? 'y' : 'x'} = ${((alongX ? g[0]!.y : g[0]!.x) / 12).toFixed(1)} ft would overlap or leave less than 6 in between: a continuous footing is used instead.`);
      footings.push(makeBeam(g));
    } else footings.push(...pads);
  }
  for (const p of posts) if (!grouped.has(p.id)) footings.push(post(p));
  for (const p of others) footings.push(post(p));

  // Global equilibrium: every applied load is carried by exactly one footing.
  const applied = sumLoads([...reactions.points.map((p) => p.loads), ...lines.map((l) => sumLoads([l.loadsPlf], lineLength(l) / 12))]);
  const carried: LoadsByType = {};
  for (const f of footings) addLoads(carried, f.loads);
  let maxError = 0;
  for (const k of new Set([...Object.keys(applied), ...Object.keys(carried)]) as Set<keyof LoadsByType>) {
    const a = applied[k] ?? { fx: 0, fy: 0, fz: 0 };
    const c = carried[k] ?? { fx: 0, fy: 0, fz: 0 };
    maxError = Math.max(maxError, Math.abs(a.fx - c.fx), Math.abs(a.fy - c.fy), Math.abs(a.fz - c.fz));
  }

  const ok = footings.every((f) => f.ok);
  for (const f of footings) if (!f.ok) warnings.push(`${f.label}: ${f.checks.filter((c) => !c.ok).map((c) => c.name).join('; ')}.`);
  const cls = soilClass(input.soilClass);
  if (cls && input.soilClass !== 'custom' && input.soilBearing > cls.bearingPsf) warnings.push(`The soil bearing of ${input.soilBearing} psf is above the IBC 1806.2 presumptive value of ${cls.bearingPsf} psf for this class: it needs a geotechnical report.`);
  if (minimums.id === 'irc' && (geometry?.wallMaterial === 'steel' || sdc === 'E' || sdc === 'F')) warnings.push(`IRC minimums chosen for ${geometry?.wallMaterial === 'steel' ? 'a steel-framed building' : `SDC ${sdc}`}: ${geometry?.wallMaterial === 'steel' ? 'outside the light-frame scope of the IRC' : 'outside the seismic scope of the IRC (R301.2.2)'}; the engineer of record decides.`);
  if (input.soilBearing < 1500) warnings.push('Soil bearing below 1,500 psf: the building official may require a soils investigation (IRC R401.4.1).');
  const strip = footings.filter((f) => f.kind === 'strip').length;
  const pads = footings.filter((f) => f.kind === 'spread').length;
  const beams = footings.filter((f) => f.kind === 'grade-beam').length;
  const piers = footings.filter((f) => f.kind === 'pier').length;
  const notes: string[] = [
    `Concrete f'c ${input.fc} psi, Grade 60 bars, ACI 318-19 (the edition IBC 2024 adopts). Presumptive soil values from IBC 2024 Table 1806.2; not a geotechnical report.${geometry ? ` The building is ${(geometry.span / 12).toFixed(0)} ft by ${(geometry.length / 12).toFixed(0)} ft.` : ''}`,
    `Footing minimums: ${minimums.mins.label}. ${minimums.reason}`,
    'ASCE 7-22 ASD combinations for bearing, uplift and sliding (no one-third increase); strength combinations for the concrete.',
    'No frost-protected shallow foundations, no expansive or collapsible soils, no groundwater, level site.',
  ];
  const high = sdc === 'D' || sdc === 'E' || sdc === 'F';
  if (high) {
    if (beams > 0) notes.push(`SDC ${sdc}: the continuous footings along the post lines are the footing ties of ASCE 7-22 12.13; their bars carry the tie force SDS/10 x the larger factored post load in tension. The closed ties and the ln/20 size of ACI 318-19 18.13.3 are for grade beams that tie separate footings or pile caps together, so they are not applied to a continuous footing (judgment, see the foundation checks reference).`);
    if (pads + piers > 0) warnings.push(`SDC ${sdc}: isolated ${piers > 0 && pads === 0 ? 'piers' : 'footings'} must be tied together (ASCE 7-22 12.13): use the continuous footing along the walls, or add grade beams or ties designed by the engineer of record.`);
  }

  // Cardboard forms: one tube per pier, cut from 12 ft stock.
  const byDia = new Map<number, number[]>();
  for (const f of footings) if (f.pier) byDia.set(f.pier.diameter, [...(byDia.get(f.pier.diameter) ?? []), f.pier.tubeLength]);
  const tubes = [...byDia.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([diameter, lens]) => {
      const total = lens.reduce((a, b) => a + b, 0);
      return { diameter, pieces: lens.reduce((a, l) => a + Math.max(1, Math.ceil(l / TUBE_STOCK_LENGTH)), 0), totalLengthIn: total, stockLengths: Math.ceil(total / TUBE_STOCK_LENGTH) };
    });
  return {
    input,
    fy: ctx.fy,
    footings,
    shapes: footings.map((f) => f.shape),
    totals: {
      concreteCuYd: footings.reduce((a, f) => a + f.concreteCuYd, 0),
      rebarLb: footings.reduce((a, f) => a + f.rebarLb, 0),
      footings: footings.length,
      strips: strip,
      pads,
      beams,
      piers,
    },
    tubes,
    minimums: { id: minimums.id, label: minimums.mins.label, reason: minimums.reason },
    equilibrium: { applied, carried, maxError },
    ok,
    ratio: footings.reduce((m, f) => Math.max(m, f.ratio), 0),
    notes,
    warnings,
    sdc,
  };
}
