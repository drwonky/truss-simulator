# Base plates and anchors

Reference for the steel option of the connector design (`src/building/connectors/steelBase.ts`, `aci.ts`): a welded rectangular HSS post on a base plate with cast-in F1554 anchor rods, and the ACI 318-19 Chapter 17 functions that also check the anchor bolts of the wood hardware. Educational tool: not a sealed design. The Simpson catalog for wood is in [Connectors to the foundation](/reference/connectors).

## Design basis

- **Combinations.** ASCE 7-22 2.3.1 strength combinations (1.2D + 1.6L, 0.9D + W, 0.9D + E and the others; Ev = 0.2 SDS D in the D coefficient). W is the nominal wind, E the horizontal seismic effect. For each base the governing cases are the largest compression, the largest uplift, the largest shear and the largest moment.
- **Resistance.** AISC Design Guide 1 (3rd ed.) for the plate, AISC 360-22 J2 and J8 for the weld and the bearing, ACI 318-19 Chapter 17 for the rods. Every ratio is required strength / design strength (demand / allowable), 1.00 being the limit.
- **Concrete strength.** f'c of 3000, 4000 or 5000 psi (`fc`). It governs the bearing, the breakout and pullout of the rods, hence the embedment, the edge distance and the pier size.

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

## Anchor rods (ACI 318-19 Chapter 17)

Cast-in headed anchors with a heavy hex nut. ASTM F1554 Gr 36, 55 (weldable) and 105; futa is the lesser of the specified tensile strength, 1.9 fya and 125 ksi. The design starts with Gr 36 and steps up when it cannot carry the demand. A 4-rod pattern is placed beside the tube face (rod centre to tube face at least 1 1/2 in and clear for the nut), with the edge distance of AISC Table J3.4 to the plate edge.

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
| Edge and spacing | 17.9 | ca,min and s,min = 6 da for torqued cast-in anchors |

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

`aci.ts`: `steelStrength`, `basicBreakout`, `concreteBreakoutTension`, `pulloutStrength`, `sideFaceBlowout`, `shearBreakout`, `pryoutStrength`, `interactionRatio`, `minimumEdgeAndSpacing`, `checkAnchorGroup` (every check for a group of rods at once) and `solveEmbedment`. `steelBase.ts`: `plateCompressionHss`, `plateCompressionW`, `plateTension`, `plateMoment`, `bearingStrength`, `minFilletWeld`, `maxFilletWeld`, `designHssWeld`, `designSteelBase`.

## Not covered

Shear lugs, base plates with anchors in a drilled pier below the plate, tension in the plate with the prying of the rods, column splices and the footing design (the footing design reads the embedment and the footprint). Special inspection of the welds and the anchors is required by the building official. The values here are for education: have the design reviewed by a licensed engineer.
