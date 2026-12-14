/**
 * ACI 318-19 Chapter 17 anchoring to concrete: cast-in headed anchors (bolts, hex-nut or head bearing).
 *
 * Reusable functions, each returning the nominal strength with the intermediate factors, so a calculation
 * sheet can show the equation. Units: inches, pounds, psi. Strength design (phi Rn >= Ru); the connector
 * design converts to the ASD ratio by using the strength-level demand of the ASCE 7 section 2.3 combinations
 * (see designConnectors) and reports the ASD-equivalent allowable = phi Rn / alpha, with
 * alpha = Ru / Ra of the governing combination (1.43 for seismic 0.7E, 1.67 for wind 0.6W).
 *
 * Section references are to ACI 318-19:
 *   17.6.1 steel strength of anchor in tension          Nsa = Ase,N futa
 *   17.6.2 concrete breakout in tension                 Ncb / Ncbg = (ANc/ANco) psi_ed psi_c psi_cp Nb,  Nb = kc lambda_a sqrt(f'c) hef^1.5
 *   17.6.3 pullout (headed anchor)                      Npn = psi_c,P 8 Abrg f'c
 *   17.6.4 side-face blowout (hef > 2.5 ca1)            Nsb = 13 ca1 sqrt(Abrg) lambda_a sqrt(f'c)
 *   17.7.1 steel strength of anchor in shear            Vsa = 0.6 Ase,V futa (cast-in headed stud / bolt, x 0.8 with a grout pad)
 *   17.7.2 concrete breakout in shear                   Vcb = (AVc/AVco) psi_ed psi_c psi_h Vb
 *   17.7.3 pryout                                       Vcp = kcp Ncb
 *   17.8   tension-shear interaction                    full strength if V <= 0.2 phiVn or N <= 0.2 phiNn, else N/phiNn + V/phiVn <= 1.2
 *   17.9   minimum edge distance and spacing
 *   17.10  seismic: SDC C-F, concrete strengths x 0.75 (17.10.5.4, 17.10.6.4), ductile steel preferred
 */

export interface AnchorSteel {
  id: string;
  label: string;
  /** Specified yield and tensile strengths, psi. */
  fya: number;
  futa: number;
  /** ASTM F1554 grade 36 / 55 / 105 are ductile steel elements (ACI 318 Chapter 2: elongation >= 14 %, area reduction >= 30 %). */
  ductile: boolean;
}

export const ANCHOR_STEELS: Record<string, AnchorSteel> = {
  'f1554-36': { id: 'f1554-36', label: 'ASTM F1554 Gr 36', fya: 36000, futa: 58000, ductile: true },
  'f1554-55': { id: 'f1554-55', label: 'ASTM F1554 Gr 55', fya: 55000, futa: 75000, ductile: true },
  'f1554-105': { id: 'f1554-105', label: 'ASTM F1554 Gr 105', fya: 105000, futa: 125000, ductile: true },
};

/** Threads per inch of UNC bolts, by nominal diameter. */
export const UNC_THREADS: Record<string, number> = { '0.375': 16, '0.5': 13, '0.625': 11, '0.75': 10, '0.875': 9, '1': 8, '1.125': 7, '1.25': 7, '1.5': 6, '1.75': 5, '2': 4.5 };

/** Across-flats width of heavy hex nuts (ASME B18.2.2), in. */
export const HEAVY_HEX_AF: Record<string, number> = { '0.375': 0.6875, '0.5': 0.875, '0.625': 1.0625, '0.75': 1.25, '0.875': 1.4375, '1': 1.625, '1.125': 1.8125, '1.25': 2, '1.5': 2.375, '1.75': 2.75, '2': 3.125 };

const key = (d: number): string => String(d);

/** Strength reduction factors, ACI 318-19 17.5.3 (cast-in anchors). Condition B = no supplementary reinforcement. */
export interface PhiFactors {
  steelTension: number;
  steelShear: number;
  concrete: number;
}

export function phiFactors(condition: 'A' | 'B' = 'B', ductile = true): PhiFactors {
  return {
    steelTension: ductile ? 0.75 : 0.65,
    steelShear: ductile ? 0.65 : 0.60,
    concrete: condition === 'A' ? 0.75 : 0.70,
  };
}

/** Effective tensile stress area of a threaded rod, 17.6.1 Ase,N = pi/4 (da - 0.9743 / nt)^2, in^2. */
export function threadedArea(da: number): number {
  const nt = UNC_THREADS[key(da)];
  if (nt === undefined) throw new Error(`no UNC thread data for a ${da} in rod`);
  return (Math.PI / 4) * (da - 0.9743 / nt) ** 2;
}

/** Net bearing area of a heavy hex nut (or head) on the concrete: hex area less the rod area, in^2 (Abrg of 17.6.3). */
export function heavyHexBearingArea(da: number): number {
  const af = HEAVY_HEX_AF[key(da)];
  if (af === undefined) throw new Error(`no heavy hex nut size for a ${da} in rod`);
  return (Math.sqrt(3) / 2) * af * af - (Math.PI / 4) * da * da;
}

/** 17.6.1.2: futa is limited to the smaller of 1.9 fya and 125,000 psi. */
export function usableFuta(steel: AnchorSteel): number {
  return Math.min(steel.futa, 1.9 * steel.fya, 125000);
}

export interface SteelStrength {
  Ase: number;
  /** Nominal, lb. */
  Nsa: number;
  Vsa: number;
  phiNsa: number;
  phiVsa: number;
  equation: string;
}

/** 17.6.1 and 17.7.1.2(b): nominal steel strength of a cast-in anchor rod in tension and shear. `grout`: built-up grout pad under the plate (x 0.8 on Vsa, 17.7.1.3). */
export function steelStrength(da: number, steel: AnchorSteel, grout = false): SteelStrength {
  const Ase = threadedArea(da);
  const futa = usableFuta(steel);
  const Nsa = Ase * futa;
  const Vsa = 0.6 * Ase * futa * (grout ? 0.8 : 1);
  const phi = phiFactors('B', steel.ductile);
  return {
    Ase,
    Nsa,
    Vsa,
    phiNsa: phi.steelTension * Nsa,
    phiVsa: phi.steelShear * Vsa,
    equation: `Ase = pi/4 (${da} - 0.9743/${UNC_THREADS[key(da)]})^2 = ${Ase.toFixed(4)} in^2; Nsa = Ase futa = ${Ase.toFixed(4)} x ${futa.toFixed(0)} = ${Nsa.toFixed(0)} lb`,
  };
}

/** 17.6.2.2.1: basic concrete breakout strength of a single cast-in anchor in cracked concrete, lb. kc = 24 (cast-in), hef < 11 in; 16 hef^(5/3) for 11 <= hef <= 25. lambda_a = 1 for normal weight. */
export function basicBreakout(hef: number, fc: number, lambdaA = 1): number {
  const root = Math.sqrt(fc);
  if (hef >= 11 && hef <= 25) return 16 * lambdaA * root * hef ** (5 / 3);
  return 24 * lambdaA * root * hef ** 1.5;
}

/** Length of the union of intervals [x - h, x + h] clipped to [-lo, hi]. */
function unionLength(xs: number[], h: number, lo: number, hi: number): number {
  const iv = xs.map((x) => [Math.max(x - h, -lo), Math.min(x + h, hi)] as [number, number]).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const seg of iv) {
    if (seg[1] <= seg[0]) continue;
    if (!cur) cur = [seg[0], seg[1]];
    else if (seg[0] <= cur[1]) cur[1] = Math.max(cur[1], seg[1]);
    else {
      total += cur[1] - cur[0];
      cur = [seg[0], seg[1]];
    }
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

export interface Edges {
  /** Distances from the anchor pattern origin to the concrete edges, in: -x, +x, -y, +y (Infinity = no edge). */
  left: number;
  right: number;
  bottom: number;
  top: number;
}

export const NO_EDGES: Edges = { left: Infinity, right: Infinity, bottom: Infinity, top: Infinity };

export interface TensionBreakoutInput {
  hef: number;
  fc: number;
  /** Rod positions of the anchors in tension, in (x, y from the origin that the edges are measured from). */
  anchors: { x: number; y: number }[];
  edges?: Edges;
  cracked?: boolean;
  /** Condition A (supplementary reinforcement) or B. */
  condition?: 'A' | 'B';
  lambdaA?: number;
}

export interface TensionBreakout {
  /** Effective embedment actually used (reduced for narrow members, 17.6.2.1.2). */
  hef: number;
  Nb: number;
  ANc: number;
  ANco: number;
  caMin: number;
  psiEd: number;
  psiC: number;
  psiCp: number;
  /** Nominal group (or single anchor) breakout strength, lb. */
  Ncb: number;
  phi: number;
  equation: string;
}

/** 17.6.2: concrete breakout of an anchor or group of anchors in tension (ANc from the overlapped 3 hef squares, clipped at the edges). */
export function concreteBreakoutTension(inp: TensionBreakoutInput): TensionBreakout {
  const edges = inp.edges ?? NO_EDGES;
  let hef = inp.hef;
  const xs = inp.anchors.map((a) => a.x);
  const ys = inp.anchors.map((a) => a.y);
  // Distances from the anchors to the edges (anchor-to-edge, smallest).
  const edgeDist = [edges.left + Math.min(...xs), edges.right - Math.max(...xs), edges.bottom + Math.min(...ys), edges.top - Math.max(...ys)];
  const caMin = Math.min(...edgeDist);
  const finite = edgeDist.filter(Number.isFinite);
  // 17.6.2.1.2: three or more edges closer than 1.5 hef: reduce hef to max(ca,max / 1.5, s / 3).
  if (finite.length >= 3 && edgeDist.filter((c) => c < 1.5 * hef).length >= 3) {
    const caMax = Math.max(...finite);
    const spacing = Math.max(0, ...[Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]);
    hef = Math.max(caMax / 1.5, spacing / 3);
  }
  const lx = unionLength(xs, 1.5 * hef, edges.left, edges.right);
  const ly = unionLength(ys, 1.5 * hef, edges.bottom, edges.top);
  const ANc = lx * ly;
  const ANco = 9 * hef * hef;
  const Nb = basicBreakout(hef, inp.fc, inp.lambdaA ?? 1);
  const psiEd = caMin >= 1.5 * hef ? 1 : 0.7 + (0.3 * caMin) / (1.5 * hef);
  const psiC = inp.cracked === false ? 1.25 : 1.0; // 17.6.2.5: cast-in anchors, uncracked 1.25
  const psiCp = 1; // 17.6.2.6: cast-in
  const Ncb = (ANc / ANco) * psiEd * psiC * psiCp * Nb;
  const phi = phiFactors(inp.condition ?? 'B').concrete;
  return {
    hef,
    Nb,
    ANc,
    ANco,
    caMin: Number.isFinite(caMin) ? caMin : Infinity,
    psiEd,
    psiC,
    psiCp,
    Ncb,
    phi,
    equation: `Nb = 24 sqrt(f'c) hef^1.5 = ${Nb.toFixed(0)} lb; Ncb = ANc/ANco psi_ed psi_c psi_cp Nb = (${ANc.toFixed(1)}/${ANco.toFixed(1)}) x ${psiEd.toFixed(3)} x ${psiC} x ${psiCp} x ${Nb.toFixed(0)} = ${Ncb.toFixed(0)} lb`,
  };
}

export interface Pullout {
  Abrg: number;
  Np: number;
  psiCP: number;
  Npn: number;
  phi: number;
}

/** 17.6.3: pullout of a headed anchor (heavy hex nut or head): Np = 8 Abrg f'c, psi_c,P = 1.4 uncracked, 1.0 cracked. Per anchor. */
export function pulloutStrength(da: number, fc: number, cracked = true, condition: 'A' | 'B' = 'B'): Pullout {
  const Abrg = heavyHexBearingArea(da);
  const Np = 8 * Abrg * fc;
  const psiCP = cracked ? 1 : 1.4;
  return { Abrg, Np, psiCP, Npn: psiCP * Np, phi: phiFactors(condition).concrete };
}

export interface SideFaceBlowout {
  applies: boolean;
  Nsb: number;
  /** Group value for the closely spaced anchors near an edge (spacing < 6 ca1), lb. */
  Nsbg: number;
  phi: number;
}

/** 17.6.4: side-face blowout of a headed anchor near an edge (only when hef > 2.5 ca1). ca2 = distance to the perpendicular edge. s = spacing of the anchors along the edge (group), nAlong = anchors in that row. */
export function sideFaceBlowout(da: number, hef: number, fc: number, ca1: number, ca2 = Infinity, s = 0, nAlong = 1, condition: 'A' | 'B' = 'B', lambdaA = 1): SideFaceBlowout {
  const applies = hef > 2.5 * ca1;
  const Abrg = heavyHexBearingArea(da);
  let Nsb = 13 * ca1 * Math.sqrt(Abrg) * lambdaA * Math.sqrt(fc);
  const ratio = ca2 / ca1;
  if (ratio < 3) Nsb *= (1 + Math.max(1, ratio)) / 4; // 17.6.4.1.2: 1 <= ca2/ca1 <= 3
  const group = nAlong > 1 && s < 6 * ca1 ? (1 + s / (6 * ca1)) * Nsb * nAlong : Nsb * nAlong;
  return { applies, Nsb, Nsbg: group, phi: phiFactors(condition).concrete };
}

export interface ShearBreakoutInput {
  /** Distance from the (near row of) anchors to the edge in the direction of the shear, in. */
  ca1: number;
  /** Distances from the anchors to the perpendicular edges, in (Infinity if none). */
  ca2a?: number;
  ca2b?: number;
  /** Member thickness (depth of the concrete below the anchors), in. */
  ha: number;
  /** Anchor diameter and embedment (le = min(hef, 8 da)), in. */
  da: number;
  hef: number;
  fc: number;
  /** Spacing of the anchors in the near row perpendicular to the shear (group), in; 0 for one anchor. */
  s?: number;
  nAcross?: number;
  cracked?: boolean;
  /** Supplementary reinforcement along the edge (No. 4 or larger: psi_c,V = 1.2). */
  edgeReinforced?: boolean;
  condition?: 'A' | 'B';
  lambdaA?: number;
}

export interface ShearBreakout {
  Vb: number;
  AVc: number;
  AVco: number;
  psiEd: number;
  psiC: number;
  psiH: number;
  Vcb: number;
  phi: number;
  equation: string;
}

/** 17.7.2: concrete breakout of the anchors in shear toward an edge (anchor group of the near row). */
export function shearBreakout(inp: ShearBreakoutInput): ShearBreakout {
  const { ca1, ha, da, hef, fc } = inp;
  const lambdaA = inp.lambdaA ?? 1;
  const le = Math.min(hef, 8 * da);
  const root = Math.sqrt(fc);
  const Vb = Math.min(7 * (le / da) ** 0.2 * Math.sqrt(da) * lambdaA * root * ca1 ** 1.5, 9 * lambdaA * root * ca1 ** 1.5);
  const ca2a = inp.ca2a ?? Infinity;
  const ca2b = inp.ca2b ?? Infinity;
  const s = inp.s ?? 0;
  const n = inp.nAcross ?? 1;
  const width = Math.min(ca2a, 1.5 * ca1) + Math.min(ca2b, 1.5 * ca1) + (n - 1) * s;
  const height = Math.min(ha, 1.5 * ca1);
  const AVc = width * height;
  const AVco = 4.5 * ca1 * ca1;
  const ca2 = Math.min(ca2a, ca2b);
  const psiEd = ca2 >= 1.5 * ca1 ? 1 : 0.7 + (0.3 * ca2) / (1.5 * ca1);
  const psiC = inp.cracked === false ? 1.4 : inp.edgeReinforced ? 1.2 : 1.0;
  const psiH = ha >= 1.5 * ca1 ? 1 : Math.sqrt((1.5 * ca1) / ha);
  const Vcb = Math.min(AVc / AVco, n) * psiEd * psiC * psiH * Vb; // AVc cannot exceed n AVco (17.7.2.1.3)
  const phi = phiFactors(inp.condition ?? 'B').concrete;
  return {
    Vb,
    AVc,
    AVco,
    psiEd,
    psiC,
    psiH,
    Vcb,
    phi,
    equation: `Vb = min(7 (le/da)^0.2 sqrt(da) sqrt(f'c) ca1^1.5, 9 sqrt(f'c) ca1^1.5) = ${Vb.toFixed(0)} lb; Vcb = AVc/AVco psi_ed psi_c psi_h Vb = (${AVc.toFixed(1)}/${AVco.toFixed(1)}) x ${psiEd.toFixed(3)} x ${psiC} x ${psiH.toFixed(3)} x ${Vb.toFixed(0)} = ${Vcb.toFixed(0)} lb`,
  };
}

/** 17.7.3: pryout, Vcp = kcp Ncb (kcp = 1 for hef < 2.5 in, else 2). Ncb is the breakout strength of the anchors in tension (cast-in: no cracked/uncracked difference beyond psi_c). */
export function pryoutStrength(Ncb: number, hef: number): { kcp: number; Vcp: number } {
  const kcp = hef < 2.5 ? 1 : 2;
  return { kcp, Vcp: kcp * Ncb };
}

/** 17.8: interaction of tension and shear. Returns the combined ratio (<= 1.0 passes: the 1.2 limit is applied through the 0.2 rule as 17.8.3). */
export function interactionRatio(Nua: number, phiNn: number, Vua: number, phiVn: number): number {
  const rn = phiNn > 0 ? Nua / phiNn : Nua > 0 ? Infinity : 0;
  const rv = phiVn > 0 ? Vua / phiVn : Vua > 0 ? Infinity : 0;
  if (rv <= 0.2) return rn; // 17.8.1: full tension strength permitted
  if (rn <= 0.2) return rv; // 17.8.2: full shear strength permitted
  return (rn + rv) / 1.2; // 17.8.3: Nua/phiNn + Vua/phiVn <= 1.2
}

/** How the anchors are installed: 'snug' (nuts snug tight, not torqued: the light post base default) or 'torqued'. */
export type AnchorInstall = 'snug' | 'torqued';

/**
 * Specified concrete cover for formed concrete exposed to weather or in contact with the ground (ACI 318-19 Table 20.5.1.3.1, cast-in-place
 * nonprestressed): 1-1/2 in for bars No. 5 and smaller, 2 in for No. 6 and larger, taken here by the rod diameter (a rod of 3/4 in or more
 * is read as a No. 6 or larger bar). Applying the bar cover to an anchor rod is the reading of 17.9.2, not a table of the code.
 */
export function anchorCover(da: number): number {
  return da <= 0.625 + 1e-9 ? 1.5 : 2;
}

/**
 * Minimum edge distance and spacing of cast-in headed anchors, ACI 318-19 17.9.1 and 17.9.2 (as recalled; the standard text was not
 * available to check): anchors that will be torqued, ca,min = 6 da and s,min = 6 da; anchors that will not be torqued, the edge distance
 * follows the specified cover of 20.5.1.3 (the cover to the surface of the rod: ca,min = cover + da/2) and the spacing is 4 da.
 * The default is the torqued rule so that callers that do not say keep the stricter one.
 */
export function minimumEdgeAndSpacing(da: number, install: AnchorInstall = 'torqued'): { caMin: number; spacing: number; rule: string } {
  if (install === 'torqued') return { caMin: 6 * da, spacing: 6 * da, rule: 'ca,min = 6 da (ACI 318-19 17.9.2, torqued cast-in anchors), s,min = 6 da (17.9.1)' };
  const cover = anchorCover(da);
  return { caMin: cover + da / 2, spacing: 4 * da, rule: `ca,min = specified cover ${cover} in + da/2 (ACI 318-19 17.9.2 with 20.5.1.3, anchors not torqued), s,min = 4 da (17.9.1)` };
}

export interface AnchorGroupInput {
  /** Rod diameter, in and steel. */
  da: number;
  steel: AnchorSteel;
  hef: number;
  fc: number;
  /** All rods, plan coordinates in, with the concrete edge distances from the same origin. */
  rods: { x: number; y: number }[];
  edges: Edges;
  /** Concrete thickness below the anchors (footing / pier depth), in. */
  ha: number;
  /** Strength-level demand: tension per rod group (total tension of the rods that are in tension), shear (resultant), lb. */
  Tu: number;
  Vu: number;
  /** Number of rods that take the tension (the others are in compression) and their positions. */
  tensionRods?: { x: number; y: number }[];
  cracked?: boolean;
  condition?: 'A' | 'B';
  grout?: boolean;
  /** Seismic design category: C-F applies the 0.75 factor to concrete strengths (17.10.5.4, 17.10.6.4). */
  sdcCtoF?: boolean;
  edgeReinforced?: boolean;
}

export interface AnchorCheck {
  name: string;
  section: string;
  /** Demand and design strength (phi Rn), lb. */
  demand: number;
  strength: number;
  ratio: number;
  equation: string;
}

export interface AnchorGroupResult {
  checks: AnchorCheck[];
  /** Governing tension, shear and interaction ratios. */
  tensionRatio: number;
  shearRatio: number;
  interaction: number;
  ratio: number;
  governing: string;
  caMin: number;
  /** Seismic factor applied to the concrete strengths. */
  seismicFactor: number;
}

/** All ACI 318-19 Chapter 17 checks of a group of cast-in headed anchors under tension and shear. */
export function checkAnchorGroup(inp: AnchorGroupInput): AnchorGroupResult {
  const nRods = inp.rods.length;
  const tRods = inp.tensionRods ?? inp.rods;
  const nT = tRods.length;
  const seismic = inp.sdcCtoF ? 0.75 : 1;
  const cond = inp.condition ?? 'B';
  const cracked = inp.cracked ?? true;
  const sTen = steelStrength(inp.da, inp.steel, inp.grout);
  const checks: AnchorCheck[] = [];
  const add = (name: string, section: string, demand: number, strength: number, equation: string): void => {
    checks.push({ name, section, demand, strength, ratio: strength > 0 ? demand / strength : demand > 0 ? Infinity : 0, equation });
  };
  const perRodT = nT > 0 ? inp.Tu / nT : 0;
  const perRodV = nRods > 0 ? inp.Vu / nRods : 0;
  // Tension
  add('Steel in tension', '17.6.1', perRodT, sTen.phiNsa, `phi Nsa = ${phiFactors(cond, inp.steel.ductile).steelTension} x ${sTen.Nsa.toFixed(0)} = ${sTen.phiNsa.toFixed(0)} lb per rod`);
  const cb = concreteBreakoutTension({ hef: inp.hef, fc: inp.fc, anchors: tRods, edges: inp.edges, cracked, condition: cond });
  const phiNcb = cb.phi * cb.Ncb * seismic;
  add('Concrete breakout in tension', '17.6.2', inp.Tu, phiNcb, `${cb.equation}; phi = ${cb.phi}${seismic < 1 ? ', x 0.75 (17.10.5.4)' : ''}`);
  const po = pulloutStrength(inp.da, inp.fc, cracked, cond);
  const phiNpn = po.phi * po.Npn * seismic;
  add('Pullout', '17.6.3', perRodT, phiNpn, `Abrg = ${po.Abrg.toFixed(3)} in^2; Np = 8 Abrg f'c = ${po.Np.toFixed(0)} lb; psi_c,P = ${po.psiCP}; phi = ${po.phi}${seismic < 1 ? ', x 0.75' : ''}`);
  // Side-face blowout against the nearest edge of the rods in tension
  const edgeDists = [inp.edges.left + Math.min(...tRods.map((r) => r.x)), inp.edges.right - Math.max(...tRods.map((r) => r.x)), inp.edges.bottom + Math.min(...tRods.map((r) => r.y)), inp.edges.top - Math.max(...tRods.map((r) => r.y))];
  const ca1 = Math.min(...edgeDists);
  if (Number.isFinite(ca1) && nT > 0) {
    const sb = sideFaceBlowout(inp.da, inp.hef, inp.fc, ca1, Infinity, 0, 1, cond);
    if (sb.applies) add('Side-face blowout', '17.6.4', perRodT, sb.phi * sb.Nsb * seismic, `hef ${inp.hef.toFixed(1)} > 2.5 ca1 = ${(2.5 * ca1).toFixed(1)}; Nsb = 13 ca1 sqrt(Abrg) sqrt(f'c) = ${sb.Nsb.toFixed(0)} lb`);
  }
  // Shear
  add('Steel in shear', '17.7.1', perRodV, sTen.phiVsa, `phi Vsa = ${phiFactors(cond, inp.steel.ductile).steelShear} x 0.6 Ase futa${inp.grout ? ' x 0.8 (grout pad)' : ''} = ${sTen.phiVsa.toFixed(0)} lb per rod`);
  // Breakout in shear toward the nearest edge: the near row of rods carries the shear (conservative, oversized holes)
  const nearDist = Math.min(inp.edges.left + Math.min(...inp.rods.map((r) => r.x)), inp.edges.right - Math.max(...inp.rods.map((r) => r.x)), inp.edges.bottom + Math.min(...inp.rods.map((r) => r.y)), inp.edges.top - Math.max(...inp.rods.map((r) => r.y)));
  if (Number.isFinite(nearDist) && inp.Vu > 0) {
    const nAcross = Math.max(1, Math.round(Math.sqrt(nRods)));
    const rowWidth = Math.max(...inp.rods.map((r) => r.x)) - Math.min(...inp.rods.map((r) => r.x));
    const sb = shearBreakout({ ca1: Math.max(nearDist, 0.01), ca2a: Number.isFinite(inp.edges.left + inp.edges.right) ? Math.min(inp.edges.left, inp.edges.right) : Infinity, ca2b: Infinity, ha: inp.ha, da: inp.da, hef: inp.hef, fc: inp.fc, s: nAcross > 1 ? rowWidth / (nAcross - 1) : 0, nAcross, cracked, edgeReinforced: inp.edgeReinforced, condition: cond });
    add('Concrete breakout in shear', '17.7.2', inp.Vu, sb.phi * sb.Vcb * seismic, `${sb.equation}; phi = ${sb.phi}${seismic < 1 ? ', x 0.75 (17.10.6.4)' : ''}`);
  }
  const pry = pryoutStrength(cb.Ncb, inp.hef);
  const phiVcp = cb.phi * pry.Vcp * seismic;
  add('Pryout', '17.7.3', inp.Vu, phiVcp, `kcp = ${pry.kcp}; Vcp = kcp Ncb = ${pry.kcp} x ${cb.Ncb.toFixed(0)} = ${pry.Vcp.toFixed(0)} lb; phi = ${cb.phi}`);
  const tensionChecks = checks.filter((c) => c.section.startsWith('17.6'));
  const shearChecks = checks.filter((c) => c.section.startsWith('17.7'));
  const tensionRatio = Math.max(0, ...tensionChecks.map((c) => c.ratio));
  const shearRatio = Math.max(0, ...shearChecks.map((c) => c.ratio));
  const interaction = interactionRatio(tensionRatio, 1, shearRatio, 1);
  const governingCheck = [...checks].sort((a, b) => b.ratio - a.ratio)[0];
  const ratio = Math.max(tensionRatio, shearRatio, interaction);
  const governing = interaction > Math.max(tensionRatio, shearRatio) + 1e-9 ? 'Tension-shear interaction (17.8)' : (governingCheck?.name ?? '');
  checks.push({ name: 'Tension-shear interaction', section: '17.8', demand: Math.max(tensionRatio, shearRatio), strength: 1, ratio: interaction, equation: `Nua/phiNn = ${tensionRatio.toFixed(3)}, Vua/phiVn = ${shearRatio.toFixed(3)}: ${shearRatio <= 0.2 ? 'V <= 0.2 phiVn, full tension strength' : tensionRatio <= 0.2 ? 'N <= 0.2 phiNn, full shear strength' : '(N + V)/1.2'}` });
  return { checks, tensionRatio, shearRatio, interaction, ratio, governing, caMin: Number.isFinite(cb.caMin) ? cb.caMin : 0, seismicFactor: seismic };
}

/** Smallest embedment hef (0.5 in steps) for which every ACI check of the group passes, or null when none up to `maxHef`. */
export function solveEmbedment(inp: Omit<AnchorGroupInput, 'hef' | 'ha'> & { ha?: (hef: number) => number }, maxHef = 36, minHef = 4): { hef: number; result: AnchorGroupResult } | null {
  for (let hef = Math.max(minHef, 4 * inp.da); hef <= maxHef + 1e-9; hef += 0.5) {
    const ha = inp.ha ? inp.ha(hef) : hef + 3;
    const result = checkAnchorGroup({ ...inp, hef, ha });
    if (result.ratio <= 1 + 1e-9) return { hef, result };
  }
  return null;
}
