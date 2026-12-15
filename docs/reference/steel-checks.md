# Steel checks

Reference for the steel option: section properties, the AISC 360-22 ASD member checks, the Chapter K welded joint checks, the doubler, and the steel post-and-beam wall. Educational tool: not a sealed design.

## Section properties

Rectangular HSS `H x B x t`: `H` in the plane of the truss, `B` across it, `t` the nominal wall. The properties come from the geometry (outside corner radius 2 t_des, inside radius t_des): A, Ix, Iy, Sx, Sy, Zx, Zy, rx, ry and J (Bredt plus 4 corner terms). The design wall is t_des = 0.93 t (ERW A500, A36, A513; AISC 360-22 B4.2) and t for A1085. Grades: A500 Gr. C 50/62 ksi, A500 Gr. B 46/58, A36 36/58 (assume A36 for unmarked stock), A1085 50/65, A513 32/45 typical (Fy/Fu). Weight = A_nominal x 490 pcf using the nominal wall. E = 29,000 ksi, G = 11,200 ksi.

Verified against the AISC Steel Construction Manual values: HSS4x4x1/4 A 3.37, I 7.80, S 3.90, r 1.52, 12.21 plf; HSS6x6x3/8 I 39.5; HSS2x2x1/8 A 0.840, I 0.486, 3.05 plf (tests/steel/section.test.ts, within 1 to 2 %).

## Members (AISC 360-22, ASD)

| Check | Section | Notes |
|---|---|---|
| Tension | D2 | Pn = Fy Ag (Omega 1.67), Fu Ae (2.00), Ae = Ag |
| Compression | E3, E7 | Fe = pi^2 E / (KL/r)^2; Fcr = 0.658^(Fy/Fe) Fy or 0.877 Fe; slender walls by effective width (c1 0.20, c2 1.38), Pn = Fcr Ae; Omega 1.67 |
| Flexure | F7 | Mp = Fy Zx; flange and web local buckling; lateral-torsional buckling with Cb = 1; Omega 1.67 |
| Shear | G4 | Aw = 2 h t, kv = 5; Omega 1.67 |
| Combined | H1-1a / H1-1b | Pr/Pc >= 0.2: Pr/Pc + 8/9 Mr/Mc; else Pr/(2Pc) + Mr/Mc |
| Amplification | App. 8 (B1) | Cm = 1, alpha = 1.6; none at a panel point |

Effective length factors: K = 1.0 for chords, 0.9 for webs (in plane), 2.1 for an overhang tip; out of plane the unbraced length is the brace spacing for chords (K = 1) and the member length for webs. KL/r over 200 (compression) and L/r over 300 (tension) are advisories (AISC E2 and D1 user notes). The load duration factor CD does not apply. The weight of the steel is added to the dead load. Bearing at the supports is described in [Bearing of the tube on its support](#bearing-of-the-tube-on-its-support).

Hand calculation (tests/design/steel.test.ts): HSS2x2x1/8 A500C, 60 in pinned: KL/r 78.9, Fe 46.0 ksi, Fcr 31.7 ksi, Pn 26.7 kips, Pn/1.67 = 15.98 kips; H1-1a with Pr 10 kips and Mr 5 kip-in against Mc 17.5 kip-in gives 0.88.

## Bearing of the tube on its support

`src/design/steel/bearing.ts` and `src/design/service.ts` (`checkBearing`). What the truss sits on decides what is checked: the Walls & Beams choice is passed to the Checks tab (`walls.bearingSupportOf`; `ChecksOptions.support`). Without a wall design an SPF No. 2 plate is **assumed** and the message says so.

**The tube walls (always, for a steel truss).** The reaction enters through the bottom wall of the tube and goes up the two side walls (height H, design wall t), the matched-width (beta = 1) T-connection. AISC 360-22 Section J10 gives the limit states for concentrated forces on webs; the Specification applies it to the walls of HSS (Section K1 and the Commentary give the HSS parameters: the outside corner radius for k, conservatively 1.5 t, and the design wall thickness). The HSS form used here is Table 1 of Wei and Packer, "Web Stability of HSS Cross-Connections Under Transverse Compression", AISC Engineering Journal 58 (1), 2021 (the I-shape equations with tw = tf = t, d = H, k = 1.5 t, two walls). lb is the bearing length along the chord, lend the distance from the end of the chord to the bearing; a chord that ends on the support (a heel) is an end, a chord that runs on through it is interior. Fy in ksi, t the design wall (0.93 t_nom for A500, A36 and A513, t_nom for A1085: the grade's `tdesFactor`), E = 29,000 ksi:

| Limit state | Equation | Omega |
|---|---|---|
| Web local yielding, J10.2 | interior: Pn = 2 Fy t (7.5 t + lb) (J10-2); end (lend <= H): Pn = 2 Fy t (3.75 t + lb) (J10-3) | 1.50 |
| Web local crippling, J10.3 | interior (lend >= H/2): Pn = 1.6 t^2 (1 + 3 lb/H) sqrt(E Fy) (J10-4); end, lb/H <= 0.2: 0.8 t^2 (1 + 3 lb/H) sqrt(E Fy) (J10-5a); end, lb/H > 0.2: 0.8 t^2 [1 + (4 lb/H - 0.2)] sqrt(E Fy) (J10-5b) | 2.00 |
| Web compression buckling, J10.5 (lb <= H) | interior: Pn = 48 t^3 sqrt(E Fy) / (H - 3 t); end: 24 t^3 sqrt(E Fy) / (H - 3 t) (J10-8) | 1.67 |

H is the overall depth in the plane of the truss (the Commentary allows the flat depth H - 3t, which gives a higher crippling strength; H is the more conservative). Qf = 1. J10.5 does not depend on lb, so a longer bearing does not raise it (the message then says to stiffen the tube or use a heavier wall). A bearing longer than H (each wall a column of Chapter E), a bearing off the tube walls, and a compressive chord stress that would lower Qf are not covered.

Hand calculation (tests/design/steelBearing.test.ts), 2 in bearing at the end of the chord, Fy 50 ksi: HSS 1x2x16ga (t = 0.06045 in, H = 2 in): yielding Pn = 2 (50)(0.06045)(3.75 x 0.06045 + 2) = 13.46 kips, 8.97 kips allowed; crippling 0.8 (0.06045^2)(4.8)(1204.2) = 16.90 kips, 8.45 kips allowed; buckling 24 (0.06045^3)(1204.2) / 1.8187 = 3.51 kips, 2.10 kips allowed. HSS 2x2x11ga (t = 0.1116 in): 17.99, 28.79 and 14.44 kips allowed.

**The wood under the tube (a stud wall or a wood beam).** Compression perpendicular to grain of the plate's or the beam's own lumber (the Walls & Beams lumber species and grade; the sawn, LVL or glulam Fc,perp of the beam the wall design recommends): fc,perp = R / (B lb) against Fc,perp' = Fc,perp Cb, with B the tube width and lb the bearing length (the narrower of lb and the beam width for a beam). The plate and the beam run on past the tube, so Cb = (B + 0.375) / B for B < 6 in (NDS 3.10.4) applies (a 1 in tube: 1.375).

**A steel beam.** Steel on steel does not crush: only the tube walls are checked here. The web of the beam under the truss (J10.2 and J10.3 with N = the truss chord width) belongs to the wall design and is a check item there ("Web yielding and crippling under a truss").

**Wood trusses.** Unchanged: the bottom chord's own Fc,perp (NDS 3.10) whatever the support is; the plate under a wood truss is checked in the Walls & Beams tab.

## Welded joints (AISC 360-22 Chapter K)

Planar K, N, T and Y connections of rectangular HSS with a continuous chord, welded all round. Webs on opposite senses next to each other are a gapped K or N connection when the gap is in range, otherwise each web is a T/Y connection. Limit states (Omega 1.67 plastification, 1.58 other, 2.00 side wall):

- chord wall plastification: Pn sin(theta) = Fy t^2 [2 eta/(1 - beta) + 4/sqrt(1 - beta)] Qf (T/Y); Fy t^2 (9.8 beta_eff sqrt(gamma)) Qf (gapped K), for beta (beta_eff) <= 0.85. Qf = 1.3 - 0.4 U / beta (at most 1) with U the chord stress ratio on the compressed side;
- shear yielding (punching), local yielding of the branch (effective widths), chord side wall (T/Y at large beta, interpolated), chord shear in the gap with the axial and shear interaction.

Hand calculation (tests/design/steel.test.ts): chord HSS4x4x1/4 (t 0.233), branch 2x2 at 90 degrees, Qf 1: Pn = 20.78 kips, Pn/1.67 = 12.45 kips. Gapped K with two 2x2 branches at 45 degrees: beta_eff 0.5, gamma 8.58, Pn = 38.98 / sin 45 = 55.1 kips.

Limits of applicability (Table K3.2A): Fy <= 52 ksi, Fy/Fu <= 0.8, B/t and H/t <= 35, 0.5 <= H/B <= 2, branch angle >= 30 degrees, beta_eff >= 0.35, gap range 0.5 (1 - beta_eff) B <= g, and g >= sum of the branch walls. A joint outside the limits gets no number. **Not implemented** (reported as not verified, never guessed): overlapped K and N connections, KT, cross connections, chord ends and mitred chord corners.

Weld: a fillet that develops the branch wall (throat 0.92 to 1.1 t_b by grade, after Packer et al.); the weld is not otherwise designed.

### Doubler

CIDECT Design Guide 3 (2nd edition, 2009) section 9.1.1 and AISC Design Guide 24. The chord face limit states (plastification, punching, branch local yielding) use the plate thickness and plate Fy as the chord wall (the plate alone is credited, which is conservative, and the capacity is never less than the bare chord). Plate width = chord width; length per the CIDECT rules (K joints: 1.5 x (web footprints + gap), single web: footprint + sqrt(B (B - Bb)) and at least 2 B). tp >= 2 tb is advised. The perimeter weld throat is at least the branch wall; the plate-to-chord weld is checked (AISC J2.4, E70). Side wall and gap shear keep the chord wall.

Hand calculation (tests): with a 1/4 in A36 plate on a 0.112 in A500C chord, the T/Y plastification capacity rises by 36 x 0.25^2 / (50 x 0.112^2) = 3.6 times.

## Splices of long chord pieces

Source: src/design/steel/splice.ts (checks), src/report/splice.ts (location). A chord piece longer than the stock bar is cut in two at a square cut and joined by two side plates (depth = the tube face flat, H - 4t) and one edge bar on the face away from the webs (width B - 4t), all of one thickness (tube wall rounded up to a standard plate, at least 3/16 in, or the chosen value) and length (4 H, more if the weld needs it), E70XX fillet welds on the long edges and free ends. **Assumptions**: the plates alone carry the axial force and the moment (the butt weld and the tube ends are ignored); bearing of butted ends in compression is not relied on; the plates have no holes (Ae = Ag); weld length is the plate perimeter without the edges on the joint line, 3 Lp + 2 dp + b per side of the joint; the weld force is |N| + |M| / (H - t) (a conservative addition of the moment couple).

Limit states, ASD, on the worst combination (N and M interpolated from the element stations at the splice):

- tension yielding D2(a): Fy Ag / 1.67; tension rupture D2(b): Fu Ae / 2.00;
- compression J4.4: Fy Ag / 1.67 (short plates held by the tube);
- bending of the plate group: Fy S / 1.67 (S of the smaller extreme fibre of the group);
- combined: |N| / Nallow + |M| / Mallow <= 1;
- fillet weld J2.4: Rn / Omega = 0.60 FEXX (0.707 w) l / 2.00, FEXX = 70 ksi; w is not below the J2.4 minimum for the thinner part joined (1/8 in up to 1/4 in, 3/16 up to 1/2) nor above the J2.2b maximum on the plate edge (the plate thickness under 1/4 in, thickness - 1/16 in from 1/4 in), and not above the tube wall; if the minimum exceeds the maximum the splice is flagged.

Location: at least half a plate length from each end, and clear of every panel point by one tube depth + half the plate length + the deepest web; among those the position that buys the fewest bars (the filler is nested into another bar's drop), then the lowest splice ratio in steps of 0.05, then the longer first segment.

Hand calculation (tests/report/steelReport.test.ts): HSS 2x3x11ga, 3/16 in A36 plates: side plate 3 - 4 x 0.12 = 2.52 in, edge bar 1.52 in, Ag = 0.1875 x (2 x 2.52 + 1.52) = 1.23 in2, tension yield capacity 36 x 1.23 / 1.67 = 26.5 kips; 1/8 in welds, 42.56 in per side: 0.6 x 70 x 0.707 x 0.125 x 42.56 / 2.0 = 79.0 kips.

## Values that could not be verified against the source

The AISC and CIDECT documents are copyrighted and the AISC site could not be read; the following were entered from the published equations and cross-checked for magnitude against the CIDECT guide, but should be checked against the specification before relying on them: the Table K3.2A equations and the Qf form; the E7 effective width constants of the 2022 edition; the F7 lateral-torsional buckling limits; the A513 typical Fy and Fu; the interpolation used for the chord side wall at beta > 0.85; the weld throat factors; and the HSS section property values beyond the ones listed above. The AISC 360-22 text of J10 and K1 could not be read either: the J10 equations for HSS walls are those of Wei and Packer (2021) Table 1, which gives them with the 2016 Specification's equation numbers (the J10 equations are the same in 2022); the 2022 Commentary's remark that the flat wall depth may be used for d, and the exact paragraph numbers of Section K1 (K1.3 for Qf), were taken from secondary descriptions.

## Steel post and beam (Walls & Beams)

Beam on posts, steel option. The model is the wood option's (simple span between posts, trusses as movable point loads, worst position, post load of two spans); only the strengths change (ASD, no CD):

- **Beam candidates**: rectangular HSS (long side vertical, all sizes with a long side of 3 in or more, every wall offered for the size, grade from the form) and the W-shapes W6x9, W6x12, W8x10, W8x13, W8x18, W10x12, W10x19, W12x14, W12x19, W12x26 (A992, Fy 50). The W-shape values were typed from AISC Table 1-1 and cross-checked in tests (weight = A x 490 pcf; Ix, Zx, Iy recomputed from d, bf, tw, tf); check them against the Manual.
- **Bending**: F2 and F3 for W-shapes (yielding, lateral-torsional buckling with Lp = 1.76 ry sqrt(E/Fy), Lr and the elastic range, Cb = 1; flange local buckling for noncompact flanges), F7 for HSS. **Unbraced length Lb = the truss spacing**: the trusses are assumed to brace the top flange at every bearing. If they are not tied to the beam, Lb is the span.
- **Shear**: G2 (W-shapes, Omega 1.50 when h/tw <= 2.24 sqrt(E/Fy)), G4 (HSS).
- **Deflection**: live and total against L/n, E = 29,000 ksi.
- **Web yielding and crippling** (J10.2, J10.3): under a truss (interior: N = the truss bottom chord thickness) and at the post (end: N = the post size). k is taken as the flange (wall) thickness. For an HSS beam the formulas are applied to its two walls; the limits of AISC K1 are not checked.
- **Posts**: square HSS 2x2 and larger, E3/E7 with K L = the post height on both axes (K = 1, no bracing credit), concentric load.
- **Cap plate**: a 3/8 in A36 plate the size of the post top, welded all round to the post and welded or bolted to the beam. Only the bearing of the beam on the plate is checked (J7: 1.8 Fy Apb / 1.67); plate bending, welds, bolts, base plate, anchors, uplift and lateral loads are not designed.
- **Sizing**: every beam is tried on every post; the recommended assembly is the **lightest beam (by weight per foot)** that passes, with the lightest post that passes with it. The weight per foot of the beam and the post are shown.

Hand calculation (tests/design/steelWalls.test.ts): W8x18, Zx 17.0, Fy 50, Lb 24 in < Lp 52 in: Mc = 850 / 1.67 = 509 kip-in; Vc = 0.6 x 50 x 8.14 x 0.23 / 1.5 = 37.4 kips; web yielding under a truss (N 1.5 in, k 0.33) = 50 x 0.23 x (5 x 0.33 + 1.5) / 1.5 = 24.2 kips, crippling 40.3 kips.
