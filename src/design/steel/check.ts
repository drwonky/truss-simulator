/**
 * Steel member checks of the truss: the AISC 360-22 strengths of ./member.ts applied to the stations of a
 * member from the frame analysis (axial N, moment M, shear V). Units here: lb, in, in-lb, psi (the analysis units).
 *
 * Effective lengths (documented assumptions, see docs/reference/steel-checks.md):
 *  - in plane: K = 1.0 for chords between panel points, K = 0.9 for webs (the welded ends are restrained by the
 *    chords; CIDECT and Packer and Henderson allow 0.75, 0.9 is the more cautious common value), K = 2.1 for the
 *    free end of an overhang tail (sidesway);
 *  - out of plane: chords are braced by the purlins or ceiling at the bracing spacing of the model (Lb, K = 1.0),
 *    webs are unbraced over their length (K = 1.0).
 *  Allowable (ASD) strengths Pn / Omega; the load duration factor CD of wood design does not apply to steel.
 */
import {
  amplifier,
  compressionStrength,
  flexureStrength,
  interaction,
  shearStrength,
  tensionStrength,
  MAX_COMPRESSION_SLENDERNESS,
  MAX_TENSION_SLENDERNESS,
  type CompressionStrength,
  type FlexureStrength,
  type ShearStrength,
  type TensionStrength,
} from './member';
import { STEEL_E } from '@/steel/grades';
import type { SteelMemberInfo } from '@/analysis/types';

export const K_CHORD = 1.0;
export const K_WEB_IN_PLANE = 0.9;
export const K_OVERHANG = 2.1;

export interface SteelContext {
  steel: SteelMemberInfo;
  /** In-plane effective length K L and out-of-plane K Lb, in. */
  KLx: number;
  KLy: number;
  /** Tension L / r used for the slenderness advisory. */
  Lx: number;
  Ly: number;
  compression: CompressionStrength;
  tension: TensionStrength;
  flexure: FlexureStrength;
  shear: ShearStrength;
  /** Allowable strengths in lb and in-lb. */
  Pc: number;
  Pt: number;
  Mc: number;
  Vc: number;
  /** Euler load of the in-plane axis, lb (for the B1 amplifier). */
  Pe1: number;
}

/** Build the strengths of a member. `Kx` in plane, `Lb` the unbraced length out of plane (K = 1). */
export function steelContext(steel: SteelMemberInfo, length: number, Kx: number, Lb: number): SteelContext {
  const { sec, grade } = steel;
  const KLx = Kx * length;
  const KLy = Lb;
  const compression = compressionStrength(sec, grade, KLx, KLy);
  const tension = tensionStrength(sec, grade);
  const flexure = flexureStrength(sec, grade, Lb);
  const shear = shearStrength(sec, grade);
  const E = STEEL_E;
  return {
    steel,
    KLx,
    KLy,
    Lx: length,
    Ly: Lb,
    compression,
    tension,
    flexure,
    shear,
    Pc: compression.Pc * 1000,
    Pt: tension.Pc * 1000,
    Mc: flexure.Mc * 1000,
    Vc: shear.Vc * 1000,
    Pe1: ((Math.PI ** 2 * E * sec.Ix) / (KLx * KLx)) * 1000,
  };
}

/** What limits a steel member, with the AISC section. */
export type SteelGoverning =
  | 'tension yielding'
  | 'tension rupture'
  | 'compression (flexural buckling)'
  | 'compression (slender walls)'
  | 'flexure'
  | 'shear'
  | 'combined axial and flexure';

export interface SteelStress {
  tension: number;
  compression: number;
  bending: number;
  combined: number;
  shear: number;
  /** AISC section text of the check that gives `combined`, e.g. 'H1-1a'. */
  equation: 'H1-1a' | 'H1-1b' | '';
}

/** Ratios of one stress state: N (lb, + tension), M (in-lb), V (lb). `panelPoint`: at a member end (no P-delta amplification). */
export function steelStress(ctx: SteelContext, N: number, M: number, V: number, panelPoint = false): SteelStress {
  const bendingRaw = Math.abs(M) / ctx.Mc;
  const shear = Math.abs(V) / ctx.Vc;
  if (N >= 0) {
    const Pr = N;
    const tension = Pr / ctx.Pt;
    const inter = interaction(Pr, ctx.Pt, Math.abs(M), ctx.Mc);
    return { tension, compression: 0, bending: bendingRaw, combined: Math.max(inter.value, bendingRaw), shear, equation: inter.equation };
  }
  const Pr = -N;
  const B1 = panelPoint ? 1 : amplifier(Pr, ctx.Pe1);
  const Mr = Math.abs(M) * B1;
  const compression = Pr / ctx.Pc;
  const inter = interaction(Pr, ctx.Pc, Mr, ctx.Mc);
  return { tension: 0, compression, bending: Mr / ctx.Mc, combined: Math.max(inter.value, compression), shear, equation: inter.equation };
}

/** Plain words and AISC section for what governs a stress state. */
export function steelGoverning(ctx: SteelContext, r: SteelStress, N: number): { label: SteelGoverning; section: string } {
  if (r.shear > r.combined) return { label: 'shear', section: 'G4' };
  const bendingShare = r.bending > 1e-9 ? r.bending / Math.max(r.combined, 1e-9) : 0;
  if (N > 0) {
    if (bendingShare > 0.25 && r.equation !== '') return { label: 'combined axial and flexure', section: `${r.equation} (D2, F7)` };
    return ctx.tension.governs === 'rupture'
      ? { label: 'tension rupture', section: 'D2' }
      : { label: 'tension yielding', section: 'D2' };
  }
  if (N < 0) {
    if (bendingShare > 0.25) return { label: 'combined axial and flexure', section: `${r.equation} (E3, F7)` };
    return ctx.compression.slender
      ? { label: 'compression (slender walls)', section: 'E7' }
      : { label: 'compression (flexural buckling)', section: 'E3' };
  }
  return { label: 'flexure', section: `F7 (${ctx.flexure.limit})` };
}

/** Advisory messages: slenderness limits of AISC 360 E2 and D1 user notes (not strength limits). */
export function steelAdvisories(ctx: SteelContext, compressed: boolean, tensioned: boolean): string[] {
  const out: string[] = [];
  if (compressed && ctx.compression.KLr > MAX_COMPRESSION_SLENDERNESS) {
    out.push(`KL/r = ${ctx.compression.KLr.toFixed(0)} is over 200 (AISC E2 user note, advisory)`);
  }
  if (tensioned) {
    const Lr = Math.max(ctx.Lx / ctx.steel.sec.rx, ctx.Ly / ctx.steel.sec.ry);
    if (Lr > MAX_TENSION_SLENDERNESS) out.push(`L/r = ${Lr.toFixed(0)} is over 300 (AISC D1 user note, advisory)`);
  }
  return out;
}
