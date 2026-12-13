# Plate checks

Truss connector plate checks (`src/design/plates.ts`): MiTek MT20 (ESR-1988 Tables 1, 2, 4) with ANSI/TPI 1 adjustments, as in PLAN.md 4.5. Values are in `src/data/plates/`.

## Pieces and plates

At each plated joint the members are grouped into pieces: a member ending at the joint, or two collinear chord segments (a chord running through the joint). A pair of identical plates, one on each face, joins them. A piece transfers the vector sum of its end forces. Joints with one piece only (overhang tail tips) have no plate.

## Plate sizing

If a joint has no given plate size the smallest standard size (by area) that passes is chosen, trying the plate axis along each member and across it. The sizes are illustrative stock sizes (widths 1.5 to 8 in, lengths 3 to 16 in, `standardSizes` in the data) and may differ from a fabricator's. If the largest size still fails the joint says so.

## Lateral resistance (tooth holding), TPI 1 8.3

```
VLR' = 2 VLR CD CM Cq HR           psi per pair   (VLR from ESR-1988 Table 1, per plate)
Ap   = P / VLR'                     required contact area per member, one face
use  = Ap / contact area
```

- VLR by species and by angle: AA, EA, AE, EE values. The angle of the force to the plate axis and to the grain use a **Hankinson-type curve** between the table values: first between AA and EA (and AE and EE) by the plate angle, then between the two by the grain angle. TPI 1 equations E8.3-4/E8.3-5 are not in the data; the Hankinson curve lies below a straight-line interpolation, so it is on the conservative side. MSR lumber uses the values of its species group (Douglas Fir-Larch, Southern Pine, SPF).
- CD: the combination's load duration factor. CM = 1 (dry). **Cq = 0.80** (TPI 1 Table 6.4-6, editable in the data).
- **HR** (TPI 1 8.3.2.2, E8.3-1): `0.85 - 0.05 (12 tan(theta) - 2)`, limited to 0.65-0.85, for heel joints; 1.0 for other joints, for slopes of 12/12 or steeper and for raised (energy) heels.
- **Contact area**: the plate rectangle over each member's footprint (a strip of the member's depth from the joint centre line), minus overlaps, which go to the bottom chord first, then top chords, then webs. The net-area method distances (TPI 1 8.3.2.1, Figure 8.3-1) are not in the source text; **1/2 in at member ends and 1/4 in at edges are assumed**, not applied at heels.

## Steel

- **Tension**: for a member end in tension, `N / (T(angle) x width)` with T from ESR-1988 Table 2 (minimum net section, 873 lb/in at 0 degrees, 860 at 90, interpolated linearly) and width the part of the member's depth the plate spans.
- **Shear** along the line where a member meets the others (a web on its chord, the bottom chord on the heel, the two top chords at the peak): `V / (S(angle) x line length)`, S from Table 2 (637, 888, 941, 534, 509, 596 lb/in at 0 to 150 degrees, linear between, 180 = 0).
- **Combined shear + tension** on that line: `T/T' + V/S' <= 1` (linear, conservative).
- CD is not applied to the steel values.

## Joint utilization

The worst of the checks above over all pieces and all load combinations. The plate fails above 100%.

## Chord splices (wood chords longer than the stock board)

Source: `src/design/woodSplice.ts` (checks), `src/report/splice.ts` (location). A chord piece longer than the largest stock board (16, 18 or 20 ft) is cut in two at a square butt joint and joined by one of two splices. The checks use the axial force N and the moment M at the splice under every load combination (interpolated along the chord elements of the analysis) with that combination's CD; the worst combination governs. Bearing of the butted ends is not relied on. CM = Ct = 1 (dry, normal temperature). Ratios are demand / capacity.

**Metal truss plate** (the default; ANSI/TPI 1-2014 Chapter 8, ESR-1988): an MT20 plate on each face, centred on the joint, plate axis along the chord, the widest standard width that fits the chord (3 in on a 2x4, 5 in on a 2x6), the shortest standard length that passes (4 to 16 in). Each segment sees half the plate. Tooth holding: VLR' = 2 VLR CD Cq (VLR for the species at 0 degrees to the plate axis and to the grain, Cq 0.80, HR = 1 away from a heel) on the contact area (width - 2 x 1/4 in) x (length / 2 - 1/2 in); the teeth stress is N / A + M / S with S = length_net x width_net^2 / 6. Plate steel: (N / width + 6 M / width^2) over the ESR-1988 Table 2 allowance at 0 degrees (873 lb/in per pair); no compression value is tabulated, so the tension allowance is used in compression too.

**Scab splice** (NDS 2024): a scab of the chord's size and grade on each face, through-bolted with 1/2 in A307 bolts in rows across the chord (edge distance at least 1.5 D, rows 3 D apart, up to four rows) and columns along it, grown by whole columns until it passes.

| Check | Rule |
| --- | --- |
| Bolt lateral design value | NDS 12.3, double shear with wood side members, Z from Im, Is, IIIs and IV (Table 12.3.1A, Rd from Table 12.3.1B), Fem = Fes = 11200 G at 0 degrees, Hankinson at an angle to grain; Z' = Z CD Cg with Cg from NDS 11.3.6 (wood side members, gamma = 180000 D^1.5), CM = Ct = C-delta = 1 |
| Bolt group | The bolts of one side of the joint carry N equally; the moment is a couple on the group (polar moment, force M r / sum r^2), checked on the extreme bolts at the resultant's angle to the grain |
| Scab tension | N / 2 on the net section (one row of holes of bolt + 1/16 in) over Ft' (CD, CF, Cr), plus bending fb / Fb' on the net section modulus of the two scabs (NDS 3.8, 3.9.1) |
| Scab compression | (fc / Fc')^2 + fb / Fb', Fc' = Fc* CP between the end bolts, buckling about the thickness (NDS 3.6, 3.9.2) |
| Spacing | NDS Table 12.5.1 (load parallel to grain): 4 D in a row, 1.5 D between rows, edge 1.5 D, end distance 7 D in tension and 4 D in compression (7 D is used at the joint and at the end of the scab) |

The scab is as long as the bolt pattern needs: 2 x (end distance + (columns - 1) x spacing + end distance). The bolt pattern is on the shop drawing.

**Location**: clear of every panel point by half the splice plus 8 in (half of the longest standard plate at a joint), each segment at least half a splice long and no longer than the stock board; among those, the lowest splice ratio in steps of 0.05, then the longer first segment. Both segments are one board each.

Hand calculation (tests/report/woodSplice.test.ts): SPF No. 2, 1/2 in bolt, 1.5 in members, G = 0.42: Fem = 11200 x 0.42 = 4704 psi, Im = 0.5 x 1.5 x 4704 / 4 = 882 lb, Is = 1764, IIIs = 1084, IV = 1313, so Z = 882 lb (mode Im); times CD 0.9 and Cg gives Z'.

Not offered: a plywood or OSB gusset splice, nailed (it needs NDS 12 nail values and a gusset layout; the plate and scab splices cover the usual cases), a splice of a web, and a chord longer than two boards.

## Not modelled

Hinge plates, field-applied plates, wet service, treated lumber, plate placement offsets, and the maximum-net-section tension values.
