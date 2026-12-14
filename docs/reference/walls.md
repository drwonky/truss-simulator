# Walls and beams

Formulas, factors and simplifications of the Walls & Beams tab (`src/design/walls/`). NDS 2024, ASD, dry service, normal temperature (CM = Ct = Ci = 1). Section numbers are NDS 2024 unless stated. Every check is made for each load combination with its own CD and the highest use is reported. CD does not apply to Fc,perp, E or Emin.

## Wall loads (`loads.ts`)

R = downward reaction of one truss at the support, per combination (ASCE 7 ASD set of the Loads tab). Line load w = R / (spacing/12) plf. Dead = combination D; snow = D + S minus D; roof live = D + Lr minus D. The governing combination maximizes R/CD. Totals over the wall length use the largest reaction. A support that only lifts has no wall load; uplift is reported here and designed with the connectors (truss ties, hold-downs and post bases: see the connectors reference).

## Stud wall (`studWall.ts`)

| Check | Formula | Reference |
|---|---|---|
| Stud load | P = max(w s_stud, R) + wall weight x height x s_stud | worst case: a truss over a stud |
| Stud column | fc = P/A <= Fc' = Fc CD CF CP; FcE = 0.822 Emin / (le/d)^2; c = 0.8; le = height - 3 x 1-1/2 in, d = wall depth; le/d <= 50 | 3.7.1 |
| Stud on bottom plate | P/(b d) <= Fc,perp Cb; Cb = (lb + 0.375)/lb, lb = 1-1/2 in | 3.10.4 |
| Truss on top plate | R/(chord thickness x wall depth) <= Fc,perp Cb | 3.10 |
| Top plate bending | two plates acting together, laid flat: S = b (2 x 1.5)^2/6, Fb' = Fb CD CF Cfu (Cfu 1.1 for 4 in, 1.15 for 6 in wide). Cfu applies to Fb only. No Cr: Cr (4.3.9) needs three or more members, and a double plate is two | 3.3, 4.3.7, 4.3.9 |
| Top plate shear | fv = 1.5 V/A <= Fv CD, A = b x 3 in (no Cfu); V is taken at d (the plate depth, 3 in) from the stud face: a truss bearing nearer than d goes straight into the stud and does not count (loads within d are ignored; a concentrated load within d would be multiplied by x/d, which gives the same worst case at x = d) | 3.4.3.1 |

The plate is a simple beam of clear span s_stud - 1-1/2 in. Each truss reaction is a uniform pressure over the width of its bottom chord (1-1/2 in, the standard way to treat a bearing) rather than a point load: the part of the patch nearer than d to the stud is dropped from the shear, which is why the worst shear is a patch that starts exactly d from the stud face (center 3.75 in out). Position of the trusses along the plate (`span.ts` `window`, `platePlacement`):

- studs 24 in o.c., trusses more than 16 in o.c., and the plates narrower than two 2x6: IRC R602.3.3, each truss bears within 5 in of a stud. The 5 in is taken from the stud face to the center of the truss bearing, the literal and less favorable reading (the wording does not say how it is measured). The worst position inside that range is used, which for shear is the patch starting at d.
- two 2x6 plates (the 2x6 wall): R602.3.3 Exception 1 applies, so no limit on position.
- anything else (studs at 12, 16 or 19.2 in, or trusses that cannot all be within 5 in of a stud): the load train is slid along the plate and the worst moment and shear are used.

Default 28 ft Fink, P = 1,560 lb (D + S, CD 1.15), 2x4 SPF No. 2 (Fb 875, CF 1.5, Fv 135): Fb' = 875 x 1.15 x 1.5 x 1.1 = 1,660 psi, Fv' = 135 x 1.15 = 155 psi, S = 5.25 in3, A = 10.5 in2.

| Spacing | Position | Bending | Shear |
|---|---|---|---|
| 16 in (clear 14.5 in) | anywhere: mid-bay M = P (L/4 - b/8) = 5,363 in-lb, fb = 1,021 psi | 62% | patch at d: V = P (L - 3.75)/L = 1,157 lb, fv = 165 psi: 106% |
| 24 in (clear 22.5 in) | within 5 in of a stud: M = 5,870 in-lb, fb = 1,118 psi | 67% | patch at d: V = 1,300 lb, fv = 186 psi: 120% |

So a double 2x4 plate fails in shear at 16, 19.2 and 24 in o.c. and passes at 12 in (92%), while IRC Table R602.3(5) allows 2x4 studs at 16 and 24 in. The calculation treats the plate as an isolated simple beam under the full heel reaction a few inches from a stud, with no help from the sheathing, the continuity of the plate over several studs or the stiffness of the wall below; the table rests on conventional practice rather than on this calculation. The result is kept as calculated. A 2x6 wall (two 2x6 plates) passes at every spacing (59% to 76%).

Simplifications: wind bending of the studs is checked only when wind is on (Loads tab; components and cladding pressure on the wall), no Stud-grade values (the lumber picker grade is used), the two plates are taken as acting together in bending (the bending stress would double without nail transfer; shear is the same either way), no continuity of the plate over studs, the stud load takes a whole truss reaction even when the truss bears 5 in from the stud. The IRC wording is that of the 2018 edition as reproduced in the 2018 Seattle Residential Code; check the edition your jurisdiction adopts.

## Beam (`postBeam.ts`, `beams.ts`, `span.ts`)

Simple span L = post spacing center to center (conservative: continuity would reduce moment and deflection). Loads: trusses as point loads R at the truss spacing, anywhere along the span (phase sweep), plus the beam weight (dimension lumber 35 pcf, LVL 42 pcf, glulam 36 pcf, illustrative). The post carries the shares of the loads of the two adjacent spans (lever arm) plus the beam weight.

| Check | Formula |
|---|---|
| Bending | fb = M/S <= Fb' = Fb CD x (CF or (12/d)^0.136 or CV); CL = 1 (trusses brace the top edge) |
| Shear | fv = 1.5 V/A <= Fv CD; V at d from the face of the post when the beam bears on its bottom edge (top, saddle; NDS 3.4.3.1), the full end reaction at the bolts for the sandwich |
| Deflection | live load alone <= L/240, total <= L/180 (adjustable); apparent E, no creep |
| Post column | NDS 3.7 with le = post height on both axes, d = smaller dimension |

Dimension lumber: CF from the lumber data (4A); Cr = 1 for built-up beams. LVL: Fb x (12/d)^0.136 (manufacturer; Cb = 1.0). Glulam: CV = (5.125/b)^x (12/d)^x (21/L)^x, x = 1/10, at most 1.0 (5.3.6).

## Connections (`connections.ts`, `design/bolted.ts`)

**Sandwich (no notch).** Bolts in double shear, NDS 12.3: Table 12.3.1A modes Im, Is, IIIs, IV (equations 12.3-7 to 12.3-10) with Rd of Table 12.3.1B and K-theta = 1 + 0.25 (theta/90), theta the larger angle of load to grain. Main member = post (load parallel to grain, Fem = 11,200 G), side members = beam plies (load perpendicular, Fes = 6,100 G^1.45/sqrt(D)); Fyb = 45,000 psi (A307). Z' = n Z CD Cg, Cg from 11.3.6 with wood side members (gamma = 180,000 D^1.5) for the bolts of one vertical column, the post as main member; the steel shear of the bolt (A307, 13.5 ksi on the gross area, two planes) caps each bolt. Spacing and distances (Tables 12.5.1A-D): 4D in a column, 3D to 5D between columns by l/D, 4D from the loaded top edge and the post end, 1.5D from the unloaded edge, 1.5D (or half the column spacing for l/D > 6) from the post side. The smallest number of bolts (columns x rows, up to 3 x 8) that carries every combination and fits is chosen. Assumptions: the plies extend beyond the post (end distance met), the post top is flush with the beam top, C-delta = 1.

**Saddle.** The plies bear on shoulders cut in both faces of the post (default 1-1/2 in deep each). Checks: ply Fc,perp x Cb on min(notch, ply thickness) x post width, post end grain Fc CD CF (no CP) on the same area, the net section (post thickness - 2 notches) as a short column of the notch height carrying the whole load (conservative: the load enters at the shoulders), and holding bolts (wood-wood double shear through the tongue) for a nominal lateral force along the beam, at least 2.

**Top with T-caps.** Beam Fc,perp x Cb (no Cb for LVL) over min(beam width, post thickness) x post width; post end grain in Fc; steel plates (1/4 in, A36, Fes 87,000 psi) on both faces, bolts through the beam (parallel to grain, group action for a row) and through the post (perpendicular), at least 2 each, for the nominal lateral force. The post needs 8D width (4D loaded edge distance each way). Uplift is not checked in this tab: the post base and truss ties are designed with the connectors.

The nominal lateral force is 5% of the post's gravity load (illustrative, editable in the form and in `wall-design.json`); it stands in for wind and sway.

## Data and sources

| File | Content | Source |
|---|---|---|
| `src/data/walls/engineered.json` | 2.0E LVL: E 2.0e6, Emin 1,016,535, Fb 2,600 (12 in), Ft 1,555, Fc,perp 750, Fc 2,510, Fv 285, G 0.50, depth factor 0.136 | Weyerhaeuser Trus Joist Specifier's Guide TJ-9000 (Microllam 2.0E table) and TB-552 (April 2026); equivalent to APA PRG 320 / ICC-ES values; other makers differ (e.g. LP 2900Fb) |
| | 24F-V4 DF glulam: Fbx+ 2,400, Fvx 265, Fc,perp 650, Ex(app) 1.8e6, Emin 0.95e6, Fc 1,650, CV | NDS Supplement Table 5A as tabulated in APA PR-L313 |
| `src/data/walls/posts.json` | Posts and Timbers (DF-L No. 2: Fb 750, Fv 170, Fc,perp 625, Fc 700, E 1.3e6, Emin 0.47e6); 4x4 and 4x6 from Table 4A | NDS Supplement Table 4D. These Table 4D numbers were transcribed and cross-checked against a third-party reproduction, not the supplement itself: verify before relying on 6x and larger posts |
| `src/data/walls/wall-design.json` | defaults, candidate lists, unit weights, Cfu | illustrative choices, marked in the file |
| `src/data/bolts.json` | wood group action gamma, spacing multipliers | NDS 11.3.6, Tables 12.5.1A-D |

Check against a published example: NDS 12.3 double shear (3/4 in bolt, DF-L 2x8 sides, 12 in pole main member at 53.13 degrees) from the Caltrans Falsework Manual Appendix D-11 gives Im 5,558, Is 2,745, IIIs 1,826, IV 2,394 lb; the unit tests reproduce these.

## Steel post and beam

The steel option (HSS and W-shape beams on square HSS posts, AISC 360-22 ASD, cap plate) is documented in [steel checks](/reference/steel-checks#steel-post-and-beam-walls-beams).

## Not done

The wind and seismic design of the walls as a lateral system (shear walls, knee braces: the Lateral tab), uplift and overturning (hold-downs: the connectors); continuous beams; creep; lateral-torsional stability beyond CL = 1; end splits and the NDS 3.4.4 shear check at connections; moisture and temperature factors; the beam splice; fasteners between plies.
