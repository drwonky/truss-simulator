# Getting started

A first walkthrough: open the simulator, pick a template, change a dimension, apply a load and read the results.

> To be written in Phase 10.

## Building design workflow

The truss is one part of a building. After the truss checks pass, the tabs to the right of Walls & Beams carry the design down to the ground. Work through them in this order; each one feeds the next, and the 3D view and the report follow along.

1. **Loads.** Add snow, live and dead loads, then switch on **Wind (ASCE 7-22)** and **Seismic (ASCE 7-22)** in the same tab. Both are off by default. Wind adds W cases to the truss and a wall pressure for the studs and posts; seismic gives the base shear and the seismic design category.
2. **Walls & Beams.** Choose stud walls or post and beam (open, with knee braces, or sheathed), wood or steel. With wind on, the studs and posts also check wind bending.
3. **Lateral.** The lateral system that resists the wind and earthquake push: shear walls (sheathed stud walls and sheathed post bays) or knee-braced frames (open post and beam), the roof diaphragm and the hold-downs. While wind and seismic are both off the tab asks you to switch them on.
4. **Foundation.** Concrete strength, soil and frost depth, then the footings that carry every reaction, the Simpson Strong-Tie connectors at the hold-downs, posts and truss bearings, and the steel base plate details. With wind and seismic off it still designs for the gravity loads.
5. **3D and the report.** The **3D** switch over the canvas shows the footings, bracing and connectors, and **Shake** moves the building at its seismic period when seismic loads are on. **Results** has the PDF and JSON downloads, with sections for the lateral system, the connectors and the foundation.

All of this is an educational model, not a sealed design: see [Limitations](/guide/limitations).
