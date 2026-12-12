# The design report (PDF and JSON)

Two buttons at the top of the **Results** tab, above the member table and its CSV download, download everything the app knows about the truss on screen:

- **Download report (PDF)**: a printable report with the drawings, dimensions, cut list, every calculation and every check.
- **Download data (JSON)**: the same design as data, for your own spreadsheets or scripts.

Both work on a phone or tablet as well as on a computer; the file goes to your browser's downloads. The PDF is made on your own device (nothing is sent anywhere), and it takes a second or two. The file name is `truss-report-<truss type>-<date>.pdf`, for example `truss-report-fink-2026-12-04.pdf`.

The report follows the tabs as they are right now: the template and its parameters, lumber, loads, joint type (plates or bolts), heel fixity, the deflection limits on the Checks tab (the bearing length is the template's Bearing (wall plate) width), and the wall you set up on the Walls & Beams tab.

## What is in the PDF

Letter size, landscape. Every page has a page number ("Page 3 of 22") and the footer says it is not a sealed engineering design.

| Section | What it holds |
| --- | --- |
| Summary (cover) | Title block (truss type, date, program version and build, result), the verdict of the checks, key numbers, a contents list with page numbers, and the disclaimer. |
| Design inputs | Every template parameter with its label and unit, the lumber of the top chord, bottom chord and webs (size, species and grade, reference design values Fb, Ft, Fv, Fc-perp, Fc, E, Emin, size factor CF and repetitive factor Cr), truss spacing, joints, heel fixity, supports, the loads as entered, the load cases with their totals, and the ASCE 7-22 load combinations with their load duration factors CD. |
| Drawings | A **dimensioned drawing**: every member outlined and named (C1-2, W3-9), the panel points numbered in circles, the bearings, the horizontal distances between panel points along the top and bottom chords, the overhangs, the span, the overall length, and the heel height, rise and overall height. Then a **sketch** in the program's own style with the force in every member, the loads and the reactions. Both are vector drawings: zoom in as far as you like. |
| Dimensions and cut list | Key dimensions and pitch, the coordinates of every panel point, a member list (centerline lengths, slope, the angle at each joint), the **cut list** with one row per board and the real end cuts, and the material take-off (stock boards for lumber; for steel tube a bar summary and a cutting plan). See below. |
| Analysis results | Support reactions (vertical and horizontal) for every combination, member forces (axial, shear, moment) for every combination and as an envelope, the largest deflection of each combination and the node displacements. |
| Design checks | Pass/fail summary; the governing check of every member; the factors used (CD, CM, Ct, CF, Cr, K, L', L'/d, CT, CP, Km); allowable and actual stresses (Fb*, fb, Ft', ft, Fc*, Fc', fc, FcE, Fv', fv) with the equation that governs and the combined stress index (CSI); the use of every member under every combination; the plate joints (plate size, tooth, steel tension and shear, piece by piece) or the bolted joints; bearing at the supports; and deflection against the limits. |
| Member calculations | One card per member: the adjusted design values with the numbers multiplied out, the buckling length and column stability, the forces at the governing station, and the interaction equations (TPI 1 E7.3-5/6/7, shear E7.3-8) with the numbers in them. |
| Walls & Beams | The same results as the tab: load on the wall, the stud wall checks or the beam and post sizing, the connection details, the alternatives, rafter thrust notes and the assumptions. |
| Progressive failure | The order in which things give way as the load grows to the full value, if anything does, and whether the truss stands or collapses. A truss that holds says so. |
| Method, limits and code references | NDS 2024, ANSI/TPI 1-2014, ASCE 7-22, ESR-1988 (MiTek MT20) and the IRC provisions the program uses, a short description of the method, and what is not modelled. |

Long tables continue on the next page and repeat their header row; rows that fail are shaded red.

The numbers are exactly the ones the tabs show: the report calls the same calculations and only formats the results. The per-member calculation cards are worked from the same functions as the Checks tab, so their CSI equals the CSI in the member table.

### Cut list: long point, short point and saw settings

The cut list is made for the saw, not the drawing board. Each lumber piece (a chord run that is one board, or one web) is the rectangle of the member's real depth (7 1/4 in for a 2x8) along its centerline, trimmed at each end by what it butts against:

- A member that runs on through a panel point (collinear chord, or a collinear stud) is not cut there; everything that meets it is cut along its near face.
- A web is cut along the near face of the chord (at a peak or a knee, along both chords' faces). Webs whose ends would overlap at one chord point are also mitered against each other on the bisector, a **double cut**; both angles are listed (face cut first, then the web-to-web miter).
- Two chords meeting at the peak are each cut plumb; at a pitch break or knee they are mitered on the bisector.
- Top chord ending on a bottom chord (a heel with no overhang): the top chord gets a seat cut along the top edge of the bottom chord; the bottom chord runs out to a plumb cut flush with the top chord's outer corner. Where the top chord runs through the heel to a tail, the bottom chord butts its lower face instead.
- Tail tips and the ends of a bottom chord: plumb cuts. A-frame collar tie: cut to the inner faces of the two rafters.

Columns: **Long point** is the length of board to cut from (longest point of one end to the longest point of the other, rounded up to the next 1/16 in); **Short point** is the distance between the two short points; **Centerline** is working point to working point, for reference. **Left end cut / Right end cut** are miter angles from square, as set on a miter saw (0 degrees is square, a plumb cut on a 12/12 rafter is 45 degrees), with the edge that holds the long point ("long: upper"). A 12/12 2x8 A-frame rafter, for example, is 169 23/32 in on the centerline but needs a 177 in board (14 ft 9 in), cut at 45 degrees at both ends, so it comes from a 16 ft stock board. Angles steeper than about 50 degrees are beyond most miter saws; lay them out with a square. The boards in the dimensioned drawing are these same trimmed outlines.

**Stock** is the smallest standard length (8, 10, 12, 14, 16, 18, 20 ft) that holds the long point; a piece over 20 ft is flagged "splice or special order" (no splice is added). The take-off counts stock boards per size, grade and stock length, with board feet from the stock length. Quantities are for one truss; multiply by the number of trusses in the building.

**Steel tube** is nested instead: the pieces of one tube size, wall and grade are packed into bars of the chosen stock length (20 ft by default, or 24 ft) first-fit decreasing on the long point, with the saw kerf (0.125 in by default) lost between cuts, so the short webs share bars. The Stock column then reads "Bar 3 (20 ft)". The take-off lists, per tube and grade, the bars to buy, the stock footage and weight, the weight of the cut pieces and the total drop; the cutting plan lists each bar with its pieces in cut order, the length used including kerf and the drop. A chord piece longer than the stock is spliced (two segments nested separately, joined by plates, see Steel) unless the setting is off; otherwise it gets its own bar, flagged "splice or special order". Drops are not reused.

## What is in the JSON

One file, `truss-simulator-design/1`:

- `input`: template id, parameters, loads, heel fixity, connection and bolt settings, Checks settings and Walls & Beams inputs, enough to rebuild the design;
- `model`: the truss (panel points with their numbers, members with sizes and grades, supports, joints, spacing);
- `cutList`: one entry per board with its members, depth, centerline, long point and short point (in), the miter angles and long edge at each end, the stock length (ft, null when over the stock length; for steel the bar of the cutting plan is in `steel.bar`) and the trimmed outline (model coordinates);
- `analysis`: member properties, the load cases, and for each combination the reactions, node displacements, member results and element end forces, plus the envelope;
- `checks`: the summary, the member checks (governing and per combination), plate or bolted joint checks, bearing and deflection;
- `walls`: the wall design; `progressive`: the failure analysis; `report`: the tables of the PDF as text.

Units are inches, pounds, pounds per square inch and radians (moments in inch-pounds). JSON has no infinity: a value that is infinite, such as the deflection ratio of a member that does not deflect, is `null`.

## What the report is not

It is an educational document. It is **not a sealed engineering design**, not a truss design drawing under ANSI/TPI 1, and it must not be used to build a truss, buy lumber or get a permit. See [Limitations](/guide/limitations) and the [engineering reference](/reference/element-model) for how the numbers are made. Wind and seismic loads are not modelled, so the report has no wind combinations and no uplift design.
