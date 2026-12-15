/**
 * The truss to wall connection of a STEEL truss (the Simpson hurricane ties are wood hardware).
 *
 * Steel truss on a steel beam: two things, both welded (AISC 360-22 Chapter J).
 *  - Two bent tie plates per bearing, one on each side of the heel, like a hurricane tie in steel: a flat bar welded to the side face of the bottom
 *    chord, bent 90 degrees and welded to the inner face of the beam. They carry the whole uplift on their own (plate tension yield and rupture, D2;
 *    the eccentric pull at the bend, a plate flexure interaction; the fillet welds on each leg, J2.4).
 *  - Fillet welds along both sides of the bottom chord on the beam top over the bearing (J2.2b, J2.4): the horizontal shear (along and across the wall).
 *    They are the backup of the ties for uplift, which is not counted on.
 * Steel truss on a wood wall: a clip angle L2x2x1/4 x 2 with a through bolt in the chord (J3) and lag screws into the wood (NDS 12.2 withdrawal).
 *
 * Strength design (ASCE 7-22 2.3.1 combinations) for the steel parts; ASD with the load duration factor for the lags.
 * Assumptions, stated in the notes: A36 plate (Fy 36, Fu 58 ksi), A500 chord wall (design wall 0.93 t), E70XX, the beam wall under the weld not thinner
 * than the chord wall for the J2.4 minimum (the thicker part governs), no other restraint to the horizontal load.
 */
import { asdCombos, comboDemands, strengthCombos, type ComboDemand } from './combos';
import { maxFilletWeld, minFilletWeld } from './steelBase';
import { SPECIES_G } from './wood';
import type { ConnectorOptions, ConnectorRow, DirectionCheck, TrussBearing } from './types';
import type { FoundationConnector } from '../contract';

const FEXX = 70;
const PHI_W = 0.75;
/** phi Rn of a fillet weld per inch of leg size per inch of length, lb (0.75 x 0.60 x 70 ksi x 0.7071). */
export const FILLET_LB_PER_IN = PHI_W * 0.6 * FEXX * 0.7071 * 1000;
const FY_PL = 36;
const FU_PL = 58;
const FU_TUBE = 58;
const TIE_WIDTH = 2;
const TIE_LEG = 3;
const PLATES = [0.1875, 0.25, 0.3125, 0.375];

export interface SteelTrussOptions {
  /** Bottom chord HSS width across the truss and design wall thickness, in. */
  chordB: number;
  chordT: number;
  /** Trusses per wall. */
  count: number;
}

const sixteenths = (v: number): string => {
  const n = Math.round(v * 16);
  return n % 16 === 0 ? String(n / 16) : n % 8 === 0 ? `${n / 8}/2` : n % 4 === 0 ? `${n / 4}/4` : n % 2 === 0 ? `${n / 2}/8` : `${n}/16`;
};

const check = (direction: string, demand: number, allowable: number, combo: string): DirectionCheck => ({ direction, demand, allowable, ratio: allowable > 0 ? demand / allowable : demand > 0 ? Infinity : 0, combo, unit: 'lb' });

const worst = (ds: ComboDemand[], pick: (d: ComboDemand) => number): { v: number; combo: string } => {
  let v = 0;
  let combo = '-';
  for (const d of ds) {
    const x = pick(d);
    if (x > v) {
      v = x;
      combo = d.combo.name;
    }
  }
  return { v, combo };
};

export interface WeldedBearing {
  plate: number;
  tieWeld: number;
  chordWeld: number;
  chordWeldLength: number;
  tieUplift: number;
  tiePlateAllowable: number;
  tieWeldAllowable: number;
  shear: number;
  chordWeldAllowable: number;
}

/** The welded bearing connection of a steel truss on a steel beam: the smallest plate, tie weld and chord weld that carry the bearing loads. */
export function designWeldedBearing(b: TrussBearing, opts: ConnectorOptions, t: SteelTrussOptions): { row: ConnectorRow; connector: FoundationConnector; detail: WeldedBearing } {
  const lrfd = comboDemands([b.loads], strengthCombos(opts.sds));
  const U = worst(lrfd, (d) => d.uplift);
  const H = worst(lrfd, (d) => Math.hypot(d.v.fx, d.v.fy));
  const base = { id: `tie-${b.id}`, at: b.id, location: `Truss ${b.id} bearing`, role: 'Truss to beam' };
  const Tu = U.v / 2; // per tie plate
  const wMinChord = Math.min(minFilletWeld(t.chordT), t.chordT);
  const wMaxChord = Math.max(1 / 16, maxFilletWeld(t.chordT));
  const baseMetalPerIn = Math.min(0.9 * 46, PHI_W * 0.6 * FU_TUBE) * t.chordT * 1000;

  // Tie plate: the thinnest standard thickness whose tension, rupture, bend and welds pass.
  let plate = PLATES[PLATES.length - 1]!;
  let tieW = 0;
  let plateCap = 0;
  let weldCap = 0;
  let plateRatio = Infinity;
  let weldRatio = Infinity;
  for (const tp of PLATES) {
    const Ag = TIE_WIDTH * tp;
    const yieldCap = 0.9 * FY_PL * Ag * 1000;
    const ruptureCap = 0.75 * FU_PL * Ag * 1000;
    const tension = Math.min(yieldCap, ruptureCap);
    // Eccentric pull at the bend: the line of pull is offset by the plate thickness from the weld line; M = Tu e, phi Mn = 0.9 Fy Z, Z = w t^2 / 4.
    const flex = 0.9 * FY_PL * ((TIE_WIDTH * tp * tp) / 4) * 1000;
    const inter = Tu / tension + (Tu * tp) / flex;
    const wMin = Math.min(minFilletWeld(Math.max(tp, t.chordT)), tp);
    const wMax = Math.max(wMin, maxFilletWeld(tp));
    const perimeter = 2 * (TIE_WIDTH + TIE_LEG);
    let w = wMin;
    let capW = Math.min(FILLET_LB_PER_IN * w, baseMetalPerIn * 1) * perimeter;
    while (Tu > capW && w + 1 / 16 <= wMax + 1e-9) {
      w += 1 / 16;
      capW = Math.min(FILLET_LB_PER_IN * w, baseMetalPerIn) * perimeter;
    }
    plate = tp;
    tieW = w;
    plateCap = tension;
    weldCap = capW;
    plateRatio = inter;
    weldRatio = Tu / capW;
    if (inter <= 1 && weldRatio <= 1) break;
  }
  // Chord welds, both sides over the bearing length, for the horizontal shear.
  const need = H.v;
  let wC = wMinChord;
  let len = Math.max(2, 4 * wC);
  const capPerIn = (w: number): number => Math.min(FILLET_LB_PER_IN * w, baseMetalPerIn);
  for (let w = wMinChord; w <= wMaxChord + 1e-9; w += 1 / 16) {
    const l = Math.max(2, 4 * w, need / (2 * capPerIn(w)));
    wC = w;
    len = Math.ceil(l * 2 - 1e-9) / 2;
    if (len <= 4) break;
  }
  const chordCap = 2 * len * capPerIn(wC);
  const chordRatio = need / chordCap;
  const checks: DirectionCheck[] = [
    { direction: `uplift per tie plate, PL ${sixteenths(plate)} x ${TIE_WIDTH} (tension yield / rupture D2 and the bend)`, demand: Tu, allowable: plateRatio > 0 ? Tu / plateRatio : plateCap, ratio: plateRatio, combo: U.combo, unit: 'lb' },
    check(`tie plate welds, ${sixteenths(tieW)} in all around, 2 legs (J2.4)`, Tu, weldCap, U.combo),
    check(`horizontal shear on the chord welds, ${sixteenths(wC)} x ${len} in each side (J2.4)`, need, chordCap, H.combo),
  ];
  const ratio = Math.max(plateRatio, weldRatio, chordRatio);
  const ok = Number.isFinite(ratio) && ratio <= 1;
  const text = `${sixteenths(wC)} in fillet x ${len} in each side of the chord + two PL ${sixteenths(plate)} x ${TIE_WIDTH} bent 90 deg ties (${TIE_LEG} in legs), welded all around, ${sixteenths(tieW)} in fillet, E70XX`;
  const row: ConnectorRow = {
    ...base,
    product: `Truss to beam: ${text}`,
    fasteners: 'E70XX fillet welds; A36 tie plates',
    checks,
    ratio,
    ok,
    source: 'AISC 360-22 D2, J2.2b, J2.4',
    notes: [
      `Two bent tie plates per truss bearing (one on each side of the heel: a flat bar welded to the side face of the bottom chord, bent 90 degrees and welded to the inner face of the beam, like a hurricane tie in steel). The ties are designed to carry the whole uplift (${U.v.toFixed(0)} lb, ${(U.v / 2).toFixed(0)} lb each, ${U.combo}) on their own; the chord welds are the backup and carry the horizontal shear (${H.v.toFixed(0)} lb, ${H.combo}).`,
      `Fillet strength phi Rn = 0.75 x 0.60 x ${FEXX} ksi x 0.7071 w = ${FILLET_LB_PER_IN.toFixed(0)} w lb/in; tie plate Fy ${FY_PL} / Fu ${FU_PL} ksi: phi Rn = min(0.9 Fy Ag, 0.75 Fu Ae); bend: Tu/phiTn + Tu e/phiMn <= 1 with e = the plate thickness; fillet minimum size J2.4 on the thicker part (the beam wall is taken as not thicker than the chord wall), maximum J2.2b; minimum weld length 4w (J2.2b); chord wall base metal at the weld ${baseMetalPerIn.toFixed(0)} lb/in.`,
      'The tie plates also stiffen the chord walls at the bearing, which helps the wall yielding and crippling check at the support (not counted on here).',
    ],
  };
  const connector: FoundationConnector = { id: `tie-${b.id}`, at: b.id, kind: 'weld', label: text, embedment: 0, footprint: { width: TIE_WIDTH, length: len }, ratio, plateThickness: plate };
  return { row, connector, detail: { plate, tieWeld: tieW, chordWeld: wC, chordWeldLength: len, tieUplift: Tu, tiePlateAllowable: plateCap, tieWeldAllowable: weldCap, shear: need, chordWeldAllowable: chordCap } };
}

/** Steel truss on a wood wall: a clip angle L2x2x1/4 x 2 with a 1/2 in through bolt in the chord and two 1/2 in lag screws into the top plate or beam. */
export function designClipAngleBearing(b: TrussBearing, opts: ConnectorOptions, t: SteelTrussOptions): { row: ConnectorRow; connector: FoundationConnector } {
  const base = { id: `tie-${b.id}`, at: b.id, location: `Truss ${b.id} bearing`, role: 'Truss to wall' };
  const lrfd = comboDemands([b.loads], strengthCombos(opts.sds));
  const asd = comboDemands([b.loads], asdCombos(opts.sds));
  const dB = 0.5;
  const Ab = (Math.PI * dB * dB) / 4;
  // Bolt through the chord wall: shear (A307, Fnv 27 ksi) and bearing 2.4 d t Fu, phi 0.75, uplift passing through the vertical leg.
  const boltShear = PHI_W * 27 * Ab * 1000;
  const bearing = PHI_W * 2.4 * dB * t.chordT * FU_TUBE * 1000;
  const boltCap = Math.min(boltShear, bearing);
  const U = worst(lrfd, (d) => d.uplift);
  // Lag screws: withdrawal W' = 1800 G^1.5 D^0.75 lb per inch of thread penetration (NDS 12.2-1), 2 lags, 3 in of thread, load duration CD.
  const G = SPECIES_G[opts.species];
  const Wp = 1800 * G ** 1.5 * dB ** 0.75;
  const lagCap = (cd: number): number => 2 * Wp * 3 * cd;
  let lagRatio = 0;
  let lagCombo = '-';
  let lagDem = 0;
  let lagAllow = 0;
  for (const d of asd) {
    const cap = lagCap(d.combo.cd);
    const r = d.uplift / cap;
    if (r >= lagRatio) {
      lagRatio = r;
      lagCombo = d.combo.name;
      lagDem = d.uplift;
      lagAllow = cap;
    }
  }
  const checks = [
    check('uplift on the 1/2 in through bolt in the chord (shear and bearing, J3)', U.v, boltCap, U.combo),
    check('uplift on two 1/2 in lag screws, 3 in thread (NDS 12.2 withdrawal)', lagDem, lagAllow, lagCombo),
  ];
  const ratio = Math.max(...checks.map((c) => c.ratio));
  const text = 'clip angle L2x2x1/4 x 2, 1/2 in through bolt in the chord, two 1/2 in lag screws x 4 into the wood';
  return {
    row: {
      ...base,
      product: `Truss to wall: ${text}`,
      fasteners: '1/2 in A307 bolt; 1/2 in lag screws',
      checks,
      ratio,
      ok: ratio <= 1,
      source: 'AISC 360-22 J3, NDS 12.2',
      notes: [
        'A steel truss on a wood wall: one clip angle per bearing. The lateral load on the lags (NDS 12.3) and the edge distances are not checked here: verify them. Withdrawal uses the lag screw reference value for the species specific gravity with the load duration factor of the combination.',
        'The through bolt is A307, threads in the shear plane (Fnv 27 ksi); bearing on the chord wall 2.4 d t Fu.',
      ],
    },
    connector: { id: `tie-${b.id}`, at: b.id, kind: 'clip-angle', label: text, embedment: 0, footprint: { width: 2, length: 2 }, ratio },
  };
}
