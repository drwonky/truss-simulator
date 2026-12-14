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

The **Layers** button shows toggles for wall sheathing (semi-transparent, on; a stud wall is always sheathed, a post-and-beam wall only when you choose sheathing between the posts), roof sheathing (off by default), the foundation, bracing, connectors and the grade (the ground plane at the top of the foundation, z = 0).

### Shake

**Shake** shows how the building sways in an earthquake. The ground moves under the building and the roof swings back and forth as a sine wave at the building's fundamental period; the walls rack, the posts and studs leaning more the higher they are, while the roof moves as one piece. The roof's travel is the computed seismic drift times the **Exaggeration** slider (20x by default; real drifts are fractions of an inch, far too small to see). Choose the **Direction** (across the span, or along the length) and the **Speed** (real time, or slowed down to see it). The line under the controls gives the period, the real drift and the drawn travel.

The button is disabled, with the hint "turn on seismic loads", until the design has seismic loads. It is a picture of the computed response, not a dynamic analysis.
