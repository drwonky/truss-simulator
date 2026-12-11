/**
 * A small table of common light W-shapes (wide flange, ASTM A992, Fy 50 ksi, Fu 65 ksi) for the post-and-beam wall option.
 *
 * Values are the AISC Steel Construction Manual Table 1-1 values (dimensions d, bf, tw, tf in inches, A in in2, Ix, Iy in
 * in4, Sx, Zx in in3, ry in, J in in4, weight in lb per foot). The Manual was not available to the program's author when
 * these were entered, so they were typed from memory of the published table and are cross-checked in the tests: A x 490 pcf
 * must give the weight, and Ix, Sx and Zx recomputed from d, bf, tw and tf (rectangles, fillets ignored) must come within a
 * few percent of the table. Check them against the Manual before relying on a size. Derived values (Cw, rts, ho) are
 * computed here, not stored: Cw = Iy ho^2 / 4 for a doubly symmetric I-shape, rts^2 = sqrt(Iy Cw) / Sx, ho = d - tf.
 */
export interface WShape {
  /** 'W8x18'. */
  id: string;
  /** Weight, lb per foot. */
  weightPlf: number;
  d: number;
  bf: number;
  tw: number;
  tf: number;
  A: number;
  Ix: number;
  Sx: number;
  Zx: number;
  Iy: number;
  ry: number;
  J: number;
}

export const W_SHAPE_FY = 50;
export const W_SHAPE_FU = 65;
export const W_SHAPE_GRADE = 'A992';

export const W_SHAPES: readonly WShape[] = [
  { id: 'W6x9', weightPlf: 9, d: 5.9, bf: 3.94, tw: 0.17, tf: 0.215, A: 2.68, Ix: 16.4, Sx: 5.56, Zx: 6.23, Iy: 2.2, ry: 0.905, J: 0.0405 },
  { id: 'W6x12', weightPlf: 12, d: 6.03, bf: 4.0, tw: 0.23, tf: 0.28, A: 3.55, Ix: 22.1, Sx: 7.31, Zx: 8.3, Iy: 2.99, ry: 0.918, J: 0.0903 },
  { id: 'W8x10', weightPlf: 10, d: 7.89, bf: 3.94, tw: 0.17, tf: 0.205, A: 2.96, Ix: 30.8, Sx: 7.81, Zx: 8.87, Iy: 2.09, ry: 0.841, J: 0.0426 },
  { id: 'W8x13', weightPlf: 13, d: 7.99, bf: 4.0, tw: 0.23, tf: 0.255, A: 3.84, Ix: 39.6, Sx: 9.91, Zx: 11.4, Iy: 2.73, ry: 0.843, J: 0.0871 },
  { id: 'W8x18', weightPlf: 18, d: 8.14, bf: 5.25, tw: 0.23, tf: 0.33, A: 5.26, Ix: 61.9, Sx: 15.2, Zx: 17.0, Iy: 7.97, ry: 1.23, J: 0.172 },
  { id: 'W10x12', weightPlf: 12, d: 9.87, bf: 3.96, tw: 0.19, tf: 0.21, A: 3.54, Ix: 53.8, Sx: 10.9, Zx: 12.6, Iy: 2.18, ry: 0.785, J: 0.0547 },
  { id: 'W10x19', weightPlf: 19, d: 10.2, bf: 4.02, tw: 0.25, tf: 0.395, A: 5.62, Ix: 96.3, Sx: 18.8, Zx: 21.6, Iy: 4.29, ry: 0.874, J: 0.233 },
  { id: 'W12x14', weightPlf: 14, d: 11.9, bf: 3.97, tw: 0.2, tf: 0.225, A: 4.16, Ix: 88.6, Sx: 14.9, Zx: 17.4, Iy: 2.36, ry: 0.753, J: 0.0704 },
  { id: 'W12x19', weightPlf: 19, d: 12.2, bf: 4.01, tw: 0.235, tf: 0.35, A: 5.57, Ix: 130, Sx: 21.3, Zx: 24.7, Iy: 3.76, ry: 0.822, J: 0.18 },
  { id: 'W12x26', weightPlf: 26, d: 12.2, bf: 6.49, tw: 0.23, tf: 0.38, A: 7.65, Ix: 204, Sx: 33.4, Zx: 37.2, Iy: 17.3, ry: 1.51, J: 0.3 },
];

export const getWShape = (id: string): WShape => {
  const s = W_SHAPES.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown W-shape "${id}"`);
  return s;
};

/** Derived properties used by the lateral-torsional buckling check (AISC 360 F2). */
export function wShapeDerived(s: WShape): { ho: number; Cw: number; rts: number } {
  const ho = s.d - s.tf;
  const Cw = (s.Iy * ho * ho) / 4;
  const rts = Math.sqrt(Math.sqrt(s.Iy * Cw) / s.Sx);
  return { ho, Cw, rts };
}
