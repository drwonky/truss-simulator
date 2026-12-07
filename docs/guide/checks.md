# Checks: does it hold?

The **Checks** tab answers one question: does this truss carry these loads? It updates with every change you make.

## The banner

At the top is a green **OK** or a red **FAILS**, with one sentence naming what fails first, for example:

> Top chord C2-3 is overstressed: combined stress index 1.24 (bending + compression) under D+S

If several things fail, the worst is named and the rest are listed under it. Under the banner a line of numbers shows the highest member stress index, the busiest plate, live and total deflection, and bearing use.

## The tables

- **Members.** One row per board: name (C2-3, W1-7: the numbers are the panel points on the canvas), type, size, the load that governs it, the largest stresses, the **CSI** and the check that sets it. Click a column to sort. Click a row to select the member: it is highlighted on the canvas and in the Results table.
- **Joints.** With truss plates, each joint shows the plate the program picked (the smallest standard MT20 size that holds), the load and check that govern it, and its **Use**. With bolted joints, the bolt results are shown.
- **Supports (bearing).** The pressure of the truss on the wall under each support.
- **Deflection.** Live load alone and total load, as L/n ratios against the limits.

## Settings

- **Live load deflection limit** (default L/240) and **total load deflection limit** (default L/180).
The bearing length is not a setting here: it is the **Bearing (wall plate) width** of the template (Template tab, default 3.5 in), which also puts the reaction at the centre of the plate. A longer bearing lowers the pressure.

## What the numbers mean

- **CSI, the combined stress index.** The share of the wood's allowable stress that is used, with push or pull and bending added together. 1.00 is the limit: 0.80 means 80% used, 1.24 means overstressed by 24%.
- **CD, the load duration factor.** Wood carries short loads at higher stress than permanent ones: dead load 0.9, snow 1.15, roof live load 1.25. Each combination of loads uses the shortest load in it. That is why "D + S" and "D + Lr" can govern different members.
- **Use** (plates, bolts, bearing) is force divided by capacity.
- **Buckling.** A member that is pushed also bends sideways and loses strength, and bending makes it worse. Long, thin members and long top chord panels are the usual culprits. This is why a long 2x4 top chord panel may fail where the plain stress looks fine. The checks follow ANSI/TPI 1: the chord ends are held by the neighbouring chords (shorter effective length), the roof sheathing is assumed to stiffen the top chords, and webs are checked at 0.8 of their length. The details and section numbers are in the Design checks reference.

## What to do when it fails

Make the failing member deeper (Template tab, the Size of the Top chord, Bottom chord or Webs, or a stronger Species / grade), add webs so the panels are shorter, reduce the spacing, or lower the load. For bearing, widen the Bearing (wall plate) width on the Template tab. For bolts, use bigger or more bolts.

::: warning
This is an educational tool. The checks follow the NDS and TPI 1 in a simplified way (see the [design check reference](/reference/design-checks) and [plate check reference](/reference/plate-checks)); they are not a substitute for a sealed truss design.
:::
