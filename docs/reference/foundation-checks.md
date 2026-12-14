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

Strength combinations (ASCE 7-22 2.3.1, 2.3.6) for the concrete: 1.4D; 1.2D + 1.6L + 0.5(Lr or S); 1.2D + 1.6(Lr or S) + L; 1.2D + W + L + 0.5(Lr or S); (1.2 + 0.2 SDS) D + E + L + 0.2S; 0.9D + W; (0.9 - 0.2 SDS) D + E. Concrete is designed for the net soil pressure of the factored structure loads (footing and soil weight neglected).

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

For a straight deformed bar in tension (ACI 318-19 25.4.2.3, not less than 12 in, 25.4.2.1) with Grade 60, uncoated, bottom bars (psi_t = psi_e = psi_g = 1.0): ld = fy / (25 lambda sqrt(fc')) db for #6 and smaller, fy / (20 lambda sqrt(fc')) db for #7 and larger, when the clear spacing is at least 2 db and the cover at least db; 3/50 and 3/40 of the same otherwise. A #4 needs 21.9 in at 3000 psi, 19.0 in at 4000 psi and 17.0 in at 5000 psi. The length is reduced by the ratio of the steel required for flexure to the steel provided where the minimum steel governs (25.4.10.1), but not below 12 in. It is measured from the pedestal or stem face to the bar end less 3 in cover. Hooks are not used, so a small pad is never smaller than the face plus 2 x (12 + 3) in.

## Grade beam

The beam bears on the soil, loaded upward by a uniform reaction (all post loads divided by the beam length, ends extending 12 in past the end posts), and supported by the posts. Moment Mu = wu ln^2 / 10 at the posts and between them (ACI 318-19 6.5.2, wu ln^2 / 8 for a single span), shear Vu = 1.15 wu ln / 2 less wu d at d from the post face. Minimum flexural steel is the larger of 3 sqrt(fc') bw d / fy and 200 bw d / fy (9.6.1.2), the same steel top and bottom. Stirrups are #3 closed: Vc = 2 lambda sqrt(fc') bw d (22.5.5.1), Vs = Av fyt d / s, Vs <= 8 sqrt(fc') bw d (22.5.1.2), Av/s >= the larger of 0.75 sqrt(fc') bw / fyt and 50 bw / fyt (9.6.3.4), s <= min(d/2, 24 in) or min(d/4, 12 in) when Vs > 4 sqrt(fc') bw d (9.7.6.2.2). In SDC D, E and F the grade beam tie provisions of 18.13.3 are applied: smallest dimension at least ln / 20 (at most 18 in) and closed ties at the smaller of half the smallest dimension and 12 in. The beam is the simpler model the task allowed: a beam on soil, not a beam spanning between piers, and base moments are not carried into it.

## Concrete and bar quantities

Volumes are the slab plus the stem wall or pedestal (strips and beams: times the centre-line length; corners are not deducted). Cubic yards = in3 / 46,656. Bars are cut lengths without hooks; a bar over 20 ft is lapped at 1.3 ld (Class B, 25.5.2.1). Weights per foot: #3 0.376, #4 0.668, #5 1.043, #6 1.502, #7 2.044, #8 2.670 lb.

## Extensions the other features supply

- **Fixed bases.** `BaseReactionPoint` carries forces only. For an open steel portal that passes a moment, pass `options.moments[pointId] = { loads: { W: { mx, my } }, reversed: { ... } }` (in-lb, the moment the structure applies to the footing, per ASCE 7 load type; `mx` tilts the footing in y, `my` in x) to `designFoundation`.
- **Seismic category and SDS.** `options.sdc` (default B) and `options.SDS` (default 0).

## Not verified against the published text

These values come from memory, secondary reproductions or reproductions of an older edition, and were not confirmed against the standard itself. Check them before relying on the numbers.

- IBC 2024 Table 1806.2 was read from the 2025 California Building Code reproduction; 1806.3.2 (cohesion limited to one-half the dead load for clay) from the same source. The clay row has no friction coefficient (the 0.35 in the task description belongs to rock and gravel).
- IBC 2024 1905.6.2 (plain concrete in SDC C to F) and 1906.1 were read from a reproduction of the 2024 IBC chapter 19.
- IRC 2024 R403.1.4 (12 in minimum depth), R403.1.3 (seismic footing reinforcing) and R403.1.6 (anchor bolts, 7 in embedment) were read from the 2015 IRC (a Washington State reproduction and a city sheet); numbering and wording may differ in 2024. The 2024 Tables R403.1(1) to R403.1(3) (width and thickness by snow load, soil and foundation type) could not be obtained from the ICC site. Secondary reproductions agree on a 12 in by 6 in minimum for one story on 1,500 psf soil and give 12 in (slab on grade) to 16 in (crawl space) with 25 to 70 psf ground snow; the table is not used for sizing, only the 12 in by 6 in minimum.
- ACI 318-19: sections 7.6.1.1 and 24.4.3.2 (0.0018), 13.3.1.2 (effective depth 6 in), 20.5.1.3 (3 in cover) and 22.6.5.2 (punching) were confirmed in secondary sources. The plain concrete expressions (5 lambda sqrt(fc') Sm, (4/3) lambda sqrt(fc') b h, phi 0.60, 8 in minimum footing thickness) were read only from a draft or older (ACI 318-14 Chapter 22) text, and the Chapter 14 section numbers are not confirmed. The one-way shear expression of Table 22.5.5.1 with rho_w^(1/3) and the footing exemption from the size effect (13.2.6.2) come from slide decks, not the standard. Sections 9.6.1.2, 9.6.3.4, 9.7.6.2.2, 25.4.10.1, 25.5.2.1 and 18.13.3 (including the ln/20, 18 in and 12 in tie limits) are from memory.
- ASCE 7-22 2.4.5 seismic ASD factors (1 + 0.14 SDS, 1 + 0.10 SDS with 0.525E, 0.6 - 0.14 SDS) and 2.3.6 are from memory of the 7-16 and 7-22 combinations.
- Tie requirements between footings (ASCE 7-22 12.13) are not implemented.
