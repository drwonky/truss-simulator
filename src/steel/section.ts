/**
 * Section properties of rectangular and square hollow structural sections (HSS), computed from the
 * geometry (no tables), with the AISC conventions:
 *
 *  - the design wall thickness t_des = 0.93 t_nom for ERW tube (AISC 360-22 B4.2; A1085 uses t_nom);
 *    all properties use t_des, the weight per foot uses t_nom (AISC Manual);
 *  - outside corner radius Ro = 2 t, inside radius Ri = t (AISC Manual, Part 1, rectangular HSS);
 *  - flat widths b = B - 3 t, h = H - 3 t (AISC 360 B4.1b).
 *
 * H is the depth in the plane of the truss, B the width out of the plane. Ix is about the axis
 * perpendicular to the truss plane (in-plane bending), Iy about the axis in the plane.
 * Units: inches, kips/ksi are not used here: areas in in^2, inertia in in^4, moduli in in^3.
 */
import { STEEL_UNIT_WEIGHT } from './grades';

export interface HssSection {
  H: number;
  B: number;
  /** Nominal and design wall thickness, in. */
  tNom: number;
  t: number;
  /** Outside corner radius, in. */
  Ro: number;
  A: number;
  Ix: number;
  Iy: number;
  Sx: number;
  Sy: number;
  Zx: number;
  Zy: number;
  rx: number;
  ry: number;
  /** St Venant torsional constant, in^4. */
  J: number;
  /** Flat widths of the walls parallel to B (flanges) and to H (webs), in. */
  b: number;
  h: number;
  /** Nominal weight per foot, lb/ft (nominal wall). */
  weightPlf: number;
}

interface Rounded {
  A: number;
  Ix: number;
  Iy: number;
  /** Plastic moduli of the solid rounded rectangle. */
  Zx: number;
  Zy: number;
}

/** Properties of a solid rectangle H x B (H in y) with all four corners rounded to radius r. */
function roundedRect(H: number, B: number, r: number): Rounded {
  const qA = (Math.PI * r * r) / 4;
  const qIc = (Math.PI / 16 - 4 / (9 * Math.PI)) * r ** 4;
  const qOff = (4 * r) / (3 * Math.PI);
  const A = H * B - (4 - Math.PI) * r * r;
  // About the x axis (y vertical): the core rectangle across the full width, the two top and bottom strips, four quarter discs.
  const core = (b: number, h: number): number => (b * h ** 3) / 12;
  const quarters = (hy: number): number => {
    // I about the axis through the centre of four quarter discs whose centres are hy from it (distance measured across the axis).
    const yc = hy + qOff;
    return 4 * (qIc + qA * yc * yc);
  };
  const Ix = core(B, H - 2 * r) + 2 * (core(B - 2 * r, r) + (B - 2 * r) * r * (H / 2 - r / 2) ** 2) + quarters(H / 2 - r);
  const Iy = core(H, B - 2 * r) + 2 * (core(H - 2 * r, r) + (H - 2 * r) * r * (B / 2 - r / 2) ** 2) + quarters(B / 2 - r);
  // Plastic modulus = 2 x first moment of half the area about the neutral axis.
  const qx = (B * (H / 2 - r) ** 2) / 2 + (B - 2 * r) * r * (H / 2 - r / 2) + 2 * qA * (H / 2 - r + qOff);
  const qy = (H * (B / 2 - r) ** 2) / 2 + (H - 2 * r) * r * (B / 2 - r / 2) + 2 * qA * (B / 2 - r + qOff);
  return { A, Ix, Iy, Zx: 2 * qx, Zy: 2 * qy };
}

/** Rectangular HSS properties; H >= 0 is the depth in the truss plane, B the width, tNom the nominal wall, tdesFactor 0.93 or 1. */
export function hssSection(H: number, B: number, tNom: number, tdesFactor = 0.93): HssSection {
  const t = tNom * tdesFactor;
  const outer = (tt: number): { o: Rounded; i: Rounded } => {
    const Ro = 2 * tt;
    return { o: roundedRect(H, B, Ro), i: roundedRect(H - 2 * tt, B - 2 * tt, Math.max(0, Ro - tt)) };
  };
  const { o, i } = outer(t);
  const A = o.A - i.A;
  const Ix = o.Ix - i.Ix;
  const Iy = o.Iy - i.Iy;
  const Zx = o.Zx - i.Zx;
  const Zy = o.Zy - i.Zy;
  // Torsion (Bredt) on the mid-wall line plus the St Venant wall term, with the corner radius at mid-wall.
  const rm = 2 * t - t / 2;
  const Ap = (B - t) * (H - t) - (4 - Math.PI) * rm * rm;
  const ps = 2 * ((B - t) + (H - t)) - 2 * (4 - Math.PI) * rm;
  const J = (4 * Ap * Ap * t) / ps + (t ** 3 * ps) / 3;
  // Weight from the nominal wall.
  const n = outer(tNom);
  const Anom = n.o.A - n.i.A;
  return {
    H,
    B,
    tNom,
    t,
    Ro: 2 * t,
    A,
    Ix,
    Iy,
    Sx: Ix / (H / 2),
    Sy: Iy / (B / 2),
    Zx,
    Zy,
    rx: Math.sqrt(Ix / A),
    ry: Math.sqrt(Iy / A),
    J,
    b: B - 3 * t,
    h: H - 3 * t,
    weightPlf: (Anom * STEEL_UNIT_WEIGHT) / 144,
  };
}
