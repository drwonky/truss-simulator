# Steel trusses

Any template can be built from steel instead of wood. Open the **Template** tab and set **Material** to *Steel (HSS tube, welded)*. The lumber fields give way to a tube size, a wall thickness and a steel grade for each of the top chord, the bottom chord and the webs.

::: warning
This is an educational tool. A steel truss design needs a licensed engineer and a fabricator's welding procedure; nothing here is a sealed design. See [steel checks](/reference/steel-checks) for every formula, assumption and the values that could not be verified.
:::

## Choosing the tube

- **Size** (outside dimensions, inches): 1x1, 1x2, 1-1/2x1-1/2, 2x2, 2x3, 2x4, 2x6, 3x3, 3x4, 3x5, 4x4, 4x6, 4x8, 6x6, 6x8.
- **Wall thickness**: 16 ga (0.065), 14 ga (0.083), 13 ga (0.095), 12 ga (0.105), 11 ga (0.120), 1/8, 3/16, 1/4, 5/16, 3/8 and 1/2 in. The list shows only thicknesses that exist for the size you picked (not foil on a 6x6, not a solid bar on a 1x1); if you change the size and the wall is no longer offered, the nearest one is used.
- **Turn the tube flat**: by default the long side of a rectangular tube is in the plane of the truss (the stiff way). Tick it to turn the long side across the truss.
- **Steel grade**: A500 Gr. C (Fy 50 ksi, Fu 62 ksi, the default), A500 Gr. B (46/58), A36 (36/58), A1085 (50/65) or A513 mechanical tubing. A513 has no specified minimum strength: the Fy 32 ksi and Fu 45 ksi shown are typical supplier values, check the mill certificate. Local steel yards typically sell A36, and unmarked stock has to be assumed to be A36: pick A36 for it (the lower Fy of 36 ksi gives higher ratios than A500).
- **Steel stock length** (20 ft by default, the length local yards usually sell, or 24 ft) and **Saw kerf** (0.125 in by default, 0 to 0.25 in): used only to nest the cut pieces into bars for the cut list and take-off. They do not change the geometry or the analysis.
- **Out-of-plane bracing**: the spacing of the purlins or sheathing that brace the top chord and of the ceiling or bracing of the bottom chord. The default is 24 in on top and 120 in on the bottom.

The default steel Fink uses HSS 2x3x11ga chords and HSS 1x2x14ga webs (A500 Gr. C). The members are labelled like "HSS 2x3x11ga A500C" in every table.

Members are welded: the truss is analysed with pinned webs and continuous chords (the same model as wood), and the **weight of the steel is added to the dead load automatically** (wood truss weight is already inside the top chord dead load you enter; steel is heavier, so reduce that input if you want to).

## What is checked

The **Checks** tab works as for wood but with AISC 360-22 (ASD): tension, compression (including slender walls), bending, shear and the combined axial and bending interaction, for every combination, with no load duration factor. The governing check of each member is named with its AISC section ("combined axial and flexure (H1-1b)", "compression (flexural buckling) (E3)"). Slenderness limits (KL/r 200 for compression, L/r 300 for tension) are advisories shown above the tables, not failures.

The **joint table** (Checks tab, and Material & Connections) shows each welded joint:

- **K gap, T/Y**: checked to AISC 360-22 Chapter K, Table K3.2A: chord wall plastification, punching shear, local yielding of the webs, chord shear in the gap.
- **outside the limits of applicability**: the joint does not meet the table's limits (overlapping webs, too small a gap, thin or wide chord). It gets *no number* and is listed as not verified.
- **n/a**: heels, peaks and chord splices are mitred chord welds, not Chapter K connections; the member strengths govern and the weld is assumed to develop the members.

The weld the webs need (throat and fillet leg) is reported; the welds themselves are assumed to be made all round.

## Reinforcing plate (doubler)

On the **Material & Connections** tab (steel truss): *Reinforcing plate (doubler) on the chord face* adds a flat plate under the web welds.

- **None** (default), **on every joint with webs**, or **automatic** (only where the bare chord face fails or is outside the gap limit and a plate would cure it).
- **Thickness**: 1/8, 3/16, 1/4, 5/16, 3/8 or 1/2 in. **Grade**: A36 (Fy 36 ksi) or A572 Gr. 50.
- The plate is as wide as the chord; its length follows CIDECT Design Guide 3: 1.5 x (web footprints plus the gap) for a K joint, at least twice the chord width for a single web. It is welded all round with a throat at least the web wall.
- The chord wall plastification, punching shear and web yielding checks are made with the plate; the plate alone is credited, and never less than the bare chord. The side wall and the shear in the gap keep the chord wall. The plate to chord weld is checked too.
- The plate appears in the joint table, in the cut list and take-off (weight), and drawn on the canvas on the chord face under the web welds.

## On the canvas, in the report and in saved designs

Steel members are drawn as grey tubes (tinted by the force as for wood) with the inside of the wall shown; weld beads sit at the web edges and doublers are drawn as plates. In a collapse, members yield or buckle and welded joints let go at the load their Chapter K check allows.

The **report** lists lengths and miter angles, the tube sizes and properties, the weight of each piece and the total steel, a **cutting plan** and a take-off of the bars to buy, and the doubler plates. The cut pieces are nested into stock bars of one tube size, wall and grade (first-fit decreasing on the long point, with the saw kerf lost between cuts), so the short webs share a bar instead of each buying a full length. The cutting plan has one row per bar (the pieces to cut from it, in cut order, the length used including kerf and the drop) and the cut list's Stock column names the bar of each piece, for example "Bar 3 (20 ft)". A piece longer than the stock length gets a bar of its own, flagged as needing a splice or special order (with 20 ft stock the report suggests 24 ft stock when the piece fits it). Drops are not reused for another tube. The **JSON** has the section properties, the weights and the weld checks. Saved designs keep the material, sizes, walls, grades, bracing, stock length, kerf and doubler settings (designs saved without the last two get 20 ft and 0.125 in); designs saved before steel existed open as wood.

## Steel in the Walls & Beams tab

See [Walls & Beams](/guide/walls): *Post and beam construction = Steel* sizes an HSS or light W-shape beam on square HSS posts.
