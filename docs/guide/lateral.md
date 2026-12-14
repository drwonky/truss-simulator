# Wind and seismic (lateral system)

The trusses and walls carry the roof down to the ground. Wind and earthquakes also push the building sideways. The lateral design checks the parts that resist that push: the roof sheathing (the diaphragm), the walls and the anchors to the foundation.

## What resists the push

The roof sheathing spreads the sideways load to the four walls. Each wall gets half the load in its own direction: the long walls take the push along the building, and the gable end walls take the push across it. How a wall resists that load depends on how it is built.

- **Stud walls** are always sheathed. The sheathing (OSB or plywood nailed to the studs) makes each wall a **shear wall**.
- **Post and beam walls** have a selector on the Walls & Beams tab, **Walls between the posts**:
  - **Sheathed**: panels nailed to the posts, the beam and the sill make shear walls, as with studs. Each bay between posts is a shear wall segment.
  - **Open** (the default): there is nothing between the posts. Racking (the frame leaning into a parallelogram, also called lozenging) is resisted by **knee braces**: a short 45 degree brace at every post-to-beam corner, with gusset plates at each end.
- **Steel posts** are always treated as open, knee-braced frames. Steel framing with sheathing is not a listed light-frame system.

## The settings

Open **Lateral system** under the wall settings on the Walls & Beams tab.

| Setting | What it does |
|---|---|
| Shear wall sheathing | 7/16 in OSB, 15/32 in plywood or 19/32 in plywood. Thicker panels with bigger nails carry more. |
| Shear wall edge nailing | The nail spacing at the panel edges: 6, 4, 3 or 2 in. **Auto** picks the widest spacing that passes. The least nailing that passes is shown either way. |
| Openings | The share of each wall taken by doors and windows. Only the full-height wall at each end of the line counts. |
| Roof diaphragm | Unblocked or blocked roof sheathing (blocking between the trusses under the panel edges is stronger). |
| Knee brace leg | 24 to 36 in (default 30 in). A longer brace is less loaded but takes more room. |
| Knee brace size | Wood brace size, or **Auto** for the lightest that passes. Steel frames always pick the lightest HSS that passes. |

## The results

The lateral view shows the following:

- **The seismic system** and its factors R, Omega0 and Cd from ASCE 7-22 Table 12.2-1. It also says whether that system is permitted for your Seismic Design Category and height.
- **The load on each wall line**, wind against seismic, and which one governs.
- **Shear walls**: unit shear against the allowable value, the nailing, hold-down forces at the ends of each segment, the sill anchor bolt load, and the story drift.
- **Knee-braced frames**: brace force and checks, the gusset plates and their bolts or welds, the post (bending and compression together), the beam, and the drift.
- **The roof diaphragm**: unit shear against the table value, and its length to width ratio.
- **Notes**, and a list of **values not verified** against the code text.

Wind also bends the studs, and the posts of a sheathed wall, between the floor and the roof. When there is wind, the Walls & Beams tab adds a check of bending and compression together for them.

::: warning Open timber frames in seismic regions
Knee-braced timber frames resist earthquakes by bending of the posts, which is not very ductile. The closest system in ASCE 7 (timber frame, cantilever column, R = 1.5) is used. This means a large design force, and that system is not permitted in Seismic Design Categories D to F. The tool still checks the frames, but sheathing the walls is the usual answer.
:::

::: tip Steel posts
In Seismic Design Categories A to C, steel frames use "steel systems not specifically detailed for seismic resistance" (R = 3). In D to F, an ordinary moment frame (R = 3.5) is permitted only for one story, up to 65 ft, with a roof dead load of 20 psf or less (ASCE 7-22 12.2.5.6). The seismic detailing of AISC 341 is not checked.
:::

::: tip End wall beams in the 3D view
The gable end walls of a post and beam building are framed like the long walls: posts at the same spacing, a beam at the eave and knee braces. The lateral design does not size a separate end wall beam, so the 3D view draws the end beams with the same section as the long wall beam, between the long beams, and the end braces frame into them.
:::

See the [engineering reference](/reference/lateral-checks) for the formulas.
