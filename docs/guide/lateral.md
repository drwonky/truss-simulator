# Wind and seismic (lateral system)

The trusses and walls carry the roof down to the ground. Wind and earthquakes also push the building sideways. The lateral design checks the parts that resist that push: the roof sheathing (the diaphragm), the walls and the anchors to the foundation.

## What resists the push

The roof sheathing spreads the sideways load to the four walls. Each wall gets half the load in its own direction: the long walls take the push along the building, and the gable end walls take the push across it. How a wall resists that load depends on how it is built.

- **Stud walls** are always sheathed. The sheathing (OSB or plywood nailed to the studs) makes each wall a **shear wall**.
- **Post and beam walls** have a selector on the Walls & Beams tab, **Walls between the posts**:
  - **Sheathed**: panels nailed to the posts, the beam and the sill make shear walls, as with studs. Each bay between posts is a shear wall segment.
  - **Open** (the default): there is nothing between the posts. Racking (the frame leaning into a parallelogram, also called lozenging) is resisted by **knee braces**: a short 45 degree brace at every post-to-beam corner. Wood braces are bolted between two side plates at each end; steel braces are welded directly to the post and beam (the default) or slotted over a knife plate.
- **Steel posts** are always treated as open, knee-braced frames. Steel framing with sheathing is not a listed light-frame system.

## The settings

Open **Lateral system** under the wall settings on the Walls & Beams tab.

| Setting | What it does |
|---|---|
| Shear wall sheathing | 7/16 in OSB, 15/32 in plywood or 19/32 in plywood. Thicker panels with bigger nails carry more. |
| Shear wall edge nailing | The nail spacing at the panel edges: 6, 4, 3 or 2 in. **Auto** picks the widest spacing that passes. The least nailing that passes is shown either way. |
| Openings | The share of each wall taken by doors and windows. Only the full-height wall at each end of the line counts. |
| Roof diaphragm | Unblocked or blocked roof sheathing (blocking between the trusses under the panel edges is stronger). |
| Knee brace leg | 24 to 48 in (default 30 in). A longer brace is less loaded but takes more room. The leg is limited to half the post spacing less 1 in and to half the post height, so 8 ft posts use at most 47 in. |
| Knee brace size | Wood brace size, or **Auto** for the lightest that passes. Steel frames always pick the lightest HSS that passes. |

## The results

The lateral view shows the following:

- **The seismic system** and its factors R, Omega0 and Cd from ASCE 7-22 Table 12.2-1. It also says whether that system is permitted for your Seismic Design Category and height.
- **The load on each wall line**, wind against seismic, and which one governs.
- **Shear walls**: unit shear against the allowable value, the nailing, hold-down forces at the ends of each segment, the sill anchor bolt load, and the story drift.
- **Knee-braced frames**: brace force and checks, the brace ends (the side plates and bolts, the direct weld, or the knife plate and its welds), the post (bending and compression together), the long wall beam, and the drift. The seismic drift is checked against the code limit. The wind drift is a warning only (see below).
- **The gable end wall**: the posts between the corners, the gable end beam and its checks, and the gable end posts (see below).
- **The roof diaphragm**: unit shear against the table value, and its length to width ratio.
- **Notes**, and a list of **values not verified** against the code text.

Wind also bends the studs, and the posts of a sheathed wall, between the floor and the roof. When there is wind, the Walls & Beams tab adds a check of bending and compression together for them.

::: warning Open timber frames in seismic regions
Knee-braced timber frames resist earthquakes by bending of the posts, which is not very ductile. The closest system in ASCE 7 (timber frame, cantilever column, R = 1.5) is used. This means a large design force, and that system is not permitted in Seismic Design Categories D to F. The tool still checks the frames, but sheathing the walls is the usual answer.
:::

::: tip Posts chosen by the design, or by you
Under **Auto** the frames start from the post of the Walls & Beams design and use a bigger one when racking, the drift or the brace connections need it; the Lateral tab says "Posts: ... " and why it changed them, and the 3D view and the base plates use the post the frames end up with. If you fixed the post size (and for steel the wall) in Walls & Beams, the frames never go past your choice: they check that post and report a pass or a fail ("Post fixed at HSS 2x2x3/16 A500C by the user: fails sway column at 221%; choose a larger post or Auto."). With only the size fixed, only the wall of a steel post can still be upsized; with only the wall fixed, only the size.
:::

::: tip Beams chosen by the design
The frame moment from the knee braces adds to the gravity bending of the long wall beam, and the beam is checked at three sections: at the post top (frame moment alone), at the brace point (the frame moment there plus the gravity moment at that section, which is about 86% of the peak for 30 in on an 8 ft bay) and at midspan (the gravity peak plus the frame moment there). Under **Auto**, when only the beam checks fail, the design tries the next heavier beam of the Walls & Beams list (the same material and shape, one that passes the gravity checks) before it tries a heavier post. Of the combinations that pass, the one with the least weight of post and beam per bay is used. The Lateral tab says so ("Beams: gravity HSS 2x6x13ga A36; the frames need HSS 2x6x12ga A36"). A post you fixed is never changed; its beam can still be made heavier. The Walls & Beams summary, the report, the beam to post connection and the 3D view then use that beam too (see [Walls & Beams](/guide/walls)).
:::

::: tip Wind drift
The wind drift is not part of the sizing. ASCE 7 gives no wind drift limit. The Lateral tab and the report show the drift under the service wind, 0.42 times the strength-level wind (about the 10 year wind), against a limit of h / N for each frame line, and warn when it is over. Set N with **Wind drift limit h /** in the Wind section of the Loads tab (400 by default; 600 to 400 is the range of practice); it is saved with the design, and designs saved without it use 400. The drift under the unfactored strength-level wind is also reported, marked "under strength-level wind (reference)".
:::

::: tip Steel posts
In Seismic Design Categories A to C, steel frames use "steel systems not specifically detailed for seismic resistance" (R = 3). In D to F, an ordinary moment frame (R = 3.5) is permitted only for one story, up to 65 ft, with a roof dead load of 20 psf or less (ASCE 7-22 12.2.5.6). The seismic detailing of AISC 341 is not checked.
:::

## Gable end walls

The posts of the gable end walls are the **transverse braced frames**: they resist the push across the building that the roof diaphragm delivers to the end walls, and they hold up the gable wall and the end beam. In **Walls & Beams** (post and beam) the **Gable end wall posts** setting chooses how they are spaced:

- **Same spacing as the long walls** (the default, and what older designs use).
- **Spacing of their own**: the largest bay you allow.
- **None (corner posts only)**: the gable wall is one bay from corner post to corner post.

The posts are spaced evenly between the corner posts, and the number of bays is rounded up so that no bay is wider than the spacing. On a 28 ft gable wall, a spacing of 10 ft gives 3 bays of 9 ft 4 in with 2 posts between the corners; 8 ft gives 4 bays of 7 ft with 3 posts.

The top member of the end frame is the **gable end beam**. It is designed on its own for its own loads. By default (Walls & Beams, **Gable end beam: Same as the eave beams**) it is the section of the long beams, so there is one beam size to buy, and a heavier section of the same family (same material, grade and shape or ply construction as the eave beams) is used only when that section fails; with **Lightest that passes (same material)** it is the lightest section of that family that passes. It is never taken from another material than the eave beams. It is shown in the lateral view and the report as "Gable end beam". It carries:

- its own weight and the gable wall over it: the wall weight of the Walls & Beams tab (default 8 psf) times the gable triangle above the eave (span times rise over 2), spread along the beam;
- the moment, shear and axial force that the knee braces put into it (from the frame analysis, with this beam's own stiffness);
- out-of-plane wind on the gable wall as a girt (eave strut), using the components and cladding wall pressure when wind is on: for a sheathed wall half the post height below the beam and a quarter of the gable rise above it, for an open wall the quarter of the rise only. The roof diaphragm is not credited with bracing it.

Gable end posts between the corners are checked on their own for the gable wall and the end beam over one bay, and, for a sheathed wall, for wind over one bay (an open wall has no cladding to load the posts), with the same post checks as the long wall. The lateral view reports the lightest section that passes those loads alone and the section installed (the frame post).

**What "None" means.** The end frame becomes one long bay: the end beam spans the full building width with a knee brace at each corner, so the beam is usually much heavier, the brace force is often larger (the transverse braced line is one bay, which in Seismic Design Categories D to F also raises the redundancy factor to 1.3). Expect the end frame to fail in many cases.

**If the gable end fails.** The lateral view says so in a red box under "Gable end wall" and in the verdict, and suggests closer gable end posts (a spacing is suggested) or sheathing the walls between the posts. The tool never changes your choice for you.

The 3D view draws a post under every post reaction point (with None, only the four corner posts), and the designed end beam over the full width between the long beams. The tops of the end beam and of the long beams are at the truss seat (the eave), so the trusses bear on all of them; the posts end at the underside of the beam above them (the gable end posts are taller under a shallower end beam, a corner post ends at the underside of the deeper of the two beams and the long beams are packed down on it).

See the [engineering reference](/reference/lateral-checks) for the formulas.

## Steel brace ends: direct weld or knife plate

Choose **Steel brace end detail** under the lateral settings on the Walls & Beams tab.

- **Welded directly** (the default). The brace tube is cut on the 45 degree line and welded all round to the face of the post and to the underside of the beam. The weld is the full perimeter of the tube, so it is long and the connection is checked as an HSS-to-HSS joint (AISC Chapter K). Choose this for light, shop-welded braces. It needs a post wall thick enough to take the brace force on its face: a thin wall (a 6 in post of 13 gauge, say) fails the joint checks, and the design then moves to a heavier post and says so.
- **Knife plate.** A plate is welded to the face of the post and of the beam, centred on the plane through the centre lines, and the brace is slotted over it. Choose this when the brace is bolted or fitted in the field, or when a direct weld does not pass. The plate load goes into the same thin wall, so the wall under the plate is checked too (AISC Table K1.2), and the plate to wall weld is limited by the wall. A through plate or an inner stiffener (not designed here) is the fix when the wall is still too thin.

The 3D view draws the brace cut on the face for the direct weld, and the plates (one per end) for the knife plate; wood braces have two side plates per end, one on each face. The braces and all their plates are drawn on the centre plane of the **beam** they frame into, and wood side plates are symmetric about it. The outside faces of the post and the beam are flush at the corner, so when the post is wider than the beam the centre of the brace foot is half the difference off the centre of the post (still within its face): that small eccentricity, and the out-of-plane moment it puts on the post, is noted in the Lateral tab and is not included in the post checks. Neither detail changes silently: if the chosen one fails, the check says what to change. See Lateral checks in the reference for the equations and the values not verified against the 2022 code text.
