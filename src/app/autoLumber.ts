/**
 * Automatic lumber selection: for each role (top chord, bottom chord, webs) pick the cheapest size and
 * grade whose members all stay at or below a target CSI (combined stress index), whose deflection and
 * bearing pass, and whose truss plates can be sized. Uniform per role, like a truss fabricator.
 *
 * The module is pure and knows nothing about the analysis: the caller supplies `evaluate`, which runs the
 * truss with one choice per role and reports the use of capacity of every check (see Evaluation).
 *
 * Algorithm (deterministic, no randomness):
 *  1. Per role, list the allowed (size, grade) options sorted by cost = nominal width x relative grade price
 *     (src/data/lumber/prices.json; ties keep the data order).
 *  2. Start every role at its cheapest option. Evaluate. While something fails (a member over the target, deflection,
 *     bearing), move each failing role up to the next option that is stronger in every respect (bending, tension,
 *     compression, shear, stiffness, bearing) by a step that grows with how far over the target the role is.
 *     Coordinate steps of all failing roles at once keep the number of analyses small; they may overshoot.
 *  3. Walk each role back down one option at a time (the dearest role first) while everything still passes:
 *     this removes the overshoot and finds the cheapest passing option along the way.
 *  4. Check the truss plates with the final choice; if they fail, raise the strongest role at the worst joint
 *     a few times. If plates still fail the lumber choice stands and a note says so (never blocks).
 *  5. If nothing passes, the best evaluated choice (lowest worst use of capacity) is kept, with a message.
 */
import { getLumber, getLumberPrices, getLumberSizeFactor, getLumberValues, getSection, listLumber } from '@/data';
import { lumberShortLabel } from '@/data/lumberLabel';
import type { MemberRole } from '@/model/types';

export const AUTO_ROLES = ['topChord', 'bottomChord', 'web'] as const satisfies readonly MemberRole[];
export type AutoRole = (typeof AUTO_ROLES)[number];

export type AutoPool = 'conventional' | 'msr';
export type AutoSpecies = 'any' | 'spf' | 'df' | 'sp' | 'hf';

export const AUTO_SPECIES: readonly AutoSpecies[] = ['any', 'spf', 'df', 'sp', 'hf'];
export const AUTO_SPECIES_LABELS: Record<AutoSpecies, string> = {
  any: 'Any species (cheapest that passes)',
  spf: 'Spruce-Pine-Fir (SPF)',
  df: 'Douglas Fir-Larch (DF-L)',
  sp: 'Southern Pine (SP)',
  hf: 'Hem-Fir (HF)',
};
export const DEFAULT_AUTO_TARGET = 0.9;
export const MIN_AUTO_TARGET = 0.5;
export const MAX_AUTO_TARGET = 1.0;

/** Sizes tried for chords and webs (webs may also be 2x3). */
export const AUTO_CHORD_SIZES = ['2x4', '2x6', '2x8', '2x10', '2x12'] as const;
export const AUTO_WEB_SIZES = ['2x3', '2x4', '2x6', '2x8'] as const;

export interface AutoSettings {
  pool: AutoPool;
  species: AutoSpecies;
  /** Target CSI: no member may be used more than this share of its allowable stress. */
  target: number;
}

/** The automatic selection settings of a template parameter set, or null when the truss is steel or the box is not ticked. */
export function autoSettings(p: Record<string, unknown>): AutoSettings | null {
  if (p.autoLumber !== true || p.material === 'steel') return null;
  const t = typeof p.autoTarget === 'number' && Number.isFinite(p.autoTarget) ? p.autoTarget : DEFAULT_AUTO_TARGET;
  const sp = AUTO_SPECIES.find((s) => s === p.autoSpecies) ?? 'any';
  return { pool: p.autoPool === 'msr' ? 'msr' : 'conventional', species: sp, target: Math.min(MAX_AUTO_TARGET, Math.max(MIN_AUTO_TARGET, t)) };
}

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

/** Species key of a lumber record id. */
export function speciesOfLumber(id: string): AutoSpecies | null {
  if (id.startsWith('spf-')) return 'spf';
  if (id.startsWith('dfl-') || id.startsWith('df-')) return 'df';
  if (id.startsWith('sp-')) return 'sp';
  if (id.startsWith('hf-')) return 'hf';
  return null;
}

const isMsr = (id: string): boolean => /machine stress rated/i.test(getLumber(id).species);

/** Relative price of a grade (No. 2 SPF = 1). */
export function lumberPrice(id: string): number {
  const prices = getLumberPrices();
  const visual = prices.visual[id];
  if (visual !== undefined) return visual;
  if (isMsr(id)) {
    const grade = getLumber(id).grade;
    const sp = speciesOfLumber(id);
    const byGrade = prices.msrByGrade[grade] ?? 1.3;
    return byGrade * ((sp ? prices.msrSpeciesFactor[sp] : undefined) ?? 1);
  }
  return 1;
}

export interface RoleOption {
  section: string;
  lumber: string;
  /** Relative cost per foot: nominal width x relative price. */
  cost: number;
  label: string;
  /** Capacity vector: Fb S, Ft A, Fc A, Fv A, E I, Fc-perp b (adjusted by the size factors). */
  vec: number[];
}

function capacityVector(section: string, lumber: string): number[] {
  const sec = getSection(section);
  const width = Number(sec.nominal.split('x')[1]);
  const v = getLumberValues(lumber, width);
  const cf = getLumberSizeFactor(lumber, width);
  const b = sec.b;
  const d = sec.d;
  const A = b * d;
  const S = (b * d * d) / 6;
  const I = (b * d * d * d) / 12;
  return [
    (v.Fb ?? 0) * (cf?.Fb ?? 1) * S,
    (v.Ft ?? 0) * (cf?.Ft ?? 1) * A,
    (v.Fc ?? 0) * (cf?.Fc ?? 1) * A,
    (v.Fv ?? 0) * A,
    (v.E ?? 0) * I,
    (v.Fc_perp ?? 0) * b,
  ];
}

/** The lumber ids a role may use in a pool: chords from the pool; webs always visually graded (typical practice with MSR chords). */
export function lumberIdsFor(role: AutoRole, s: AutoSettings): string[] {
  const wantMsr = s.pool === 'msr' && role !== 'web';
  return listLumber()
    .filter((r) => isMsr(r.id) === wantMsr)
    .filter((r) => s.species === 'any' || speciesOfLumber(r.id) === s.species)
    .map((r) => r.id);
}

/** Every (size, grade) a role may use, cheapest first. */
export function roleOptions(role: AutoRole, s: AutoSettings): RoleOption[] {
  const sizes = role === 'web' ? AUTO_WEB_SIZES : AUTO_CHORD_SIZES;
  const out: RoleOption[] = [];
  for (const lumber of lumberIdsFor(role, s)) {
    for (const section of sizes) {
      const width = Number(section.split('x')[1]);
      out.push({ section, lumber, cost: width * lumberPrice(lumber), label: `${section} ${lumberShortLabel(lumber)}`, vec: capacityVector(section, lumber) });
    }
  }
  // Stable sort: equal costs keep the data order (sizes ascending, species in data order).
  return out.map((o, i) => ({ o, i })).sort((a, b) => a.o.cost - b.o.cost || a.i - b.i).map((x) => x.o);
}

/* ------------------------------------------------------------------ */
/* Evaluation interface                                                */
/* ------------------------------------------------------------------ */

export interface RoleChoice {
  section: string;
  lumber: string;
}

export type AutoChoice = Record<AutoRole, RoleChoice>;

export interface RoleUse {
  /** Highest member CSI of the role. */
  ratio: number;
  /** The member and its governing mode, e.g. "C3-4 (compression + bending)". */
  where: string;
  /** Sum of the lengths of the role's members, inches. */
  lengthIn: number;
}

/** A global check (deflection, bearing, plates): use of capacity (1 = at the limit) and what it is. */
export interface GlobalUse {
  ratio: number;
  text: string;
}

export interface Evaluation {
  /** The truss could not be built or analysed with this choice. */
  error?: string;
  roles: Record<AutoRole, RoleUse>;
  deflection: GlobalUse;
  bearing: GlobalUse;
  /** Only when plates were asked for and the truss has plate joints. */
  plates?: GlobalUse & { roles: AutoRole[] };
}

export type Evaluate = (choice: AutoChoice, withPlates: boolean) => Evaluation;

/* ------------------------------------------------------------------ */
/* Result                                                              */
/* ------------------------------------------------------------------ */

export interface AutoRoleResult {
  role: AutoRole;
  section: string;
  lumber: string;
  /** "2x4 SPF No.2" */
  label: string;
  /** Highest CSI of the role's members. */
  csi: number;
  /** Where that is: "C3-4 (compression + bending)". */
  governing: string;
  /** Why the role stopped at this option. */
  why: string;
  /** Board feet of the role (nominal) and relative cost (board feet x relative price). */
  boardFeet: number;
  cost: number;
  /** Options tried for the role (size and grade combinations). */
  optionsInPool: number;
}

export interface AutoLumberResult {
  settings: AutoSettings;
  /** Everything passes at the target (CSI, deflection, bearing; plates when they can be sized). */
  ok: boolean;
  /** Plates were checked and fail whatever lumber is used (or the chosen one). */
  platesFail: boolean;
  roles: Record<AutoRole, AutoRoleResult>;
  chosen: AutoChoice;
  /** One line: "Chosen automatically: TC 2x4 SPF No.2 (CSI 0.82), ...". */
  summary: string;
  /** The "no solution" message or other remarks, one sentence each. */
  notes: string[];
  /** Number of analyses used. */
  evaluations: number;
  /** The truss could not be analysed at all (the choice is the user's own). */
  error?: string;
}

const ROLE_SHORT: Record<AutoRole, string> = { topChord: 'TC', bottomChord: 'BC', web: 'Webs' };
export const AUTO_ROLE_NAME: Record<AutoRole, string> = { topChord: 'Top chord', bottomChord: 'Bottom chord', web: 'Webs' };

const f2 = (n: number): string => (Number.isFinite(n) ? n.toFixed(2) : '∞');
const EPS = 1e-9;

/* ------------------------------------------------------------------ */
/* The search                                                          */
/* ------------------------------------------------------------------ */

const MAX_UP_ROUNDS = 30;
const MAX_PLATE_ROUNDS = 3;
/** Plates this far over capacity cannot be rescued by a better grade of the same size lumber. */
const HOPELESS_PLATES = 1.6;

type Idx = Record<AutoRole, number>;

/** Geometric mean of the component ratios b / a (components that are zero in a are ignored). */
function strengthGain(a: number[], b: number[]): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i]! > 0 && b[i]! > 0) {
      sum += Math.log(b[i]! / a[i]!);
      n++;
    }
  }
  return n ? Math.exp(sum / n) : 1;
}

const dominates = (b: number[], a: number[]): boolean => b.every((x, i) => x >= a[i]! * (1 - 1e-9));

/** The next option above `from` that is at least as strong in every respect and stronger by `gain` on average; null at the top. */
function nextStronger(opts: RoleOption[], from: number, gain: number, strict?: number): number | null {
  const cur = opts[from]!.vec;
  let fallback: number | null = null;
  for (let j = from + 1; j < opts.length; j++) {
    const o = opts[j]!.vec;
    if (!dominates(o, cur)) continue;
    if (strict !== undefined && !(o[strict]! > cur[strict]! * (1 + 1e-9))) continue;
    const g = strengthGain(cur, o);
    if (g <= 1 + 1e-9) continue;
    fallback = j;
    if (g >= gain) return j;
  }
  return fallback;
}

/** How hard to step up for a role at `ratio` times the target: the average strength gain asked for. */
const gainFor = (over: number): number => Math.min(1.5, Math.max(1.04, 1 + 0.5 * (over - 1)));

function score(ev: Evaluation, target: number, ignoreBearing: boolean): number {
  if (ev.error) return Infinity;
  let worst = Math.max(ev.deflection.ratio, ignoreBearing ? 0 : ev.bearing.ratio, ev.plates?.ratio ?? 0);
  for (const r of AUTO_ROLES) worst = Math.max(worst, ev.roles[r].ratio / target);
  return worst;
}

interface Failure {
  role?: AutoRole;
  text: string;
}

function failures(ev: Evaluation, target: number, ignoreBearing: boolean): Failure[] {
  if (ev.error) return [{ text: ev.error }];
  const out: Failure[] = [];
  for (const r of AUTO_ROLES) {
    const u = ev.roles[r];
    if (u.ratio > target + EPS) out.push({ role: r, text: `${u.where} would be at CSI ${f2(u.ratio)}` });
  }
  if (ev.deflection.ratio > 1 + EPS) out.push({ text: ev.deflection.text });
  if (!ignoreBearing && ev.bearing.ratio > 1 + EPS) out.push({ text: ev.bearing.text });
  if (ev.plates && ev.plates.ratio > 1 + EPS) out.push({ text: ev.plates.text });
  return out;
}

/** Choose the lumber. `evaluate` is called with the candidate and whether plates are to be checked. */
export function selectLumber(settings: AutoSettings, evaluate: Evaluate): AutoLumberResult {
  const target = settings.target;
  const opts = {} as Record<AutoRole, RoleOption[]>;
  for (const r of AUTO_ROLES) opts[r] = roleOptions(r, settings);
  const empty = AUTO_ROLES.filter((r) => opts[r].length === 0);
  const idx: Idx = { topChord: 0, bottomChord: 0, web: 0 };
  const choiceOf = (i: Idx): AutoChoice => ({
    topChord: { section: opts.topChord[i.topChord]!.section, lumber: opts.topChord[i.topChord]!.lumber },
    bottomChord: { section: opts.bottomChord[i.bottomChord]!.section, lumber: opts.bottomChord[i.bottomChord]!.lumber },
    web: { section: opts.web[i.web]!.section, lumber: opts.web[i.web]!.lumber },
  });

  let evaluations = 0;
  const cache = new Map<string, Evaluation>();
  const run = (i: Idx, plates: boolean): Evaluation => {
    const key = `${i.topChord},${i.bottomChord},${i.web},${plates ? 1 : 0}`;
    let ev = cache.get(key);
    if (!ev) {
      // A result with plates also answers the question without them.
      ev = evaluate(choiceOf(i), plates);
      evaluations++;
      cache.set(key, ev);
    }
    return ev;
  };

  if (empty.length > 0) {
    const names = empty.map((r) => AUTO_ROLE_NAME[r].toLowerCase()).join(' and ');
    return failed(settings, `No ${poolName(settings)} lumber of the chosen species is in the data for the ${names}. Choose another species or pool.`, evaluations);
  }

  const first = run(idx, false);
  if (first.error) return failed(settings, `The truss cannot be analysed (${first.error}), so lumber cannot be chosen.`, evaluations);

  let best: { idx: Idx; score: number } = { idx: { ...idx }, score: score(first, target, false) };
  const capped: Partial<Record<AutoRole, boolean>> = {};
  /** Per role, what failed at an option index (from the evaluations): the "why" of the stop. */
  const failAt: Record<AutoRole, Map<number, string>> = { topChord: new Map(), bottomChord: new Map(), web: new Map() };

  // 2. Up: raise every failing role until everything passes.
  let ev = first;
  /** The bearing cannot be passed with any grade of the pool (it depends on the wall plate length): it stops steering the choice. */
  let ignoreBearing = false;
  let bearingText = '';
  for (let round = 0; round < MAX_UP_ROUNDS; round++) {
    const bad = failures(ev, target, ignoreBearing);
    if (bad.length === 0) break;
    const before = { ...idx };
    const wasIgnoring = ignoreBearing;
    const raise = (r: AutoRole, gain: number): void => {
      if (capped[r]) return;
      const j = nextStronger(opts[r], idx[r], gain);
      if (j === null) capped[r] = true;
      else idx[r] = j;
    };
    for (const f of bad) {
      if (!f.role) continue;
      failAt[f.role].set(idx[f.role], f.text);
      raise(f.role, gainFor(ev.roles[f.role].ratio / target));
    }
    // Deflection: stiffer chords. Bearing: the bottom chord (wood crushing under the wall plate).
    if (ev.deflection.ratio > 1 + EPS && AUTO_ROLES.every((r) => idx[r] === before[r])) {
      const chord: AutoRole = ev.roles.topChord.ratio > ev.roles.bottomChord.ratio ? 'topChord' : 'bottomChord';
      raise(capped[chord] ? (chord === 'topChord' ? 'bottomChord' : 'topChord') : chord, 1.1);
    }
    if (!ignoreBearing && ev.bearing.ratio > 1 + EPS && idx.bottomChord === before.bottomChord) {
      // Only a grade with more bearing strength (Fc-perp) helps; the size does not.
      const j = capped.bottomChord ? null : nextStronger(opts.bottomChord, idx.bottomChord, 1.0001, 5);
      if (j === null) {
        ignoreBearing = true;
        bearingText = ev.bearing.text;
      } else idx.bottomChord = j;
    }
    if (AUTO_ROLES.every((r) => idx[r] === before[r])) {
      if (ignoreBearing && !wasIgnoring) continue;
      break;
    }
    const next = run(idx, false);
    if (next.error) {
      // Too big to build (heel or panel geometry): go back and do not raise those roles again.
      for (const r of AUTO_ROLES) if (idx[r] !== before[r]) capped[r] = true;
      Object.assign(idx, before);
      if (AUTO_ROLES.every((r) => capped[r])) break;
      continue;
    }
    ev = next;
    const sc = score(ev, target, ignoreBearing);
    if (sc < best.score - 1e-12) best = { idx: { ...idx }, score: sc };
  }

  const feasible = failures(ev, target, ignoreBearing).length === 0;
  if (!feasible) return noSolution(settings, opts, best.idx, run, () => evaluations, target, ignoreBearing);

  // 3. Down: the dearest role first; binary search for the cheapest passing option below the current one
  // (strength rises with cost, nearly monotonically), starting above the highest option known to fail.
  const order = AUTO_ROLES.map((r) => ({ r, cost: ev.roles[r].lengthIn * opts[r][idx[r]]!.cost })).sort((a, b) => b.cost - a.cost);
  for (const { r } of order) {
    let lo = Math.max(-1, ...[...failAt[r].keys()].filter((k) => k < idx[r]));
    let hi = idx[r];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      const e = run({ ...idx, [r]: mid }, false);
      const bad = failures(e, target, ignoreBearing);
      if (bad.length === 0) {
        hi = mid;
        ev = e;
      } else {
        lo = mid;
        failAt[r].set(mid, (bad.find((f) => f.role === r) ?? bad[0]!).text);
      }
    }
    idx[r] = hi;
  }
  ev = run(idx, false);

  // 4. Plates.
  let final = run(idx, true);
  let platesFail = false;
  const platesBad = (e: Evaluation): boolean => e.plates !== undefined && e.plates.ratio > 1 + EPS;
  if (platesBad(final) && final.plates!.ratio <= HOPELESS_PLATES) {
    const keep = { ...idx };
    let fixed = false;
    for (let k = 0; k < MAX_PLATE_ROUNDS && !fixed; k++) {
      const cand = [...final.plates!.roles].sort((a, b) => final.roles[b].ratio - final.roles[a].ratio);
      let moved = false;
      for (const r of cand) {
        const j = nextStronger(opts[r], idx[r], 1.04);
        if (j !== null) {
          idx[r] = j;
          moved = true;
          break;
        }
      }
      if (!moved) break;
      const e = run(idx, true);
      if (e.error) break;
      final = e;
      fixed = !platesBad(e) && failures(e, target, ignoreBearing).length === 0;
    }
    if (!fixed) {
      // Plates cannot be made to pass by the lumber alone: keep the choice from before the plate rounds.
      Object.assign(idx, keep);
      final = run(idx, true);
      platesFail = true;
    }
  } else if (platesBad(final)) platesFail = true;
  const platesText = platesFail && final.plates ? final.plates.text : '';
  const notes: string[] = [];
  if (ignoreBearing) notes.push(`${bearingText[0]!.toUpperCase()}${bearingText.slice(1)}. No grade in the pool fixes this; use a longer bearing (wall plate), see the Checks tab.`);
  if (platesFail) notes.push(`${platesText[0]!.toUpperCase()}${platesText.slice(1)}. The truss plates cannot be made to pass by changing the lumber alone; the lumber choice is kept (see the Checks tab).`);
  return build(settings, opts, idx, final, evaluations, true, platesFail, notes, failAt, target);
}

const emptyFails = (): Record<AutoRole, Map<number, string>> => ({ topChord: new Map(), bottomChord: new Map(), web: new Map() });

function poolName(s: AutoSettings): string {
  return s.pool === 'msr' ? 'machine stress rated' : 'conventional';
}

function failed(settings: AutoSettings, message: string, evaluations: number): AutoLumberResult {
  const empty = { section: '', lumber: '', label: '', csi: 0, governing: '', why: '', boardFeet: 0, cost: 0, optionsInPool: 0 };
  return {
    settings,
    ok: false,
    platesFail: false,
    roles: { topChord: { role: 'topChord', ...empty }, bottomChord: { role: 'bottomChord', ...empty }, web: { role: 'web', ...empty } },
    chosen: { topChord: { section: '', lumber: '' }, bottomChord: { section: '', lumber: '' }, web: { section: '', lumber: '' } },
    summary: message,
    notes: [message],
    evaluations,
    error: message,
  };
}

function noSolution(
  settings: AutoSettings,
  opts: Record<AutoRole, RoleOption[]>,
  idx: Idx,
  run: (i: Idx, plates: boolean) => Evaluation,
  evaluationsSoFar: () => number,
  target: number,
  ignoreBearing: boolean,
): AutoLumberResult {
  const ev = run(idx, false);
  const evaluations = evaluationsSoFar();
  const bad = failures(ev, target, ignoreBearing);
  const hint =
    settings.pool === 'conventional'
      ? 'try machine stress rated lumber, a smaller truss spacing, or more webs'
      : 'try a smaller truss spacing, a different truss type, or more webs';
  const best = AUTO_ROLES.map((r) => `${ROLE_SHORT[r]} ${opts[r][idx[r]]!.label} (CSI ${f2(ev.roles[r].ratio)})`).join(', ');
  const why = bad.map((b) => b.text).slice(0, 3).join('; ');
  const message = `No ${poolName(settings)} lumber meets CSI ${f2(target)} — the best is ${best}; ${why}. ${hint[0]!.toUpperCase()}${hint.slice(1)}.`;
  const out = build(settings, opts, idx, ev, evaluations, false, false, [message], emptyFails(), target);
  return { ...out, summary: message };
}

function build(
  settings: AutoSettings,
  opts: Record<AutoRole, RoleOption[]>,
  idx: Idx,
  ev: Evaluation,
  evaluations: number,
  ok: boolean,
  platesFail: boolean,
  notes: string[],
  failAt: Record<AutoRole, Map<number, string>>,
  target: number,
): AutoLumberResult {
  const roles = {} as Record<AutoRole, AutoRoleResult>;
  const chosen = {} as AutoChoice;
  for (const r of AUTO_ROLES) {
    const o = opts[r][idx[r]]!;
    const u = ev.roles[r];
    const width = Number(o.section.split('x')[1]);
    const boardFeet = (2 * width * u.lengthIn) / 144;
    const why = !ok
      ? `the strongest choice tried; ${u.where} is at CSI ${f2(u.ratio)}`
      : idx[r] === 0
        ? `the cheapest option in the pool already passes; ${u.where} governs at CSI ${f2(u.ratio)}`
        : failAt[r].get(idx[r] - 1)
          ? `${u.where} governs at CSI ${f2(u.ratio)}; the next cheaper choice (${opts[r][idx[r] - 1]!.label}) fails: ${failAt[r].get(idx[r] - 1)!}`
          : `${u.where} governs at CSI ${f2(u.ratio)} (target ${f2(target)})`;
    roles[r] = {
      role: r,
      section: o.section,
      lumber: o.lumber,
      label: o.label,
      csi: u.ratio,
      governing: u.where,
      why,
      boardFeet,
      cost: boardFeet * lumberPrice(o.lumber),
      optionsInPool: opts[r].length,
    };
    chosen[r] = { section: o.section, lumber: o.lumber };
  }
  const summary = `Chosen automatically (target CSI ${f2(target)}): ${AUTO_ROLES.map((r) => `${ROLE_SHORT[r]} ${roles[r].label} (CSI ${f2(roles[r].csi)})`).join(', ')}`;
  return { settings, ok, platesFail, roles, chosen, summary, notes, evaluations };
}
