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
- braces pinned at both ends, 45 degrees, leg a (24 to 48 in, default a0 = 30 in; a = min(a0, bay / 2 - 1 in, h / 2));
- a 1 lb load at the beam level, shared by tributary width.

The results per lb (brace force, post moment at the knee, beam moment at the post top, at the brace points and at midspan, overturning axial force, base reactions and drift) are scaled by each load case. The portal method is shown as a hand check: brace force = sqrt(2) F h / (2 n a). The two agree exactly for one bay. For several bays the solver gives larger forces in the end braces.

**Layout.** Every post-to-beam corner of every wall line has a knee brace (one each side of an interior post). The gable end walls are framed like the long walls, with their own post spacing (the long-wall spacing, a chosen one, or corner posts only: `gableEnd` of the post and beam input, `postPositions`) and their own designed end beam (below). They take the transverse load from the roof diaphragm. If the gravity post is too light for racking, a larger post is used and reported. Where only the beam checks fail, a heavier beam is tried first (see **Beam** below).

**Wood** (NDS 2024, CD = 1.6):

- Brace: 2x4 or 2x6 lumber, or a post size. Checked in compression (3.7, le = sqrt(2) a) and in tension (3.8).
- Brace ends: bolted between two 1/4 in A36 side plates (the gusset), one on each face of the post and of the beam, centred on the wall plane at the member half width plus half the plate thickness, in double shear (12.3, yield modes). The group action factor Cg comes from 12.3.6, and the bolts are at 45 degrees to the grain in the post and the beam.
- Plates: checked for yielding.
- Post: checked for combined bending and compression (3.9.2) with the sway column effective length Ke = 2.4 over the post below the knee.
- Beam: the frame moment is added to the gravity bending of the beam at the same section (see **Beam** below).

**Steel** (AISC 360-22):

- Brace: square HSS. Checked in compression (E3, K = 1) and in tension (D2).
- Brace end detail, chosen on the Walls & Beams tab (**Steel brace end detail**). Two details are designed, and the one chosen is never changed silently: if it fails, the item fails and the advice says what to change. The design may try heavier posts (and, for the knife plate, heavier braces) first and says so.
  - **Welded directly** (the default). The brace tube is cut square to the post face (and to the beam underside) at 45 degrees to its axis and fillet welded all round. This is the usual shop detail: the weld length is the whole perimeter, not four short slot welds. The ends are checked as an HSS-to-HSS T/Y connection (AISC 360-16 Chapter K3, Tables K3.2 and K3.2A), for the brace in tension and in compression:
    - chord wall plastification (beta <= 0.85): Rn sin(theta) = Fy t^2 [2 eta / (1 - beta) + 4 / sqrt(1 - beta)] Qf, Omega 1.67;
    - chord punching shear (beta <= 1 - 1/gamma), chord sidewall yielding or crippling (beta = 1), and branch local yielding with the effective width (Be, Beoi), Omega 1.58 (sidewall 2.00);
    - the limits of applicability (B/t, H/t, branch to chord widths, Fy, theta). Outside them Chapter K gives no strength and the item fails with a note;
    - Qf from the chord stress ratio U at the joint (the gravity axial force and the knee moment for a post, the frame axial force and moment for a beam), Qf = 1 for a chord in tension, 1.3 - 0.4 U / beta (at most 1) otherwise.
    - The weld (K5, Table K5.1): effective length le = 2 Hb / sin(theta) + 2 Be, with Be = 10 / (B/t) (Fy t / Fyb tb) Bb at most Bb. Rn = 0.6 FEXX (0.707 w) le with Omega 2.00 (J2.4). The leg w is the smaller of that which develops the brace wall and the force, in 1/16 in steps. The result is shown (for example 3/16 in, le = 11.2 in).
    - A wide brace on the narrow face of a beam (beta over 0.85, H/B over 2) is outside Table K3.2A. The beam wall is then checked for the normal component as a local load on the two sidewalls: web yielding and crippling (J10.2, J10.3). A W-shape beam is checked the same way, plus the bottom flange local bending (J10.1, 6.25 tf^2 Fyf, Omega 1.67), with the K5 weld length used as an assumption.
  - **Knife plate** (slotted tube). A 1/4 in A36 plate, one at each brace end, slotted into the HSS and welded with four fillet welds. The plate is centred on the plane through the centre lines of the post and the beam. One edge is welded to the member face along its length (the width of the plate divided by sin 45 degrees), the sides are parallel to the brace axis, and the far edge is square to it, at the slot weld length plus the clearance from the face. The brace overlaps the plate by the weld length and stops at the clearance. The checks are:
    - the weld (J2.4, Fnw = 0.6 FEXX, Omega 2.00), with the minimum size from Table J2.4;
    - shear of the HSS wall;
    - Whitmore yielding, width B + 2 L tan 30 degrees (J4.1, Omega 1.67);
    - Whitmore buckling (J4.4: Fy when KL/r is 25 or less, else Chapter E, with K = 1.2 over a 2 in clearance);
    - block shear (J4.3);
    - **the plate on the thin wall of the post or beam** (AISC 360-10 Table K1.2, longitudinal plate on a rectangular HSS). For a chord face loaded by a plate along the tube, the wall plastifies under the component of the brace force normal to the face: Rn sin(theta) = Fy t^2 / (1 - tp / B) [2 lb / B + 4 sqrt(1 - tp / B)] Qf (K1-12), Omega 1.50, where lb is the weld length along the face (the plate width divided by sin 45 degrees) and Qf is as above. The component along the face is carried by shear of the wall along the two weld lines, 2 lb 0.6 Fu t / 2.00 (J4.2). The limits of applicability (B/t at most 40, and the others of Table K1.2A) are checked and an HSS outside them fails;
    - **the plate to wall weld**, limited by the thin base metal (J2.4, J4): the fillet leg matches the wall (about Fu t / (0.707 FEXX), in 1/16 in steps, at least 1/16 in) and the capacity per inch of weld is the smaller of the weld (0.6 FEXX 0.707 w / 2.00) and the wall (0.6 Fu t / 2.00). The plate thickness limit tp <= (Fu / Fy) t of K1-3 is reported, not enforced.
  - If a connection fails on a thin post wall, the item says so and gives a fix: a heavier wall on the post (the frame design already tries heavier posts first, and notes when the post differs from the gravity post), a reinforcing plate (doubler) on the member face under the brace (CIDECT Design Guide 3, as in the truss joints), or for the knife plate a through plate or an internal stiffener. A doubler is not designed here.
- Post: H1 interaction with K = 2.0 in the wall plane (Commentary Table C-A-7.1 case f) and the B2 amplifier from the frame drift.
  - This is the effective length method of Appendix 7: K from the sway buckling of the frame, and B2 (Appendix 8: B2 = 1 / (1 - 1.6 Pstory / Pe,story), Pe,story = 0.85 H h / Delta_H) for the P-Delta moment. The post's top is pinned to the beam, and the knee is held by the rigid triangle of post stub, brace and beam, so below the knee the post is a column pinned at the base, held against rotation at the knee and free to sway: K = 2.0 on h - a (case f). The rotation spring of the stub only raises the sway buckling K to about 2.03 (alignment chart, G = a / (3 (h - a))). The sway buckling load of that column, 2.47 EI / (h - a)^2, is of the same order as the story value 2.55 EI h / (h - a)^3 from the drift, so K and B2 are consistent and K = 2.0 is kept.
  - Out of plane K = 1.0 on h. The notional loads of Appendix 7 for gravity-only combinations are not applied (the frames are checked under the lateral combinations).
- Drift: Cd delta_xe / Ie against Table 12.12-1. For a moment frame in SDC D to F, the limit is divided by rho (12.12.1.1).
- Wind drift (serviceability, a warning only, never sizing): 0.42 x the strength-level wind W through the frame, against h / N (N = `windDriftRatio`, 400 by default). The 0.42 is the IBC factor for deflection of components and cladding (Table 1604.3 footnote f); for Risk Category II it is about the 10 year wind of the ASCE 7 Appendix C Commentary maps, which Commentary CC.1.2 allows (10 to 100 years) for drift. These are secondary sources and the standard text was not available (listed as not verified). `windDrift` of a frame line is the drift under the unfactored strength-level wind and is not compared with any limit.

**Beam** (the long wall beam, wood and steel). The beam is a simple span between posts for gravity, with the trusses as point loads that can sit anywhere (the worst position) and the beam's own weight, as in the Walls & Beams design. The frame moment is linear between the brace points (no load there), and the checks add the ratios (conservative) at three sections:

| Section | Frame moment | Gravity moment |
|---|---|---|
| Post top | at the post top | none (a simple span) |
| Brace point (a from the post) | at the brace point | the worst position of the trusses at x = a. For a uniform load M(x) / Mmax = 4 x (L - x) / L^2 = 0.859 for a = 30 in, L = 96 in |
| Midspan | the mean of the two brace point moments (signed) | the worst position at L / 2, at most the peak |

The gravity bending use of the gravity design (per lb of post load) is scaled by the section's fraction of the peak and by the gravity load of the combination. The old check added the frame moment at the brace point to the gravity peak at midspan, which do not coincide.

**Search order** (Auto). The gravity post and beam first. When only the beam dependent checks fail (the beam bending with the knee brace moment, and the brace connections to the beam), the next heavier beams of the gravity candidate list (same material and shape: HSS stays HSS, W stays W, a sawn beam stays sawn; each one passing the gravity checks) are tried with that post before a heavier post. Larger posts follow while a post fails its own checks (sway column, brace connections to the post, drift, gable end posts). Of all the combinations that pass, the one with the least weight of post and beam per bay is used (ties: the lighter post). A post the user fixed is the only post tried and is never upsized; its beam can still be upsized, and when nothing passes the lightest beam whose own checks pass is shown, so the report points at the post. The result is `frameBeam`, `frameBeamSize`, `frameBeamPlf` and `frameBeamChanged` of the lateral design, next to `framePost`. The gable end beams are designed separately.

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
- The knife plate buckling length (2 in clearance, K = 1.2): an assumption, not a code value.
- The plate-to-HSS-wall checks (Table K1.2, K1-12 and K1-17) were checked against the 2010 text of AISC 360. The 2016 edition sends plates on rectangular HSS to Chapter J, and the 2022 text of these provisions was not available. The direct weld uses Tables K3.2, K3.2A and K5.1 of the 2016 text (the 2022 edition keeps the same tables; its text was not available).
- The chord stress ratio U at the joint (the gravity axial force and the knee moment added) is an approximation; the end distance limit of Table K3.2A is approximated.
- The K5 weld length for a W-shape beam (the branch on a flange) and the use of J10 for a beam face with beta over 0.85 are engineering judgement, not a table of the standard.
- Hold-down elongation 0.125 in: a typical product value. Replace it with the product's value.
- The ASCE 7-22 Table 12.2-1 values were checked against ASCE 7-05 and 7-16 copies; the timber frame row G is not confirmed for 7-22.
- The SDPWS 2021 table values were taken from the 2015 tables (a single nominal v equals the 2015 vw) and a transcription of the 2021 tables; the 10d factor 0.92 is from a secondary source.
- The IBC 2308.3.1 6 ft anchor bolt spacing, and the 0.01 W minimum in SDC A (ASCE 7 1.4.2), are recalled.

## Gable end wall (`gableEnd.ts`)

Posts: n = ceil(length / spacing) bays, evenly spaced between the corner posts (n = 1 for corner posts only).

Gable end beam, from the family of the eave beam of the frames (wood: the same material and product or lumber, the same ply count first; steel: the same kind, HSS or W, and grade) in the candidate lists (wood `beamCandidates`, steel `steelBeamCandidates`): with the walls input `gableEnd.beam = 'same'` (default) the eave beam section first, then the heavier ones in order until one passes; with `'lightest'` the lightest of the family that passes. The post height of the gable frame is the post height plus the eave beam depth less the end beam depth (one truss seat on every wall). Simple span over one bay L, ASD:

- uniform load w = beam weight + wall weight (walls input psf) x gable triangle area (span x rise / 2, rise = ridge height less eave height of the building geometry) / span;
- frame: moment M_f = (beam moment per lb) F, axial N = (beam axial per lb) F and the vertical part of the brace force / sqrt(2) added to the shear, from the frame analysis with this beam's stiffness; every case of `frameCases` (seismic and wind), both signs;
- wood: bending and axial together, NDS 3.9.1 (tension) and 3.9.2 (compression: in-plane over L, out of plane over the truss spacing), CD 0.9 for D and 1.6 for the lateral cases, shear 1.5 V / A, deflection under D against L / total limit;
- steel: AISC 360-22 H1 with B1 (Appendix 8), strong axis Mc with Lb = truss spacing, compression E3, tension D2, shear G2 / G4, deflection under D;
- out-of-plane wind (wind on): q = 0.6 p t, M_y = q L^2 / 8 about the weak axis with D on the strong axis (biaxial); p = the components and cladding wall pressure of the demand, t = (post height / 2 for a sheathed wall) + rise / 4. The beam is not credited with bracing by the roof diaphragm.

Gable end posts: the long-wall post functions (`postColumnItem`, `postWindItem`, `steelPostWindItem`, E3) with the dead load of the wall and the beam over one bay; wind over one bay for sheathed walls only.

Not designed: the beam-to-post connection and splice, gable studs above the beam. The gable wall and beam weight are added to the dead load of the gable posts in the base reactions. The wall pressure is the one computed for the long-wall post spacing (conservative for wider bays).
