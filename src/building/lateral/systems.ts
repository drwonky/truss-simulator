/**
 * Seismic force-resisting system of the building and its design coefficients, ASCE 7-22 Table 12.2-1.
 *
 * Verification (December 2026): the ASCE 7-22 table itself is paywalled and was not read. The rows used
 * below were checked against
 *  - ASCE 7-05 Chapter 12 (Table 12.2-1 and 12.2.5.6, 12.3.4.2, Table 12.12-1), a public course copy;
 *  - a transcription of the ASCE 7-16 table (ideCAD help: C.4 OMF 3.5 / 3 / 3, NL NL NP NP NP; H 3 / 3 / 3,
 *    NL NL NP NP NP; G cantilever rows);
 *  - ASCE 7-22 secondary sources for A.15 (6.5 / 3 / 4, NL NL 65 65 65) and B.22 (7 / 2.5 / 4.5) and the
 *    7-22 footnote b (Omega0 >= 2.5 may be reduced by 1/2 for flexible diaphragms).
 * The values of these rows have not changed between the editions seen; the timber-frame cantilever row
 * (G, 1.5 / 1.5 / 1.5, 35 ft in B, C, D, NP in E, F) is confirmed for ASCE 7-05 and by an ASCE 7-16 based
 * table (NYC 2022 code) but not against ASCE 7-22 text.
 *
 * Choices (the reasons are repeated to the user in `rationale`):
 *  - stud-sheathed, wood: A.15 light-frame (wood) walls sheathed with wood structural panels rated for shear
 *    resistance, bearing wall system, R 6.5, Omega0 3, Cd 4.
 *  - post-beam-sheathed, wood: the same panels nailed to the posts and blocking between them; the posts are
 *    the chords (boundary members) and hold-down posts of each shear wall segment. The posts and beams carry
 *    the gravity load (a building-frame arrangement, B.22, R 7) but they are also the shear wall chords, so
 *    the bearing wall row A.15 (R 6.5, Cd 4) is used: the more conservative base shear.
 *  - post-beam-open, wood: Table 12.2-1 has no wood moment frame or knee-braced wood frame. The only wood
 *    frame entry is G 'timber frames' among the cantilevered column systems (R 1.5, Omega0 1.5, Cd 1.5). It is
 *    used as the closest, near-elastic choice and the UI says plainly that the construction is not a listed
 *    system (12.2.1.1 lets the building official accept an unlisted system on test data and analysis).
 *  - post-beam-open, steel (and steel with sheathing: no source supports SDPWS panels on HSS posts): knee
 *    braces with welded gusset plates make each post-beam corner a moment-resisting joint, a moment frame.
 *    SDC A to C: H 'steel systems not specifically detailed for seismic resistance' (R 3, Omega0 3, Cd 3), which
 *    needs no AISC 341 detailing (AISC 341 is required in SDC B and C only when R > 3). SDC D to F: H is not
 *    permitted; C.4 'steel ordinary moment frames' (R 3.5, Omega0 3, Cd 3) is used under 12.2.5.6 (single
 *    story, structural height <= 65 ft, roof dead load <= 20 psf) and AISC 341 detailing is required (flagged).
 */
import type { SeismicDesignCategory, WallMaterial, WallSystem } from '@/building/contract';
import type { SeismicSystem } from './types';

type Heights = SeismicSystem['heightLimitFt'];

const A15 = {
  row: 'A.15',
  name: 'Light-frame (wood) walls sheathed with wood structural panels rated for shear resistance',
  category: 'Bearing wall systems',
  R: 6.5,
  Omega0: 3,
  Cd: 4,
  heightLimitFt: { B: null, C: null, D: 65, E: 65, F: 65 } as Heights,
  detailing: 'ASCE 7-22 14.5 (AWC SDPWS 2021)',
};

const G_TIMBER = {
  row: 'G (timber frames)',
  name: 'Cantilevered column systems detailed to conform to the requirements for timber frames',
  category: 'Cantilevered column systems',
  R: 1.5,
  Omega0: 1.5,
  Cd: 1.5,
  heightLimitFt: { B: 35, C: 35, D: 35, E: 0, F: 0 } as Heights,
  detailing: 'ASCE 7-22 14.5',
};

const H_STEEL = {
  row: 'H',
  name: 'Steel systems not specifically detailed for seismic resistance, excluding cantilever column systems',
  category: 'Steel systems not specifically detailed for seismic resistance',
  R: 3,
  Omega0: 3,
  Cd: 3,
  heightLimitFt: { B: null, C: null, D: 0, E: 0, F: 0 } as Heights,
  detailing: 'ASCE 7-22 14.1 (AISC 360)',
};

const C4_OMF = {
  row: 'C.4',
  name: 'Steel ordinary moment frames',
  category: 'Moment-resisting frame systems',
  R: 3.5,
  Omega0: 3,
  Cd: 3,
  heightLimitFt: { B: null, C: null, D: 0, E: 0, F: 0 } as Heights,
  detailing: 'ASCE 7-22 12.2.5.6, 14.1 (AISC 341 E1)',
};

export interface SystemContext {
  wallSystem: WallSystem;
  material: WallMaterial;
  sdc: SeismicDesignCategory;
  /** Structural height hn (base to the mean roof height), ft. */
  heightFt: number;
  /** Roof dead load, psf of plan (for 12.2.5.6). */
  roofDeadPsf: number;
}

function heightCheck(h: Heights, sdc: SeismicDesignCategory, heightFt: number): { ok: boolean; text: string } {
  if (sdc === 'A') return { ok: true, text: 'SDC A: Table 12.2-1 limits do not apply (11.7: the structure needs only the minimum lateral force of 1.4).' };
  const lim = h[sdc];
  if (lim === null) return { ok: true, text: `Not limited in SDC ${sdc}.` };
  if (lim === 0) return { ok: false, text: `Not permitted in SDC ${sdc}.` };
  return heightFt <= lim + 1e-9
    ? { ok: true, text: `Permitted in SDC ${sdc} up to ${lim} ft (structural height ${heightFt.toFixed(1)} ft).` }
    : { ok: false, text: `Limited to ${lim} ft in SDC ${sdc}; the structural height is ${heightFt.toFixed(1)} ft.` };
}

/** Pick the Table 12.2-1 row for the wall construction, and check it is permitted at the SDC and height. */
export function selectSeismicSystem(ctx: SystemContext): SeismicSystem {
  const { wallSystem, material, sdc, heightFt, roofDeadPsf } = ctx;
  if (material === 'wood' && wallSystem !== 'post-beam-open') {
    const hc = heightCheck(A15.heightLimitFt, sdc, heightFt);
    const rationale =
      wallSystem === 'stud-sheathed'
        ? [
            'The stud walls carry the trusses and are sheathed with wood structural panels: a light-frame wood bearing wall system (Table 12.2-1 A.15).',
            'Stud walls are always treated as sheathed: the sheathing nailed to the studs is the shear wall.',
          ]
        : [
            'Sheathing nailed to the posts and to blocking between them makes each post bay a wood structural panel shear wall. The posts are the boundary members (chords) of each shear wall segment and take the hold-down forces.',
            'The posts and beam carry the gravity load, which is a building frame arrangement (B.22, R 7). The posts are also the shear wall chords, so the bearing wall row A.15 (R 6.5, Cd 4) is used: the larger base shear.',
          ];
    return { ...A15, periodSystem: 'wood', rationale, permitted: hc.ok, permission: hc.text, momentFrame: false, notListed: false };
  }
  if (material === 'wood') {
    const hc = heightCheck(G_TIMBER.heightLimitFt, sdc, heightFt);
    return {
      ...G_TIMBER,
      periodSystem: 'other',
      rationale: [
        'Open post and beam: there is no sheathing, so each post-to-beam corner is stiffened by a knee brace with steel gusset (side) plates, and the knee-braced posts resist racking (lozenging) by bending.',
        'Knee-braced wood frames are NOT a system listed in ASCE 7-22 Table 12.2-1 (it has no wood moment frame). The only wood frame entry, "timber frames" among the cantilevered column systems (R 1.5, Omega0 1.5, Cd 1.5), is used as the closest and conservative choice: the frame is designed for nearly elastic forces.',
        'An unlisted system needs the building official\'s approval (12.2.1.1). For a listed system, sheathe the walls (wood structural panel shear walls, R 6.5).',
      ],
      permitted: hc.ok,
      permission: hc.text,
      momentFrame: false,
      notListed: true,
    };
  }
  // Steel: knee-braced moment frames (sheathing on HSS posts is not an SDPWS shear wall).
  const steelNote =
    wallSystem === 'post-beam-sheathed'
      ? ['Steel posts with sheathing: no source supports treating wood panels on HSS posts as SDPWS shear walls, so the steel frame is designed as open (knee-braced) and the sheathing is not counted.']
      : [];
  const common = [
    'Open steel post and beam: welded knee braces and gusset plates make each post-to-beam corner a moment-resisting joint, so each wall line is a moment frame.',
    ...steelNote,
  ];
  if (sdc === 'A' || sdc === 'B' || sdc === 'C') {
    const hc = heightCheck(H_STEEL.heightLimitFt, sdc, heightFt);
    return {
      ...H_STEEL,
      periodSystem: 'steel-moment',
      rationale: [
        ...common,
        'In SDC A to C the row H "steel systems not specifically detailed for seismic resistance" (R 3) is used: it needs only AISC 360, not AISC 341 (AISC 341 applies in SDC B and C only when R > 3). An ordinary moment frame (C.4, R 3.5) would need AISC 341 detailing for a 15% smaller force.',
      ],
      permitted: hc.ok,
      permission: hc.text,
      momentFrame: true,
      notListed: false,
    };
  }
  // SDC D to F: C.4 OMF only under 12.2.5.6 (single story, h <= 65 ft, roof dead load <= 20 psf).
  const okHeight = heightFt <= 65 + 1e-9;
  const okDead = roofDeadPsf <= 20 + 1e-9;
  const permitted = okHeight && okDead;
  return {
    ...C4_OMF,
    periodSystem: 'steel-moment',
    rationale: [
      ...common,
      `In SDC ${sdc} row H is not permitted, so the frame is a steel ordinary moment frame (C.4, R 3.5, Omega0 3, Cd 3).`,
      'AISC 341 seismic detailing is REQUIRED (ordinary moment frame, AISC 341 E1); the knee-braced gusset corner is not a prequalified connection and this app does not check AISC 341. Have it designed by an engineer.',
    ],
    permitted,
    permission: permitted
      ? `Permitted by 12.2.5.6: single-story steel OMF up to 65 ft where the roof dead load is not over 20 psf (${roofDeadPsf.toFixed(1)} psf, height ${heightFt.toFixed(1)} ft).`
      : `Not permitted in SDC ${sdc}: 12.2.5.6 allows a single-story steel OMF only up to 65 ft with a roof dead load of 20 psf or less (${roofDeadPsf.toFixed(1)} psf, height ${heightFt.toFixed(1)} ft).`,
    momentFrame: true,
    notListed: false,
  };
}

/** Allowable story drift (Table 12.12-1, 'structures other than masonry shear wall structures, 4 stories or less ...'), in. */
export function allowableDrift(hsx: number, Ie: number): { limit: number; ratio: number; riskCategory: string } {
  if (Ie >= 1.5 - 1e-9) return { limit: 0.015 * hsx, ratio: 0.015, riskCategory: 'IV' };
  if (Ie >= 1.25 - 1e-9) return { limit: 0.02 * hsx, ratio: 0.02, riskCategory: 'III' };
  return { limit: 0.025 * hsx, ratio: 0.025, riskCategory: 'I or II' };
}
