/**
 * Posts of the post-and-beam option: 4x4 and 4x6 are dimension lumber (NDS Supplement Table 4A,
 * the lumber data); 6x6 and larger are Posts and Timbers (Table 4D, data/walls/posts.json).
 * The column check is NDS 3.7 with le = the post height on both axes (a post is not braced by
 * sheathing), so the least dimension governs.
 */
import { getLumber, getLumberSizeFactor, getLumberValues, getPostSpecies, getPostsFile } from '@/data';
import { inchesText } from './types';

export interface PostSection {
  id: string;
  /** 'Douglas Fir-Larch No. 2 4x4'. */
  label: string;
  nominal: string;
  /** Dimension the bolts pass through (between the beam plies of a sandwich), in. */
  t: number;
  /** Dimension along the beam, in. */
  w: number;
  A: number;
  kind: 'dimension' | 'timber';
  /** Reference values, psi. */
  Fc: number;
  /** Bending and tension parallel to grain (for the lateral checks: knee-braced posts and braces). */
  Fb: number;
  Ft: number;
  Fv: number;
  FcPerp: number;
  E: number;
  Emin: number;
  G: number;
  /** Size factor on Fc. */
  CFc: number;
  /** Size factors on Fb and Ft (1 for Posts and Timbers 12 in deep or less). */
  CFb: number;
  CFt: number;
  /** Source of the values: 'Table 4A' or 'Table 4D'. */
  table: string;
}

export function postSections(speciesId: string): PostSection[] {
  const sp = getPostSpecies(speciesId);
  const rec = getLumber(sp.dimensionLumber);
  return getPostsFile()
    .sizes.map((s): PostSection => {
      const nominalWidth = Number(s.nominal.split('x')[1]);
      if (s.kind === 'dimension') {
        const v = getLumberValues(sp.dimensionLumber, nominalWidth);
        const cf = getLumberSizeFactor(sp.dimensionLumber, nominalWidth);
        return {
          id: s.id,
          label: `${rec.species} ${rec.grade} ${s.nominal}`,
          nominal: s.nominal,
          t: s.thicknessIn,
          w: s.widthIn,
          A: s.thicknessIn * s.widthIn,
          kind: 'dimension',
          Fc: v.Fc ?? 0,
          Fb: v.Fb ?? 0,
          Ft: v.Ft ?? 0,
          Fv: v.Fv ?? 0,
          FcPerp: v.Fc_perp ?? 0,
          E: v.E ?? 0,
          Emin: v.Emin ?? 0,
          G: rec.G ?? 0.42,
          CFc: cf?.Fc ?? 1,
          CFb: cf?.Fb ?? 1,
          CFt: cf?.Ft ?? 1,
          table: 'Table 4A',
        };
      }
      const t = sp.timbers;
      return {
        id: s.id,
        label: `${sp.label} ${s.nominal} (${t.grade})`,
        nominal: s.nominal,
        t: s.thicknessIn,
        w: s.widthIn,
        A: s.thicknessIn * s.widthIn,
        kind: 'timber',
        Fc: t.values.Fc,
        Fb: t.values.Fb,
        Ft: t.values.Ft,
        Fv: t.values.Fv,
        FcPerp: t.values.FcPerp,
        E: t.values.E,
        Emin: t.values.Emin,
        G: t.G,
        CFc: t.sizeFactorFc,
        // NDS Supplement 4D: CF = (12 / d)^(1/9) on Fb only for d > 12 in; the posts here are 12 in or less.
        CFb: 1,
        CFt: 1,
        table: `Table ${t.tables}`,
      };
    })
    .sort((a, b) => a.A - b.A);
}

/** "5-1/2 x 5-1/2 in" */
export const postSizeText = (p: PostSection): string => `${inchesText(p.t)} x ${inchesText(p.w)} in`;

/** The user's post size choice that means "pick it for me" (the default). */
export const POST_AUTO = 'auto';

/** Post sizes of a species the design may use: every one under Auto, else the chosen size (an unknown size is Auto). */
export function postSectionsFor(speciesId: string, postSize?: string): PostSection[] {
  const all = postSections(speciesId);
  if (!postSize || postSize === POST_AUTO) return all;
  const hit = all.filter((p) => p.id === postSize);
  return hit.length > 0 ? hit : all;
}

/** True when the user fixed the wood post size (a size that exists). */
export const woodPostFixed = (speciesId: string, postSize?: string): boolean => !!postSize && postSize !== POST_AUTO && postSections(speciesId).some((p) => p.id === postSize);
