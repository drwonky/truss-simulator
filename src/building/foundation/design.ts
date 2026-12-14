/**
 * Foundation design: strip footings under wall lines, spread footings at posts, hold-down pads where a
 * strip cannot hold the uplift, and grade beams under post lines (chosen, or forced where the pads would
 * touch). Inputs come from the lateral system (BaseReactions) and the connector design (FoundationConnector[]);
 * the output is FootingShape[] for the 3D view plus the checks, quantities and a global equilibrium check.
 */
import type { BaseReactionPoint, BaseReactions, BuildingGeometry, FoundationConnector, LoadsByType, SeismicDesignCategory } from '../contract';
import { sumLoads } from './combos';
import { soilClass } from './codes';
import { designBeam } from './beam';
import { lineLength, lineOfPoint, makeCtx, type Ctx } from './common';
import { designPad } from './spread';
import { designStrip } from './strip';
import { DEFAULT_FOUNDATION_INPUT, type FoundationDesignOptions, type FoundationInput, type FoundationResult, type FootingDesign, type SoilClassId } from './types';

/** The input with the four soil numbers filled in from an IBC Table 1806.2 class (a 'custom' class keeps the numbers as they are). */
export function withSoilClass(input: FoundationInput, id: SoilClassId): FoundationInput {
  const c = soilClass(id);
  if (!c || id === 'custom') return { ...input, soilClass: id };
  return { ...input, soilClass: id, soilBearing: c.bearingPsf, friction: c.friction, cohesion: c.cohesionPsf, passivePsfPerFt: c.lateralPsfPerFt };
}

/** Fill in defaults and clamp a (possibly partial or saved) input. */
export function normalizeFoundationInput(raw: Partial<FoundationInput> | undefined): FoundationInput {
  const d = DEFAULT_FOUNDATION_INPUT;
  const r = raw ?? {};
  const num = (v: unknown, def: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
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
    type: r.type === 'grade-beam' ? 'grade-beam' : 'strip-and-spread',
  };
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

export function designFoundation(
  inputRaw: FoundationInput,
  reactions: BaseReactions,
  connectors: FoundationConnector[],
  geometry?: BuildingGeometry,
  options: FoundationDesignOptions = {},
): FoundationResult {
  const input = normalizeFoundationInput(inputRaw);
  const sdc: SeismicDesignCategory = options.sdc ?? 'B';
  const ctx: Ctx = makeCtx(input, sdc, options.SDS ?? 0);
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

  // Posts: pads, or grade beams under post lines.
  const posts = free.filter((p) => p.kind === 'post');
  const others = free.filter((p) => p.kind !== 'post');
  const groups = postLines(posts);
  const grouped = new Set(groups.flat().map((p) => p.id));
  const makePad = (p: BaseReactionPoint): FootingDesign => designPad({ id: `pad-${p.id}`, label: `Spread footing at ${p.id}`, point: p, moment: options.moments?.[p.id], connectors }, ctx);
  let beamNo = 0;
  const makeBeam = (g: BaseReactionPoint[]): FootingDesign => {
    beamNo += 1;
    const alongX = Math.abs(g[0]!.x - g[g.length - 1]!.x) >= Math.abs(g[0]!.y - g[g.length - 1]!.y);
    const at = alongX ? g[0]!.y : g[0]!.x;
    return designBeam({ id: `beam-${beamNo}`, label: `Grade beam along ${alongX ? 'x' : 'y'} at ${alongX ? 'y' : 'x'} = ${(at / 12).toFixed(1)} ft`, points: g, connectors }, ctx);
  };
  for (const g of groups) {
    if (input.type === 'grade-beam') {
      footings.push(makeBeam(g));
      continue;
    }
    const pads = g.map(makePad);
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
      warnings.push(`The pads along ${alongX ? 'y' : 'x'} = ${((alongX ? g[0]!.y : g[0]!.x) / 12).toFixed(1)} ft would overlap or leave less than 6 in between: a grade beam is used instead.`);
      footings.push(makeBeam(g));
    } else footings.push(...pads);
  }
  for (const p of posts) if (!grouped.has(p.id)) footings.push(makePad(p));
  for (const p of others) footings.push(makePad(p));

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
  if (input.soilBearing < 1500) warnings.push('Soil bearing below 1,500 psf: the building official may require a soils investigation (IRC R401.4.1).');
  if (sdc === 'D' || sdc === 'E' || sdc === 'F') warnings.push(`SDC ${sdc}: grade beams carry the ACI 318-19 18.13.3 tie detailing as recalled (not verified against the standard); tie the footings together per ASCE 7-22 12.13 as the engineer of record requires.`);
  const strip = footings.filter((f) => f.kind === 'strip').length;
  const pads = footings.filter((f) => f.kind === 'spread').length;
  const beams = footings.filter((f) => f.kind === 'grade-beam').length;
  const sizeNote = geometry ? ` The building is ${(geometry.span / 12).toFixed(0)} ft by ${(geometry.length / 12).toFixed(0)} ft.` : '';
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
    },
    equilibrium: { applied, carried, maxError },
    ok,
    ratio: footings.reduce((m, f) => Math.max(m, f.ratio), 0),
    notes: [
      `Concrete f'c ${input.fc} psi, Grade 60 bars, ACI 318-19 (the edition IBC 2024 adopts). Presumptive soil values from IBC 2024 Table 1806.2; not a geotechnical report.${sizeNote}`,
      'ASCE 7-22 ASD combinations for bearing, uplift and sliding (no one-third increase); strength combinations for the concrete.',
      'No frost-protected shallow foundations, no expansive or collapsible soils, no groundwater, level site.',
    ],
    warnings,
    sdc,
  };
}
