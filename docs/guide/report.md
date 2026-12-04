# The design report (PDF and JSON)

Two buttons below the tabs, in the bar above the "Educational tool only" line, download everything the app knows about the truss on screen:

- **Download report (PDF)**: a printable report with the drawings, dimensions, cut list, every calculation and every check.
- **Download data (JSON)**: the same design as data, for your own spreadsheets or scripts.

Both work on a phone or tablet as well as on a computer; the file goes to your browser's downloads. The PDF is made on your own device (nothing is sent anywhere), and it takes a second or two. The file name is `truss-report-<truss type>-<date>.pdf`, for example `truss-report-fink-2026-12-04.pdf`.

The report follows the tabs as they are right now: the template and its parameters, lumber, loads, joint type (plates or bolts), heel fixity, the deflection limits and bearing length on the Checks tab, and the wall you set up on the Walls & Beams tab.

## What is in the PDF

Letter size, landscape. Every page has a page number ("Page 3 of 22") and the footer says it is not a sealed engineering design.

| Section | What it holds |
| --- | --- |
| Summary (cover) | Title block (truss type, date, program version and build, result), the verdict of the checks, key numbers, a contents list with page numbers, and the disclaimer. |
| Design inputs | Every template parameter with its label and unit, the lumber of the top chord, bottom chord and webs (size, species and grade, reference design values Fb, Ft, Fv, Fc-perp, Fc, E, Emin, size factor CF and repetitive factor Cr), truss spacing, joints, heel fixity, supports, the loads as entered, the load cases with their totals, and the ASCE 7-22 load combinations with their load duration factors CD. |
| Drawings | A **dimensioned drawing**: every member outlined and named (C1-2, W3-9), the panel points numbered in circles, the bearings, the horizontal distances between panel points along the top and bottom chords, the overhangs, the span, the overall length, and the heel height, rise and overall height. Then a **sketch** in the program's own style with the force in every member, the loads and the reactions. Both are vector drawings: zoom in as far as you like. |
| Dimensions and cut list | Key dimensions and pitch, the coordinates of every panel point (feet-inches to 1/16 in and decimal inches), a member list with the size, grade, length (ft-in to 1/16), slope and the cut at each end, the lumber pieces (chord segments that run on end to end are one board) and the material take-off with board feet. |
| Analysis results | Support reactions (vertical and horizontal) for every combination, member forces (axial, shear, moment) for every combination and as an envelope, the largest deflection of each combination and the node displacements. |
| Design checks | Pass/fail summary; the governing check of every member; the factors used (CD, CM, Ct, CF, Cr, K, L', L'/d, CT, CP, Km); allowable and actual stresses (Fb*, fb, Ft', ft, Fc*, Fc', fc, FcE, Fv', fv) with the equation that governs and the combined stress index (CSI); the use of every member under every combination; the plate joints (plate size, tooth, steel tension and shear, piece by piece) or the bolted joints; bearing at the supports; and deflection against the limits. |
| Member calculations | One card per member: the adjusted design values with the numbers multiplied out, the buckling length and column stability, the forces at the governing station, and the interaction equations (TPI 1 E7.3-5/6/7, shear E7.3-8) with the numbers in them. |
| Walls & Beams | The same results as the tab: load on the wall, the stud wall checks or the beam and post sizing, the connection details, the alternatives, rafter thrust notes and the assumptions. |
| Progressive failure | The order in which things give way as the load grows to the full value, if anything does, and whether the truss stands or collapses. A truss that holds says so. |
| Method, limits and code references | NDS 2024, ANSI/TPI 1-2014, ASCE 7-22, ESR-1988 (MiTek MT20) and the IRC provisions the program uses, a short description of the method, and what is not modelled. |

Long tables continue on the next page and repeat their header row; rows that fail are shaded red.

The numbers are exactly the ones the tabs show: the report calls the same calculations and only formats the results. The per-member calculation cards are worked from the same functions as the Checks tab, so their CSI equals the CSI in the member table.

## What is in the JSON

One file, `truss-simulator-design/1`:

- `input`: template id, parameters, loads, heel fixity, connection and bolt settings, Checks settings and Walls & Beams inputs, enough to rebuild the design;
- `model`: the truss (panel points with their numbers, members with sizes and grades, supports, joints, spacing);
- `analysis`: member properties, the load cases, and for each combination the reactions, node displacements, member results and element end forces, plus the envelope;
- `checks`: the summary, the member checks (governing and per combination), plate or bolted joint checks, bearing and deflection;
- `walls`: the wall design; `progressive`: the failure analysis; `report`: the tables of the PDF as text.

Units are inches, pounds, pounds per square inch and radians (moments in inch-pounds). JSON has no infinity: a value that is infinite, such as the deflection ratio of a member that does not deflect, is `null`.

## What the report is not

It is an educational document. It is **not a sealed engineering design**, not a truss design drawing under ANSI/TPI 1, and it must not be used to build a truss, buy lumber or get a permit. See [Limitations](/guide/limitations) and the [engineering reference](/reference/element-model) for how the numbers are made. Wind and seismic loads are not modelled, so the report has no wind combinations and no uplift design.
