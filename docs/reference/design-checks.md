# Design checks

The member, bearing and deflection checks of the Checks tab (`src/design/member.ts`, `service.ts`, `checks.ts`). NDS 2024 ASD, simplified as PLAN.md 6.4 says. Dry service, normal temperature (CM = Ct = Ci = 1), no incising.

## Sources

- ANSI/TPI 1-2014, *National Design Standard for Metal Plate Connected Wood Truss Construction*, Chapter 6 (design values and adjustments) and Chapter 7 (member design). Read from the published PDF (plib.org). Section and equation numbers below are those of TPI 1.
- NDS 2024 (ANSI/AWC), ASD, for the reference design values, CD, CF, CT (4.4.2) and CP (3.7.1).

Dry service, normal temperature (CM = Ct = Ci = 1), no incising. The check is the same one the failure simulation uses (see the end).

## Adjusted design values

| Value | Formula | Reference |
|---|---|---|
| Bending | Fb* = Fb CD CF Cr Km | TPI 1 7.3.3; 6.4.2.1(a), 6.4.3 |
| Bending, allowable | Fb' = Fb* (CL = 1) | TPI 1 7.3.3.4 (sheathed top chord), 7.3.3.5 (ceilinged bottom chord, d1/d2 <= 5, spacing <= 24 in) |
| Tension | Ft' = Ft CD CF Cr | TPI 1 6.4; NDS 4.3.1 |
| Compression | Fc* = Fc CD CF Cr; Fc' = Fc* CP | TPI 1 7.3.2, E7.3-3 |
| Shear | Fv' = Fv CD | NDS 4.3.1 |
| Stiffness | E'min = Emin Cr CT | TPI 1 7.3.2, 6.4.2.1(a), 6.4.5 |
| Bearing | Fc,perp' = Fc,perp Cb (no CD) | NDS 3.10.4 |

- **CD** is the combination's load duration factor (shortest-duration load; TPI 1 Table 6.4-1, 6.4.1.4): dead 0.9, snow 1.15, roof live 1.25, occupancy live 1.0 (`src/loads/combos.ts`). Not applied to Fc,perp, E or Emin (TPI 1 6.4.1.2).
- **CF** is the size factor from the lumber data (NDS Supplement 4A); TPI 1 does not exclude it. Southern Pine values are size specific, so CF = 1.
- **Cr, repetitive member increase (TPI 1 6.4.2.1(a))**: chords of trusses spaced 24 in or less with sheathing or ceiling attached get +15% on Fb and +10% on Fc, Ft and Emin. **Webs get no Cr.** (`trussChord.repetitive` in `adjustments.json`.)
- **Km, bending capacity modification (TPI 1 6.4.3, Table 6.4-2)**, on compression chords only, never below 1 nor above 1.3. With Lp the panel length, d the depth, M1 the largest moment between the panel points and M2 the larger panel point moment, r = M1/M2 (signs kept):
  - chord continuous through a panel point and 1 <= r <= 3: Km = (1.31 + 0.12 r)(Lp/d)^(-1/6);
  - continuous and -1 <= r < 1: Km = (2.20 - 0.53 r - 0.64 r^2 + 0.41 r^3)(Lp/d)^(-1/6);
  - all other compression chords: Km = 1.67 (Lp/d)^(-1/6).
  A member counts as a compression chord when its mean axial force is compression.
- **CT, buckling stiffness factor (NDS 2024 4.4.2; TPI 1 6.4.5, E6.4-1)**: CT = 1 + 2300 L' / (k E) for a 2x4-or-smaller member in combined bending and compression with structural panel sheathing of at least 3/8 in nailed to its narrow face. L' is the effective length (at most 96 in), k = 0.59 for visually graded and 0.82 for machine stress rated lumber, E the member's modulus of elasticity. **Sheathing is assumed on every top chord**, so CT applies to 2x4 top chords that are compressed and bent; bottom chords (ceiling board, not wood structural panel) and webs get CT = 1, as do 2x6 and larger chords. Raises E'min and so the critical buckling stress.

## Effective buckling length (TPI 1 7.2)

- **Chords, in plane**: L' = K L, with K from the stiffness of the adjacent chords on both sides (E7.2-1): K = [ (pi^2 + 2Na)(pi^2 + 2Nb) / ((pi^2 + 4Na)(pi^2 + 4Nb)) ]^0.5, Na = (4 Ea Ia / La) / (Et It / Lt), Nb likewise, Nb = 0 with no neighbour on that side. K is not below 0.65, or 0.55 for an interior panel of a chord of five or more panels (7.2.1.1). Overhang panels that sway get K >= 2.1 (7.2.1.2; used for every free tail panel). Equal 2x4 panels on both sides give K = 0.691.
- **Chords, out of plane**: braced by the sheathing (top) and the ceiling (bottom); only the in-plane slenderness is checked (7.3.5.2, Figure 7.2-1).
- **Webs**: L' = 0.8 x web length, in plane and out of plane (7.2.2); the larger of L'/d and L'/b governs.
- L'/d <= 50 for compression members (7.3.6). Tension members are exempt.

## Column stability (TPI 1 7.3.2)

```
FcE = 0.822 E'min / (L'/d)^2
CP  = (1 + a)/(2c) - sqrt( ((1 + a)/(2c))^2 - a/c ),   a = FcE / Fc*,  c = 0.8   (E7.3-3)
```

## Combined stress (TPI 1 7.3.4, 7.3.5)

At every station along each member (about a dozen per chord element) fa = N/A and fb = |M|/S (strong axis):

- Tension plus bending: `ft/Ft' + fb/Fb* <= 1` (E7.3-5) and `fb - ft <= Fb'` (E7.3-6).
- Compression: `fc <= Fc'` (E7.3-2), and `(fc/Fc')^2 + fb / (Fb' (1 - fc/FcE)) <= 1` (E7.3-7, in plane). FcE is the in-plane value. If fc reaches FcE the index is infinite.
- **At a panel point** (a member end) Fc' = Fc* and the amplification factor [1 - fc/FcE] is replaced by 1, as TPI 1 7.3.2 and 7.3.5.1 allow; mid-panel stations use the full expressions.
- Not applied: the +30% heel panel point bending increase (7.3.3.6), out-of-plane bending, tapered heel shear.

The **CSI** is the largest of these along the member; its position is recorded. The member's overall use is the largest of CSI, the shear ratio and, for compression members, the slenderness check. It passes at 1.00 or less.

## Default Fink (28 ft, 6/12, 2x4 SPF No. 2, 24 in o.c., 30 psf snow), hand check of C3-4 under D + S

K = 0.6908 (E7.2-1, Na = Nb = 4), L = 93.91 in, L' = 64.87 in, L'/d = 18.53. CT = 1 + 2300 (64.87) / (0.59 x 1.4e6) = 1.181. E'min = 510,000 x 1.10 x 1.181 = 662,500 psi, FcE = 0.822 x 662,500 / 18.53^2 = 1,585 psi. Fc* = 1150 x 1.15 x 1.15 x 1.10 = 1,673 psi, CP = 0.672, Fc' = 1,124 psi. Km = 1.30 (row 2, capped), Fb* = 875 x 1.5 x 1.15 x 1.15 x 1.30 = 2,257 psi. The governing station is 2.3 in inside the panel (the first station away from the panel point, where the end moment of 4,186 in-lb has only fallen to 3,596): fc = 2,191 / 5.25 = 417 psi, fb = 3,596 / 3.0625 = 1,174 psi, CSI = (417/1124)^2 + 1174 / (2257 (1 - 417/1585)) = 0.138 + 0.706 = 0.84. At the panel point itself (fb = 1,367 psi, Fc' = Fc*, no amplification) the check is (417/1673)^2 + 1367/2257 = 0.67.

## Shear

fv = 1.5 V / A against Fv' (NDS 3.4.2), largest |V| along the member.

## Governing combination

Every solved combination is checked; each member shows the combination with the highest use (the envelope). CD differs by combination, so a lighter load with a larger CD can govern.

## Bearing (NDS 3.10, AISC 360-22 J10)

What is checked depends on the material of the truss and on what it rests on (`BearingSupport`, chosen by the Walls & Beams tab; an assumed SPF No. 2 wall plate when no wall is given). **Wood truss:** the bottom chord, as below, whatever the support. **Steel truss:** the HSS side walls under the reaction (AISC 360-22 J10.2, J10.3, J10.5) and, on a stud wall or a wood beam, the wood under the tube (Fc,perp of the plate's lumber or the beam, Cb for the tube width); on a steel beam only the tube walls (steel on steel does not crush). See [Steel checks](steel-checks.md#bearing-of-the-tube-on-its-support). Supports that fail in the same way (the two ends of a symmetric truss) are one problem in the headline. The rest of this section is the wood bottom chord.

fc,perp = R / (b lb) with R the largest downward reaction of any combination, b the bottom chord thickness (1.5 in) and lb the bearing length, which is the template's Bearing (wall plate) width (default 3.5 in; `supports[].bearingWidth`, with an optional override in the checks options). Cb = (lb + 0.375)/lb for lb < 6 in applies only where the bottom chord runs on through the support (bearing at least 3 in from a member end, NDS 3.10.4). At a heel the board ends within the wall plate, so Cb = 1: the heel stub (heel joint to bearing node) is part of the end of the board and does not count as the chord running on.

The support is at the bearing centre, bearing width / 2 inside the outside face of the wall; the heel working point (where the chord centre lines meet) is usually outside it. The bottom chord piece between them, the heel stub (`TrussMember.heelStub`), is analysed but is not a member of the member check table nor a candidate for the progressive failure analysis: it belongs to the heel joint, whose plate or bolts are checked for the forces that meet there. A negative reaction is reported as uplift (it needs a hold-down).

## Deflection

Vertical deflection measured from the straight line between the supports' displaced positions, over all nodes of the span (chord subdivision nodes included).

- **Live**: snow, roof live and any other live load case acting alone, against L/n (default 240).
- **Total**: every load combination, against L/n (default 180).
- L is the span between supports. For an **overhang**, deflection is measured from the support's level and L is twice the tail length.

## Failure simulation

The failure sequence in Material & Connections (`src/design/progressive.ts`) uses this same member check, not a simpler one: at each step the members are re-checked per station with their K, CT and Km as built, and a member fails at the load factor where its use (CSI or shear) reaches 1, found by bisection because the amplification makes the use nonlinear. Checks and the failure sequence therefore agree: a truss that passes Checks has no member failure up to the full load, and one that fails Checks has a member failure below it. The failure text reads "bending: CSI 31.8" with the use at full load ("CSI 100+" when the member has passed its buckling load).
