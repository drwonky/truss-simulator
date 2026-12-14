# The design report (PDF and JSON)

Three buttons at the top of the **Results** tab, above the member table and its CSV download, download everything the app knows about the truss on screen:

- **Download report (PDF)**: a printable report with the drawings, dimensions, cut list, every calculation and every check, and the shop drawing at the end.
- **Shop drawing (PDF)**: only the [shop drawing](#shop-drawing): a dimensioned assembly elevation and a detail sheet for every piece, to build the truss from.
- **Download data (JSON)**: the same design as data, for your own spreadsheets or scripts.

Under the buttons, **Preview the shop drawing (assembly sheet)** opens the assembly sheet right in the page (made when you open it; **Refresh preview** draws it again after you change the design).

All of them work on a phone or tablet as well as on a computer; the file goes to your browser's downloads. The PDF is made on your own device (nothing is sent anywhere), and it takes a second or two. The file name is `truss-report-<truss type>-<date>.pdf`, for example `truss-report-fink-2026-12-04.pdf`; the shop drawing is `truss-shop-drawing-fink-2026-12-04.pdf`.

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
| Lateral system | Only when wind or seismic is on: the seismic system and factors, the forces per direction and wall line, the shear walls or knee-braced frames with every check, the hold-downs, the roof diaphragm, the drift and the assumptions. The same numbers as the Lateral tab. |
| Connectors to the foundation | The schedule of Simpson Strong-Tie hold-downs, post bases, sill anchors and truss ties (demand, allowable, ratio) or the steel base plate sheets, with the catalog disclaimer. |
| Foundation | The foundation inputs, the footing table, every footing check with its code section and governing combination, the quantities, a to-scale plan of the footings (vector drawing), and the assumptions. |
| Progressive failure | The order in which things give way as the load grows to the full value, if anything does, and whether the truss stands or collapses. A truss that holds says so. |
| Method, limits and code references | NDS 2024, ANSI/TPI 1-2014, ASCE 7-22, ESR-1988 (MiTek MT20) and the IRC provisions the program uses, a short description of the method, and what is not modelled. |
| Shop drawing | The sheets of the shop drawing (below), after the method and references, each on a page of its own with its own title block. |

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

**Stock** is the smallest standard length (8, 10, 12, 14, 16, 18, 20 ft) that holds the long point; a chord piece over the largest stock board (20 ft; set 16, 18 or 20 ft in the Template tab, "Wood cut list") is spliced, see below. A piece that cannot be spliced (a web, a piece over two boards long, the setting off) is flagged "splice or special order". The take-off counts stock boards per size, grade and stock length, with board feet from the stock length. Quantities are for one truss; multiply by the number of trusses in the building.

**Wood chord splices.** A wood chord piece longer than the largest stock board (a 28 ft Fink has a bottom chord of about 334 in) is cut in two at a square butt joint, P3a and P3b, and joined with a splice. The Template tab, group "Wood cut list", has "Splice chords longer than the stock" (on by default), "Max stock length" (16, 18 or 20 ft, 20 by default) and "Splice type": a **metal truss plate** on each face (MiTek MT20, the usual truss industry splice, the default) or a **scab splice**, a lumber scab of the chord's size and grade on each face, through-bolted with 1/2 in A307 bolts. A plywood or OSB gusset splice is not offered. The splice is placed clear of every panel point (half its length plus half a panel point plate), both segments no longer than the stock board, where the force and moment from the analysis are lowest, then with the longer first segment. It is checked for the axial force and moment at the splice under every load combination (see Plate checks, "Chord splices"). The cut list's Stock column reads "Spliced at 203 in from the left long point: P3a 203 in, 18 ft board + P3b 131.38 in, 12 ft board"; the take-off counts the boards of both segments, and for a scab splice the scabs (rows "P3s1", "P3s2" in the cut list, both from one 8 ft board when they fit). The **Splices** table gives the type, position, segments, size, governing combination, N and M, the ratio of every check, the capacities and the result; **Splice hardware** lists the plates, or the bolts, nuts and washers. Quantities are for one truss.

**Steel tube** is nested instead: the pieces of one tube size, wall and grade are packed into bars of the chosen stock length (20 ft by default, or 24 ft) first-fit decreasing on the long point, with the saw kerf (0.125 in by default) lost between cuts, so the short webs share bars. The Stock column then reads "Bar 3 (20 ft)". The take-off lists, per tube and grade, the bars to buy, the stock footage and weight, the weight of the cut pieces and the total drop; the cutting plan lists each bar with its pieces in cut order, the length used including kerf and the drop. A chord piece longer than the stock is spliced (two segments nested separately, joined by plates, see Steel) unless the setting is off; otherwise it gets its own bar, flagged "splice or special order". Drops are not reused.

## Shop drawing

The shop drawing is what a fabricator cuts and assembles from. Its sheets are Letter landscape, each with a frame and a title block (truss, material, sheet name, scale, date, "sheet 2 of 6"). Everything is a vector drawing, and every number comes from the cut list above: a length or angle on a sheet is the same value as in the cut list, never worked out a second time (cut face lengths and layout marks are measured on the same trimmed outlines). Lengths are in feet, inches and sixteenths (12'-6 1/2"); angles are to 0.1 degree. It works for wood trusses and for steel (HSS) trusses.

**Sheet 1, assembly elevation.** The whole truss to a standard scale (1:48, 1:60 and so on, printed at 100 percent), with the dimensions of the dimensioned drawing and:

- a callout for every piece, joined to the board by a leader line: the piece id (P1, P2 ...), its name, the **long point** length, and the saw angle from square at the left (L) and right (R) end (`sq` is a square cut, two angles joined by `+` are a double cut);
- the panel points in circles, the member names along the boards, the bearings;
- **pitch triangles** with the rise per 12 of run and the angle to horizontal, one for each different chord slope;
- the **included angle at the heel and at the peak**;
- the span out to out of the wall faces, the overhangs, the overall length, the **heel height at the outside face of the wall** (bottom of the bottom chord to top of the top chord, the usual truss industry heel height, as in the key dimensions) and the **overall height** (bearing level to the top of the boards at the peak). Dimensions between panel points run along the top and bottom chords.

The callouts are placed in free space, away from the boards and from each other; where there is no room a leader reaches to the piece. The tables on the next sheet are always complete.

**Sheet 2, dimensions and piece schedule** (more sheets if the tables are long):

- key dimensions (span, overall length, overhangs, heel height, rise, overall height, pitch);
- **panel points**: horizontal distance **from the outside face of the left wall** (X) and height **above the bearing level** (Y, the bottom of the bottom chord at the heel), measured to the working points where member centerlines meet. These are the numbers to mark out a layout table with;
- the **piece schedule**: every piece with its material, long point, short point, centerline, the cut at each end (angle, and the edge that holds the long point), angle to horizontal and stock length;
- the **angle of every member to horizontal** (degrees and rise per 12) and the **included angles at the joints** between neighbouring members (the angle outside the roof, and straight-through pairs, are left out).

**Sheets 3 onward, piece details.** One drawing for each *distinct* piece, laid flat and horizontal, several to a sheet, at a scale noted on each piece (1:20, 1:6 ...). Identical pieces are combined with a quantity, and **mirror images** are combined too: the left and right top chord of a Fink are one drawing, "quantity 2", with a note "P2 opposite hand, the mirror image". Each piece shows:

- the material (lumber size, species and grade with the actual dressed size, or HSS size, wall and ASTM grade, and the weight of a steel piece);
- the **long point**, **short point** and **centerline** length and the **depth**, as dimension lines under the board, and the angle of the board to horizontal;
- at each end, an **enlarged view of the cut** with the **saw angle from square** written at each cut face, a dashed line square to the board through the long point, the long point as a filled dot and the short point as an open dot, and in words: the saw angle, the **angle measured on the piece** (at the long point, and at the short point), the **length of the cut face** across the board, what it is cut against, and which edge of the board holds the long point. A **double cut** gives both angles, both face lengths and the angle of the point between the two cuts;
- for **chords**, the **layout marks**: the panel points along the piece, measured along the board from its **left long point** (a chain of dimensions above the board, and a table), with the web or other piece that lands there and where its cut face lands on the chord (from and to). For the opposite-hand piece of a mirrored pair, measure the layout marks from its right long point.

**Wood splices.** A spliced wood chord is marked on the assembly sheet the same way (red SPLICE mark and "spliced 16'-11 1/2" from L" in the callout). Its piece detail has the dimension from the left long point to the joint, the two segments (a and b) with their lengths and stock boards, and a splice detail: the plate size, or the scab with its bolt pattern (spacing in the row, spacing between rows, edge distance, end distance from the joint and from the end of the scab), a section, and the check ratio. The piece schedule lists the scabs. All of it is taken from the Splices table of the report.

**Steel splices and the cutting plan.** The shop drawing carries the steel nesting of the report. The Stock column of the piece schedule gives the bar each piece is cut from, as the cut list does ("Bar 3 (20 ft)"); a chord longer than the stock bar shows both segments and their bars. A spliced piece is marked on the assembly sheet (red SPLICE mark, and "spliced 17'-7" from L" in its callout). Its piece detail has a dimension from the left long point to the splice joint, the two cut segments (a and b) with their lengths and bars, and a small splice detail with the side plates, the edge bar (on the face away from the webs) and the fillet weld size and length, all taken from the splice table of the report. A mirrored pair of chords is drawn once only when the splices are at mirrored positions too; otherwise each piece has its own drawing. For steel there is also a **cutting plan sheet** after the tables: one row per bar with the tube, the pieces and segments in cut order with their lengths, the length used (kerf included) and the drop. Wood trusses have no cutting plan sheet.

**Reading the cut angles.** The saw angle is the miter angle on the saw: 0 is a square cut, and a plumb cut on a 12/12 rafter is 45. The angle measured on the piece is the angle you read with a bevel gauge between the cut edge and the long edge of the board: 90 less the saw angle at the long point (an acute angle), 90 plus the saw angle at the short point. Cuts steeper than about 50 degrees are beyond most miter saws.

The shop drawing is an educational output like the rest of the report. It is **not** a truss design drawing under ANSI/TPI 1 and does not show plates, plate locations, bracing, lifting points or tolerances.

## What is in the JSON

One file, `truss-simulator-design/1`:

- `input`: template id, parameters, loads, heel fixity, connection and bolt settings, Checks settings and Walls & Beams inputs, enough to rebuild the design;
- `model`: the truss (panel points with their numbers, members with sizes and grades, supports, joints, spacing);
- `cutList`: one entry per board with its members, depth, centerline, long point and short point (in), the miter angles and long edge at each end, the stock length (ft, null when over the stock length; for steel the bar of the cutting plan is in `steel.bar`) and the trimmed outline (model coordinates);
- `analysis`: member properties, the load cases, and for each combination the reactions, node displacements, member results and element end forces, plus the envelope;
- `checks`: the summary, the member checks (governing and per combination), plate or bolted joint checks, bearing and deflection;
- `walls`: the wall design; `building`: the lateral system, the connectors, the foundation and the truss bearing reactions they were designed for (`input.foundation` holds the Foundation tab inputs); `progressive`: the failure analysis; `report`: the tables of the PDF as text.

Units are inches, pounds, pounds per square inch and radians (moments in inch-pounds). JSON has no infinity: a value that is infinite, such as the deflection ratio of a member that does not deflect, is `null`.

## What the report is not

It is an educational document. It is **not a sealed engineering design**, not a truss design drawing under ANSI/TPI 1, and it must not be used to build a truss, buy lumber or get a permit. See [Limitations](/guide/limitations) and the [engineering reference](/reference/element-model) for how the numbers are made. Wind and seismic loads are off by default; when switched on in the Loads tab the report lists their inputs and demand, the combinations with W and E, the lateral system design, the hold-downs, connectors and footings.
