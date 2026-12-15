# Walls & Beams: what holds the trusses up

The **Walls & Beams** tab (after Supports) turns the truss reactions into a wall: a standard stud wall, or posts with a beam under the trusses. It updates with every change to the truss or its loads.

## Load on the wall

Every support of the truss is a wall. For each one the tab shows the reaction of one truss under each load combination, divided by the truss spacing:

> line load (plf) = reaction of one truss / truss spacing in feet

The table lists dead, snow and total plf, the combination that governs (the one with the largest reaction divided by its load duration factor CD), its CD, the reaction per truss and the total on a wall of the length you enter (default 40 ft, which also sets the number of trusses and posts). A mono truss has two different walls: pick the one to design, or leave it on "Most heavily loaded".

## Stud wall

Choose the stud size (2x4 or 2x6), the spacing (12, 16, 19.2 or 24 in on center), the wall height and the wall weight. The default height is 8 ft 1-1/8 in (97-1/8 in): a precut 92-5/8 in stud between a bottom plate and a double top plate. The tab checks:

- the stud as a column (strong axis between the plates; sheathing braces the weak axis),
- the stud bearing on the bottom plate,
- the truss bearing on the top plate (truss chord thickness times the wall depth),
- the double top plate as a beam between two studs, loaded by the trusses (bending and shear).

For the plate the program places the trusses the way the IRC does. Where studs are 24 in on center and the trusses are more than 16 in on center, IRC R602.3.3 requires each truss to bear within 5 in of a stud (unless the plates are two 2x6, a third plate is added, or solid blocking is installed), so the check uses the worst position inside that 5 in. In every other case a truss may land anywhere between two studs and the worst position is used. A line under the checks says which applies.

Beside the calculation the tab shows what the **IRC prescriptive table** says (Table R602.3(5): 2x4 studs up to 24 in o.c. under a roof and ceiling only, 16 in with one floor above, 2x6 up to 24 in). That table is based on conventional framing, not on this truss's reaction, so the calculation can be stricter. With the default 28 ft Fink, a double 2x4 top plate fails in shear (about 106% at 16 in, 120% at 24 in) although the table allows 2x4 studs there: the plate is checked as an isolated beam with the full heel reaction a few inches from a stud. Use 2x6 studs and plates, studs at 12 in, or put each truss over a stud.

It reports the use of each check, whether the chosen size passes, the largest listed spacing that passes, and a table of every size at every spacing.

## Post and beam

You choose the **post spacing** (and post height, default 8 ft), the **beam connection** and the **beam material**. The app tries every candidate beam on every candidate post (4x4, 4x6, 6x6, 6x8, 8x8) and shows the smallest beam that passes, with the smallest post for it, and the whole list with pass or fail and use.

Connections:

1. **Plies on each side of the post, through-bolted (no notch).** One or two plies of dimension lumber or LVL on each side. All the load goes through the bolts. The tab gives the number of bolts per post for the bolt diameter you pick, their layout (columns, rows, spacing, distance from the top) and whether they fit.
2. **Plies on each side, seated in a saddle cut.** The plies bear on shoulders cut into the post. The bolts only hold them in place. The tab checks the bearing on the shoulders, the post's net section at the notch, and sizes the holding bolts for a nominal lateral force.
3. **Beam on top of the post with steel T-caps.** The beam bears on the post. Steel plates bolted through the beam and the post hold it against a nominal lateral force.

Materials: dimensional lumber (2x8 to 2x12; 2, 3 or 4 plies on top; one or two plies per side for the sandwiches), LVL (1-3/4 in plies, 7-1/4 to 18 in deep), glulam (24F-V4, beam on top only). Beams are checked in bending, shear and deflection (live L/240, total L/180 by default; you can change them).

**Gable end wall posts.** The post spacing above is for the long walls. The setting **Gable end wall posts** chooses the posts of the two gable end walls: the *same spacing* as the long walls (default), a *spacing of their own*, or *None (corner posts only)*. The posts are spaced evenly between the corner posts and the count is rounded up so no bay is wider than the spacing (28 ft at 10 ft: 3 bays of 9 ft 4 in, 2 posts between the corners). The gable end posts are the transverse braced frames and hold up the gable wall, so they follow into the base reactions, connectors, footings and the 3D view. With *None* the end wall is one long bay: the end beam spans the full width and is much heavier, and the braces take more force. The Lateral tab designs the gable end beam and the gable end posts and says what to change if they fail (closer posts, or sheathing); see [lateral system](/guide/lateral).

**Gable end beam.** The setting **Gable end beam** (next to the gable end wall posts) chooses the beam along each gable end: *Same as the eave beams* (default) uses the section of the long beams, so there is one beam size to buy. It is checked for its own loads (the gable wall, the wind on it and the gable post reactions) and keeps the eave beam section when it passes; when it fails, the next heavier section of the same family (same material and grade, the same HSS or W-shape kind, the same ply construction for wood) is used and the Lateral tab and the report say so. *Lightest that passes (same material)* picks the lightest section of that family that passes, which may be smaller (and shallower) than the eave beams. The beam is never taken from a different material than the eave beams. The setting is saved with the design, listed in the report and put back by the section's *Reset to defaults*.

**Post height and the truss seat.** **Post height** is the column length, from the top of the foundation (the top of the base plate for steel) to the underside of the eave beam. The trusses sit on top of the beams: the eave (the truss seat, the bearing level of the bottom chord) is the post height plus the depth of the beam that is built (the knee-braced frames may make it deeper than the gravity beam, and the eave rises with it; the posts keep their height). The tops of all the beams, the long ones and the gable end ones, are at that one level, so the bottom chord of every truss bears on a beam top and nothing floats or overlaps. A post ends at the underside of the beam it carries: the gable end posts under a shallower gable end beam are taller than the long wall posts by the difference in depth (a deeper gable end beam makes them shorter); a corner post carries both beams and ends at the underside of the deeper one, and the shallower beam is packed down on it (the 3D view draws the packing).

The summary reads like: "Use 3-ply 2x12 on 4x6 posts at 8 ft, on top of the post with steel T-caps (2 x 5/8 in bolts into the beam, 2 into the post)."

**The post and the beam that are built.** With wind or seismic on, the knee-braced frames may need a larger post, or a heavier beam, than gravity does. The summary at the top of the Walls & Beams tab then names them ("Use a HSS 2x6x11ga A500C beam ... on HSS 6x6x1/2 A500C posts ... The post is set by the knee-braced frames (see Lateral): gravity alone would need HSS 4x4x16ga A500C. The beam is set by the knee-braced frames (see Lateral): gravity alone would need HSS 2x6x12ga A500C"). The cap plate bearing, the post and beam checks, the weight per foot, the percentages and the governing check are those of the built post and beam, and so is the beam to post connection. The report, the base plates and the 3D view use them too: the long beams are drawn at the width and depth of the built beam, flush with the outside face, with the knee braces and their plates centred on it. The alternatives tables below show the other beams with the lightest post that passes by gravity alone. With wind and seismic off, the gravity post and beam are built.

**Post size (pick it yourself).** **Post size** is *Auto* by default: the smallest post that passes, upsized by the [lateral design](/guide/lateral) when racking needs a bigger one. Pick a size (4x4, 4x6, 6x6, 6x8 or 8x8) to use exactly that post: the wall design only tries that post, the lateral design and the connection checks do not upsize it, and the base plates and the 3D view use it. If the post is too small for the loads the checks say so (the summary and the Lateral tab show "Post fixed at ... by the user: fails sway column at 130%; choose a larger post or Auto") instead of changing it. The choice is saved with the design and listed in the report.

## Steel post and beam

Set **Post and beam construction** to *Steel (HSS and W-shapes)*. The wood connection and lumber fields give way to **Steel beam shape** (rectangular HSS, W-shape, or any: the lightest of each is shown) and **HSS steel grade**. The app tries rectangular HSS beams (every wall offered for each size) and the light W-shapes W6x9, W6x12, W8x10, W8x13, W8x18, W10x12, W10x19, W12x14, W12x19 and W12x26 on square HSS posts, and recommends the **lightest beam that passes** with the lightest post that passes; the weight per foot of every candidate is shown.

**Post size and wall (pick them yourself).** **Post size** (Auto, 2x2, 3x3, 4x4 or 6x6, square HSS) and **Post wall thickness** (Auto, or 16 ga, 14 ga, 13 ga, 12 ga, 11 ga, 1/8, 3/16, 1/4, 5/16, 3/8 or 1/2 in; only the walls made for the size are listed) are *Auto* by default: the lightest post that passes, upsized by the lateral design and the brace connection checks when they need a bigger one. Fix both to use exactly one section, for example HSS 2x2x3/16 for a 2x2 post whose wall you choose for buckling from experience. A fixed size with the wall on Auto is the lightest passing wall of that size; a fixed wall with the size on Auto is the lightest passing size with that wall. What you fix is never changed: the wall design, the base plates and the 3D view use it, the lateral frames check it (sway column, story drift, the brace welds or knife plate on its wall) and report a pass or a fail with a note such as "Post fixed at HSS 2x2x3/16 A500C by the user: fails sway column at 221%; choose a larger post or Auto." Only the part left on Auto can be upsized.

**Base plate and anchors (pick them yourself).** Under the steel post settings, **Anchor rod diameter**, **Base plate size**, **Base plate thickness** and **Anchor installation** are *Auto* (and snug tight) by default. The plate is sized from the post and the four rods (a 2x2 post on 5/8 in rods gets a 6 x 6 in plate), the thickness by the loads. A value you pick is used and checked: too small a plate for the rods fails with a note (it is never enlarged), and the sizes listed are only those that hold the post and the rods. *Snug tight* (the default) needs only the cover of ACI 318-19 for the anchor edge distance; *Torqued* needs 6 rod diameters, so a wider stem or pier. Reset to defaults for **Steel post base** restores them. See [Base plates and anchors](/reference/base-plates) and [Foundation](/guide/foundation).

The beam sits on top of the post on a cap plate (3/8 in A36, welded to the post). Checks (AISC 360-22): bending (with the unbraced length taken as the truss spacing, because the trusses bear on the top flange), shear, live and total deflection, web yielding and crippling under a truss and at the post, the post as a column, and the beam bearing on the cap plate. The plate bending, welds, bolts, base plate and anchors are not designed. See [steel checks](/reference/steel-checks).

## Reset to defaults

Each section of the form that picks materials has a **Reset to defaults** button in its heading (its accessible name says which section, for example "Reset Steel post and beam to defaults"): **Wall lumber**, **Stud wall**, **Wood or steel construction**, **Wood post and beam** (including the post size), **Steel post and beam** (including the post size and wall) and **Lateral system**. It puts only that section's fields back to their defaults, recomputes, and the result is saved and shared like any other change. The other sections, the loads and the truss are not touched. The Template tab (each lumber, steel and cut list group) and the Material & Connections tab have the same buttons.

## The sketch

A simple elevation of the wall (studs or posts and beam, with the trusses above) and, for post and beam, a section at a post showing the plies and bolts, the saddle notch, or the T-cap.

## Reading the results

- **Use** is demand divided by capacity: 100% is the limit.
- Each load combination has its own load duration factor; the combination that gives the highest use is shown.
- A beam that fails is shown on the largest post tried, so you can see what limits it.

::: warning
This is an educational tool. Several inputs are illustrative (wall weight, the nominal lateral force, unit weights) and the engineered lumber values are generic published values: use the manufacturer's tables for a real beam. See the [walls reference](/reference/walls) for every formula, factor and simplification.
:::
