/**
 * Beam sections of the post-and-beam option and their adjusted design values (NDS 2024).
 *
 *   Fb' = Fb CD (CF | depth adjustment | CV)   CL = 1: the compression edge is braced by the trusses
 *   Fv' = Fv CD                                 (NDS 3.4.3)
 *   Fc,perp' = Fc,perp Cb                       (no CD; NDS 3.10.4; Cb is 1 for LVL, which the maker does not allow)
 *   E: the apparent (shear-included) modulus for deflection; no creep factor
 *
 * Dimension lumber: CF from the lumber data by nominal depth (NDS Supplement 4A); Cr = 1 (a built-up
 * beam of two to four plies is not treated as a repetitive member).
 * LVL: Fb x (12/d)^0.136 (manufacturer's depth factor).
 * Glulam: volume factor CV = (5.125/b)^x (12/d)^x (21/L)^x, at most 1.0 (NDS 5.3.6), x = 1/10 for western species.
 */
import {
  getLumber,
  getLumberSizeFactor,
  getLumberValues,
  getSection,
  getWallDesignData,
  listEngineeredProducts,
  type EngineeredProduct,
} from '@/data';
import { bearingAreaFactor } from '@/design/service';
import { inchesText } from './types';

export type BeamMaterial = 'dimension' | 'lvl' | 'glulam';
export type BeamStyle = 'sandwich' | 'top';

export interface BeamSection {
  id: string;
  /** Plain-language name, e.g. "3-ply 1-3/4 x 11-7/8 LVL". */
  label: string;
  material: BeamMaterial;
  /** Product or lumber id the values came from. */
  source: string;
  /** Total width (all plies, both sides for a sandwich), depth, in. */
  b: number;
  d: number;
  /** Plies in total. */
  plies: number;
  /** Thickness of one ply, in. */
  ply: number;
  /** Nominal size of dimension lumber plies ('2x10'), else ''. */
  nominal: string;
  A: number;
  S: number;
  I: number;
  /** Reference values, psi. */
  Fb: number;
  Fv: number;
  FcPerp: number;
  E: number;
  /** Compression and tension parallel to grain and the stability modulus Emin, psi (the gable end beam carries the axial force of its knee braces), with the size factors on Fc and Ft. */
  Fc: number;
  Ft: number;
  Emin: number;
  CFc: number;
  CFt: number;
  /** Specific gravity for bolts. */
  G: number;
  /** Fb factor for a span in feet: size factor CF, LVL depth adjustment, or glulam volume factor CV. */
  sizeFactor(spanFt: number): number;
  /** The factor's name and value for the notes: "CF 1.1", "(12/d)^0.136 1.03", "CV 0.95". */
  sizeFactorText(spanFt: number): string;
  /** NDS bearing area factor applies to Fc,perp. */
  Cb: boolean;
  /** Weight, lb per in of beam length. */
  weight: number;
}

const rect = (b: number, d: number): { A: number; S: number; I: number } => ({ A: b * d, S: (b * d * d) / 6, I: (b * d ** 3) / 12 });

/** Built-up dimension lumber beam of `plies` pieces of a nominal size ('2x10') of one lumber record. */
export function dimensionBeam(lumber: string, nominal: string, plies: number): BeamSection {
  const sec = getSection(nominal);
  const width = Number(nominal.split('x')[1]);
  const v = getLumberValues(lumber, width);
  const rec = getLumber(lumber);
  const csf = getLumberSizeFactor(lumber, width);
  const cf = csf?.Fb ?? 1;
  const b = plies * sec.b;
  const pcf = getWallDesignData().postBeam.dimensionBeam.unitWeightPcf;
  return {
    id: `dim-${lumber}-${nominal}-${plies}`,
    label: `${plies}-ply ${nominal} (${rec.species} ${rec.grade})`,
    material: 'dimension',
    source: lumber,
    b,
    d: sec.d,
    plies,
    ply: sec.b,
    nominal,
    ...rect(b, sec.d),
    Fb: v.Fb ?? 0,
    Fv: v.Fv ?? 0,
    FcPerp: v.Fc_perp ?? 0,
    E: v.E ?? 0,
    Fc: v.Fc ?? 0,
    Ft: v.Ft ?? 0,
    Emin: v.Emin ?? 0,
    CFc: csf?.Fc ?? 1,
    CFt: csf?.Ft ?? 1,
    G: rec.G ?? 0.42,
    sizeFactor: () => cf,
    sizeFactorText: () => `CF ${cf}`,
    Cb: true,
    weight: (pcf * b * sec.d) / 144 / 12,
  };
}

/** LVL beam of `plies` plies of the product's ply thickness and depth d. */
export function lvlBeam(product: EngineeredProduct, plies: number, d: number): BeamSection {
  const t = product.plyThicknessIn ?? 1.75;
  const b = plies * t;
  const adj = product.depthAdjustment ?? { referenceDepthIn: 12, exponent: 0 };
  const f = (adj.referenceDepthIn / d) ** adj.exponent;
  return {
    id: `${product.id}-${plies}-${d}`,
    label: `${plies}-ply ${inchesText(t)} x ${inchesText(d)} LVL`,
    material: 'lvl',
    source: product.id,
    b,
    d,
    plies,
    ply: t,
    nominal: '',
    ...rect(b, d),
    Fb: product.values.Fb,
    Fv: product.values.Fv,
    FcPerp: product.values.FcPerp,
    E: product.values.E,
    Fc: product.values.Fc,
    Ft: product.values.Ft,
    Emin: product.values.Emin,
    CFc: 1,
    CFt: 1,
    G: product.values.G,
    sizeFactor: () => f,
    sizeFactorText: () => `(${adj.referenceDepthIn}/d)^${adj.exponent} ${f.toFixed(3)}`,
    Cb: product.bearingAreaFactor,
    weight: (product.unitWeightPcf * b * d) / 144 / 12,
  };
}

/** Glulam beam of width b and depth d. */
export function glulamBeam(product: EngineeredProduct, b: number, d: number): BeamSection {
  const vf = product.volumeFactor ?? { exponent: 0.1, referenceWidthIn: 5.125, referenceDepthIn: 12, referenceLengthFt: 21 };
  const cv = (spanFt: number): number =>
    Math.min(1, ((vf.referenceWidthIn / b) * (vf.referenceDepthIn / d) * (vf.referenceLengthFt / spanFt)) ** vf.exponent);
  return {
    id: `${product.id}-${b}-${d}`,
    label: `${inchesText(b)} x ${inchesText(d)} ${product.label}`,
    material: 'glulam',
    source: product.id,
    b,
    d,
    plies: 1,
    ply: b,
    nominal: '',
    ...rect(b, d),
    Fb: product.values.Fb,
    Fv: product.values.Fv,
    FcPerp: product.values.FcPerp,
    E: product.values.E,
    Fc: product.values.Fc,
    Ft: product.values.Ft,
    Emin: product.values.Emin,
    CFc: 1,
    CFt: 1,
    G: product.values.G,
    sizeFactor: cv,
    sizeFactorText: (spanFt) => `CV ${cv(spanFt).toFixed(3)}`,
    Cb: product.bearingAreaFactor,
    weight: (product.unitWeightPcf * b * d) / 144 / 12,
  };
}

/**
 * The candidate beams for a connection style. A sandwich holds one or two plies on each side of
 * the post (the `plies` of the section are the total of both sides); a beam on top of the post
 * holds 2 to 4 plies of dimension lumber, 1 to 3 plies of LVL, or one glulam. Glulam is not offered
 * as a sandwich. Sorted by cross-section area.
 */
export function beamCandidates(lumber: string, style: BeamStyle, material: BeamMaterial | 'any' = 'any'): BeamSection[] {
  const data = getWallDesignData().postBeam;
  const out: BeamSection[] = [];
  if (material === 'any' || material === 'dimension') {
    const counts = style === 'sandwich' ? data.dimensionBeam.pliesPerSide.map((n) => 2 * n) : data.dimensionBeam.pliesTop;
    for (const nominal of data.dimensionBeam.nominalSizes) for (const n of counts) out.push(dimensionBeam(lumber, nominal, n));
  }
  for (const p of listEngineeredProducts()) {
    if (p.kind === 'lvl' && (material === 'any' || material === 'lvl')) {
      const counts = style === 'sandwich' ? [2, 4] : (p.plyCounts ?? [1]);
      for (const d of p.depthsIn) for (const n of counts) out.push(lvlBeam(p, n, d));
    }
    if (p.kind === 'glulam' && style === 'top' && (material === 'any' || material === 'glulam')) {
      for (const b of p.widthsIn ?? []) for (const d of p.depthsIn) out.push(glulamBeam(p, b, d));
    }
  }
  return out.sort((a, b) => a.A - b.A || a.d - b.d);
}

/** Fc,perp' of a beam for a bearing length (in) measured along its grain; CD does not apply. */
export function beamFcPerp(sec: BeamSection, bearingLength: number): number {
  return sec.FcPerp * (sec.Cb ? bearingAreaFactor(bearingLength) : 1);
}

/** What to say to a builder: "one 2x10 on each side", "3-ply 1-3/4 x 11-7/8 LVL". */
export function beamName(sec: BeamSection, style: BeamStyle): string {
  if (sec.material === 'glulam') return sec.label;
  const perSide = sec.plies / 2;
  if (style === 'sandwich') {
    const what = sec.material === 'dimension' ? sec.nominal : `${inchesText(sec.ply)} x ${inchesText(sec.d)} LVL`;
    return `${perSide === 1 ? 'one' : 'two'} ${what} on each side`;
  }
  const what = sec.material === 'dimension' ? sec.nominal : `${inchesText(sec.ply)} x ${inchesText(sec.d)} LVL`;
  return sec.plies === 1 ? `single ${what}` : `${sec.plies}-ply ${what}`;
}
