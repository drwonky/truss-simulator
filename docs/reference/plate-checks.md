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

## Not modelled

Hinge plates, field-applied plates, wet service, treated lumber, plate placement offsets, and the maximum-net-section tension values.
