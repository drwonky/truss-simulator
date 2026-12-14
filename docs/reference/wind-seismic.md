# Wind and seismic loads (ASCE 7-22)

The equations and table values behind the **Wind (ASCE 7-22)** and **Seismic (ASCE 7-22)** sections of the Loads tab (`src/loads/wind.ts`, `seismic.ts`, `lateral.ts`, `lateralCases.ts`). Both loads are off by default.

::: warning Verification status
The standard itself was not available to the authors. Each value below is marked **checked** (reproduced from a secondary source named here), **cross-checked** (partly), or **UNVERIFIED** (from memory of ASCE 7-16 / 7-22 and not re-read in a source). Check every UNVERIFIED value, and the zone layouts, against ASCE 7-22 before relying on them. This is an educational tool, not a design.
:::

Sources used: S. K. Ghosh Associates, *Ever-changing structural provisions of our building codes: wind* (ICC Spring Interchange 2023); ICC *Demystifying Loads for Building Officials* 2024 slides; FEMA *Highlights of Significant Changes to the Wind Load Provisions of ASCE 7-22* (2022); the StructSuite worked example of the 7-22 Chapter 28 envelope procedure; the open-source calculator oasiseng/roof-wind-calculator (MIT), whose author states its GCp curves were checked against the printed 7-22 figures.

## Wind

### Velocity pressure (26.10, 26.6)

qh = 0.00256 Kh Kzt Ke V² (psf, V in mph), Eq. 26.10-1. In 7-22 the directionality factor **Kd = 0.85** (Table 26.6-1) is no longer in qh; it is in the pressure equations, p = qh Kd [(GCpf) − (GCpi)] (Eq. 28.3-1) and p = qh Kd [(GCp) − (GCpi)] (Eq. 30.3-1). *Checked* (Ghosh, ICC).

Kz (Table 26.10-1 as a formula, Table 26.11-1 constants), *checked*: Kz = 2.41 (z / zg)^(2/α) for 15 ft ≤ z ≤ zg, evaluated at z = 15 ft below 15 ft.

| Exposure | α | zg (ft) | Kz at 15 ft |
|---|---|---|---|
| B | 7.5 | 3280 | 0.57 |
| C | 9.8 | 2460 | 0.85 |
| D | 11.5 | 1935 | 1.04 |

(7-16 had 7.0 / 1200, 9.5 / 900, 11.5 / 700 and the factor 2.01.) The formula reproduces the published 7-22 Kz at 60 ft Exposure B (0.83) and 100 ft Exposure C (1.25). In the **envelope procedure** (Chapter 28 Part 1), Exposure B takes Kz = 0.70 instead of the smaller tabulated value (Table 26.10-1 footnote; *checked* in two secondary sources); components and cladding use the tabulated value. Ke = e^(−0.0000362 ze), ze in ft (Table 26.9-1, *checked*); 1 is always permitted. The mean roof height h is the eave height for roof angles of 10° or less, else the average of the eave and the ridge.

Internal pressure GCpi (Table 26.13-1, *checked*): enclosed ±0.18, partially enclosed ±0.55, open 0 (open uses the envelope coefficients with GCpi 0 here).

### MWFRS: the envelope procedure (Chapter 28 Part 1)

Edge strip **a** = the smaller of 10% of the least horizontal dimension and 0.4 h, not less than 4% of the least dimension or 3 ft; the end zones E are 2a wide at both ends.

GCpf of Figure 28.3-1. **Load Case A** (wind normal to the ridge, "transverse"): 1 windward wall, 2 windward roof, 3 leeward roof, 4 leeward wall.

| Roof angle | 1 | 2 | 3 | 4 | 1E | 2E | 3E | 4E |
|---|---|---|---|---|---|---|---|---|
| 0 to 5° | 0.40 | −0.69 | −0.37 | −0.29 | 0.61 | −1.07 | −0.53 | −0.43 |
| 20° | 0.53 | −0.69 | −0.48 | −0.43 | 0.80 | −1.07 | −0.69 | −0.64 |
| 30 to 45° (UNVERIFIED) | 0.56 | 0.21 | −0.43 | −0.37 | 0.69 | 0.27 | −0.53 | −0.48 |
| 90° (UNVERIFIED) | 0.56 | 0.56 | −0.37 | −0.37 | 0.69 | 0.69 | −0.48 | −0.48 |

The rows at 0 to 5° and 20° are *checked*. Between the rows the values are interpolated linearly (angle under 5° takes the first row; the 30 to 45° column is taken at 30°). **Load Case B** (wind parallel to the ridge, "longitudinal"), one row for every angle, *checked*: 1 −0.45, 2 −0.69, 3 −0.37, 4 −0.45, 5 +0.40, 6 −0.29, 1E −0.48, 2E −1.07, 3E −0.53, 4E −0.48, 5E +0.61, 6E −0.43 (1 and 4 are the side walls, 5 and 6 the end walls, 2 and 3 the roof).

**Horizontal force.** Per direction, the pressures p = qh Kd (GCpf) with the end strips averaged in (internal pressure cancels in the horizontal sum) act on the projected areas: transverse, the windward and leeward walls (length × eave height) and the roof slopes (length × rise); longitudinal, the end walls including the gable triangle. The **base shear** is the whole force; the **diaphragm force** is the part delivered to the roof: the upper half of the wall height plus the roof (the gable triangle for the end walls). The total horizontal load is not taken less than the load found by neglecting the roof surfaces, nor less than the **minimum design wind load**, 16 psf on the wall area and 8 psf on the roof area projected normal to the wind, a separate load case (*checked* in the worked example; the section number, 28.3.6 there, is not verified). Torsional cases (Figure 28.3-2) are not computed.

**Net roof uplift** (psf of plan area, positive up): qh Kd (|GCpf| + GCpi) for the most negative roof zone of either load case (2E, −1.07). The vertical force of a normal pressure p on a sloped roof is p times the plan area. The average over the plan is also reported. The depth h/2 of the Case B zone 2 used for that average is UNVERIFIED.

### Wind on one truss

The case W loads the top chord with the Load Case A roof pressures normal to the slope, p = qh Kd (GCpf − GCpi): windward zone 2, leeward zone 3 (2E and 3E for a truss within 2a of a gable end), per unit length along the slope = p × spacing. Cases: W (+GCpi: the largest uplift), W-R (from the right, only when the truss is not symmetric), W-dn and W-dnR (−GCpi, only when some roof pressure is then positive: partially enclosed buildings, roofs over about 25°). The horizontal wall pressures do not load the truss. Overhang pressures are not applied.

### Components and cladding (Chapter 30 Part 1, h ≤ 60 ft)

GCp curves are constant at the value v1 up to the area A1 (ft²), linear in log A to v2 at A2, constant beyond (negative values are suction). The effective wind area of a truss is **span × spacing** (the plan span: slightly conservative; the one-third-of-span minimum width of the definition is not applied). *Source: oasiseng/roof-wind-calculator, cross-checked only at the 7-22 zone 3 minimum-area values quoted by FEMA (−3.0 for 20 to 27°, −2.5 for 27 to 45°); all other curve values UNVERIFIED against the standard.*

| Figure | Roof slope | Zone 1 | Zone 2 | Zone 3 | Positive |
|---|---|---|---|---|---|
| 30.3-2A | ≤ 7° | −1.7 (10) to −1.0 (500) | −2.3 (10) to −1.4 (500) | −3.2 (10) to −1.4 (500) | +0.3 (10) to +0.2 (100) |
| 30.3-2B | 7 to 20° | −2.0 (10) to −0.5 (300) | −2.7 (10) to −1.0 (200) | −3.6 (10) to −1.8 (100) | +0.6 (10) to +0.3 (200) |
| 30.3-2C | 20 to 27° | −1.5 (10) to −0.8 (200) | −2.5 (10) to −1.2 (100) | −3.0 (10) to −1.4 (100) | +0.6 (10) to +0.3 (200) |
| 30.3-2D | 27 to 45° | −1.8 (10) to −0.8 (100) | −2.0 (10) to −1.0 (200) | −2.5 (10) to −1.0 (200) | +0.9 (10) to +0.5 (200) |

(The number in brackets is the area in ft².) 30.3-2A also has zone 1′ for the interior of the roof (−0.9 at 100 ft² to −0.4 at 1000 ft²), which does not reach a truss tie.

Zones that the **truss tie** sees (layouts as described by the same source, UNVERIFIED): ≤ 7°: eave edge zone 2 for interior trusses, corner zone 3 at the end trusses; 7 to 27°: zone 1 (field, eaves) and zone 2 (ridge and rakes) for interior trusses, zone 3 (ridge ends) for end trusses; over 27°: zone 1 (field, eaves, ridge) for interior trusses, zone 3 (corners) for end trusses. The **interior truss** uplift is the worst of its zones; `ccUpliftPsf` is the **end truss** value (the worst). Net uplift = max(16 psf, qh Kd (|GCp| + GCpi)); 16 psf is the Section 30.2.2 minimum.

**Walls**, Figure 30.3-1 (h ≤ 60 ft), valid 10 to 500 ft² (*source as above*): positive +1.0 (10) to +0.7 (500); zone 4 negative −1.1 (10) to −0.8 (500); zone 5 negative −1.4 (10) to −0.8 (500); values may be reduced 10% when the roof slope is 10° or less. The stud or post effective area is the wall height times its spacing. The wall pressure reported is the larger of the inward and outward zone 4 pressures, not less than 16 psf.

## Load combinations (2.4.1, allowable stress design)

D + 0.6W; D + 0.75L + 0.75(0.6W) + 0.75(Lr or S) (the W term is 0.45W); 0.6D + 0.6W; D + 0.7E; D + 0.75L + 0.75(0.7E) + 0.75S; 0.6D + 0.7E. The load duration factor CD is 1.6 for a combination with W or E (NDS Table 2.3.2). On the truss E is the vertical effect only (below), so the seismic combinations read D + 0.7E (that is (1 + 0.14 SDS) D), D + 0.75L + 0.525E + 0.75S ((1 + 0.105 SDS) D with the 0.75 combination; the standard rounds 0.105 to 0.10) and 0.6D − 0.7E ((0.6 − 0.14 SDS) D). Section numbers of the combinations (2.4.1, 2.4.5, 12.4.2.3) were not checked in the current text.

## Seismic

**Input.** ASCE 7-22 builds the spectrum from the multi-period hazard data of the [ASCE 7 Hazard Tool](https://asce7hazardtool.online/). The app asks for SDS and SD1 (and TL, and optionally S1) from the tool, and uses the two-period equivalent lateral force equations below. The 7-16 route SDS = ⅔ Fa Ss, SD1 = ⅔ Fv S1 (Tables 11.4-1 and 11.4-2) is **not implemented**: the 7-16 tables changed in Supplement 1 and could not be checked. That the two-period spectrum is still allowed in the 7-22 equivalent lateral force procedure was *checked* (ICC Building Safety Journal); the 7-22 equation numbers differ from the 7-16 numbers below, and the expressions are those of 7-16 (UNVERIFIED for 7-22).

All of the following is **UNVERIFIED** against a source:

| Item | Value |
|---|---|
| Importance factor Ie (Table 1.5-2) | I 1.0, II 1.0, III 1.25, IV 1.5 |
| SDC by SDS (Table 11.6-1), risk category I / II / III / IV | < 0.167: A A A A; 0.167 to < 0.33: B B B C; 0.33 to < 0.50: C C C D; ≥ 0.50: D D D D |
| SDC by SD1 (Table 11.6-2) | < 0.067: A; 0.067 to < 0.133: B B B C; 0.133 to < 0.20: C C C D; ≥ 0.20: D D D D |
| S1 ≥ 0.75 g | E for risk category I to III, F for IV |
| Table 12.8-2 Ct, x | wood and all other systems 0.02, 0.75; steel moment frames 0.028, 0.8; steel EBF and BRBF (used for "steel braced") 0.03, 0.75 |
| Typical R (Table 12.2-1, shown in the panel only) | wood structural panel shear walls 6.5, ordinary steel moment frames 3.5, ordinary steel concentrically braced frames 3.25 |

The SDC is the more severe of the two tables. **Seismic response coefficient** (12.8.1.1, 7-16 numbering), with R the response modification coefficient and T the period:

- Cs = SDS / (R / Ie) (12.8-2)
- Cs = SD1 / (T (R / Ie)) for T ≤ TL (12.8-3); Cs = SD1 TL / (T² (R / Ie)) for T > TL (12.8-4); the smaller of these and 12.8-2 governs
- Cs ≥ 0.044 SDS Ie and ≥ 0.01 (12.8-5)
- Cs ≥ 0.5 S1 / (R / Ie) where S1 ≥ 0.6 g (12.8-6), applied only when S1 is entered

**Approximate period** Ta = Ct hn^x (hn in ft). hn is the **average height of the roof**, the average of the eave and the ridge heights (Section 11.2: for sloped roofs the structural height is measured to the average roof height; UNVERIFIED).

**Seismic weight** W (12.7.2): roof dead load (TCDL + BCDL, psf) over the plan area including the overhangs; half the weight of the four walls (wall weight psf × the wall area to the eave × ½) plus the weight of the two gable triangles; 20% of the flat roof snow load over the plan where it exceeds 30 psf. Post and beam walls use the stud wall weight default (8 psf, illustrative).

**Vertical seismic effect** Ev = 0.2 SDS D (12.4.2.2), the E case on the truss: the dead load pattern scaled by 0.2 SDS. The redundancy factor ρ and the overstrength factor Ω0 belong to the lateral force-resisting system. The horizontal seismic force acts in the plane of the walls and diaphragm and is neglected in the plane of the truss.

## Building contract

`windDemand(geometry, input)` and `seismicDemand(geometry, input, weights)` return the `WindDemand` and `SeismicDemand` of `src/building/contract.ts` (with extra detail fields); `lateralDemand(geometry, lateralInput, weights)` returns both, null for a load that is off. All forces are the nominal W and E; the ASD combinations use 0.6W and 0.7E.
