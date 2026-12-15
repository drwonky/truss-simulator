# Checks: does it hold?

The **Checks** tab answers one question: does this truss carry these loads? It updates with every change you make.

## The banner

At the top is a green **OK** or a red **FAILS**, with one sentence naming what fails first, for example:

> Top chord C2-3 is overstressed: combined stress index 1.24 (bending + compression) under D+S

If several things fail, the worst is named and the rest are listed under it. Under the banner a line of numbers shows the highest member stress index, the busiest plate, live and total deflection, and bearing use.

## The tables

- **Members.** One row per board: name (C2-3, W1-7: the numbers are the panel points on the canvas), type, size, the load that governs it, the largest stresses, the **CSI** and the check that sets it. Click a column to sort. Click a row to select the member: it is highlighted on the canvas and in the Results table.
- **Joints.** With truss plates, each joint shows the plate the program picked (the smallest standard MT20 size that holds), the load and check that govern it, and its **Use**. With bolted joints, the bolt results are shown.
- **Supports (bearing).** One row per limit state under each support, with the demand and the allowable in their own units and the code section. A wood truss: the bottom chord crushing (psi). A steel truss: the side walls of the tube under the reaction (yielding, crippling and buckling, in lb, AISC 360-22 J10) and, when the wall is a stud wall or a wood beam, the wood plate or beam crushing (psi, with the wall's own lumber). On a steel beam nothing crushes. The support is the one chosen in Walls & Beams (an SPF No. 2 plate is assumed until a wall is chosen, and the message says so).
- **Deflection.** Live load alone and total load, as L/n ratios against the limits.

## Settings

- **Live load deflection limit** (default L/240) and **total load deflection limit** (default L/180).
The bearing length is not a setting here: it is the **Bearing (wall plate) width** of the template (Template tab, default 3.5 in), which also puts the reaction at the centre of the plate. A longer bearing lowers the pressure.

## What the numbers mean

- **CSI, the combined stress index.** The share of the wood's allowable stress that is used, with push or pull and bending added together. 1.00 is the limit: 0.80 means 80% used, 1.24 means overstressed by 24%.
- **CD, the load duration factor.** Wood carries short loads at higher stress than permanent ones: dead load 0.9, snow 1.15, roof live load 1.25. Each combination of loads uses the shortest load in it. That is why "D + S" and "D + Lr" can govern different members.
- **Use** (plates, bolts, bearing) is force divided by capacity.
- **Buckling.** A member that is pushed also bends sideways and loses strength, and bending makes it worse. Long, thin members and long top chord panels are the usual culprits. This is why a long 2x4 top chord panel may fail where the plain stress looks fine. The checks follow ANSI/TPI 1: the chord ends are held by the neighbouring chords (shorter effective length), the roof sheathing is assumed to stiffen the top chords, and webs are checked at 0.8 of their length. The details and section numbers are in the Design checks reference.

## CSI targets and choosing lumber automatically

**What CSI to aim for.** A member passes at a CSI of 1.00 or less. A design that is built to be cheap sits close under the limit: a target of 0.85 to 0.95 (0.90 is the default here) leaves a margin for the things the model cannot know, such as knots and wane in a particular board, a small error in a dimension, or a load that is a little heavier than assumed. A CSI of 0.5 on a chord means the member is carrying twice the load it needs to, which is fine for safety but paid for in lumber.

**Why real trusses often show low chord CSIs.** A truss designed by a plant program can show chord CSIs of 0.3 to 0.5 next to a web at 0.85. That is normal, for several reasons:

- The smallest practical chord is a 2x4. If the loads need only 40% of a 2x4, the next size down does not exist, so the chord stays at 40%.
- Plates, not lumber, often decide the size of a member. The plate needs a minimum amount of wood to grip (tooth holding) and a minimum member depth, which sets a floor on the chord size at heavily loaded joints.
- Plants stock a few grades and sizes (for example 2x4 machine stress rated chords and stud-grade webs), and each role of the truss (top chord, bottom chord, webs) uses one board for every member of that role, so a lightly loaded panel is carried by the same board as the heavily loaded one.
- Deflection limits (L/240 live, L/180 total) and bearing can decide a size when stress would not.

So a low CSI on a member is not a sign that anything is wrong; the CSI of the governing member of each role is the number to compare with the target.

**Choose lumber automatically.** On the Template tab (wood trusses) tick **Choose lumber automatically**. The program then chooses the size and grade of the top chord, the bottom chord and the webs, each role with one board, and shows the choice in the Size and Species / grade fields, which are locked while the box is ticked (untick it to edit them again; the chosen values stay). Settings:

- **Lumber to choose from.** *Conventional lumber* uses the visually graded grades in the data: SPF, Douglas Fir-Larch, Hem-Fir and Southern Pine, all No. 2 (the data holds only the No. 2 grade of each species; Stud, No. 1 and Select Structural are not in it, so they are not offered). *Machine stress rated* uses MSR grades for the two chords and visually graded No. 2 for the webs, the usual practice of truss plants. Sizes tried: 2x4, 2x6, 2x8, 2x10 and 2x12 for the chords; 2x3, 2x4, 2x6 and 2x8 for the webs.
- **Species.** Any (the cheapest that passes), or one species group. Hem-Fir has no MSR grades in the data.
- **Target CSI.** 0.50 to 1.00, default 0.90. Every member (stress, shear and the slenderness limit) must stay at or below it.

The selection looks for the cheapest choice for which all of these hold: every member within the target, the deflection limits of the Checks tab, the bearing, and the truss plates (these are sized automatically; if they cannot be made to pass with any lumber the choice is kept and a note says so). Cost is the board feet of each role times a rough *relative* price per grade (No. 2 SPF = 1.00, MSR 1650f about 1.2, 2400f about 1.45; the table is in `src/data/lumber/prices.json` and can be edited). These are not quotes. Roles influence each other slightly (a stiffer chord changes the forces in the webs), so the program starts from the cheapest board everywhere, raises the roles that fail, then steps each role back down while everything still passes. The result is deterministic: the same truss, loads and settings always give the same choice.

After the choice the Template tab and the Checks tab show a line such as "Chosen automatically (target CSI 0.90): TC 2x4 SPF No.2 (CSI 0.82), BC 2x4 SPF No.2 (CSI 0.83), Webs 2x3 SPF No.2 (CSI 0.27)" and, for each role, which member governs and why the next cheaper board was not used. When nothing in the pool meets the target the message reads "No conventional lumber meets CSI 0.90 - the best is ...", with what to try (machine stress rated lumber, a smaller spacing, more webs, or a different truss type); the strongest option found is kept so the truss can still be analysed. If the bearing fails with every grade, the choice is kept and a note says to lengthen the bearing (wall plate). The report and its JSON record the target, the pool, the species and the result.

Steel (HSS) trusses are not sized automatically: the box is for wood only.

## What to do when it fails

Make the failing member deeper (Template tab, the Size of the Top chord, Bottom chord or Webs, or a stronger Species / grade), add webs so the panels are shorter, reduce the spacing, or lower the load. For bearing, widen the Bearing (wall plate) width on the Template tab. For bolts, use bigger or more bolts.

::: warning
This is an educational tool. The checks follow the NDS and TPI 1 in a simplified way (see the [design check reference](/reference/design-checks) and [plate check reference](/reference/plate-checks)); they are not a substitute for a sealed truss design.
:::
