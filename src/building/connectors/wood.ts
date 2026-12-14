/**
 * Wood connector selection from the Simpson Strong-Tie catalog (src/data/connectors) for the building reactions.
 *
 * For each reaction point, wall line and truss bearing the lightest catalog item (lowest tabulated primary capacity) whose
 * allowable load covers the ASD demand in every direction is chosen. Demands are the ASCE 7-22 2.4.1 ASD combinations
 * (0.6W, 0.7E, with 0.6D + 0.6W and 0.6D + 0.7E for uplift), evaluated for the reaction and its sign-reversed twin. Allowable
 * loads are the 160 column for wind and earthquake combinations (the tabulated value, no further increase); for other
 * combinations the 160 value is divided by 1.6 and multiplied by the duration factor CD of the combination. Values
 * marked "fixed" (anchor bolts, post-base downloads, column bases) are never adjusted.
 *
 *  - Hold-down (shear wall ends):       HDUE / HDU / HTT / DTT by the largest uplift (post size respected), plus the lightest SSTB / SB
 *                                        anchor bolt of the right diameter whose tabulated tension load (wind, SDC A-B or SDC C-F column,
 *                                        end-of-wall location) covers the demand.
 *  - Post base (posts):                  ABA / ABU / CBSQ for the post size: uplift and download from the catalog; the anchor rod is
 *                                        sized by ACI 318-19 Chapter 17 (aci.ts) for the strength-level tension and shear.
 *  - Truss to wall:                      hurricane ties (H series) and twist straps (LTS / MTS / HTS) for the uplift, with F1 / F2; where a tie
 *                                        does not cover the lateral demand a lateral clip (A35 / LTP4) is added. The combined demand uses
 *                                        Simpson's Unity Equation or the 75% rule (the smaller result).
 *  - Sill (stud walls, per line):         1/2 in, 5/8 in, 3/4 in anchor bolts or MASA mudsill anchors at a spacing; bolts by NDS 12.3 yield limit
 *                                        equations (perpendicular to grain) with the ACI 318-19 Chapter 17 checks; IRC R403.1.6 minimums
 *                                        (1/2 in bolts 6 ft o.c. maximum, within 12 in of the ends, 7 in embedment).
 * When nothing in the catalog works the row says "No catalog connector".
 */
import type { BaseReactionLine, BaseReactionPoint, FoundationConnector, LoadsByType } from '../contract';
import { CONNECTOR_CATALOG, catalogProducts, productSource, type CatalogProduct, type DirectionalValue, type FastenerSpec, type LoadDirection, type ProductVariant, type AnchorData, type SillAnchorData } from '@/data/connectors';
import { ANCHOR_STEELS, checkAnchorGroup, solveEmbedment, type AnchorSteel } from './aci';
import { asdCombos, comboDemands, strengthCombos, type ComboDemand } from './combos';
import type { ConnectorOptions, ConnectorRow, DirectionCheck, TrussBearing } from './types';

export const NO_CATALOG = 'No catalog connector';

/* ------------------------------------------------------------------ */
/* Allowable loads                                                     */
/* ------------------------------------------------------------------ */

export function sdcColumnIsSeismicCF(opts: ConnectorOptions): boolean {
  if (opts.sdc === 'A' || opts.sdc === 'B') return false;
  if (opts.sdc === 'C' && opts.detachedDwelling) return false;
  return true;
}

export interface AllowableResult {
  value: number;
  /** The SPF/HF value was not tabulated: the 0.86 factor was applied to the DF/SP value. */
  assumed: boolean;
}

/** Allowable load (lb) of a catalog direction for the species and the combination (duration, SDC column). */
export function allowableLoad(v: DirectionalValue, opts: Pick<ConnectorOptions, 'species' | 'sdc' | 'detachedDwelling'>, d: ComboDemand): AllowableResult {
  const cf = sdcColumnIsSeismicCF({ ...opts, material: 'wood', fc: 3000 }) && d.combo.hasE;
  const spf = opts.species === 'SPF-HF';
  let value: number;
  let assumed = false;
  const dfsp = cf && v.sdcCF !== undefined ? v.sdcCF : v.dfsp;
  if (spf) {
    const tab = cf && v.sdcCF !== undefined ? v.spfSdcCF : v.spf;
    if (tab !== undefined) value = tab;
    else {
      value = dfsp * CONNECTOR_CATALOG.provenance.spfFallbackFactor;
      assumed = true;
    }
  } else value = dfsp;
  const dur = v.duration ?? '160';
  if (dur === '160' && !(d.combo.hasW || d.combo.hasE)) value *= d.combo.cd / 1.6;
  return { value, assumed };
}

/** The largest ratio demand/allowable over the combinations for one direction. */
function directionRatio(v: DirectionalValue, opts: ConnectorOptions, demands: ComboDemand[], pick: (d: ComboDemand) => number): { demand: number; allowable: number; ratio: number; combo: string; assumed: boolean } {
  let best = { demand: 0, allowable: v.dfsp, ratio: 0, combo: '-', assumed: false };
  for (const d of demands) {
    const dem = pick(d);
    if (dem <= 0) continue;
    const a = allowableLoad(v, opts, d);
    const r = dem / a.value;
    if (r > best.ratio) best = { demand: dem, allowable: a.value, ratio: r, combo: d.combo.name, assumed: a.assumed };
  }
  return best;
}

/** Simpson's combined-load rule for a connector loaded in more than one direction: the Unity Equation (sum of ratios <= 1) or the 75% rule (each ratio <= 0.75), the less severe. */
export function combinedRatio(ratios: number[]): number {
  const active = ratios.filter((r) => r > 0);
  if (active.length <= 1) return active[0] ?? 0;
  return Math.min(active.reduce((a, b) => a + b, 0), Math.max(...active) / 0.75);
}

/* ------------------------------------------------------------------ */
/* NDS 12.3 anchor bolt in the sill                                    */
/* ------------------------------------------------------------------ */

export const SPECIES_G: Record<ConnectorOptions['species'], number> = { 'DF-SP': 0.5, 'SPF-HF': 0.42 };
/** NDS 12.3.3.3: bending yield strength of the bolt, psi (45,000 for the common steel bolts). */
export const BOLT_FYB = 45000;

export interface BoltZ {
  Zperp: number;
  Zpar: number;
  /** Modes and the governing mode for the perpendicular value. */
  modes: Record<string, number>;
  governing: string;
  equation: string;
}

function dowelBearing(G: number, D: number, thetaDeg: number): number {
  const Fpar = 11200 * G;
  const Fperp = (6100 * G ** 1.45) / Math.sqrt(D);
  const t = (thetaDeg * Math.PI) / 180;
  return (Fpar * Fperp) / (Fpar * Math.sin(t) ** 2 + Fperp * Math.cos(t) ** 2);
}

/**
 * NDS 12.3.1 yield limit equations for a bolt in single shear through a wood main member (the sill, thickness lm) bearing on
 * concrete: the concrete side member is rigid, so modes Im, IIIm and IV govern (Is, II and IIIs need the side member to yield).
 * Reduction terms Rd = 4 Ktheta (Im), 3.2 Ktheta (IIIm, IV) for 1/4 in <= D <= 1 in; Ktheta = 1 + 0.25 theta/90. Allowable
 * Z' = Z CD (CM = Ct = Cg = Cdelta = Ceg = 1, a single bolt).
 */
export function boltLateralZ(D: number, lm: number, G: number, Fyb = BOLT_FYB, Fes = 87000): BoltZ {
  const one = (theta: number): { Z: number; modes: Record<string, number>; governing: string } => {
    const Fem = dowelBearing(G, D, theta);
    const Re = Fem / Fes;
    const K = 1 + 0.25 * (theta / 90);
    const Im = (D * lm * Fem) / (4 * K);
    const k2 = -1 + Math.sqrt(2 * (1 + Re) + (2 * Fyb * (1 + 2 * Re) * D * D) / (3 * Fem * lm * lm));
    const IIIm = (k2 * D * lm * Fem) / ((1 + 2 * Re) * 3.2 * K);
    const IV = ((D * D) / (3.2 * K)) * Math.sqrt((2 * Fem * Fyb) / (3 * (1 + Re)));
    const modes = { Im, IIIm, IV };
    const governing = Object.entries(modes).sort((a, b) => a[1] - b[1])[0]![0];
    return { Z: Math.min(Im, IIIm, IV), modes, governing };
  };
  const perp = one(90);
  const par = one(0);
  return {
    Zperp: perp.Z,
    Zpar: par.Z,
    modes: perp.modes,
    governing: perp.governing,
    equation: `NDS 12.3: D = ${D} in, lm = ${lm} in, G = ${G}: Fe,perp = 6100 G^1.45/sqrt(D) = ${dowelBearing(G, D, 90).toFixed(0)} psi; Im = ${perp.modes['Im']!.toFixed(0)}, IIIm = ${perp.modes['IIIm']!.toFixed(0)}, IV = ${perp.modes['IV']!.toFixed(0)} lb (mode ${perp.governing}); Z_perp = ${perp.Z.toFixed(0)} lb`,
  };
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

const fastenerText = (f: FastenerSpec[]): string => (f.length === 0 ? '-' : f.map((x) => `(${x.qty}) ${x.type}${x.to ? ' ' + x.to : ''}`).join(', '));

function sourceText(p: CatalogProduct): string {
  const s = productSource(p);
  return `${s.catalog} p. ${s.page}: ${s.url}`;
}

const locationOf = (id: string, kind: string, opts: ConnectorOptions): string => opts.labels?.[id] ?? `${kind} ${id}`;

function parsePost(nominal: string | undefined): { t: number; w: number } {
  const dims: Record<string, { t: number; w: number }> = { '4x4': { t: 3.5, w: 3.5 }, '4x6': { t: 3.5, w: 5.5 }, '4x8': { t: 3.5, w: 7.25 }, '6x6': { t: 5.5, w: 5.5 }, '6x8': { t: 5.5, w: 7.25 }, '8x8': { t: 7.5, w: 7.5 }, '10x10': { t: 9.5, w: 9.5 }, '12x12': { t: 11.5, w: 11.5 } };
  return dims[nominal ?? '4x4'] ?? { t: 3.5, w: 3.5 };
}

const maxOver = (ds: ComboDemand[], pick: (d: ComboDemand) => number): number => Math.max(0, ...ds.map(pick));

function newRow(base: Pick<ConnectorRow, 'id' | 'at' | 'location' | 'role'>, extra: Partial<ConnectorRow>): ConnectorRow {
  return { ...base, product: NO_CATALOG, fasteners: '-', checks: [], ratio: Infinity, ok: false, notes: [], ...extra };
}

const rowRatio = (checks: DirectionCheck[]): number => Math.max(0, ...checks.map((c) => c.ratio));

/* ------------------------------------------------------------------ */
/* Hold-downs and their anchors                                        */
/* ------------------------------------------------------------------ */

type AnchorLocation = 'continuous' | 'corner' | 'end';

export function anchorTension(a: AnchorData, location: AnchorLocation, d: ComboDemand, opts: ConnectorOptions): number {
  const col: 'wind' | 'sdcCF' | 'sdcAB' = d.combo.hasE ? (sdcColumnIsSeismicCF(opts) ? 'sdcCF' : 'sdcAB') : 'wind';
  let v = a.tension[location][col];
  if (a.fcBoost && location === 'continuous' && opts.fc >= a.fcBoost.minFc) {
    const b = a.fcBoost.continuous[col];
    if (b !== undefined) v = Math.max(v, b);
  }
  return v;
}

function anchorRatio(a: AnchorData, location: AnchorLocation, demands: ComboDemand[], opts: ConnectorOptions): { ratio: number; demand: number; allowable: number; combo: string } {
  let best = { ratio: 0, demand: 0, allowable: a.tension[location].wind, combo: '-' };
  for (const d of demands) {
    if (d.uplift <= 0) continue;
    const cap = anchorTension(a, location, d, opts);
    const r = d.uplift / cap;
    if (r > best.ratio) best = { ratio: r, demand: d.uplift, allowable: cap, combo: d.combo.name };
  }
  return best;
}

interface Selected {
  row: ConnectorRow;
  connector?: FoundationConnector;
}

/** Lowest primary (uplift) capacity first: the lightest item. */
const byPrimary = (dir: LoadDirection) => (a: { v: ProductVariant }, b: { v: ProductVariant }): number => (a.v.allowable[dir]?.dfsp ?? 0) - (b.v.allowable[dir]?.dfsp ?? 0);

export function designHolddown(id: string, at: string, location: string, loads: LoadsByType[], opts: ConnectorOptions, anchorLocation: AnchorLocation = 'end'): Selected {
  const post = parsePost(opts.postNominal);
  const asd = comboDemands(loads, asdCombos(opts.sds));
  const base = { id, at, location, role: 'Hold-down' };
  const T = maxOver(asd, (d) => d.uplift);
  const cands: { p: CatalogProduct; v: ProductVariant }[] = [];
  for (const p of catalogProducts('holddown')) {
    for (const v of p.variants) {
      const m = v.minMember;
      if (m) {
        const lo = Math.min(post.t, post.w);
        const hi = Math.max(post.t, post.w);
        if (Math.min(m.t, m.w) > lo + 1e-9 || Math.max(m.t, m.w) > hi + 1e-9) continue;
      }
      cands.push({ p, v });
    }
  }
  cands.sort(byPrimary('uplift'));
  if (T <= 0) {
    return { row: newRow(base, { product: 'No hold-down required (no net uplift)', ok: true, ratio: 0, notes: ['The combinations give no net uplift at this location.'] }) };
  }
  const notes: string[] = [];
  const anchors = catalogProducts('holddown-anchor');
  for (const { p, v } of cands) {
    const up = v.allowable.uplift!;
    const r = directionRatio(up, opts, asd, (d) => d.uplift);
    if (r.ratio > 1) continue;
    // anchor of the diameter the hold-down calls for (or larger), lightest first
    const need = p.anchorDia ?? 0;
    const aList = anchors.filter((a) => (a.anchor as AnchorData).diameter >= need - 1e-9).sort((a, b) => (a.anchor as AnchorData).tension[anchorLocation].wind - (b.anchor as AnchorData).tension[anchorLocation].wind);
    // keep the same diameter family first
    aList.sort((a, b) => Math.abs((a.anchor as AnchorData).diameter - need) - Math.abs((b.anchor as AnchorData).diameter - need) || (a.anchor as AnchorData).tension[anchorLocation].wind - (b.anchor as AnchorData).tension[anchorLocation].wind);
    for (const a of aList) {
      const ad = a.anchor as AnchorData;
      const ar = anchorRatio(ad, anchorLocation, asd, opts);
      if (ar.ratio > 1) continue;
      const checks: DirectionCheck[] = [
        { direction: 'uplift (hold-down)', demand: r.demand, allowable: r.allowable, ratio: r.ratio, combo: r.combo, unit: 'lb' },
        { direction: `uplift (${a.model} anchor, ${anchorLocation === 'continuous' ? 'midwall' : anchorLocation === 'corner' ? 'corner' : 'end of wall'})`, demand: ar.demand, allowable: ar.allowable, ratio: ar.ratio, combo: ar.combo, unit: 'lb' },
      ];
      if (r.assumed) notes.push('SPF/HF value not tabulated; DF/SP value x 0.86 used.');
      if (ad.fcBoost && opts.fc >= ad.fcBoost.minFc && anchorLocation === 'continuous') notes.push(`${a.model}: f'c ${opts.fc} psi >= ${ad.fcBoost.minFc} psi value used.`);
      notes.push(...v.fasteners.length ? [] : [], `Anchor rod: ${a.model} (${a.description}); ${ad.rebar}. Minimum edge distance ${ad.minEdge} in, stem wall at least ${ad.minStemWidth} in wide, spacing at least ${ad.minSpacing.toFixed(0)} in. Tabulated for f'c = ${ad.minConcreteFc} psi; ${opts.fc} psi gives no further increase (ESR-2611).`);
      if (p.notes.length) notes.push(...p.notes);
      return {
        row: newRow(base, { product: `Simpson ${v.label?.replace(/ on .*/, '') ?? p.model} + ${a.model}`, fasteners: fastenerText(v.fasteners), checks, ratio: rowRatio(checks), ok: true, source: `${sourceText(p)}; anchor ${sourceText(a)}`, notes }),
        connector: {
          id: id,
          at,
          kind: 'holddown',
          label: `Simpson ${v.label?.replace(/ on .*/, '') ?? p.model} hold-down + ${a.model} anchor bolt`,
          embedment: ad.embedment,
          footprint: { width: Math.max(post.w, v.footprint?.width ?? 0), length: Math.max(post.t, v.footprint?.length ?? 0) },
          ratio: rowRatio(checks),
        },
      };
    }
  }
  return {
    row: newRow(base, {
      product: NO_CATALOG,
      checks: [{ direction: 'uplift', demand: T, allowable: cands.reduce((m, c) => Math.max(m, c.v.allowable.uplift!.dfsp), 0), ratio: Infinity, combo: asd.sort((a, b) => b.uplift - a.uplift)[0]?.combo.name ?? '-', unit: 'lb' }],
      notes: [`Uplift ${T.toFixed(0)} lb exceeds every hold-down / anchor combination in the catalog for a ${opts.postNominal ?? '4x4'} post: use a larger post, a double hold-down or an engineered (steel) anchor.`],
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Post bases                                                          */
/* ------------------------------------------------------------------ */

export function designPostBase(id: string, at: string, location: string, loads: LoadsByType[], opts: ConnectorOptions): Selected {
  const nominal = opts.postNominal ?? '4x4';
  const asd = comboDemands(loads, asdCombos(opts.sds));
  const lrfd = comboDemands(loads, strengthCombos(opts.sds));
  const base = { id, at, location, role: 'Post base' };
  const edge = opts.footingEdge ?? 12;
  const steel: AnchorSteel = ANCHOR_STEELS[opts.rodGrade ?? 'f1554-36']!;
  const cands: { p: CatalogProduct; v: ProductVariant }[] = [];
  for (const p of catalogProducts('post-base')) {
    if (p.postNominal !== nominal) continue;
    for (const v of p.variants) cands.push({ p, v });
  }
  cands.sort((a, b) => (a.v.allowable.down?.dfsp ?? 0) - (b.v.allowable.down?.dfsp ?? 0));
  const T = maxOver(asd, (d) => d.uplift);
  const D = maxOver(asd, (d) => d.down);
  let lastFailure = '';
  for (const { p, v } of cands) {
    const checks: DirectionCheck[] = [];
    const notes: string[] = [];
    const up = v.allowable.uplift;
    const dn = v.allowable.down;
    let ok = true;
    let assumed = false;
    if (up) {
      const r = directionRatio(up, opts, asd, (d) => d.uplift);
      if (r.demand > 0) {
        checks.push({ direction: 'uplift', demand: r.demand, allowable: r.allowable, ratio: r.ratio, combo: r.combo, unit: 'lb' });
        if (r.ratio > 1) ok = false;
        assumed ||= r.assumed;
      }
    }
    if (dn) {
      const r = directionRatio(dn, opts, asd, (d) => d.down);
      if (r.demand > 0) {
        checks.push({ direction: 'download', demand: r.demand, allowable: r.allowable, ratio: r.ratio, combo: r.combo, unit: 'lb' });
        if (r.ratio > 1) ok = false;
        assumed ||= r.assumed;
      }
    }
    if (!ok) {
      lastFailure = `${p.model}: capacity exceeded`;
      continue;
    }
    // Anchor rod(s): ACI 318-19 Chapter 17 at the strength level
    const nRods = p.anchorQty ?? 1;
    const da = p.anchorDia ?? 0.625;
    const rods = nRods === 2 ? [{ x: -2, y: 0 }, { x: 2, y: 0 }] : [{ x: 0, y: 0 }];
    const edges = { left: edge, right: edge, bottom: edge, top: edge };
    let hef = 12 * da;
    let anchorFail = false;
    let worstTu = 0;
    let worstVu = 0;
    for (const d of lrfd) {
      if (d.uplift <= 0 && d.shear <= 0) continue;
      const sol = solveEmbedment({ da, steel, fc: opts.fc, rods, edges, Tu: d.uplift, Vu: d.shear, cracked: true, condition: opts.condition, sdcCtoF: sdcColumnIsSeismicCF(opts) && d.combo.hasE, ha: (h) => h + 3 }, 30, 12 * da);
      if (!sol) {
        anchorFail = true;
        break;
      }
      hef = Math.max(hef, sol.hef);
      worstTu = Math.max(worstTu, d.uplift);
      worstVu = Math.max(worstVu, d.shear);
    }
    if (anchorFail) {
      lastFailure = `${p.model}: ${da} in ${steel.label} anchor does not pass ACI 318 Chapter 17`;
      continue;
    }
    let anchorRatioVal = 0;
    for (const d of lrfd) {
      if (d.uplift <= 0 && d.shear <= 0) continue;
      const r = checkAnchorGroup({ da, steel, hef, ha: hef + 3, fc: opts.fc, rods, edges, Tu: d.uplift, Vu: d.shear, cracked: true, condition: opts.condition, sdcCtoF: sdcColumnIsSeismicCF(opts) && d.combo.hasE });
      anchorRatioVal = Math.max(anchorRatioVal, r.ratio);
    }
    checks.push({ direction: `anchor rod ${nRods > 1 ? '(2) ' : ''}${da} in (ACI 318 Ch. 17, strength level Tu ${worstTu.toFixed(0)} lb, Vu ${worstVu.toFixed(0)} lb)`, demand: anchorRatioVal, allowable: 1, ratio: anchorRatioVal, combo: 'strength', unit: 'lb' });
    if (assumed) notes.push('SPF/HF values are not tabulated for post installations (DF/SP x 0.86 used).');
    notes.push(...p.notes, `Anchor: ${nRods > 1 ? '(2) ' : ''}${da} in ${steel.label}, embedment hef = ${hef.toFixed(1)} in (ACI 318-19 17.6, 17.7), f'c ${opts.fc} psi, edge distance ${edge} in.`);
    const ratio = rowRatio(checks);
    return {
      row: newRow(base, { product: `Simpson ${v.label ?? p.model} + ${nRods > 1 ? '(2) ' : ''}${da} in ${steel.label.replace('ASTM ', '')} anchor`, fasteners: fastenerText(v.fasteners), checks, ratio, ok: ratio <= 1, source: sourceText(p), notes }),
      connector: { id, at, kind: 'post-base', label: `Simpson ${v.label ?? p.model} post base, ${nRods > 1 ? '(2) ' : ''}${da} in ${steel.label.replace('ASTM ', '')} anchor, hef ${hef.toFixed(1)} in`, embedment: hef, footprint: v.footprint ?? { width: parsePost(nominal).w, length: parsePost(nominal).t }, ratio, edge, caMin: 6 * da, rodRadius: 0 },
    };
  }
  return { row: newRow(base, { checks: [{ direction: T > 0 ? 'uplift / download' : 'download', demand: Math.max(T, D), allowable: 0, ratio: Infinity, combo: '-', unit: 'lb' }], notes: [`No catalog post base for a ${nominal} post covers uplift ${T.toFixed(0)} lb and download ${D.toFixed(0)} lb${lastFailure ? ` (${lastFailure})` : ''}.`] }) };
}

/* ------------------------------------------------------------------ */
/* Post caps (detail only)                                             */
/* ------------------------------------------------------------------ */

export function designPostCap(id: string, at: string, location: string, loads: LoadsByType[], opts: ConnectorOptions): ConnectorRow | null {
  const nominal = opts.postNominal ?? '4x4';
  const asd = comboDemands(loads, asdCombos(opts.sds));
  const T = maxOver(asd, (d) => d.uplift);
  const D = maxOver(asd, (d) => d.down);
  const base = { id, at, location, role: 'Post cap' };
  const cands: { p: CatalogProduct; v: ProductVariant }[] = [];
  for (const p of catalogProducts('post-cap')) {
    if (p.postNominal !== nominal) continue;
    for (const v of p.variants) cands.push({ p, v });
  }
  cands.sort((a, b) => (a.v.allowable.uplift?.dfsp ?? 0) - (b.v.allowable.uplift?.dfsp ?? 0));
  for (const { p, v } of cands) {
    const checks: DirectionCheck[] = [];
    let ok = true;
    if (T > 0 && v.allowable.uplift) {
      const r = directionRatio(v.allowable.uplift, opts, asd, (d) => d.uplift);
      checks.push({ direction: 'uplift', demand: r.demand, allowable: r.allowable, ratio: r.ratio, combo: r.combo, unit: 'lb' });
      if (r.ratio > 1) ok = false;
    }
    if (D > 0 && v.allowable.down) {
      const r = directionRatio(v.allowable.down, opts, asd, (d) => d.down);
      checks.push({ direction: 'download', demand: r.demand, allowable: r.allowable, ratio: r.ratio, combo: r.combo, unit: 'lb' });
      if (r.ratio > 1) ok = false;
    }
    if (ok) return newRow(base, { product: `Simpson ${v.label ?? p.model}`, fasteners: fastenerText(v.fasteners), checks, ratio: rowRatio(checks), ok: true, source: sourceText(p), notes: [...p.notes, 'The post-top connection is assumed to carry the same uplift and download as the base.'] });
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Truss ties and lateral clips                                        */
/* ------------------------------------------------------------------ */

export function designTrussTie(b: TrussBearing, opts: ConnectorOptions): Selected {
  const asd = comboDemands([b.loads], asdCombos(opts.sds));
  const along = b.wallAlong ?? 'y';
  const f1 = (d: ComboDemand): number => Math.abs(along === 'y' ? d.v.fy : d.v.fx);
  const f2 = (d: ComboDemand): number => Math.abs(along === 'y' ? d.v.fx : d.v.fy);
  const base = { id: `tie-${b.id}`, at: b.id, location: `Truss ${b.id} bearing`, role: 'Truss tie' };
  const U = maxOver(asd, (d) => d.uplift);
  if (U <= 0 && maxOver(asd, f1) <= 0 && maxOver(asd, f2) <= 0) {
    return { row: newRow(base, { product: 'No tie required (no uplift or lateral load)', ok: true, ratio: 0 }) };
  }
  const cands: { p: CatalogProduct; v: ProductVariant }[] = [];
  for (const p of [...catalogProducts('truss-tie'), ...catalogProducts('twist-strap')]) for (const v of p.variants) cands.push({ p, v });
  cands.sort(byPrimary('uplift'));
  const clips: { p: CatalogProduct; v: ProductVariant }[] = [];
  for (const p of catalogProducts('lateral-clip')) for (const v of p.variants) clips.push({ p, v });
  clips.sort((a, b2) => Math.min(a.v.allowable.lateralG?.dfsp ?? a.v.allowable.f1?.dfsp ?? 0, a.v.allowable.lateralH?.dfsp ?? a.v.allowable.f2?.dfsp ?? 0) - Math.min(b2.v.allowable.lateralG?.dfsp ?? b2.v.allowable.f1?.dfsp ?? 0, b2.v.allowable.lateralH?.dfsp ?? b2.v.allowable.f2?.dfsp ?? 0));

  const evalTie = (v: ProductVariant): { checks: DirectionCheck[]; ratio: number; upOk: boolean; assumed: boolean } => {
    const up = v.allowable.uplift ? directionRatio(v.allowable.uplift, opts, asd, (d) => d.uplift) : { demand: U, allowable: 0, ratio: U > 0 ? Infinity : 0, combo: '-', assumed: false };
    const r1 = v.allowable.f1 ? directionRatio(v.allowable.f1, opts, asd, f1) : { demand: maxOver(asd, f1), allowable: 0, ratio: maxOver(asd, f1) > 0 ? Infinity : 0, combo: '-', assumed: false };
    const r2 = v.allowable.f2 ? directionRatio(v.allowable.f2, opts, asd, f2) : { demand: maxOver(asd, f2), allowable: 0, ratio: maxOver(asd, f2) > 0 ? Infinity : 0, combo: '-', assumed: false };
    // per-combination combined ratio (Unity equation or 75% rule)
    let comb = 0;
    for (const d of asd) {
      const rr = [
        d.uplift > 0 && v.allowable.uplift ? d.uplift / allowableLoad(v.allowable.uplift, opts, d).value : d.uplift > 0 ? Infinity : 0,
        f1(d) > 0 ? (v.allowable.f1 ? f1(d) / allowableLoad(v.allowable.f1, opts, d).value : Infinity) : 0,
        f2(d) > 0 ? (v.allowable.f2 ? f2(d) / allowableLoad(v.allowable.f2, opts, d).value : Infinity) : 0,
      ];
      comb = Math.max(comb, combinedRatio(rr));
    }
    const checks: DirectionCheck[] = [];
    if (up.demand > 0) checks.push({ direction: 'uplift', demand: up.demand, allowable: up.allowable, ratio: up.ratio, combo: up.combo, unit: 'lb' });
    if (r1.demand > 0) checks.push({ direction: 'F1 (parallel to wall)', demand: r1.demand, allowable: r1.allowable, ratio: r1.ratio, combo: r1.combo, unit: 'lb' });
    if (r2.demand > 0) checks.push({ direction: 'F2 (perpendicular to wall)', demand: r2.demand, allowable: r2.allowable, ratio: r2.ratio, combo: r2.combo, unit: 'lb' });
    return { checks, ratio: comb, upOk: up.ratio <= 1, assumed: up.assumed || r1.assumed || r2.assumed };
  };

  let upliftOnly: { p: CatalogProduct; v: ProductVariant; e: ReturnType<typeof evalTie> } | null = null;
  for (const { p, v } of cands) {
    const e = evalTie(v);
    if (e.ratio <= 1) {
      const notes = [...p.notes];
      if (e.assumed) notes.push('SPF/HF value not tabulated: DF/SP x 0.86 used.');
      notes.push('Combined uplift and lateral loads by Simpson\'s Unity Equation or the 75% rule (the smaller).');
      return {
        row: newRow(base, { product: `Simpson ${v.label ?? p.model}`, fasteners: fastenerText(v.fasteners), checks: e.checks, ratio: e.ratio, ok: true, source: sourceText(p), notes }),
        connector: { id: `tie-${b.id}`, at: b.id, kind: p.family === 'twist-strap' ? 'strap' : 'truss-tie', label: `Simpson ${v.label ?? p.model}`, embedment: 0, footprint: { width: 3.5, length: 1.5 }, ratio: e.ratio },
      };
    }
    if (!upliftOnly && e.upOk) upliftOnly = { p, v, e };
  }
  // Tie for uplift plus a lateral clip for the shear transfer
  if (upliftOnly) {
    const { p, v } = upliftOnly;
    const dirs = (vv: ProductVariant): [DirectionalValue | undefined, DirectionalValue | undefined] => [vv.allowable.f1 ?? vv.allowable.lateralG, vv.allowable.f2 ?? vv.allowable.lateralH];
    for (const c of clips) {
      const [a1, a2] = dirs(c.v);
      const lat = (d: ComboDemand): number => Math.hypot(f1(d), f2(d));
      // The clip carries the whole horizontal load; direction unknown for G / H: use the smaller allowable against the resultant
      const lim = [a1, a2].filter((x): x is DirectionalValue => !!x);
      const worst = (vals: DirectionalValue[]): { ratio: number; demand: number; allowable: number; combo: string; assumed: boolean } => {
        let best = { ratio: 0, demand: 0, allowable: 0, combo: '-', assumed: false };
        for (const val of vals) {
          const r = directionRatio(val, opts, asd, lat);
          if (r.ratio >= best.ratio) best = r;
        }
        return best;
      };
      const w = worst(lim);
      // Uplift of the tie alone, lateral by the clip: both must pass
      if (w.ratio <= 1) {
        const up = v.allowable.uplift ? directionRatio(v.allowable.uplift, opts, asd, (d) => d.uplift) : null;
        const checks: DirectionCheck[] = [];
        if (up) checks.push({ direction: 'uplift (tie)', demand: up.demand, allowable: up.allowable, ratio: up.ratio, combo: up.combo, unit: 'lb' });
        checks.push({ direction: `lateral (${c.p.model} clip)`, demand: w.demand, allowable: w.allowable, ratio: w.ratio, combo: w.combo, unit: 'lb' });
        const notes = [...p.notes, ...c.p.notes, `The ${p.model} does not carry the lateral demand alone, so the ${c.p.model} lateral clip transfers the diaphragm shear to the wall.`];
        const ratio = rowRatio(checks);
        return {
          row: newRow(base, { product: `Simpson ${v.label ?? p.model} + ${c.v.label ?? c.p.model}`, fasteners: `${fastenerText(v.fasteners)}; clip ${fastenerText(c.v.fasteners)}`, checks, ratio, ok: ratio <= 1, source: `${sourceText(p)}; clip ${sourceText(c.p)}`, notes }),
          connector: { id: `tie-${b.id}`, at: b.id, kind: p.family === 'twist-strap' ? 'strap' : 'truss-tie', label: `Simpson ${v.label ?? p.model} + ${c.p.model} clip`, embedment: 0, footprint: { width: 3.5, length: 1.5 }, ratio },
        };
      }
    }
  }
  const worstUp = Math.max(...cands.map((c) => c.v.allowable.uplift?.dfsp ?? 0));
  return { row: newRow(base, { checks: [{ direction: 'uplift', demand: U, allowable: worstUp, ratio: Infinity, combo: asd.sort((a, b2) => b2.uplift - a.uplift)[0]?.combo.name ?? '-', unit: 'lb' }], notes: [`Truss uplift ${U.toFixed(0)} lb / lateral ${Math.hypot(maxOver(asd, f1), maxOver(asd, f2)).toFixed(0)} lb exceed every hurricane tie, twist strap and clip in the catalog: use a double tie (one each side) or an engineered connector.`] }) };
}

/* ------------------------------------------------------------------ */
/* Sill anchorage (stud walls)                                         */
/* ------------------------------------------------------------------ */

export const SILL_SPACINGS = [72, 60, 48, 36, 32, 24, 18, 12];
export const BOLT_SIZES = [0.5, 0.625, 0.75];
const boltLabel = (d: number): string => (d === 0.5 ? '1/2' : d === 0.625 ? '5/8' : '3/4');

export function designSillLine(line: BaseReactionLine, opts: ConnectorOptions): Selected {
  const loads = [line.loadsPlf];
  const asd = comboDemands(loads, asdCombos(opts.sds));
  const lrfd = comboDemands(loads, strengthCombos(opts.sds));
  const stem = opts.stemWidth ?? 6;
  const sillT = opts.sillThickness ?? 1.5;
  const G = SPECIES_G[opts.species];
  const base = { id: `sill-${line.id}`, at: line.id, location: `Sill plate, wall ${line.id}`, role: 'Sill anchor bolts' };
  const steel = ANCHOR_STEELS[opts.rodGrade ?? 'f1554-36']!;
  const edge = Math.min(opts.footingEdge ?? stem / 2, stem / 2);
  const edges = { left: edge, right: stem - edge, bottom: Infinity, top: Infinity };
  const shearPlf = (d: ComboDemand): number => d.shear;
  const upPlf = (d: ComboDemand): number => d.uplift;
  const V = maxOver(asd, shearPlf);
  const U = maxOver(asd, upPlf);
  type Opt = { spacing: number; label: string; ratio: number; checks: DirectionCheck[]; embedment: number; kind: 'bolt' | 'masa'; notes: string[]; product: string; source: string };
  const opts2: Opt[] = [];

  for (const D of BOLT_SIZES) {
    const z = boltLateralZ(D, sillT, G);
    for (const s of SILL_SPACINGS) {
      const sFt = s / 12;
      // NDS: shear perpendicular to grain, CD of the combination
      let worstNds = { ratio: 0, demand: 0, allowable: z.Zperp * 1.6, combo: '-' };
      for (const d of asd) {
        const perBolt = d.shear * sFt;
        if (perBolt <= 0) continue;
        const Zp = z.Zperp * d.combo.cd;
        const r = perBolt / Zp;
        if (r > worstNds.ratio) worstNds = { ratio: r, demand: perBolt, allowable: Zp, combo: d.combo.name };
      }
      if (worstNds.ratio > 1) continue;
      // ACI 318 anchor: tension and shear per bolt, strength level; hef from 7 in (IRC R403.1.6)
      let hef = 7;
      let fail = false;
      for (const d of lrfd) {
        if (d.uplift <= 0 && d.shear <= 0) continue;
        const sol = solveEmbedment({ da: D, steel, fc: opts.fc, rods: [{ x: 0, y: 0 }], edges, Tu: d.uplift * sFt, Vu: d.shear * sFt, cracked: true, condition: opts.condition, sdcCtoF: sdcColumnIsSeismicCF(opts) && d.combo.hasE, ha: (h) => h + 3 }, 18, 7);
        if (!sol) {
          fail = true;
          break;
        }
        hef = Math.max(hef, sol.hef);
      }
      if (fail) continue;
      let aciWorst = 0;
      for (const d of lrfd) {
        const r = checkAnchorGroup({ da: D, steel, hef, ha: hef + 3, fc: opts.fc, rods: [{ x: 0, y: 0 }], edges, Tu: d.uplift * sFt, Vu: d.shear * sFt, cracked: true, condition: opts.condition, sdcCtoF: sdcColumnIsSeismicCF(opts) && d.combo.hasE });
        aciWorst = Math.max(aciWorst, r.ratio);
      }
      const checks: DirectionCheck[] = [
        { direction: `bolt shear per bolt (NDS 12.3, perpendicular to grain, Z = ${z.Zperp.toFixed(0)} lb)`, demand: worstNds.demand, allowable: worstNds.allowable, ratio: worstNds.ratio, combo: worstNds.combo, unit: 'lb' },
        { direction: 'anchor bolt in concrete (ACI 318-19 Ch. 17, all checks, strength level)', demand: aciWorst, allowable: 1, ratio: aciWorst, combo: 'strength', unit: 'lb' },
      ];
      opts2.push({ spacing: s, label: `${boltLabel(D)} in anchor bolts at ${s} in o.c.`, ratio: Math.max(worstNds.ratio, aciWorst), checks, embedment: hef, kind: 'bolt', notes: [z.equation, `IRC R403.1.6: bolts within 12 in of the plate ends (not closer than 7 bolt diameters), two bolts per plate piece, 7 in minimum embedment; ASTM F1554 Gr 36 bolts, 3 x 3 x 0.229 in plate washers where SDC D-F (IBC / IRC).`], product: `${boltLabel(D)} in ${steel.label.replace('ASTM ', '')} anchor bolts at ${s} in o.c., ${hef.toFixed(1)} in embedment`, source: 'NDS 2018/2024 12.3, ACI 318-19 Chapter 17, IRC R403.1.6' });
      break; // first (largest) passing spacing for this diameter
    }
  }
  // MASA / MASAP
  const masa = catalogProducts('sill-anchor');
  for (const p of masa) {
    const ad = p.anchor as SillAnchorData;
    const variants = p.variants.filter((v) => (sillT >= 3 ? v.id.includes('3x') || v.id.includes('d2x') : v.id.includes('2x') && !v.id.includes('d2x')));
    for (const v of variants) {
      for (const s of SILL_SPACINGS) {
        if (s < ad.minSpacing) continue;
        const sFt = s / 12;
        const checks: DirectionCheck[] = [];
        let ok = true;
        let ratio = 0;
        // MASA: F1 parallel, F2 perpendicular, uplift; shear resultant against the smaller of F1 and F2, per anchor
        for (const [dirName, key] of [['uplift', 'uplift'], ['shear F2 (perpendicular)', 'f2']] as const) {
          const val = v.allowable[key];
          if (!val) continue;
          const demandPlf = key === 'uplift' ? upPlf : shearPlf;
          let best = { ratio: 0, demand: 0, allowable: val.dfsp, combo: '-' };
          for (const d of asd) {
            const dem = demandPlf(d) * sFt;
            if (dem <= 0) continue;
            const a = allowableLoad(val, opts, d);
            const r = dem / a.value;
            if (r > best.ratio) best = { ratio: r, demand: dem, allowable: a.value, combo: d.combo.name };
          }
          if (best.demand > 0) checks.push({ direction: dirName, demand: best.demand, allowable: best.allowable, ratio: best.ratio, combo: best.combo, unit: 'lb' });
          ratio = Math.max(ratio, best.ratio);
          if (best.ratio > 1) ok = false;
        }
        if (!ok) continue;
        opts2.push({ spacing: s, label: `${p.model} at ${s} in o.c.`, ratio, checks, embedment: ad.embedment, kind: 'masa', notes: [...p.notes, `Minimum end distance ${ad.minEndDistance} in, center-to-center ${ad.minSpacing} in, stem wall at least ${ad.minStemWidth} in wide, f'c at least ${ad.minConcreteFc} psi.`], product: `Simpson ${v.label} at ${s} in o.c.`, source: sourceText(p) });
        break;
      }
    }
  }
  if (V <= 0 && U <= 0) {
    // Gravity only: the IRC minimum
    const z = boltLateralZ(0.5, sillT, G);
    return {
      row: newRow(base, { product: '1/2 in anchor bolts at 72 in o.c., 7 in embedment (IRC R403.1.6 minimum)', checks: [], ratio: 0, ok: true, notes: ['No lateral or uplift demand on the wall line: the IRC minimum applies.', z.equation] }),
      connector: { id: `sill-${line.id}`, at: line.id, kind: 'anchor-bolt', label: '1/2 in anchor bolts at 72 in o.c., 7 in embedment', embedment: 7, footprint: { width: 3, length: 3 }, ratio: 0 },
    };
  }
  if (opts2.length === 0) {
    return { row: newRow(base, { checks: [{ direction: 'shear', demand: V, allowable: 0, ratio: Infinity, combo: '-', unit: 'plf' }], notes: [`Shear ${V.toFixed(0)} plf and uplift ${U.toFixed(0)} plf exceed 3/4 in anchor bolts at 12 in o.c. and MASA anchors at 8 in o.c.: add anchor bolts, a thicker sill or a different wall.`] }) };
  }
  // choose the largest spacing; ties: smaller bolt, bolts before MASA
  opts2.sort((a, b) => b.spacing - a.spacing || (a.kind === 'bolt' ? 0 : 1) - (b.kind === 'bolt' ? 0 : 1));
  const best = opts2[0]!;
  return {
    row: newRow(base, { product: best.product, checks: best.checks, ratio: best.ratio, ok: best.ratio <= 1, source: best.source, notes: best.notes }),
    connector: { id: `sill-${line.id}`, at: line.id, kind: 'anchor-bolt', label: best.product, embedment: best.embedment, footprint: { width: 3, length: 3 }, ratio: best.ratio },
  };
}

export interface WoodDesignResult {
  rows: ConnectorRow[];
  connectors: FoundationConnector[];
  postCaps: ConnectorRow[];
  failures: string[];
}

/** Reaction sets (the reaction and its sign-reversed twin). */
export const pointSets = (p: BaseReactionPoint): LoadsByType[] => (p.loadsReversed ? [p.loads, p.loadsReversed] : [p.loads]);

/** Wood design of all points, lines and truss bearings. */
export function designWood(points: BaseReactionPoint[], lines: BaseReactionLine[], bearings: TrussBearing[], opts: ConnectorOptions): WoodDesignResult {
  const rows: ConnectorRow[] = [];
  const connectors: FoundationConnector[] = [];
  const postCaps: ConnectorRow[] = [];
  const failures: string[] = [];
  const push = (s: Selected): void => {
    rows.push(s.row);
    if (s.connector) connectors.push(s.connector);
    if (!s.row.ok) failures.push(`${s.row.location}: ${NO_CATALOG}. ${s.row.notes[0] ?? ''}`);
  };
  for (const pt of points) {
    const loc = locationOf(pt.id, pt.kind === 'holddown' || pt.kind === 'wall-end' ? 'Shear wall end' : pt.kind === 'brace' ? 'Brace base' : 'Post', opts);
    const sets = pointSets(pt);
    if (pt.kind === 'holddown' || pt.kind === 'wall-end') {
      push(designHolddown(`hd-${pt.id}`, pt.id, loc, sets, opts, 'end'));
    } else {
      const s = designPostBase(`pb-${pt.id}`, pt.id, loc, sets, opts);
      if (s.row.ok) push(s);
      else {
        // Net uplift too large for any post base: try a hold-down on the post
        const hd = designHolddown(`hd-${pt.id}`, pt.id, loc, sets, opts, 'corner');
        if (hd.row.ok && hd.connector) {
          hd.row.notes.unshift(`No catalog post base covers this post; a hold-down is used for the uplift (${s.row.notes[0] ?? ''})`);
          push(hd);
        } else push(s);
      }
      const cap = designPostCap(`cap-${pt.id}`, pt.id, loc, sets, opts);
      if (cap) postCaps.push(cap);
    }
  }
  for (const ln of lines) push(designSillLine(ln, opts));
  for (const b of bearings) push(designTrussTie(b, opts));
  return { rows, connectors, postCaps, failures };
}

export { CONNECTOR_CATALOG };
