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
| Soil | Clay, 1,500 psf | The rows of IBC 2024 Table 1806.2 as a dropdown (rock, gravel, sand, clay) or Custom. Choosing a row fills in the bearing, friction, cohesion and lateral bearing. |
| Allowable soil bearing | 1,500 psf | The IBC / IRC presumptive minimum for CL, ML, MH and CH soils. Editing it (or friction, cohesion or passive) switches the soil to Custom. A value above the presumptive one for the class needs a soils report, and the tab says so. |
| Frost depth | 12 in | The bottom of every footing is at least this far below grade (IRC R403.1.4 minimum 12 in). Use your local frost depth. |
| Top of concrete above grade | 8 in | The stem wall (strip footings) or pedestal (pads) rises this far above grade. The slab sits below it, so the concrete is deeper than the frost depth by the reveal minus the slab thickness. |
| Soil unit weight | 110 pcf | The soil over the footing, which is part of the load on the soil. |
| Friction, cohesion, passive | 0, 130 psf, 100 psf per ft | The IBC Table 1806.2 clay row has no friction coefficient, it has a cohesion of 130 psf and a lateral bearing of 100 psf per ft. (A friction coefficient of 0.35 belongs to sedimentary rock and gravel, not clay.) |
| Soil over the footing in uplift | off | When on, the weight of a 30 degree frustum of soil over the footing counts against uplift. |
| Foundation type | strip and spread | Strip footings under stud walls with a pad at every post, or a grade beam under each line of posts. |

## What is designed

**Stud walls** get a continuous strip footing under each wall line with an 8 in stem wall. The width comes from the soil bearing under the ASD load combinations with the footing, stem and soil weight included, and is at least the 12 in of IRC R403.1.1. The slab is at least 8 in. A plain (unreinforced) section is used while it carries the cantilever (ACI 318-19 Chapter 14), otherwise bars are added across the strip (Chapter 13, minimum steel 0.0018 b h). Two or more continuous bars run the length (2 #4 at least). At every hold-down the uplift is checked against 0.6D of the strip and the wall over the length of strip that point can call on; where it is not enough a pad is designed at the hold-down.

**Posts** get a square pad with a pedestal up to the top of the concrete. The size and thickness are searched for the smallest concrete that passes soil bearing (with the moment of any fixed base and of the lateral load at the top of the concrete), overturning, uplift, sliding, two-way (punching) shear at d/2 around the pedestal, one-way shear, flexure, minimum steel, bar development from the pedestal face, and the base plate bearing. Bars are given as a count and spacing each way.

**Grade beams** run under a line of posts when you pick them, and automatically where the pads would touch. The beam bears on the soil, the posts are its supports, and it is reinforced top and bottom with closed stirrups. In seismic design category D, E or F the tie requirements are added.

Every footing is deeper than the frost depth and than the anchor embedment plus 3 in of cover.

## Results

A table of all footings (size, bars, cubic yards of concrete, pounds of rebar, utilization), every check of every footing with its code section and governing load combination, a plan sketch and a section sketch of a typical strip footing, pad and beam with the bars and the anchor, a bar takeoff, and an equilibrium line: the footings together carry every load the structure applies.

## Limits

- Not a geotechnical report: no settlement, no slope or groundwater, no soil investigation. The bearing value is an input.
- No frost-protected shallow foundations (ASCE 32), no expansive or collapsible soils, no slabs on grade, no basement walls.
- Pads are square and the post bases are pinned unless the lateral design supplies a moment for a fixed base.
- The anchor capacity itself (breakout, pullout) belongs to the connector design; the footing only provides the depth and the pedestal for it.
- The IRC footing size tables are not used to size anything beyond the 12 in minimum width; an engineered width from the soil bearing governs.
