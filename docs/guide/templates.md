# Choosing a template

How to pick a starting truss shape from the catalog (common, scissor, and other residential types) and adjust it.

> To be written in Phase 10.

## Common parameters

- **Span**: out to out of the bearing walls, measured at the bottom edge of the bottom chord.
- **Heel height**: at the outside face of the wall, from the bottom of the bottom chord to the top of the top chord (never less than the bottom chord depth; a smaller value is raised to it). A raised heel moves the heel working point outside the wall.
- **Bearing (wall plate) width** (default 3.5 in, 1.5 to 12): the width of the wall plate. The reaction acts at its centre, and it is the bearing length of the bearing check.
- **Overhang**, and **Different overhang on the right** with its own right overhang (not on the mono truss).

The model of the heel (heel working point, bearing, the heel stub) is in "Describing a truss". The web point positions below are measured horizontally from the outside face of the wall, as percent of the half span (the mono truss: of the span, from the low wall).

## Lumber for each part

Every template has three groups of lumber fields at the bottom of the Template tab: **Top chord**, **Bottom chord** and **Webs**. Each group has its own **Size** (default 2x4) and its own **Species / grade** (default Spruce-Pine-Fir No. 1/No. 2; Douglas Fir-Larch, Hem-Fir and Southern Pine No. 2 are also listed, and machine stress rated grades for Douglas Fir-Larch, Southern Pine and Spruce-Pine-Fir). Overhang tails count as top chord. For example, a 2x6 Southern Pine top chord over a 2x4 SPF bottom chord and webs is a normal choice.

Each of these groups (and **Lumber selection**, **Steel bracing**, **Steel cut list** and **Wood cut list**) has a **Reset to defaults** button in its heading, for example "Reset Top chord to defaults". It puts that group's fields (wood size and species / grade, steel tube size, wall, flat and grade, stock length, kerf, splices) back to the template's defaults, recomputes, and leaves every other group and the geometry alone.

The **Material & Connections** tab has the same button for its sections (**Bolt and plate settings**: joint type, bolt diameter, bolts per member and steel plate thickness; **Steel doubler plate**; **Heel fixity**), and the **Walls & Beams** tab for its material sections (see [Walls & Beams](/guide/walls)).

### Machine stress rated (MSR) lumber

MSR grades are listed as, for example, "Douglas Fir-Larch 2400f-2.0E MSR" (short form "DF 2400f-2.0E MSR" in the results tables). Grades from 1200f-1.2E to 2850f-2.3E (Douglas Fir-Larch also 900f-1.0E) are included for Douglas Fir-Larch, Southern Pine (1650f-1.5E and up) and Spruce-Pine-Fir. Fb, Ft, Fc, E and Emin come from NDS Supplement Table 4C. Fv, Fc-perp and the specific gravity G (used for bolts) come from the species group in the Table 4C footnote and depend on the E of the grade (for example Douglas Fir-Larch 2.0E: G 0.51, Fv 180, Fc-perp 670 psi). The size factor CF does not apply to MSR lumber, so it is 1.00 for every width; the repetitive member factor Cr applies as for other lumber. The lumber table of the report lists the grade, its values, CF and Cr automatically. Grades with a specific gravity assigned on the grade stamp (higher Fv and Fc-perp) are not included; the grade-stamp E and Ft must match the Table 4C values for the Fb.

Each member is analysed and checked with its own size and species: its own modulus of elasticity, design values and specific gravity. At a plate joint where different species meet, the plate check uses the lowest plate value of the members in each piece; at a bolted joint each member's own dowel bearing strength is used. The Results and Checks tables show the size and species / grade of each member (for example "2x6 SYP No.2"). Older saved settings that have a single chord size load as the same size for both chords.

### Choose lumber automatically

Instead of picking sizes and grades by hand, tick **Choose lumber automatically** at the top of the lumber fields: the program picks the cheapest size and grade of each role that keeps every member at or below a target CSI. See "CSI targets and choosing lumber automatically" in the Checks guide.

## Scissor

A scissor truss has bottom chords that slope up toward the middle, giving a vaulted ceiling. Set the top chord pitch and the (flatter) bottom chord pitch.

- **Webs** (3, 5, 7 or 9; default 5): the web members zig-zag at an angle between the top chord and the sloped bottom chord, like a Fink, plus the traditional vertical center post from the peak down to the bottom chord apex. The count must be odd: the post is what keeps the kinked bottom chord rigid. No other web is vertical.
- **Automatic web positions** (on by default): the classic W for 4 or 5 webs, evenly spaced panel points for other counts. The point fields always show the positions in use. Untick it to type your own **Web point** positions, in percent of the half span from the outside face of the wall, in order toward the middle (at least 5% apart); changing the web count resets them to the standard layout.

## Mono

A mono (shed) truss has a single slope, a vertical post at the high end, and angled webs.

- **High end**: left or right; the truss is an exact mirror image either way.
- **Webs** (2 to 9, default 5): the angled web members, not counting the end post. They zig-zag up from the low end between the top and bottom chords and always finish at the high bearing, where the end post (high bearing to peak) closes the pattern. With an odd count the first panel point is on the top chord, like a Fink; with an even count it is on the bottom chord. Only the end post is vertical.
- **Automatic web positions**: the standard layout, evenly spaced (with a slightly wider first gap for odd counts so the first web is not too flat). Untick it to type each **Web point**, in percent of the span measured from the outside face of the low wall, in order toward the high end (at least 5% apart). Changing the web count resets them.

## Dual-pitch

A dual-pitch truss is the low-slope "Florida" (cracker or hut style) roof: a flatter lower slope over the eave or porch that flares out, at a break, into a steeper upper slope. Defaults: 3/12 below the break, 6/12 above it, break at 35% of the run from the bearing. The **Lower pitch** must be flatter than the **Upper pitch** (the truss says so if it is not); for a steep lower slope and a flat upper slope use the Gambrel truss. Overhang tails continue the lower slope.

- **Break position**: percentage of the horizontal run from bearing to peak. A web always meets the top chord at the break, because the chord bends there.
- **Webs** (3 to 9, default 4): angled, Fink-style webs zig-zagging between the top chord and the bottom chord, starting at the break. Four webs make a W with its top point at the break; an odd count adds a vertical center post from the peak to the bottom chord. Six webs start on the bottom chord just before the break so that the zig-zag still ends at the peak. No other web is vertical.
- **Automatic web positions**: panel points evenly spaced from the break to the peak. Untick it to type each **Web point**, in percent of the half span from the outside face of the wall (the break keeps its own setting), in order, at least 5% apart. Changing the web count or the break resets them.

## Gambrel

A gambrel truss is the barn roof: a steep lower slope and a flat upper slope on each side, with a vertical knee post under each break that frames the loft. Defaults: 21/12 (about 60 degrees) below the break, 7/12 (about 30 degrees) above it, break at 35% of the run, which makes the two rafters about equally long. The **Lower pitch** must be steeper than the **Upper pitch**. The overhang defaults to none, because it follows the steep lower slope and would drop far below the bearing.

- **Webs** (4 to 9, default 6): the two vertical knee posts (break straight down to the bottom chord) count as two of them. The rest are angled and zig-zag from the knee posts to the peak: 4 webs are one diagonal per side from the foot of the knee post to the peak; 6 give a W between the break and the peak; 8 add another zig-zag. An odd count adds a vertical center post from the peak to the bottom chord. The knee posts and the center post are the only vertical webs.
- **Automatic web positions**: panel points evenly spaced from the knee posts to the peak. Untick it to type each **Web point**, in percent of the half span from the outside face of the wall, in order, at least 5% apart. Changing the web count or the break resets them.

## A-frame

An A-frame is two rafters meeting at the ridge, tied together by a horizontal collar tie, with **no bottom chord** (no ceiling tie). Defaults: 16 ft span, 12/12 pitch, 2x8 rafters and a 2x4 collar tie, with the collar at 67% of the height from the heel to the ridge (the upper third, as IRC R802.4.6 asks for collar ties). Pitch runs from 6/12 to 24/12 and the collar from 50% to 85%.

- **Rafters** use the top chord size and lumber. Each rafter is one continuous member through the collar joint, so it carries bending as well as axial force; a rafter pinned at the collar would be a mechanism.
- **Collar tie** is a web, so it uses the web size and lumber and is pinned at both ends (axial force only). The bottom chord fields are hidden because they are not used.
- **Supports**: with no ceiling tie the heels push outward, so both supports are pins that hold the heels in place horizontally. The reactions include that horizontal thrust (equal and opposite at the two heels), and the Walls tab states it as "Rafter thrust". The thrust is not checked there: the walls, or ties below the truss, must resist it.
- With the heels held, the stiff rafters act as a frame and the collar tie is pushed rather than pulled (compression), so the checks treat it as a column.
- **One heel free to slide** (off by default): when ticked, the right heel is a roller, so there is no outward thrust on the walls (the Walls tab thrust note disappears), the collar tie goes into **tension** and the rafters carry much more bending. Unticked, both heels are pinned and the walls fully resist the thrust (collar tie as a strut). The real structure lies between the two cases: walls and plates give partial restraint. With the defaults (2x8 rafters, 16 ft, 12/12) the sliding case is much more severe and does not pass the checks; use larger rafters or a lower span.
