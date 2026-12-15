# Describing a truss

How the overall envelope (span, pitch, heel and overhang) and the node layout are defined. The templates follow the truss-industry (MiTek / TPI) way of describing a heel, so the numbers on your truss drawing can be typed in directly.

## Span, heel height and the bearing

- **Span** is out to out of the bearing walls, measured at the bottom edge of the bottom chord. On a drawing it is the distance between the two "dots" where the bottom edge of the bottom chord meets the outside face of each wall.
- **Heel height** is measured at the outside face of the wall, vertically from the bottom edge of the bottom chord to the top edge of the top chord. It is never less than the bottom chord depth (3.5 in for a 2x4): a smaller value is raised to it. A deeper top chord, or a lower pitch, can make the heel too shallow to reach the bearing; the heel height is then raised automatically so the chords still meet over the wall.
- **Bearing (wall plate) width** is the width of the wall plate under the truss (default 3.5 in, a 2x4 wall; 5.5 in for 2x6). The reaction of the wall acts at the centre of the plate, half this width inside the outside face. The same value is the bearing length of the bearing check on the Checks tab; there is one setting.
- The top edge of the top chord and the bottom edge of the bottom chord are the outline of the truss. The chord centre lines used for the analysis are those edges moved in by half the chord depth.

## The heel joint and the heel stub

The **heel working point** is where the centre line of the top chord meets the centre line of the bottom chord. It is usually a little outside the bearing centre (0.41 in inside the face for a 2x4 Fink at 6/12 with 3.5 in heel height, against 1.75 in for the bearing centre), and well outside it for a raised heel.

The support is placed on the bottom chord at the bearing centre, not at the heel joint. The piece of bottom chord between the heel joint and the bearing is the **heel stub** (BC.1 in a Fink). The vertical force that the top chord delivers at the heel reaches the wall through the stub as shear. Because the heel joint is pinned (see the Heel fixity setting), the shear acts over the distance e between the heel and the bearing and bends the bottom chord at the bearing by about R x e (1.34 lb-in per lb of reaction for the 2x4 Fink above). The longer the stub, the bigger the moment: a raised heel and a wide plate both lengthen it. The bending shows in the Results and Checks tables as moment in the bottom chord panel next to the heel.

The stub is part of the heel joint, not a member of its own. It is analysed (it carries the force and gives the bending in the bottom chord beside it) but it has no row of its own in the member check table, and the plate at the heel is sized for the forces that meet there. If the heel working point falls within 0.05 in of the bearing centre the two are the same node and there is no stub.

Because the support is at the bearing centre, the reactions are the loads carried between the bearing centres, and the Walls tab uses them as they are.

## Overhang

**Overhang** is the horizontal distance from the outside face of the wall to the end of the top chord tail. Tick **Different overhang on the right** to give the right side its own overhang (a truss that overhangs only one wall); otherwise both sides use the same value. With a raised heel the heel working point lies outside the wall face, so the overhang must be longer than that distance (plus a 1 in tail): the program says so if it is not.

## Mono and A-frame

On a mono truss the end post is centred over the bearing at the high end, so the high bearing is the high heel. An A-frame has no bottom chord: the heel is on the rafter centre line at the bearing centre, and is also the support (pinned at both ends).

## Web panel points

The web point positions on the Template tab are measured horizontally from the outside face of the wall, as percent of the half span, and the points sit on the chord centre lines. A drawing that dimensions its panel points from the wall face (79 in, 147.5 in, ...) is typed in as a percentage (79 / 168 = 47%).
