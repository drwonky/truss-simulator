# Base plates and anchors

Reference for the steel option of the connector design (`src/building/connectors/steelBase.ts`, `aci.ts`): a welded rectangular HSS post on a base plate with cast-in F1554 anchor rods, and the ACI 318-19 Chapter 17 functions that also check the anchor bolts of the wood hardware. Educational tool: not a sealed design. The Simpson catalog for wood is in [Connectors to the foundation](/reference/connectors).

## Design basis

- **Combinations.** ASCE 7-22 2.3.1 strength combinations (1.2D + 1.6L, 0.9D + W, 0.9D + E and the others; Ev = 0.2 SDS D in the D coefficient). W is the nominal wind, E the horizontal seismic effect. For each base the governing cases are the largest compression, the largest uplift, the largest shear and the largest moment.
- **Resistance.** AISC Design Guide 1 (3rd ed.) for the plate, AISC 360-22 J2 and J8 for the weld and the bearing, ACI 318-19 Chapter 17 for the rods. Every ratio is required strength / design strength (demand / allowable), 1.00 being the limit.
- **Concrete strength.** f'c of 3000, 4000 or 5000 psi (`fc`). It governs the bearing, the breakout and pullout of the rods, hence the embedment, the edge distance and the pier size.

## Plate size from the rods (geometry rules)

The plate is as small as the four rods allow, not a fixed size. The rods sit outside the tube on each side, so each plate dimension is

N = H + 2 (c + e),  B = B_tube + 2 (c + e), rounded up to 1/2 in (the sizes the user may choose are 6, 8, 10, 12, 14 in, square),

- **c, rod centre to the tube face** = the socket clearance on the heavy hex nut + the fillet weld leg + 1/8 in, rounded up to 1/16 in. The socket outside diameter is the nut across corners + 0.3 in (a six-point socket wall, an assumption: check the socket you use). The nut across corners is the across-flats width of ASME B18.2.2 heavy hex nuts times 2/sqrt(3). Across flats: 1/2 in rod 7/8 in, 5/8 in 1-1/16, 3/4 in 1-1/4, 7/8 in 1-7/16, 1 in 1-5/8 in. The weld leg assumed is the largest single-pass leg the tube wall allows (J2.2b, in 1/16 in steps, at most 5/16 in).
- **e, rod centre to the plate edge** = the minimum edge distance of AISC 360-22 Table J3.4 for the hole used + the oversized-hole increment of Table J3.5. Table J3.4: 1/2 in rod 3/4 in, 5/8 in 7/8 in, 3/4 in 1 in, 7/8 in 1-1/8 in, 1 in 1-1/4 in. The increment C2 is 1/16 in for holes up to 7/8 in rods and 1/8 in for larger holes. The hole is the oversized hole with a plate washer of AISC Design Guide 1 Table 2.3 (3/4 in rod 1-5/16 in, 7/8 in 1-9/16 in, 1 in 1-13/16 in; 1/2 in and 5/8 in rods d + 5/16 in).
- **Four rods.** OSHA 29 CFR 1926.755(a)(1) requires at least four anchor rods in every column (steel erection). The pattern is always a rectangle of four, one in each corner.

Hand calculation for a 2x2x3/16 post (design wall 0.174 in, weld leg 1/8 in) on 5/8 in rods: AF 1-1/16 in, across corners 1.227 in, socket 1.527 in, c = 1.527/2 + 1/8 + 1/8 = 1.0135 -> 1-1/16 in; e = 7/8 + 1/16 = 15/16 in; N = 2 + 2 (1.0625 + 0.9375) = 6.0 in. A 6 x 6 plate, 1/2 in or less. A 4x4 post gives 8-1/2 x 8-1/2 in (a 10 in choice). DG1 suggests 3/4 in rods as the minimum for columns; 5/8 in rods are common for light posts and are the automatic starting size here, stepping up when they fail.

Concrete bearing still grows the plate when the load needs it (the bearing-growth loop), and the plate never goes under the geometry minimum.

### What you can fix

In Walls & Beams (steel post and beam): plate size (Auto, 6 to 14 in), plate thickness (Auto, 3/8, 1/2, 5/8, 3/4, 1 in) and rod diameter (Auto, 1/2 to 1 in). A size you pick is used exactly and checked, as the fixed post is: the result says pass or fail with a note (for example "a 6 x 6 in plate is too small for four 3/4 in rods on a 2 x 2 post: at least 6.5 x 6.5 in") and it is never silently enlarged. The plate size list shows only the sizes that hold the post and the rods. The choices are saved with the design (older designs are Auto and snug tight), are in the report and the JSON, and have their own Reset to defaults button (Steel post base).

### Snug tight or torqued

The anchor installation setting decides the edge distance of ACI 318-19 17.9.2:

- **Snug tight (default, not torqued):** ca,min is the specified cover of 20.5.1.3 (1-1/2 in for rods of 5/8 in or smaller, 2 in for larger, an interpretation of the cover table for bars), measured to the rod surface: ca,min (to the rod centre) = cover + da/2, 1.81 in for a 5/8 in rod. The nuts are only snug, so the concrete is not split by a pretension.
- **Torqued:** ca,min = 6 da (3.75 in for 5/8 in), the minimum for torqued cast-in anchors; spacing s,min = 6 da as well (4 da for snug).

Concrete breakout in tension and shear and side-face blowout use the actual edge distance in both cases. The installation choice sets how wide the pier, the footing stem or the pilaster must be: see [Foundation](/guide/foundation).

## Plate thickness (DG1)

Plate N x B in the plane of the post, thickness rounded up to the standard sizes (3/8, 1/2, 5/8, 3/4, 7/8, 1, 1 1/4 in and up); minimum 3/8 in. Fy 36 ksi (A36) or 50 ksi (A572 Gr 50).

**Compression** (DG1 3.1.3, rectangular HSS): the cantilevers m = (N - 0.95 d)/2 and n = (B - 0.95 b)/2 from 0.95 of the tube outside dimensions, l = max(m, n),

t_p = l sqrt(2 Pu / (0.9 Fy B N)).

The plate size grows until the bearing passes: J8, phi_c Pp = 0.65 x 0.85 f'c A1 sqrt(A2/A1), with sqrt(A2/A1) at most 2 (1.7 f'c A1). A2 is the pier or footing area under the plate. The W-shape form (DG1 3.1.2, X, lambda, n') is in the code for steel posts that are wide-flange.

**Tension** (uplift): the plate between the tube face and the rod bends as a cantilever under the rod load, with the effective width b_eff = min(2x, e + g/2) (x the rod-to-tube-face distance, e the edge distance of the rod, g the rod gauge),

t_p = sqrt(4 Tu x / (0.9 Fy b_eff)).

**Moment** (a fixed base of a portal frame, option `baseMoments`; DG1 chapter 3.4): e = Mu/Pu against e_crit = N/2 - Pu/(2 q_max), q_max = phi_c Fp B. For a small eccentricity the bearing length is Y = N - 2e and the rods carry no tension; for a large eccentricity Y = (f + N/2) - sqrt((f + N/2)^2 - 2 Pu (e + f)/q_max) and the rod tension is Tu = q_max Y - Pu. The bearing-side thickness is 1.5 m sqrt(fp/Fy) for Y at least m, otherwise 2.11 sqrt(fp Y (m - Y/2)/Fy). With net uplift and a moment the tension side carries |P|/2 + M/(2f). When no equilibrium exists the plate is too small and the base reports a failure.

The governing case is listed with the thickness (for example "compression (1.2D + 1.6L + 0.5S)" or "rod tension (0.9D + W)"); `tRequired` is the unrounded requirement without the 3/8 in minimum, so the ratio is not hidden by it.

Hand calculation (`tests/building/connectors/steelBase.test.ts`): HSS 4x4 post, 10 kips compression on an 8 x 8 plate, Fy 36 ksi: m = n = (8 - 0.95 x 4)/2 = 2.1 in, t_p = 2.1 sqrt(2 x 10,000 / (0.9 x 36,000 x 8 x 8)) = 0.206 in, so the 3/8 in minimum plate.

## Weld (AISC 360-22 J2, E70XX)

A fillet weld all around the tube. Length L = 2(H + B) - (8 - 2 pi) R, R = 2 t_des (the corner arcs). The demand per inch is

sqrt((T/L + M/Sw)^2 + (V/L)^2), Sw = d^2/3 + b d,

against phi Rn = 0.75 x 0.60 x 70 ksi x 0.7071 w = 22.27 w kip/in per inch of leg w (22,270 w lb/in). The size is rounded up to the next 1/16 in, not less than the minimum of Table J2.4 for the thicker part joined (1/8 in up to 1/4 in, 3/16 in up to 1/2 in, 1/4 in up to 3/4 in, 5/16 in above) and not more than the maximum of J2.2b (t - 1/16 in for t of 1/4 in or more) along the tube wall. The minimum is capped by the tube wall (J2.4: the minimum need not exceed the thinner part). A demand that needs more than the tube wall allows fails the base: a larger tube or a different connection is needed.

The weld is reported as the leg required for the demand (for example "0.013 in leg required, 1/8 in used (single pass)"), the leg used, and the number of passes: a single pass up to 5/16 in (the usual AWS D1.1 single-pass limit for flat-position SMAW, not verified against the code text), multi-pass above. More passes or a larger weld do not raise the capacity above the strength of the tube wall base metal at the weld, min(0.9 Fy, 0.75 x 0.6 Fu) t (the report line prints it in lb/in): the tube wall limits the weld group, not the number of passes.

## Anchor rods (ACI 318-19 Chapter 17)

Cast-in headed anchors with a heavy hex nut. ASTM F1554 Gr 36, 55 (weldable) and 105; futa is the lesser of the specified tensile strength, 1.9 fya and 125 ksi. The design starts with Gr 36 and steps up when it cannot carry the demand. A 4-rod pattern is placed beside the tube face and the plate edge by the geometry rules above (rod centre to tube face c, to plate edge e).

| Check | Section | Strength |
|---|---|---|
| Steel in tension | 17.6.1 | Nsa = Ase,N futa, Ase = pi/4 (da - 0.9743/nt)^2, phi 0.75 |
| Concrete breakout in tension | 17.6.2 | Ncb = (ANc/ANco) psi_ed psi_c psi_cp Nb, Nb = 24 sqrt(f'c) hef^1.5 (16 hef^(5/3) for 11 in <= hef <= 25 in), cracked psi_c = 1 (uncracked 1.25), phi 0.70 (Condition B) or 0.75 (A) |
| Pullout | 17.6.3 | Np = 8 Abrg f'c, heavy hex nut bearing area |
| Side-face blowout | 17.6.4 | Nsb = 13 ca1 sqrt(Abrg) sqrt(f'c) when hef > 2.5 ca1 |
| Steel in shear | 17.7.1 | Vsa = 0.6 Ase,V futa (x 0.8 with a grout pad), phi 0.65 |
| Breakout in shear | 17.7.2 | Vb the lesser of the two equations; AVc/AVco, psi_ed, psi_c, psi_h |
| Pryout | 17.7.3 | Vcp = kcp Ncb, kcp = 1 for hef < 2.5 in, otherwise 2 |
| Interaction | 17.8 | Full strength if Nua <= 0.2 phi Nn or Vua <= 0.2 phi Vn, else Nua/phi Nn + Vua/phi Vn <= 1.2 |
| Edge and spacing | 17.9 | ca,min: snug tight the cover of 20.5.1.3 (plus da/2 to the rod centre), torqued 6 da; s,min 4 da snug, 6 da torqued |

The embedment `hef` is solved as the smallest value (from 12 da for the rods of post bases and sills, 4 in minimum otherwise) for which every check passes up to a maximum depth, so a higher f'c gives a shallower rod. `ca,min`, the edge distance to the pier and the minimum footing depth hef + 3 in are passed out in the design (`footing`) for the foundation. When the pier is too narrow for the breakout, the footing edge is widened in 6 in steps up to 60 in and the width is reported.

### Seismic (SDC C to F)

ACI 318-19 17.10: for the earthquake combinations the concrete strengths (breakout, pullout, side-face blowout, pryout) are multiplied by 0.75 (17.10.5.4, 17.10.6.4). F1554 Gr 36, 55 and 105 are treated as ductile steel elements (elongation of at least 14 percent and area reduction of at least 30 percent), so phi is 0.75 in tension and 0.65 in shear. The ductile-yield design options of 17.10.5.3 and 17.10.6.3 are not used. Options: `sdc`, `condition`.

## Output

For each post, `details.basePlates` holds the design (plate N x B x t and grade, rods and their positions, gauge, hef and length, weld size, footing minimum depth and edge distance `caMin`, bearing, the ACI group result with every check, the calculation lines) and `connectors` the `FoundationConnector` of kind `base-plate`:

- `label`, for example "PL 3/8 x 10 x 10 A36, 4 F1554 Gr 36 5/8 in rods";
- `embedment` (hef of the rods) and `footprint` (plate B x N);
- `ratio`.

Failures (no rod size works, the weld is larger than the tube wall allows, the plate is too small for the moment) set `ok` to false and list the reason.

## Functions

`aci.ts`: `steelStrength`, `basicBreakout`, `concreteBreakoutTension`, `pulloutStrength`, `sideFaceBlowout`, `shearBreakout`, `pryoutStrength`, `interactionRatio`, `anchorCover`, `minimumEdgeAndSpacing` (takes the installation), `checkAnchorGroup` (every check for a group of rods at once) and `solveEmbedment`. `steelBase.ts`: `plateCompressionHss`, `plateCompressionW`, `plateTension`, `plateMoment`, `bearingStrength`, `minFilletWeld`, `maxFilletWeld`, `designHssWeld`, `designSteelBase`, and for the layout `nutAcrossCorners`, `socketDiameter`, `edgeJ34`, `edgeIncrementJ35`, `anchorHole`, `rodToTube`, `rodToEdge`, `minimumPlate`, `plateSizeFits`.

## What is not verified

Recalled from memory and not checked against the published text (the web search returned no primary text for these): the AISC 360-22 Table J3.4 edge distances and the Table J3.5 increments (a secondary source supports the Table J3.4 values for a single column); the oversized hole sizes of DG1 Table 2.3, and the d + 5/16 in assumed for 1/2 and 5/8 in rods; the wording of ACI 318-19 17.9.2 for anchors that are not torqued (older editions say the cover of 20.5.1.3 applies) and the 4 da / 6 da spacings of 17.9.1; the reading of Table 20.5.1.3.1 for rods; the AWS D1.1 single-pass limit of 5/16 in; the +0.3 in of socket wall. Each one is a single constant in `steelBase.ts` or `aci.ts`.

## Not covered

The eccentricity of the base plate under a post whose centre line is not the centre line of the beam, shear lugs, base plates with anchors in a drilled pier below the plate, tension in the plate with the prying of the rods, column splices and the footing design (the footing design reads the embedment and the footprint). Special inspection of the welds and the anchors is required by the building official. The values here are for education: have the design reviewed by a licensed engineer.
