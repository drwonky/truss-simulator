# Lateral checks (wind and seismic)

Formulas and assumptions of the lateral force-resisting system (`src/building/lateral/`). Codes: ASCE 7-22 (loads), AWC SDPWS 2021 (shear walls and diaphragms), NDS 2024 (wood members and bolts), AISC 360-22 (steel), ASD throughout. Units: lb, in, psi; plf and ft where stated.

The design consumes a `LateralDemand` (seismic: SDS, SD1, Ie, SDC, seismic weight W, `Cs(R, T)`, `Ta(system)`; wind: diaphragm force and base shear per direction, roof uplift, and wall pressure). It produces the system, forces per wall line, shear walls or knee-braced frames, the diaphragm check, `BaseReactions`, `BracingElement[]` for the 3D view, and a response summary.

## Seismic system (`systems.ts`)

ASCE 7-22 Table 12.2-1:

| Construction | Row | R | Omega0 | Cd | Height limit B / C / D / E / F (ft) |
|---|---|---|---|---|---|
| Stud wall, sheathed post and beam (wood) | A.15 Light-frame (wood) walls sheathed with wood structural panels | 6.5 | 3 | 4 | NL / NL / 65 / 65 / 65 |
| Open post and beam (wood) | G Cantilevered column systems, timber frames (closest; knee-braced timber frames are not listed) | 1.5 | 1.5 | 1.5 | 35 / 35 / 35 / NP / NP |
| Steel, SDC A to C | H Steel systems not specifically detailed for seismic resistance | 3 | 3 | 3 | NL / NL / NP / NP / NP |
| Steel, SDC D to F | C.4 Steel ordinary moment frame, permitted by 12.2.5.6 (one story, height 65 ft or less, roof dead load 20 psf or less) | 3.5 | 3 | 3 | NP unless 12.2.5.6 |

The sheathed post and beam wall uses A.15 (bearing wall), which is more conservative than B.22 (building frame, R = 7). Footnote b (Omega0 reduced by 1/2 for a flexible diaphragm) is not taken. Steel with sheathing is treated as an open steel frame.

## Forces (`forces.ts`)

- Seismic base shear V = Cs W with Cs = `Cs(R, Ta)` (12.8.1); Ta from Table 12.8-2 (wood: Ct 0.02, x 0.75; steel moment frame: Ct 0.028, x 0.8). In SDC A, the demand supplies 0.01 W (1.4.2).
- Redundancy rho (12.3.4): 1.0 in SDC A to C. In D to F, 1.0 when every side has at least two bays of perimeter framing (light-frame bays = 2 x full-height length / story height), otherwise 1.3.
- Flexible diaphragm: each line takes half the force in its direction. Strength level E = rho V / 2 per line; ASD seismic shear 0.7 E.
- Wind: W = diaphragm force / 2 per line; ASD 0.6 W. Load combinations (ASCE 7-22 2.4.1, 2.4.5): uplift and overturning use 0.6 D + 0.6 W and (0.6 - 0.14 SDS) D + 0.7 rho QE. Members in compression (frame posts, braces) use D + 0.6 W, D + 0.45 W + 0.75 (S or Lr), (1.0 + 0.14 SDS) D + 0.7 rho QE and (1.0 + 0.105 SDS) D + 0.525 rho QE + 0.75 S.
- Diaphragm seismic force Fpx = V, kept between 0.2 SDS Ie W and 0.4 SDS Ie W (12.10.1.1).

## Shear walls (`sdpws.ts`, `shearWalls.ts`)

SDPWS 2021 Table 4.3A, Sheathing grade, nominal unit shear v (plf) at 6 / 4 / 3 / 2 in edge nailing, and Ga (kips/in):

| Panel | Nail | v | Ga OSB | Ga plywood |
|---|---|---|---|---|
| 7/16 in OSB | 8d | 670 / 980 / 1260 / 1640 | 15 / 22 / 28 / 42 | |
| 15/32 in plywood | 8d | 730 / 1065 / 1370 / 1790 | | 10 / 13 / 15 / 20 |
| 19/32 in plywood | 10d | 950 / 1430 / 1860 / 2435 | | 13 / 16 / 18 / 22 |

- Footnotes: specific gravity factor 1 - (0.5 - G), at most 1; 10d nails with hold-downs x 0.92.
- ASD (4.1.4): seismic v / 2.8, wind v / 2.0.
- Segments: stud wall: the whole line, or with openings two equal end segments of total (1 - openings) x length. Sheathed post and beam: the bays between posts, with the openings taken out of the middle bays.
- Aspect ratio h / bs: at most 3.5 (blocked). Above 2:1 the segment capacity is multiplied by 2 bs / h, and the line shear is shared in proportion to capacity (2021 4.3.5.5.1 Exception 1).
- Nailing: each spacing is checked for seismic and wind shear and for drift. Auto uses the widest spacing that passes, and the least passing spacing is reported.
- Hold-downs at each segment end: T = v h - k D b / 2 (ASD), where v h is the overturning per end and k D b / 2 is the dead load moment over b. k = 0.6 - 0.14 SDS for seismic. For wind, k = 0.6 and the roof uplift is subtracted from D.
- Sill anchorage: the segment unit shear (plf) is reported, with the bolt force at the prescriptive 6 ft maximum spacing (IBC 2308.3.1). The anchor bolts themselves are designed by the foundation module.
- Deflection, SDPWS Eq. 4.3-1: delta = 8 v h^3 / (E A b) + v h / (1000 Ga) + h Delta_a / b (v plf, h and b ft, E psi, A in^2 of the end post, Ga kips/in, Delta_a hold-down elongation in). The input is the strength-level shear without rho. delta_x = Cd delta / Ie against Table 12.12-1 (0.025 hsx for Risk Category I and II).

## Knee-braced frames (`frameAnalysis.ts`, `frameDesign.ts`)

**Analysis.** Each wall line is a plane frame solved with the app's frame solver:

- posts pinned at the base and pinned to a continuous beam;
- braces pinned at both ends, 45 degrees, leg a (24 to 36 in);
- a 1 lb load at the beam level, shared by tributary width.

The results per lb (brace force, post moment at the knee, beam moment at the brace, overturning axial force, base reactions and drift) are scaled by each load case. The portal method is shown as a hand check: brace force = sqrt(2) F h / (2 n a). The two agree exactly for one bay. For several bays the solver gives larger forces in the end braces.

**Layout.** Every post-to-beam corner of every wall line has a knee brace (one each side of an interior post). The gable end walls are framed like the long walls, with their own post spacing (the long-wall spacing, a chosen one, or corner posts only: `gableEnd` of the post and beam input, `postPositions`) and their own designed end beam (below). They take the transverse load from the roof diaphragm. If the gravity post is too light for racking, a larger post is used and reported.

**Wood** (NDS 2024, CD = 1.6):

- Brace: 2x4 or 2x6 lumber, or a post size. Checked in compression (3.7, le = sqrt(2) a) and in tension (3.8).
- Brace ends: bolted between two 1/4 in A36 side plates (the gusset) in double shear (12.3, yield modes). The group action factor Cg comes from 12.3.6, and the bolts are at 45 degrees to the grain in the post and the beam.
- Plates: checked for yielding.
- Post: checked for combined bending and compression (3.9.2) with the sway column effective length Ke = 2.4 over the post below the knee.
- Beam: the frame moment is added to the gravity bending.

**Steel** (AISC 360-22):

- Brace: square HSS. Checked in compression (E3, K = 1) and in tension (D2).
- Gusset: an A36 plate slotted into the HSS, with four fillet welds of E70 electrodes. The checks are:
  - the weld (J2.4, Fnw = 0.6 FEXX, Omega 2.00), with the minimum size from Table J2.4;
  - shear of the HSS wall;
  - Whitmore yielding, width B + 2 L tan 30 degrees (J4.1, Omega 1.67);
  - Whitmore buckling (J4.4: Fy when KL/r is 25 or less, else Chapter E, with K = 1.2 over a 2 in clearance);
  - block shear (J4.3);
  - the weld of the gusset to the post or beam.
- Post: H1 interaction with K = 2.0 in the wall plane (Commentary Table C-A-7.1 case f) and the B2 amplifier from the frame drift.
- Drift: Cd delta_xe / Ie against Table 12.12-1. For a moment frame in SDC D to F, the limit is divided by rho (12.12.1.1).

## Roof diaphragm

7/16 in OSB with 8d nails on 2 in framing (SDPWS 2021 Tables 4.2A and 4.2C):

- unblocked: 645 plf for load case 1, 475 plf for cases 2 to 6;
- blocked, 6/6: 715 plf.

The ASD unit shear at the supports is 0.7 Fpx / 2 / depth (seismic) or 0.6 W / 2 / depth (wind). The capacity is v / 2.8 (seismic) or v / 2.0 (wind). The aspect ratio limit is 3:1 unblocked and 4:1 blocked (Table 4.2.4).

## Stud and post bending under wind (`studWall.ts`, `postBeam.ts`, `steelPostBeam.ts`)

This check runs only when a wind wall pressure is given, so the gravity results are unchanged without it.

- Loading: the studs (and the posts of a sheathed wall) span the wall height under the components and cladding pressure, with w = k p s and M = w L^2 / 8, where k = 0.6 for D + 0.6 W and k = 0.45 for D + 0.45 W + 0.75 (S or Lr).
- Wood: NDS 3.9.2, (fc / Fc')^2 + fb / (Fb' (1 - fc / FcE)) <= 1, with CD = 1.6. Studs also get Cr = 1.15.
- Steel: H1.

## Base reactions (`reactions.ts`)

Reactions are unfactored, per ASCE 7 load type (D, Lr, S, W, E), in plan coordinates. They are the force on the footing, with fz up.

- Stud walls: line loads (plf) along the sill for gravity and in-plane shear, plus hold-down points with the overturning.
- Post and beam: points at the posts (frames) or at the hold-downs (sheathed).
- Wind that the walls along the load do not take (base shear minus diaphragm force) goes to the walls facing the wind.
- Roof uplift is spread to the bearing walls.
- `loadsReversed` gives W and E for the load in the opposite direction. The lateral part changes sign; the roof uplift does not.
- The merged `BaseReactions` takes, at each point and line, the direction with the larger lateral load. `reactionsByDirection` keeps both. Each direction sums to rho V (seismic) and the wind base shear (wind).

## Values not verified against the code text

- Ke = 2.4 for a wood sway column with a pinned base (NDS Appendix G, recalled).
- The gusset buckling length (2 in clearance, K = 1.2): an assumption, not a code value.
- Hold-down elongation 0.125 in: a typical product value. Replace it with the product's value.
- The ASCE 7-22 Table 12.2-1 values were checked against ASCE 7-05 and 7-16 copies; the timber frame row G is not confirmed for 7-22.
- The SDPWS 2021 table values were taken from the 2015 tables (a single nominal v equals the 2015 vw) and a transcription of the 2021 tables; the 10d factor 0.92 is from a secondary source.
- The IBC 2308.3.1 6 ft anchor bolt spacing, and the 0.01 W minimum in SDC A (ASCE 7 1.4.2), are recalled.

## Gable end wall (`gableEnd.ts`)

Posts: n = ceil(length / spacing) bays, evenly spaced between the corner posts (n = 1 for corner posts only).

Gable end beam, the lightest passing section of the long-wall beam candidates (wood `beamCandidates`, steel `steelBeamCandidates`), simple span over one bay L, ASD:

- uniform load w = beam weight + wall weight (walls input psf) x gable triangle area (span x rise / 2, rise = ridge height less eave height of the building geometry) / span;
- frame: moment M_f = (beam moment per lb) F, axial N = (beam axial per lb) F and the vertical part of the brace force / sqrt(2) added to the shear, from the frame analysis with this beam's stiffness; every case of `frameCases` (seismic and wind), both signs;
- wood: bending and axial together, NDS 3.9.1 (tension) and 3.9.2 (compression: in-plane over L, out of plane over the truss spacing), CD 0.9 for D and 1.6 for the lateral cases, shear 1.5 V / A, deflection under D against L / total limit;
- steel: AISC 360-22 H1 with B1 (Appendix 8), strong axis Mc with Lb = truss spacing, compression E3, tension D2, shear G2 / G4, deflection under D;
- out-of-plane wind (wind on): q = 0.6 p t, M_y = q L^2 / 8 about the weak axis with D on the strong axis (biaxial); p = the components and cladding wall pressure of the demand, t = (post height / 2 for a sheathed wall) + rise / 4. The beam is not credited with bracing by the roof diaphragm.

Gable end posts: the long-wall post functions (`postColumnItem`, `postWindItem`, `steelPostWindItem`, E3) with the dead load of the wall and the beam over one bay; wind over one bay for sheathed walls only.

Not designed: the beam-to-post connection and splice, gable studs above the beam. The gable wall and beam weight are added to the dead load of the gable posts in the base reactions. The wall pressure is the one computed for the long-wall post spacing (conservative for wider bays).
