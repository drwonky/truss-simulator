# Controls

Mouse and touch controls for selecting, dragging nodes, panning and zooming.

> Selecting, dragging nodes, panning and zooming the 2D canvas: to be written in Phase 10.

## 3D view

The **2D / 3D** switch in the bottom right corner of the canvas turns the drawing into a 3D model of the whole building: the trusses, the walls, the roof, the foundation, and the bracing and connectors when the design has them. The choice is remembered for next time. While 3D is shown the 2D canvas is stopped, and switching back brings it back exactly as you left it (same zoom and position). If your browser or device has no WebGL, the app says so and stays in 2D.

The model is rebuilt after every change to the truss, loads or walls (a moment after you stop dragging a slider), so it always shows the current design:

- **Trusses**: the real boards, with the cut ends from the cut list, at the truss spacing along the building length. The first and last trusses sit at the gable ends, so a 40 ft building at 24 in has 21 trusses. Lumber is shown in warm wood tones (chords darker than webs), steel in grey-blue.
- **Stud walls**: bottom plate, studs at the stud spacing, double top plate, on all four walls. **Post and beam**: posts at the post spacing along both long walls (the end posts are the corner posts) with the beam on top, wood or steel. The outside faces of the posts and of the beams are flush at the corners (the beams run to the corner and the gable end beam fits between them with no gap); a post wider than its beam sits with its centre line half the difference inside the beam's. The post drawn is the one the building is built with: the gravity post, or the larger post the knee-braced frames need when wind or seismic is on (the Walls & Beams tab says which, under its verdict).
- **Foundation**: concrete grey below the grade plane, which is the reveal (top of concrete above grade) below the tops of the footings and posts. Sonotube piers are cylinders of the form diameter on their pad (a box) or bell (a cone); a continuous footing is the slab at the bottom with the stem wall up to the top of the concrete and a box for each pilaster; the steel base plate lies on the concrete and the post stands on the plate. Until the foundation design supplies footings, the view shows placeholders: a 16 in x 8 in strip footing under each stud wall, or a 24 in x 24 in x 12 in pad under each post.
- Selecting a member in the Results or Checks table highlights it in orange in 3D.

### Moving around

| | Mouse | Touch |
|---|---|---|
| Spin (orbit) | Left-drag | One finger |
| Zoom | Wheel, toward the cursor | Pinch |
| Pan | Right-drag, or Shift + left-drag | Two fingers |

The camera glides to a stop (damping). **Iso**, **Front** (the gable end), **Side** and **Top** jump to a preset view, and **Reset view** returns to the starting isometric view.

### Layers

The **Layers** button shows toggles for wall sheathing (semi-transparent, on; a stud wall is always sheathed, a post-and-beam wall only when you choose sheathing between the posts), roof covering (on), roof sheathing (the translucent boards, off by default), the foundation, bracing, connectors and the grade (the ground plane at the top of the foundation, z = 0).

The **Rebar** layer is off by default. Turn it on to see the reinforcing steel of every footing placed as built: the continuous bars at the top and the bottom with their lap splices (20 ft stock lengths), each stirrup at its real spacing and only over the zones where the schedule puts them, dowels and pilaster bars with their hooks, the pad mats, the vertical bars and ties of a tube pier, and the anchor rods with their heads and nuts. The bars are drawn at their real diameter in a rusty colour (anchor rods galvanized), with 3 in of concrete cover against the earth and 1.5 in against a form. While the layer is on the concrete of the footings turns translucent so the steel shows through; turn it off and the concrete is solid again. The bars come from the same layout as the Foundation tab side view and the report drawing, so the three always agree with the bar schedule. A bar group the layout cannot place is listed in the Foundation tab, not drawn.


### Roof covering

The **Roof** button opens a **Covering** selector and a **Colour** selector. The covering is drawn over the top chords of the whole building, following the truss profile (common gable, dual pitch, gambrel, mono, A-frame and the rest), including the overhang, with a ridge cap where a rising chord meets a falling one. Turn it off under **Layers > Roof covering** to see the trusses. The default is ribbed steel panels in galvalume; the choice is saved with the design and older designs open with the default.

- **Asphalt shingles** (charcoal, weathered wood, brown): 7/16 in OSB deck on the top chords with a canvas-drawn shingle texture on top (12 in tabs, 5 in exposure, tab slots and shadow lines).
- **Corrugated galvanized steel** (galvanized, galvalume, charcoal, barn red, forest green, white, brown): real sine-wave sheets, 2-2/3 in pitch and 1/2 in deep, corrugations running down the slope.
- **Ribbed steel panels** (same colours): R-panel / PBR style, trapezoidal major ribs 12 in on centre and 1-1/4 in tall, two minor ribs in each flat, 36 in coverage.

Steel sheets lie on the top chords with a 1/10 in clearance. The design does not model or check purlins, so none are drawn.

This is a picture only and changes no load. The roof dead load is set on the Loads tab. Typical values: asphalt shingles about 2 psf for one layer (ASCE 7 Table C3.1-1; heavier architectural shingles run to about 3 psf) plus OSB or plywood sheathing about 1.5 to 2.5 psf for 7/16 to 5/8 in; corrugated or ribbed steel about 1 to 1.5 psf (26 gauge steel is about 1.2 psf; check the manufacturer's data). Profile sizes are typical of the MBCI and Metal Sales R-panel and PBR data sheets and of 2-2/3 x 1/2 in corrugated sheet; manufacturers differ a little.

### Shake

**Shake** shows how the building sways in an earthquake. The ground moves under the building and the roof swings back and forth as a sine wave at the building's fundamental period; the walls rack, the posts and studs leaning more the higher they are, while the roof moves as one piece. The roof's travel is the computed seismic drift times the **Exaggeration** slider (20x by default; real drifts are fractions of an inch, far too small to see). Choose the **Direction** (across the span, or along the length) and the **Speed** (real time, or slowed down to see it). The line under the controls gives the period, the real drift and the drawn travel.

The button is disabled, with the hint "turn on seismic loads", until the design has seismic loads. It is a picture of the computed response, not a dynamic analysis.
