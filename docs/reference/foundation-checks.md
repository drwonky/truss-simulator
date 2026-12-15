# Foundation checks

Reference for the foundation design (`src/building/foundation/`): the soil values, the load combinations, and every equation with its code section. Concrete design is to ACI 318-19, the edition IBC 2024 adopts (ACI 318-25 was published after the IBC 2024 cycle; its footing provisions were not compared). Units: inches, pounds, psi, psf. Educational tool: not a sealed design.

## Soil (IBC 2024 Table 1806.2)

| Class | Vertical, psf | Lateral bearing, psf per ft | Friction | Cohesion, psf |
|---|---|---|---|---|
| Crystalline bedrock | 12,000 | 1,200 | 0.70 | none |
| Sedimentary and foliated rock | 4,000 | 400 | 0.35 | none |
| Sandy gravel and gravel (GW, GP) | 3,000 | 200 | 0.35 | none |
| Sand, silty sand, clayey sand, silty gravel, clayey gravel | 2,000 | 150 | 0.25 | none |
| Clay, sandy clay, silty clay, clayey silt, silt, sandy silt (CL, ML, MH, CH) | 1,500 | 100 | none | 130 |

The friction coefficient multiplies the dead load; the cohesion multiplies the contact area, and for clay the resistance to sliding may not exceed one-half of the dead load (1806.3.2). Lateral sliding resistance combines the friction (or cohesion) and the lateral bearing (1806.3.1). The one-third increase of 1806.1 applies only with the alternative combinations of 1605.2, and is not used with the ASCE 7 combinations here. Mud, organic soil, peat and undocumented fill are excluded from the table.

## Loads and combinations

Loads arrive unfactored by ASCE 7 type (D, L, Lr, S, W, E) with fz positive up. Allowable stress combinations (ASCE 7-22 2.4.1, 2.4.5) for bearing, uplift, sliding and overturning: D; D + L; D + Lr; D + S; D + 0.75L + 0.75(Lr or S); D + 0.6W; D + 0.75L + 0.75(0.6W) + 0.75(Lr or S); (1 + 0.14 SDS) D + 0.7E; (1 + 0.10 SDS) D + 0.525E + 0.75L + 0.75S; 0.6D + 0.6W; (0.6 - 0.14 SDS) D + 0.7E. Each W and E combination is evaluated for both signs when the reactions carry `loadsReversed`. The footing, stem and soil weight carry the same factor on D as the combination.

Strength combinations (ASCE 7-22 2.3.1, 2.3.6) for the concrete: 1.4D; 1.2D + 1.6L + 0.5(Lr or S); 1.2D + 1.6(Lr or S) + L; 1.2D + W + L + 0.5(Lr or S); (1.2 + 0.2 SDS) D + E + L + 0.2S; 0.9D + W; (0.9 - 0.2 SDS) D + E. A combination with a load type that is absent from the reactions is skipped (so D + L is not a repeat of D), and the building has no floor live load L, so the same combinations without L are listed too: 1.2D + 1.6Lr, 1.2D + 1.6S, 1.2D + W + 0.5(Lr or S), (1.2 + 0.2 SDS) D + E (+ 0.2S), and in the ASD set D + 0.45W + 0.75(Lr or S) and (1 + 0.10 SDS) D + 0.525E + 0.75S. Before that fix the roof load (snow, roof live) was never factored with the dead load in the strength set, and the concrete was designed for 1.4D alone. Concrete is designed for the net soil pressure of the factored structure loads (footing and soil weight neglected).

## Footing minimums and plain concrete pads

| Item | IRC set | ACI set |
|---|---|---|
| Footing thickness | 6 in, IRC 2024 R403.1.1 | 8 in, ACI 318-19 plain concrete minimum |
| Footing width | 12 in | 12 in |
| Projection | at least 2 in, not more than the thickness | same |
| Stem wall | 6 in, R404.1 | 8 in |

Plain concrete footing (ACI 318-19 Chapter 14, phi 0.60): flexure phi Mn = 0.60 x 5 lambda sqrt(fc') Sm; one-way shear phi Vn = 0.60 (4/3) lambda sqrt(fc') b h; two-way shear at h/2 from the loaded area, phi (4/3) lambda sqrt(fc') bo h (conservative: the code expression for a square loaded area is larger); the thickness used in these is h - 2 in for concrete cast against soil. The plain pad is not used when a reinforced pad is smaller or when the projection exceeds the thickness. In SDC C to F isolated plain footings are allowed only with the projection at most the thickness (IBC 2024 1905.6.2 item 2); a continuous plain footing needs 2 continuous #4 bars (item 3).

Reinforced pad: bars #3 to #6, straight (ACI 25.4.2.3) or with a 90 degree standard hook, ldh = fy / (50 lambda sqrt(fc')) db, not less than 8 db and 6 in (the ACI 318-14 25.4.3.1 form without the 0.7 cover factor, conservative against 318-19), tail 12 db. Smallest pad: pedestal plus 2 in projection each side, at least 12 in. The pedestal is the post base footprint plus 3 in edge each side (at least 8 in), and a plain pedestal is at most 3 times its least dimension tall.

The "Size set by" text is built by trying the next smaller plan size (2 in), then the next thinner slab, and naming the failing check with the largest ratio; if only a minimum fails, the minimum is named.

## Strip footing (stud walls)

| Check | Section | Equation |
|---|---|---|
| Soil bearing | IBC 1806.1, ASCE 7-22 2.4 | (P + dFac (Wfooting + Wstem + Wsoil)) / b <= qa |
| Minimum size | IRC R403.1.1 | width >= 12 in, thickness >= 6 in, projection >= 2 in and, for plain concrete, not more than the thickness |
| Depth | IRC R403.1.4; ACI 318-19 20.5.1.3 | bottom >= frost depth below grade; total depth >= anchor embedment + 3 in |
| Plain flexure | ACI 318-19 Ch. 14 | phi Mn = 0.60 (5 lambda sqrt(fc')) b h^2 / 6 at the stem face; minimum thickness 8 in |
| Plain shear | ACI 318-19 Ch. 14 | phi Vn = 0.60 (4/3) lambda sqrt(fc') b h, Vu at h from the stem face |
| Reinforced flexure | ACI 318-19 13.2.7, 22.3 | Mu = phi As fy (d - As fy / (1.7 fc' b)), phi 0.90, d = h - 3 - db/2 >= 6 in (13.3.1.2) |
| Minimum steel | ACI 318-19 7.6.1.1, 24.4.3.2 | As >= 0.0018 b h, spacing <= min(3h, 18 in) |
| One-way shear | ACI 318-19 22.5.5.1 | Vc = 8 lambda rho_w^(1/3) sqrt(fc') bw d (size effect 1.0 for foundations, 13.2.6), at most 5 lambda sqrt(fc') bw d; phi 0.75; Vu at d |
| Development | ACI 318-19 25.4.2.3, 25.4.10.1 | see below |
| Longitudinal bars | IBC 1905.6.2 item 3; IRC R403.1.3 | at least 2 continuous bars, not smaller than #4, As >= 0.002 b t; one top and one bottom where the footing is thicker than 8 in |
| Sliding | IBC 1806.3 | friction or cohesion (limited to N/2) + passive 0.5 p (z2^2 - z1^2) |
| Hold-down uplift | ASCE 7-22 2.4.1 combs. 7, 8 | T <= dFac (W strip + W wall dead) over the length each hold-down can call on (half the way to the neighbour, at most 6 ft each side); optional soil wedge |

## Spread footing (posts)

- **Bearing and overturning.** Eccentricity from the base moment plus the lateral load at the top of the concrete, e = (M + V H) / P; q = P/(BL) (1 + 6 ex/B + 6 ey/L) inside the kern, 2P / (3 L (B/2 - e)) outside it, and the resultant must stay inside the base.
- **Uplift.** Net up force against dFac x (slab + pedestal weight), optionally plus the soil frustum (30 degrees from vertical), and for a hold-down pad on a strip the strip and wall weight over the length it engages.
- **Punching shear** (ACI 318-19 22.6): critical perimeter bo = 4 (c + d) at d/2 around the pedestal (22.6.4.1); vc is the least of 4 lambda sqrt(fc'), (2 + 4/beta) lambda sqrt(fc') and (alpha_s d / bo + 2) lambda sqrt(fc') (22.6.5.2, alpha_s = 40 interior); phi 0.75; with moment transfer vu = Vu/(bo d) + gamma_v Mu c / Jc, gamma_v = 1 - 1/(1 + (2/3) sqrt(b1/b2)) (8.4.4.2).
- **One-way shear and flexure** at d and at the pedestal face (13.2.6, 13.2.7); bars the same each way, d taken to the average of the two layers; minimum steel 0.0018 b h; spacing between 6 in and min(3h, 18 in).
- **Base plate bearing** phi 0.65 x 0.85 fc' A1 sqrt(A2/A1), ratio at most 2 (22.8.3.2).
- **Sliding** as for the strip, with the pad edge as the face for passive pressure.

## Development length

For a straight deformed bar in tension (ACI 318-19 25.4.2.3, not less than 12 in, 25.4.2.1) with Grade 60, uncoated, bottom bars (psi_t = psi_e = psi_g = 1.0): ld = fy / (25 lambda sqrt(fc')) db for #6 and smaller, fy / (20 lambda sqrt(fc')) db for #7 and larger, when the clear spacing is at least 2 db and the cover at least db; 3/50 and 3/40 of the same otherwise. A #4 needs 21.9 in at 3000 psi, 19.0 in at 4000 psi and 17.0 in at 5000 psi. The length is reduced by the ratio of the steel required for flexure to the steel provided where the minimum steel governs (25.4.10.1), but not below 12 in. It is measured from the pedestal or stem face to the bar end less 3 in cover. Pads may use a standard hook (see above), so a small pad is not forced to the full straight length.

## Continuous footing with stem wall

An inverted T along a line of posts: slab b x t, stem bw x (H - t). The Winkler model uses Euler-Bernoulli elements (at most 8 in long, nodes at the posts) on springs of stiffness kb = ks b per unit length, ks the modulus of subgrade reaction (default 0.0212 pci per psf of allowable bearing, which is Bowles' 40 x 3 x qa: 63.5 pci at 3,000 psf), EI = 0.5 Ec Ig with Ec = 57,000 sqrt(fc') (cracked-section allowance) on the T section. A spring that would be pulled up is removed and the beam re-solved (tension-free). Loads: the posts per load combination, the footing weight as a uniform load with the combination's dead load factor.

- **Bearing**: the largest spring reaction over b, plus the **tilt of the whole line as a rigid body** across its width; against qa for the ASD combinations. The vertical load on the soil is N = the posts' downward load of the whole line + dFac x the footing weight; the overturning moment about the centre of the base is M = V H + the net post moments - the passive relief, V the net shear across the line at the top of the concrete, H the total depth. Passive pressure on the embedded side takes the shear first (the resultant one third of the embedded depth above the base, up to its capacity); friction takes the rest and has no arm. This is statically admissible (a lower-bound argument). e = M / N; over the b x L footing the pressure is the trapezoid q = N / (b L) (1 + 6 e / b) for e <= b / 6 and the triangle 2 N / (3 L (b / 2 - e)) for b / 6 < e < b / 2; its increment over N / (b L) is added to the Winkler peak. A line in net uplift (N <= 0) has no tilt pressure: the uplift check governs it. The earlier per-post tilt (V H / P of each post over the full b) charged the lateral load of the whole line to each post and gave 50 to 68 in wide footings for a 20 x 32 ft building; the whole-line check gives 24 in or less in wind and about 12 to 28 in in seismic (wood and steel). The "Size set by" line names the tilt when it governs ("the transverse tilt of the whole line").
- **Uplift and sliding**: whole line, net up force against dFac x the footing weight; the lateral load along the line against friction plus passive on the end faces, as for the strip.
- **Flexure**: the Winkler moment envelopes under the strength combinations (the factored post loads); positive moment (sagging) with the bottom bars and the stem in compression (width bw), negative moment (over the posts, between them where the footing hogs, and over uplift) with the top bars and the slab in compression (width b). Required steel from phi 0.9, a rectangular stress block.
- **Longitudinal bars** (the larger of the strength need and the minimum that applies; no forced 2 + 2, and not the beam minimum of 9.6.1.2):
  - IRC setting: one bar #4 or larger near the top of the stem and one near the bottom of the footing (IRC R403.1.3.1 stem wall with footing: one #4 within 12 in of the top of the stem and one #4 3 to 4 in from the bottom of the footing; R403.1.3.3 turned-down slab: one #4 top and bottom, or one #5 or two #4 in the middle third). Required in SDC D0 to D2; kept in every category as the practical minimum. The strength need can ask for more (a larger bar, or more bars on one face).
  - ACI setting: bars only on the faces where a moment needs them, then the total steel of the two faces at least 0.0018 Ag (the footing and one-way slab minimum, ACI 318-19 7.6.1.1 and 24.4.3.2, Grade 60; Ag the gross area of the T). The beam minimum 3 sqrt(fc') bw d / fy, 200 bw d / fy (9.6.1.2) is not used: a footing is not a beam, and where it did apply 9.6.1.3 lets it be dropped when As is at least 4/3 of the steel required.
  - The bars are continuous, #4 to #7, the same size top and bottom, lapped 1.3 ld where longer than 20 ft (25.5.2.1) and at corners and laps as before.
- **Shear**: Vc = 8 lambda rho_w^(1/3) sqrt(fc') bw d at most 5 lambda sqrt(fc') bw d (Table 22.5.5.1 without shear reinforcement, size effect 1 for a shallow foundation, 13.2.6.2), phi 0.75, at d from the post face. Where Vu is at most phi Vc there are no stirrups: the minimum shear reinforcement Av,min (9.6.3.4) applies to beams, and a footing is not one. Where Vu exceeds phi Vc along some length, #3 closed stirrups are placed over that length (extended d at both ends, joined where the zones are a foot apart or closer) at s = Av fyt d / (Vu / phi - Vc) with Vc = 2 lambda sqrt(fc') bw d (Table 22.5.5.1, stirrups at least Av,min), not more than the Av,min spacing, nor d/2 and 24 in (d/4 and 12 in when Vs > 4 sqrt(fc') bw d, 9.7.6.2.2), and Vs <= 8 sqrt(fc') bw d (22.5.1.2). The schedule lists the zones along the line.
- **Slab**: the cantilever beyond the stem (plain when it can be, with the 2 in thickness reduction, or transverse #3-#6 bars).
- **Footing tie** (SDC D to F): the continuous footing is the footing tie of ASCE 7-22 12.13 (IBC 2024 1809.13). The continuous bars carry in tension SDS / 10 times the larger factored gravity load of a post (the larger of the gravity strength combinations, 1.2D + 1.6S and so on), phi 0.9 fy As of all the longitudinal bars, check `footing-tie`; the bars are added if it governs (it almost never does: 0.1 x 1.0 x 7,800 lb is 780 lb, 0.015 in2). IBC 1809.13 also limits the force to 25 percent of the smaller footing load; that limit is not used (conservative). The ACI 318-19 18.13 detailing for grade beams that tie footings or pile caps together (smallest dimension at least ln / 20 and 18 in at most, closed ties at the smaller of half the smallest dimension and 12 in) is not applied: those are ties between separate footings, and a continuous footing is one footing. This is a judgment (see below); the earlier revision applied them.
- **Dowels**: only where the stem is poured on the hardened footing (the setting "Stem wall poured on the hardened footing", off by default): IRC R403.1.3.1, one #4 at not more than 4 ft on centre, 3 in clear of the bottom of the footing with a standard hook and at least 14 in into the stem, SDC D0 to D2, IRC setting. A stem poured with the footing needs none. The joint shear transfer (ACI 22.9) is not checked.
- **Pilaster**: a plain pedestal while its height (stem height) is at most 3 times its least dimension (ACI 318-19 Chapter 14, check `pilaster-ratio`); a taller one is reinforced as a column: at least 4 #4 bars and 0.005 Ag (10.7.3.1, 10.6.1.1; 22.4), hooked into the footing, with #3 ties at the least of 16 db, 48 db of the tie and the least dimension (25.7.2.1). Check `pilaster-bars`.
- **Search**: width (2 in steps), stem width, total depth (1 in steps to 36 in, 2 in steps to 60 in, from the frost and anchor minimum) for the smallest cost (concrete volume plus 150 in3 per pound of bar); the screening depth for width is 60 in, so a width that fails bearing, sliding, uplift or the tilt even with the deepest footing is skipped, and a deeper footing is chosen only where it is cheaper than a wider one.
- **Stem under a steel post (pilaster)**: the base plate design returns the concrete half-width it needs (`FoundationConnector.edge`, with `edgeSetBy`): plate/2 + 1 in, or a rod coordinate + ca,min, or what the anchor strength asks for. The stem width at each post must be at least twice that; where the stem (6 in IRC, 8 in ACI) is narrower a pilaster of that width and length (along the stem, the same dimension, rounded up to 1 in) is added at the post, from the slab to the top of the concrete. Check `post-stem` in the results. The extra concrete is in the volume and the take-off. A wood post base gives no edge and no pilaster. A pad's pedestal follows the same edge (twice it, at least the plate + 2 in, at least 8 in).

## Tube piers

- **End bearing**: (P + dFac W) / A <= qa, A the circle of the form (straight pier) or the pad. A pier on a pad: the pad is designed by the pad solver with a round pedestal of the form diameter.
- **Uplift**: net up force <= dFac x pier weight (+ pad weight, soil wedge if enabled) + skin friction x pi D x (depth - frost depth) (skin friction off by default).
- **Lateral, free top** (IBC 2024 1807.3.2.1): A = 2.34 P / (S1 b), d = 0.5 A {1 + [1 + 4.36 h / A]^0.5}, P the lateral force, h the height of the force above grade, b the diameter, S1 the allowable lateral soil pressure at one-third of the embedment depth (lateral bearing x d / 3, Table 1806.2); solved for d.
- **Lateral, constrained at grade** (1807.3.2.2): d^2 = 4.25 P h / (S3 b), S3 the pressure at the depth d (lateral bearing x d), so d = (4.25 P h / (p b))^(1/3).
- **Moment in the pier**: P (h + 2 z0 / 3), z0 = sqrt(2 P / (p b)) the depth of zero shear; the pier is a column of diameter D with the post axial force and this moment (or the base moment).
- **Column**: a round tied column, strain compatibility with a rectangular stress block (beta1, 22.2.2.4.3), the bars evenly spaced on a circle, phi from the net tensile strain (21.2.2: 0.65 to 0.90), 60 neutral axis depths, phi Pn max = 0.80 x 0.65 P0. Uplift uses phi 0.90 fy As.
- **Plain pier**: phi Pn = 0.60 x 0.60 fc' Ag [1 - (lc / 32 h)^2], phi Mn = 0.60 x 5 lambda sqrt(fc') Sm, height at most 3 times the diameter.
- **Reinforcement**: at least 4 bars, As >= 0.005 Ag, clear spacing at least the larger of 1.5 in and 1.5 db (25.8.1), ties #3 to 20 in forms and #4 above (SDC D to F), spacing at most the smaller of 16 db, 48 db(tie) and the least dimension (25.7.2.1), SDC C: ties at most the smaller of 6 in and 8 db over the top region (IBC 1810.3.9.4.1); SDC D to F: closer ties over 3 times the least dimension at the top and below it at most the smaller of 12 db, d/2 and 12 in (1810.3.9.4.2). Cover 1.5 in in a form (20.5.1.3.1); 3 in applies only to concrete cast against soil.
- **Anchors**: the form diameter is at least twice the larger of the connector edge distance and (rod circle radius + ca,min), and at least the diagonal of the post base footprint.
- **Quantities**: concrete = pier + pad volume; tubes by diameter, length = the pier length (the height of the form above the footing), 12 ft (144 in) stock lengths: the count assumes offcuts are used; rebar = verticals + dowels + ties (cut length without laps).

## Concrete and bar quantities

Volumes are the slab plus the stem wall or pedestal (strips and beams: times the centre-line length; corners are not deducted). Cubic yards = in3 / 46,656. Bars are cut lengths without hooks; a bar over 20 ft is lapped at 1.3 ld (Class B, 25.5.2.1). Weights per foot: #3 0.376, #4 0.668, #5 1.043, #6 1.502, #7 2.044, #8 2.670 lb.

## Extensions the other features supply

- **Fixed bases.** `BaseReactionPoint` carries forces only. For an open steel portal that passes a moment, pass `options.moments[pointId] = { loads: { W: { mx, my } }, reversed: { ... } }` (in-lb, the moment the structure applies to the footing, per ASCE 7 load type; `mx` tilts the footing in y, `my` in x) to `designFoundation`.
- **Seismic category and SDS.** `options.sdc` (default B) and `options.SDS` (default 0).

## Verified in this revision

Checked against published reproductions during this revision (not the ICC site itself, which refused the automated request):

- IBC 2024 1906.1: a 6 in thick plain concrete footing for light-frame Group R-3 buildings or buildings of fewer than two stories, extending at most 4 in beyond the wall on each side (up.codes reproduction).
- IBC 2024 1905.6.2 items 2 and 3 for plain concrete footings in SDC C to F.
- IBC 2024 1807.3.2.1: A = 2.34 P / (S1 b) with S1 at one-third of the depth (reproduction).
- IRC R403.1.1: 12 in wide, 6 in thick minimum, projection at least 2 in and at most the thickness (state adoptions, a 2021 municipal checklist and a 2015-era ICC document agree; the official 2024 text was not retrieved).
- Sonoco publishes round forms (Sonotube) from 6 in up and Commercial forms from 6 to 60 in in 12 and 20 ft lengths; Builder's Tube in 6, 8, 10, 12 and 16 in and 4, 8 and 12 ft.

## Not verified against the published text

- The full expression d = 0.5 A {1 + [1 + 4.36 h / A]^0.5} of IBC 1807.3.2.1 and d^2 = 4.25 P h / (S3 b) of 1807.3.2.2 were written from memory; only the A equation was seen. Check them against the code.
- IRC 2024 R404.1 (6 in concrete foundation wall for one story light frame) and R403.1.3 (seismic footing reinforcement) were not retrieved from the 2024 text.
- IBC 2024 1810.3.9.2 (reinforcement of deep foundations), 1810.3.9.4.1 and 1810.3.9.4.2 (pier ties in SDC C and D to F, #3 and #4 ties, the 3 times least dimension zone), and ACI 318-19 10.7.3.1, 10.6.1.1, 10.3.1.2, 25.7.2.1, 25.8.1, 20.5.1.3.1 (the 1.5 in cover for a formed pier) are from memory and the secondary sources of the earlier revision.
- The hook development length uses the ACI 318-14 25.4.3.1 form; the ACI 318-19 expression with the 0.7 cover factor is shorter (the design is conservative).
- The 2 in thickness reduction of a plain footing cast against soil and the Chapter 14 section numbers are not confirmed (see below).
- The Bowles subgrade modulus (k = 40 x 3 x qa) is a rule of thumb; use a geotechnical value when you have one.
- Sonotube diameters 14, 18 and 20 in were not confirmed on the maker's pages; the 12 ft stock length is typical.

## Not verified (earlier revision)

These values come from memory, secondary reproductions or reproductions of an older edition, and were not confirmed against the standard itself. Check them before relying on the numbers.

- IBC 2024 Table 1806.2 was read from the 2025 California Building Code reproduction; 1806.3.2 (cohesion limited to one-half the dead load for clay) from the same source. The clay row has no friction coefficient (the 0.35 in the task description belongs to rock and gravel).
- IBC 2024 1905.6.2 (plain concrete in SDC C to F) and 1906.1 were read from a reproduction of the 2024 IBC chapter 19.
- IRC 2024 R403.1.4 (12 in minimum depth), R403.1.3 (seismic footing reinforcing) and R403.1.6 (anchor bolts, 7 in embedment) were read from the 2015 IRC (a Washington State reproduction and a city sheet); numbering and wording may differ in 2024. The 2024 Tables R403.1(1) to R403.1(3) (width and thickness by snow load, soil and foundation type) could not be obtained from the ICC site. Secondary reproductions agree on a 12 in by 6 in minimum for one story on 1,500 psf soil and give 12 in (slab on grade) to 16 in (crawl space) with 25 to 70 psf ground snow; the table is not used for sizing, only the 12 in by 6 in minimum.
- ACI 318-19: sections 7.6.1.1 and 24.4.3.2 (0.0018), 13.3.1.2 (effective depth 6 in), 20.5.1.3 (3 in cover) and 22.6.5.2 (punching) were confirmed in secondary sources. The plain concrete expressions (5 lambda sqrt(fc') Sm, (4/3) lambda sqrt(fc') b h, phi 0.60, 8 in minimum footing thickness) were read only from a draft or older (ACI 318-14 Chapter 22) text, and the Chapter 14 section numbers are not confirmed. The one-way shear expression of Table 22.5.5.1 with rho_w^(1/3) and the footing exemption from the size effect (13.2.6.2) come from slide decks, not the standard. Sections 9.6.1.2, 9.6.3.4, 9.7.6.2.2, 25.4.10.1, 25.5.2.1 and 18.13.3 (including the ln/20, 18 in and 12 in tie limits) are from memory.
- ASCE 7-22 2.4.5 seismic ASD factors (1 + 0.14 SDS, 1 + 0.10 SDS with 0.525E, 0.6 - 0.14 SDS) and 2.3.6 are from memory of the 7-16 and 7-22 combinations.
- Tie requirements between footings (ASCE 7-22 12.13): isolated pads and piers in SDC D to F get a warning; the continuous footing is treated as the tie, with the tie force check and without the ACI 18.13 grade beam detailing.

## Footing steel: what was verified and what was not (this revision)

Searched on the web; the standards themselves are not freely readable, so every point is from secondary text.

- IRC R403.1.3 (2021 and 2024 era, from a code change proposal reproduced by ICC and a code book summary): seismic footing reinforcement applies in SDC D0, D1 and D2. R403.1.3.1, stem walls with concrete footings: where a construction joint is created, one #4 vertical bar at not more than 4 ft on centre, to 3 in clear of the bottom of the footing, with a standard hook and 14 in into the stem; one #4 horizontal bar within 12 in of the top of the stem and one #4 3 to 4 in from the bottom of the footing. Turned-down slab footings cast monolithically: one #4 at the top and the bottom, or one #5 or two #4 in the middle third of the depth; a slab not cast with the footing has #3 dowels with hooks at 4 ft. The dowels are conditional on a construction joint: that is why the schedule has them only when the setting says the stem is poured on the footing. The exception for plain footings of light-frame stud wall dwellings (no longitudinal bars needed) exists; the schedule keeps the bars. The 2024 numbering was not seen.
- IBC 1809.13 (secondary summaries): in SDC D to F individual spread footings on Site Class E or F soil need ties for the lesser of SDS / 10 times the larger footing gravity load and 25 percent of the smaller; no tie is needed where reinforced beams in slabs on grade or slabs on grade give equivalent restraint. ACI 318-19 18.13.4 foundation seismic ties (18.13.4.1 pile caps, piers and caissons in SDC C to F, 18.13.4.2 spread footings on Site Class E or F, 18.13.4.3 strength 0.1 SDS times the larger factored D + L) is the ACI counterpart. The ASCE 7-22 paragraph number 12.13.9.2 was given in the task and was not confirmed. The ln/20, 18 in and 12 in tie detailing could not be found in the text retrieved; it is recalled for 18.13.3 grade beams "designed to act as horizontal ties between pile caps or footings", and is the basis of the judgment that a continuous footing is not that member.
- ACI 318-19 9.6.3.1 and Table 9.6.3.1: secondary sources (forum readings) agree that Av,min is required for beams where Vu > 0.5 phi Vc, with exceptions for shallow, slab-integral and joist beams; they disagree on whether footings are listed (one reading: footings are not exempt as wide beams are; another: footings are traditionally not detailed with stirrups, and slabs need Av,min only above phi Vc, 7.6.3.1). The request said that 9.6.3.1 exempts footings: that could not be confirmed. The design takes the footing rule that stirrups are needed only where Vu exceeds phi Vc (the same threshold as a slab), which is also what the strength check asks for. A reviewer who reads 9.6.3.1 as applying to the stem as a beam would add Av,min where Vu > 0.5 phi Vc; with these loads that threshold (about 2,000 lb for a 6 in stem) is not reached either.
- ACI 318-19 13.3.2.1 (one-way shallow foundations designed by the beam and one-way slab provisions) and 0.0018 Ag from 7.6.1.1 / 24.4.3.2 for the footing minimum: from memory and secondary text, the section numbers of Chapter 13 are not confirmed (the request cited 13.3.4).
- ACI 318-19 Chapter 14 pedestal limit (height at most 3 times the least dimension) and 10.7.3.1 (4 bars in a rectangular column): from memory.
