# Foundation

The Foundation tab designs the concrete under the building: what each footing is, how big, how deep, how it is reinforced, and whether it holds. It starts from the reactions the structure puts on the ground (posts, hold-downs, wall lines) and the anchors the connector design chose, and it follows every change to either.

::: warning
This is an educational tool, not a geotechnical report and not a sealed design. The soil values are the presumptive values of the building code; a site with soft, expansive, frozen or wet soil needs a soils engineer. See [foundation checks](/reference/foundation-checks) for every formula, the code sections and the values that could not be verified.
:::

## Inputs

| Input | Default | Notes |
|---|---|---|
| Concrete strength | 3000 psi | 3000, 4000 or 5000 psi (3k, 4k, 5k). Higher strength raises the shear and flexure capacity, shortens the bar development length and can make a pad smaller. |
| Rebar | Grade 60 | ASTM A615, fy 60,000 psi. |
| Soil | Gravel, 3,000 psf | The rows of IBC 2024 Table 1806.2 as a dropdown (rock, gravel, sand, clay) or Custom. Choosing a row fills in the bearing, friction, cohesion and lateral bearing. |
| Allowable soil bearing | 3,000 psf | The IBC Table 1806.2 presumptive value for the gravel row (clay is 1,500 psf). Editing it (or friction, cohesion or passive) switches the soil to Custom. A value above the presumptive one for the class needs a soils report, and the tab says so. |
| Frost depth | 12 in | The bottom of every footing is at least this far below grade (IRC R403.1.4 minimum 12 in). Use your local frost depth. |
| Top of concrete above grade | 8 in | The stem wall (strip footings) or pedestal (pads) rises this far above grade. The slab sits below it, so the concrete is deeper than the frost depth by the reveal minus the slab thickness. |
| Soil unit weight | 110 pcf | The soil over the footing, which is part of the load on the soil. |
| Friction, cohesion, passive | 0.35, 0, 200 psf per ft | The IBC Table 1806.2 gravel row: friction coefficient 0.35, no cohesion, lateral bearing 200 psf per ft. (The clay row has no friction coefficient, a cohesion of 130 psf and 100 psf per ft.) |
| Soil over the footing in uplift | off | When on, the weight of a 30 degree frustum of soil over the footing counts against uplift. |
| Stem poured on the hardened footing | off | Continuous footing only. Off means one continuous pour. On adds the IRC #4 dowels at 4 ft in SDC D (IRC minimums). |
| Foundation type | Continuous footing | What goes under the posts of a post-and-beam building: a continuous footing with a stem wall along each post line (default), a spread footing at every post, or a round pier in a cardboard form (Sonotube). Stud walls always get a strip footing. |
| Footing minimums | Automatic | Automatic uses the IRC prescriptive minimums for a wood-framed building and ACI 318 plain concrete minimums for steel. See below. |
| Modulus of subgrade reaction | automatic | Continuous footing only. 0 takes it from the allowable bearing (Bowles, k = 40 x 3 x qa, 63.5 pci at 3,000 psf). |
| Form diameter, under the pier, skin friction, constrained | automatic, automatic, off, off | Tube piers only. See "Sonotube piers". |

## Footing minimums: IRC or ACI 318

| | IRC prescriptive | ACI 318 plain concrete |
|---|---|---|
| Footing thickness | 6 in (R403.1.1) | 8 in |
| Footing width (strip, continuous) | 12 in (R403.1.1) | 12 in |
| Projection beyond the stem or pedestal | 2 in to the footing thickness | 2 in to the footing thickness |
| Stem (foundation) wall | 6 in (R404.1, one story light frame) | 8 in |
| Continuous footing bars | 1 #4 top and 1 #4 bottom (R403.1.3) | bars where the moment needs them, total at least 0.0018 Ag |

Automatic picks the IRC set for a wood-framed building of one or two stories, which is the construction the IRC prescriptive tables are written for, and the ACI set for a steel-framed building (engineered construction, outside the IRC scope). You can force either one. The IRC set with a steel frame, or in seismic design category E or F, is allowed and carries a warning that it is outside the scope of the IRC; the engineer of record decides. The stem wall width follows the setting, so the common local practice of a 12 in wide, 6 in thick footing with a 6 in stem wall is what a light wood building gets.

The minimums are minimums: soil bearing, uplift, sliding, shear and flexure still size the footing where they need more, and the results say which one did (see "Size set by").

## What is designed

**Stud walls** get a continuous strip footing under each wall line with a stem wall (6 in under the IRC set, 8 in under ACI). The width comes from the soil bearing under the ASD load combinations with the footing, stem and soil weight included, and is at least 12 in. The slab is at least 6 in (IRC) or 8 in (ACI). A plain (unreinforced) section is used while it carries the cantilever (ACI 318-19 Chapter 14, with the thickness reduced by 2 in for concrete cast against soil), otherwise bars are added across the strip (Chapter 13, minimum steel 0.0018 b h). Two or more continuous #4 bars run the length (a strip carrying a wall; the continuous footing under posts has its own rules below). At every hold-down the uplift is checked against 0.6D of the strip and the wall over the length of strip that point can call on; where it is not enough a pad is designed at the hold-down.

**Continuous footing with stem wall** (the default under the posts) runs along each line of posts as an inverted T: a slab of width b and thickness t, and a stem wall up to the top of the concrete. It is solved as a beam on elastic soil (a Winkler model: soil springs that carry compression only), loaded by the posts and its own weight, so the soil pressure peaks under the posts instead of being spread flat. Bearing, uplift and sliding are checked for the whole line, flexure and shear for the stem and the slab.

**The steel is a footing's, not a beam's.** The continuous bars are the larger of what the moments need and the minimum of the setting: under the IRC minimums one #4 at the top (in the stem) and one #4 at the bottom of the footing (IRC R403.1.3), under ACI 318 bars only on the faces where a moment needs them, with the total at least 0.0018 times the gross section (ACI 7.6.1.1, 24.4.3.2). A light post-and-beam building (20 x 32 ft, 30 psf snow) gets two #4 bars in all and a plain slab, where the old schedule had four #4 bars and #3 stirrups at 8 in. A footing needs no minimum stirrups: closed #3 stirrups appear only over the stretch of the line where the shear passes what the plain stem carries (phi Vc), and the schedule lists those stretches. Each bar group in the schedule has a line saying why it is that many bars: the strength need, or which minimum.

In seismic design category D to F the footing is the footing tie that ASCE 7-22 12.13 asks for, so the warning about unconnected footings does not appear. The bars are checked for the tie force, SDS / 10 times the larger factored post load, in tension (a few hundred pounds for these buildings, so the minimum bars carry it). The closed ties and the length / 20 size that ACI 318-19 18.13 gives for grade beams that tie separate footings together are not applied to a continuous footing. Where the stem is poured on the hardened footing (a construction joint; tick the box under the soil options), the IRC under SDC D asks for #4 dowels at 4 ft, hooked into the footing; they are in the schedule. A pilaster under a steel post is plain concrete while it is no taller than 3 times its width, and a reinforced column (4 #4 and ties) when it is taller.

**The stem under a steel post fits the base plate.** The base plate design runs first and tells the foundation how much concrete it needs under the plate: the plate and 1 in each side, or the rod positions plus the edge distance of the anchors (snug tight or torqued, see [Base plates and anchors](/reference/base-plates)), or what the anchor strength asks for, whichever is more. A 2x2 post on a 6 x 6 in plate needs about 8 in of concrete across; a 4x4 post on a 10 in plate about 12 in. Where the stem wall is narrower than that (the 6 in IRC stem), the stem is widened locally to a **pilaster** under each such post, as long as the concrete width the plate needs and centred on the post; the footing table, the "Size set by" line, the plan and section sketches and the 3D view show it. Where the stem is already wide enough (the 8 in ACI stem under a 6 in plate) there is no pilaster. A wood post base has no plate: no pilaster.

**Spread footings at the posts** are an option: a square pad with a pedestal up to the top of the concrete under every post. A pad is plain concrete when it can be (small loads), otherwise reinforced with #3 to #6 bars, hooked where a straight bar would not fit, so the pad is not enlarged just to fit the development length. The size and thickness are searched for the smallest concrete that passes soil bearing (with the moment of any fixed base and of the lateral load at the top of the concrete), overturning, uplift, sliding, two-way (punching) shear, one-way shear, flexure, minimum steel, bar development and the base plate bearing. The smallest pad is the pedestal plus 2 in on each side. Pads that would touch are replaced by a continuous footing along the line.

## Sonotube piers

The third type puts a round pier, formed in a cardboard tube, under every post.

- **Diameter**: 8, 10, 12, 14, 16, 18, 20 or 24 in, or automatic (the smallest form that holds the post base and gives the anchors their edge distance; for wood the connector design is redone with half the form diameter as the edge distance; for a steel base plate the plate design finds the smallest edge it needs). A light post on a 6 x 6 in plate needs a 10 in form where a 4x4 post on a 10 in plate needed 24 in.
- **Under the pier**: nothing (a straight pier bearing on its own end area), a square pad or a round bell footing (both sized by the pad solver), or automatic (the cheapest that passes).
- **Checks**: end bearing; uplift (the pier weight, plus the pad and soil over it, plus skin friction if you enter a value; skin friction is off by default and only counts below the frost depth); lateral embedment of a post or pier by IBC 1807.3.2.1 (free at the top) or 1807.3.2.2 (a slab or rigid floor at grade holds the top: tick the box); the pier as a short column (axial force and bending from the lateral load and the base moment, by strain compatibility, also in uplift); anchor edge distance and embedment.
- **Reinforcement**: a pier with small axial load and no uplift or bending is plain concrete if its height is at most 3 times its diameter (the plain pedestal rule). Otherwise at least 4 longitudinal bars (ACI 318-19 10.7.3.1) with at least 1% of half the area (ACI 10.6.1.1 with the reduced area of 10.3.1.2), #3 ties up to a 20 in form and #4 above (IBC 1810.3.9.4.2, SDC D-F), tie spacing at most 16 bar diameters, 48 tie diameters and the least dimension (ACI 25.7.2.1), and in SDC C to F the closer confinement ties over the top 3 diameters (IBC 1810.3.9.4.1 and .2). Cover is 1.5 in: the concrete is in contact with the ground through the cardboard but not cast against it, so the 3 in of concrete cast against earth does not apply (ACI 20.5.1.3.1 for bars #5 and smaller). A pier on a pad or bell has dowels that run into the footing with a standard hook and a compression lap.
- **Takeoff**: concrete, tubes by diameter (pieces, total length, number of 12 ft stock lengths) and rebar.

In the 3D view a pier is drawn as a cylinder of the form diameter, standing on the square pad (a box) or the round bell (a cone) under it, with the top of the concrete at z = 0 and the grade plane the reveal below it; a continuous footing is drawn as the slab at the bottom with the stem wall on it and the pilasters as boxes.

The section sketch shows the form, the bars, the ties and the anchor, with the circle and the bar and tie layout beside it. Form diameters are the common ones; the maker lists round forms from 6 in up; 14, 18 and 20 in were not confirmed on the maker pages, and the 12 ft stock length is typical (Builder's Tube comes in 4, 8 and 12 ft, Commercial in 12 and 20 ft).

Every footing is deeper than the frost depth and than the anchor embedment plus 3 in of cover.

## Where the bars go (3D view, side view, PDF)

Every bar group of the schedule is placed in the footing by one layout (`rebarLayout`), and the 3D Rebar layer, the side view in this tab and the PDF drawing are all drawn from it, so they show what the schedule counts: the default 20 x 32 ft building shows 1 #4 at the top, 1 #4 at the bottom, no stirrups and a plain slab in all three.

- **Side view** (under the plan and sections, and in the PDF as "Continuous footing: side view of the reinforcement"): along the longest continuous footing, the stem and footing outline, the longitudinal bars with their lap splices and lengths, every stirrup as a vertical line at its actual spacing and only over the zones the schedule gives (each zone dimensioned, for example "#3 at 8 in, 4 ft-0 each side of post"), dowels with their hooks, the posts, pilasters and anchor rods. A long footing is drawn as its two ends and the first lap with break lines between, and one full post bay.
- **Stirrups** are placed in the zones listed in the S1 line of the schedule (where Vu exceeds phi Vc). **Dowels** (#4 at 48 in, hooked) appear when the stem is poured on the footing (the "stem joint" input) under the IRC set in SDC D or higher. A **pilaster** is plain up to 3 times its least dimension and has 4 #4 bars with #3 ties above that.
- **Cover** is 3 in where the concrete is cast against the earth and 1.5 in against a form; the layout is checked against it.
- **Unplaced groups**: a bar group whose role the layout does not know, or does not fit the kind of footing, is not drawn. It is listed under the sketches in this tab and still counted in the schedule and the takeoff.

## Why this footing size? (Size set by)

Every footing carries a line "Size set by: ..." in the table, in the footing's detail and in the report: width or diameter, thickness and depth, each with the check that decided it (soil bearing, uplift, sliding, punching, flexure, shear, the minimum plan size, the minimum thickness of the setting, the frost depth, the anchor edge distance, and so on). It is found by trying the next smaller size and naming the check that fails.

## Results

A table of all footings (size, bars, cubic yards of concrete, pounds of rebar, utilization), every check of every footing with its code section and governing load combination, a plan sketch and a section sketch of a typical strip footing, pad, continuous footing and tube pier with the bars and the anchor, a bar takeoff and the cardboard form takeoff, and an equilibrium line: the footings together carry every load the structure applies.

## Base plate choices

Under Walls & Beams (steel post and beam) you can pick the plate size (6, 8, 10, 12, 14 in; only the sizes that hold the post and the four anchor rods are listed), the plate thickness and the anchor rod diameter, and say whether the anchors are installed snug tight (default) or torqued. Auto is the default for the three sizes. A value you pick is used and checked, never silently changed: if it is too small the connector and foundation results say so. The foundation reads the result: a smaller plate means a narrower stem, a smaller pilaster or a smaller Sonotube. See [Base plates and anchors](/reference/base-plates) for the rules (c and e of the rod layout, snug against torqued).

## Limits

- Not a geotechnical report: no settlement, no slope or groundwater, no soil investigation. The bearing value is an input.
- No frost-protected shallow foundations (ASCE 32), no expansive or collapsible soils, no slabs on grade, no basement walls.
- Pads are square (piers may have a round bell) and the post bases are pinned unless the lateral design supplies a moment for a fixed base.
- The anchor capacity itself (breakout, pullout) belongs to the connector design; the footing only provides the depth and the pedestal for it.
- The IRC footing size tables are not used to size anything beyond the 12 in by 6 in minimum; an engineered width from the soil bearing governs.
- Piers are checked as short columns: no slenderness amplification, no pile group, no pier in soft clay or liquefiable soil. The lateral bearing is the Table 1806.2 value, without the one-third increase.
