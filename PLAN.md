# Roof Truss Simulator — Implementation Plan

An interactive, browser-based simulator for residential roof trusses. A user describes a truss
(pitch, span, overhang, web layout, connection type), applies loads (snow, live, dead, solar), and sees
member forces in a table, stresses as a color map, and an exaggerated, animated deflected shape —
all drawn in a cel-shaded, hand-sketched style.

> **Scope note.** This is an educational and exploratory tool, not a substitute for sealed truss
> designs (TPI 1 / ANSI, IRC R802, IBC 2303.4). The UI must say so.

---

## 1. Key architectural decision: two engines, one model

A JavaScript game physics engine (Matter.js, Rapier, Planck/Box2D) simulates **rigid bodies with
constraints**. It cannot give accurate axial forces, bending moments or small elastic deflections in a
wooden truss — joint constraints are solved iteratively, are springy by design, and are never
"converged" in the engineering sense. So the plan splits responsibilities:

| Concern | Engine | Why |
|---|---|---|
| Member forces, stresses, deflections, reactions | **Own 2D finite element solver** (direct stiffness method, TypeScript) | Exact, deterministic, fast (a truss is ~20–60 DOF; a solve takes well under 1 ms) |
| Rendering, animation, particles, input, scene management | **Phaser 3** (WebGL/Canvas game engine) | Mature scene and tween system, particles, cameras, post-FX pipelines for the cel/sketch look |
| Physical "world" props: falling snow, a walking person, a panel being set down, later wind, debris, rain | **Matter.js** (built into Phaser) | Gives props believable motion; contact forces from props are turned into **loads** on the FEA model |

The FEA model is the source of truth. The physics engine never decides how the truss behaves; it
decides *where loads are and how big they are*, and hands them to the solver every frame (or on change).
That same seam is how environmental simulation plugs in later (section 9).

Alternative considered: **Rapier 2D (WASM)** instead of Matter.js — more accurate and faster, worth
swapping in if environmental simulation becomes heavy (wind-driven particles, many snow bodies). The
`PhysicsWorld` interface (section 3) keeps this a drop-in change.

**Stack:** TypeScript, Vite, Phaser 3, Matter.js (via Phaser), Vitest for tests, no UI framework
required for the input panel (plain TS + lit-html or Preact if forms grow; decide in Phase 1).

---

## 2. Page layout

```
┌──────────────────────────────────────────────────────────┐
│  CANVAS (Phaser)                          ~60% height   │
│  truss drawing · stress colors · deflection · props     │
│  overlay: legend, scale, play/pause, exaggeration ×     │
├──────────────────────────────────────────────────────────┤
│  INPUT / RESULTS (tabs)                   ~40% height   │
│  [Template] [Geometry] [Webs] [Supports] [Material &    │
│   Connections] [Loads] [Results table] [Checks]         │
└──────────────────────────────────────────────────────────┘
```

- Resizable split (drag bar). Canvas re-fits the truss on resize.
- Clicking a member in the canvas highlights its row in the results table, and vice versa.
- Units: imperial by default (ft-in, lb, psf, psi), metric toggle. All internal math in a single
  consistent system (inches and pounds), converted only at the UI edge.
- Rendering is strictly 2D (one truss in elevation). No 3D renderer is planned.

### 2.1 Desktop-first, touch-capable input

The app targets desktop browsers first but must be fully usable with touch (tablets, touch laptops).
All input goes through **Pointer Events** (mouse, pen and touch share one code path; Phaser's
multi-pointer input on the canvas).

| Action | Mouse / keyboard | Touch |
|---|---|---|
| Pan canvas | Middle-drag or space+drag | One-finger drag on empty space |
| Zoom | Wheel | Pinch |
| Select member/node | Click | Tap |
| Move node | Drag | Drag (after selection, to avoid accidental moves) |
| Context menu (add load, set support, delete) | Right-click | Long-press (500 ms) |
| Place/move a load or solar array | Drag from palette | Drag from palette |
| Fine numeric change | Arrow keys, typed value | Stepper buttons, typed value |
| Fit to view | `F` | Double-tap |

Rules: hit targets at least 44 × 44 CSS px (canvas pick radius grows on touch input), snapping for
node drags (grid, chord percentage, pitch angles), undo/redo with visible buttons (not
keyboard-only), no hover-only information (tooltips also open on tap), numeric inputs use
`inputmode="decimal"`. Below ~900 px width the input tabs become a horizontally scrolling tab strip
and the split bar has a large touch handle. Playwright runs touch-emulation tests for each
interaction.

---

## 3. Module layout

```
src/
  model/          Truss data model (nodes, members, supports, joints, materials) + JSON schema
  geometry/       Builds node coordinates from parametric descriptions (pitch, span, %, angles)
  templates/      Truss catalog — each template is a function(params) -> TrussDefinition
  loads/          Load cases, load combinations, area-load -> panel-point/member-load conversion
  solver/         2D frame/truss FEM: assembly, boundary conditions, solve, recovery
  checks/         Wood design checks (NDS-style): axial, bending, combined (CSI), deflection limits
  physics/        PhysicsWorld interface + Matter.js adapter; props (snow, person, panels)
  environment/    (later) wind, thermal, moisture, creep, seismic — all as LoadProviders
  render/         Phaser scenes, sketch stroke renderer, toon shading, stress color map, animation
  ui/             Input panel tabs, results table, serialization (save/load/share URL)
  units/          Unit parsing/formatting ("12'-6 1/2\"", "4/12", "30 psf")
tests/            Solver verification against hand calculations and textbook cases
```

Data flow:

```
TemplateParams ─► geometry ─► TrussModel ─► (loads + LoadProviders) ─► solver ─► Results
                                   ▲                    ▲                          │
                                 UI edits          PhysicsWorld props              ▼
                                                                    checks ─► table / render / animation
```

---

## 4. Describing a truss

### 4.1 Overall geometry (the "envelope")

| Parameter | Example | Notes |
|---|---|---|
| Span | `28'-0"` | Out-to-out of bearing walls (bottom chord length) |
| Top chord pitch | `6/12` | Rise per 12 run; also accept degrees |
| Pitch break | `at 40% of run → 12/12` | Optional; any number of segments (gambrel, mansard, dual-pitch) |
| Bottom chord pitch | `3/12` | Non-zero → scissor / vaulted truss |
| Heel height | `3.5"` or energy heel `12"` | Vertical at the bearing |
| Overhang (rafter tail) | `24"` horizontal | Per side; left/right independent |
| Symmetry | symmetric / asymmetric / mono | Asymmetric allows different left/right pitch and peak location |
| Lumber | chords 2x4, webs 2x4 | Per member group, overridable per member |
| Spacing | `24" o.c.` | Converts area loads (psf) to line loads (plf) |

### 4.2 Nodes: a small, parametric description language

Nodes are named and defined relative to things already known, so a template re-flows when span or
pitch changes. Supported node definitions:

```
heelL        = support(left)
peak         = apex
bcMid        = onChord(bottom, 50%)            # percentage along a chord
tc1L         = onChord(topLeft, 33.3%)
tc2L         = onChord(topLeft, 6'-0")          # absolute distance along chord from its start
w1           = onChord(bottom, from=heelL, 8'-0")
p            = intersect(ray(bcMid, 60°), chord(topLeft))   # angle from a node to a chord
q            = intersect(line(tc1L, bcMid), line(peak, heelL))
k            = at(x=10'-0", y=4'-0")            # explicit coordinate, escape hatch
```

Members connect named nodes:

```
web  W1: tc1L - bcMid   section=2x4
web  W2: bcMid - peak
chord TC: heelL - tc1L - peak       # a chord is a continuous chain (see 6.1)
```

The UI offers a **form view** (rows of node and member definitions with dropdowns) and a **text view**
(the DSL above), kept in sync. Users can also drag a node in the canvas; dragging converts its
definition to the nearest equivalent (keeps `onChord` as a percentage, otherwise becomes `at`).

### 4.3 Supports (bearings)

- Any number of bearings at nodes on the bottom chord (or at a heel). Each is **pin** (x+y fixed) or
  **roller** (y only). Default: pin at left heel, roller at right heel.
- Interior bearing (e.g. a load-bearing wall at 40% of span) is just another support, placed by
  percentage or distance; the geometry builder inserts a node there if needed.
- Bearing width is recorded for the bearing-crushing check (perpendicular-to-grain).
- Uplift is reported (negative reaction) — matters once wind is added.

### 4.4 Connections: nail plates vs. bolted

The connection type changes both the **structural model** and the **checks**:

| | Metal-plate-connected (MPC) | Bolted |
|---|---|---|
| Web-to-chord joints | Pinned (rotational spring option for "semi-rigid") | Pinned |
| Chord continuity at panel points | Continuous chord through the joint | Continuous if the chord is one piece; otherwise a pinned splice |
| Splices | Plate splice, assumed partial moment continuity | Bolted splice, pinned |
| Slip | Negligible | Bolt-hole slip modelled as a short axial spring (adds deflection) |
| Plate/bolt display | Gusset plate drawn as a sketched toothed rectangle | Bolt circles + optional side plates |
| Joint check | Plate area/lateral resistance (simplified) | Bolt count × per-bolt capacity, edge/end distance warnings |
| Visual | Plates colored by joint utilization | Bolts colored by utilization |

Connections are stored per joint, with a truss-wide default, so mixed assemblies are possible.

### 4.5 Nail plate capacity and limitations

**Two different products are often both called "nail plates":**

1. **Truss connector plates** (gang-nail plates, e.g. MiTek MT20, 20 gauge): pressed into both
   faces of the joint by hydraulic press in a truss plant. They carry engineered, tested design
   values from ICC-ES evaluation reports (MiTek: ESR-1988), under ANSI/TPI 1. **This is what the
   simulator models as "nail-plated".**
2. **Mending / tie plates** (hardware-store plates such as Simpson TP35, TP37, TP45, TP57: 20 gauge,
   hand-nailed with 8d nails). Simpson's own data describes them as **not load rated**, so they have
   no capacity the simulator can use.

**How the simulator treats each:**

- *Truss connector plate*: full joint check (below).
- *Mending/tie plate*: offered only as a **"field repair (unrated)"** connection type. The joint is
  modelled as pinned with **zero rated capacity**, and every member through it is flagged: "No
  published capacity — truss repairs need an engineered repair detail from the truss designer."
  It is never allowed to "pass".
- *Bolted*: as in 4.4.

**Truss plate checks (TPI 1 method, simplified).** A plate at a joint is checked four ways; the
joint's utilization is the worst of them, and the plate is colored by it in the canvas:

| Check | What fails | Value used | Depends on |
|---|---|---|---|
| Lateral resistance (tooth holding) | Teeth pull out of the wood | lb per in² of plate contact area per member, per plate | Species, and angle of load to grain and to plate (AA/EA/AE/EE) |
| Tension | Steel tears across the plate | lb per inch of plate width, per pair | Plate orientation (0° or 90°) |
| Shear | Steel shears along the joint line | lb per inch of shear line, per pair | Angle of shear line to plate (0°–150°) |
| Combined shear + tension | Interaction at splices and heels | Interaction equation | — |

**Lateral resistance, MT20, hydraulic-platen embedment (lb/in²/plate), from the current ESR-1988 as
returned by search (verify against the report before release; an older revision lists different
values, e.g. Southern Pine 266/220/183/177):**

| Species | AA | EA | AE | EE |
|---|---|---|---|---|
| Southern Pine | 244 | 192 | 171 | 178 |
| Douglas Fir-Larch | 248 | 203 | 170 | 171 |
| Spruce-Pine-Fir | 206 | 162 | 125 | 122 |
| Hem-Fir | *to transcribe* | | | |

AA = plate and grain both parallel to load; EA = plate perpendicular, grain parallel;
AE = plate parallel, grain perpendicular; EE = both perpendicular. Values in between are
interpolated (Hankinson-style) by angle.

**Tension and shear steel values (lb/in per pair):** could not be read cleanly from the report
through search. **These must be transcribed from ESR-1988 Table 2 in Phase 7.** Until then the
data file holds them as `null` and the joint check reports "steel check unavailable" rather than
guessing.

**Limitations the model enforces or warns about:**

- Plates must be **in identical pairs on both faces** of the joint; a one-sided plate is rejected.
- Design values assume **lumber at ≤ 19% moisture content**; a "wet service" toggle applies
  TPI 1 wet-service reductions.
- **Fire-retardant-treated lumber** needs the plate maker's reduction factors; the app flags FRT as
  "not supported" until those are added.
- **Heel joints** at low pitch get TPI 1's heel-joint reduction factor (lower pitch, larger
  reduction); formula to be transcribed from TPI 1 with the steel values.
- Only plate area that is **embedded in sound wood** counts: area outside the member, over the joint
  gap, or within the edge/end distances is excluded. The plate is drawn on the joint, and the
  counted area per member is computed from that geometry.
- Plates are **sized automatically** from a standard size list (e.g. 2x4, 3x5, 4x6 … in inches) to
  the smallest that passes, or the user picks a size and gets a pass/fail.
- Load-duration factors from the lumber checks are applied the same way to plate lateral values.

**Data and extensibility:** each plate product is one JSON record in `src/data/plates/` (product,
gauge, steel grade, lateral table by species, tension/shear tables, the report it came from, its
revision date). Other makers' plates (Alpine, Eagle Metal, etc.) are added as new records. The
mending-plate entries carry `rated: false`.

---

## 5. Truss catalog (templates)

Each template is `(params) => TrussDefinition` and exposes only the knobs that make sense for it
(e.g. Fink has panel-point percentage; scissor adds bottom pitch).

| Template | Typical use | Distinguishing knobs |
|---|---|---|
| King post | Short spans (< 20') | — |
| Queen post | 20–28' | Post locations (%) |
| Fink (W) | The common residential truss | Web panel point % |
| Double Fink | Long spans | — |
| Howe | Heavier loads | Number of panels |
| Pratt | | Number of panels |
| Fan | | Number of fan webs |
| Scissor | Vaulted ceilings | Bottom chord pitch |
| Vaulted parallel-chord / cathedral | Fully vaulted ceiling | Depth |
| Mono (shed) | Lean-to, additions | Single pitch, high-end height |
| Dual-pitch (pitch break) | Gambrel-like profiles | Break location, upper/lower pitch |
| Gambrel | Barn/attic | Two pitches, knee locations |
| Attic (room-in-attic) | Bonus room | Room width/height, floor live load |
| Raised heel / energy heel | Insulation depth | Heel height |
| Flat / parallel chord (Pratt/Warren) | Low-slope | Depth, panel count |

Picking a template fills every tab; any value can then be edited. "Save as custom template" stores
the user's definition (localStorage now; file export/import as JSON; shareable URL hash).

---

## 6. Structural analysis

### 6.1 Element model

Real trusses are not pure pin-jointed: chords run continuously through panel points and carry
bending from loads applied *between* panel points (roof sheathing, ceiling drywall). The model:

- **Chords** = 2D Euler-Bernoulli **frame elements** (3 DOF per node: u, v, θ), continuous through
  panel points, split at every node.
- **Webs** = frame elements with **moment releases at both ends** (effectively axial-only).
- **Joints** = pinned or rotational springs (semi-rigid MPC option); bolt slip as axial springs.
- Each chord segment is sub-divided into a few elements so mid-panel bending and the deflected
  shape render smoothly.
- Section properties from dimension lumber actual sizes (2x4 = 1.5" × 3.5", etc.); E from species
  and grade (SPF, SYP, DF-L, Hem-Fir; No. 2 default, MSR options).

### 6.2 Solver

1. Assemble global stiffness `K` (dense or skyline; size is tiny).
2. Apply supports (pin/roller), joint releases and springs.
3. Solve `K·d = F` (Cholesky / LDLᵀ; fall back to LU with a mechanism detector).
4. Recover per-element end forces: axial N, shear V, moment M, plus M(x) along each element for
   distributed loads.
5. Report reactions, nodal displacements, member forces.
6. **Stability check**: a singular/ill-conditioned `K` means the user's web layout is a mechanism —
   highlight the unrestrained node(s) in the canvas instead of failing silently.

Linear static analysis is enough for the core. Optional later: P-Δ (geometric stiffness) for
slender compression chords, and buckling eigenvalues to show the first buckling mode as an animation.

### 6.3 Results shown in the table

Per member: name, type (TC/BC/web), length, section, **axial force (T/C, lb)**, max moment (in-lb),
max shear, axial stress fc/ft, bending stress fb, **combined stress index (CSI)**, governing load
combination, pass/warn/fail. Per node: displacement (in). Per support: reactions Rx, Ry (uplift
flagged). Summary: max deflection vs. limits (L/240 live, L/180 total, configurable). Table is
sortable, and exportable to CSV.

### 6.4 Design checks (simplified NDS)

- Tension: `ft = N/A ≤ Ft'`
- Compression: `fc ≤ Fc'` with column stability factor Cp (effective lengths: chords braced by
  sheathing out-of-plane, panel length in-plane)
- Bending and combined axial+bending interaction → CSI (the number truss designers expect)
- Bearing (perpendicular to grain) at supports
- Adjustment factors: load duration CD (snow 1.15, construction/roof live 1.25, dead 0.9),
  repetitive member Cr, size factor CF
- Joint checks per 4.4

### 6.5 Built-in lumber data

The app ships with built-in design values; users choose from the list and do not enter raw
properties. Initial set (reference design values for 2"–4" thick dimension lumber, NDS Supplement
Tables 4A/4B/4C, psi; **transcribe and verify against the current NDS Supplement during
Phase 7**, as values are revised between editions):

| Species / grade | Fb | Ft | Fv | Fc⊥ | Fc | E | Emin |
|---|---|---|---|---|---|---|---|
| Spruce-Pine-Fir No. 2 | 875 | 450 | 135 | 425 | 1150 | 1,400,000 | 510,000 |
| Douglas Fir-Larch No. 2 | 900 | 575 | 180 | 625 | 1350 | 1,600,000 | 580,000 |
| Hem-Fir No. 2 | 850 | 525 | 150 | 405 | 1300 | 1,300,000 | 470,000 |
| Southern Pine No. 2 (2x4) | 1100 | 675 | 175 | 565 | 1450 | 1,400,000 | 510,000 |
| MSR 1650f-1.5E | 1650 | 1020 | — | — | 1700 | 1,500,000 | 762,000 |
| MSR 2100f-1.8E | 2100 | 1575 | — | — | 1875 | 1,800,000 | 915,000 |

Default: **SPF No. 2** for chords and webs (the most common residential truss lumber), with
Southern Pine No. 2 as the default when a Southeast US snow region is selected. Size factor CF is
applied per section for the visually graded species (2x4: Fb/Ft 1.5, Fc 1.15; 2x6: 1.3/1.1;
2x8: 1.2/1.05; 2x10: 1.1/1.0; 2x12: 1.0/1.0). Southern Pine values are already size-specific
(CF = 1.0), so each record stores per-width values rather than one number. Sections offered:
2x3, 2x4, 2x6, 2x8, 2x10, 2x12 at actual dressed sizes.

Data lives in `src/data/lumber/*.json`, one file per species group, validated by a schema at load
time (see section 9.1 for how more species are added).

---

## 7. Loads

All loads are entered as user-friendly quantities and converted to element loads using the truss
spacing.

| Load | Input | Applied as |
|---|---|---|
| Top chord dead (TCDL) | psf, default 10 | Uniform on top chord (along slope) |
| Bottom chord dead (BCDL) | psf, default 10 | Uniform on bottom chord |
| **Snow** | psf, e.g. 30 (on horizontal projection), or a regional preset (7.1); optional unbalanced case | Uniform on top chord, horizontal projection; unbalanced = windward reduced, leeward increased |
| Roof live (Lr) | psf, default 20 | Uniform on top chord, horizontal projection |
| **Person (live)** | 250–300 lb point load, position along chord | Concentrated load; animated walking (section 8) |
| Attic / storage live | psf over a bottom chord region | Uniform on bottom chord segment |
| **Solar panels (aux. dead)** | psf over a region, or N panels × lb each with rack attachment points | Uniform segment load, or point loads at attachment locations; panel arrays can be placed by drag |
| Custom point / line load | magnitude, direction, location | As given |

### 7.1 Snow input: one number, with US regional presets

Snow stays a single **design roof snow load in psf**, applied on the horizontal projection. No
exposure, thermal, importance or slope factors are exposed. A "Region" dropdown fills in a typical
value, which the user can always overwrite:

| Preset region (illustrative) | Default roof snow, psf |
|---|---|
| Gulf Coast, Florida, Southern California, Hawaii — no snow | 0 (roof live load 20 psf governs) |
| South / Southwest lowlands | 10 |
| Mid-Atlantic, Pacific Northwest lowlands | 20 |
| Lower Midwest, Ohio Valley, Northeast coast | 25 |
| **Standard 30 psf** (common residential design value; **default selection**) | 30 |
| Upper Midwest, interior New England, Great Lakes | 35 |
| Northern New England, northern Great Lakes snow belts | 50 |
| Mountain / high elevation | 70 (site-specific — prompt to check locally) |
| Custom | user enters psf |

The values are the code's simplified flat-roof relationship, roof snow ≈ 0.7 × ground snow with
the other factors at 1.0, applied to representative ground snow loads for each region. Notes:

- The UI labels these as **typical starting points, not code values for a site**; the local
  building department's design snow load governs. ASCE 7-22 changed ground snow maps to
  site-specific values, so a region can only ever be an approximation.
- Snow and roof live load are not combined with each other: the load combinations take the larger
  (section below). This is why "no snow" regions still get a 20 psf roof load.
- The preset table is data (`src/data/snow-regions.json`): adding regions, other countries, or a
  more detailed state/county table later is a data change, not a code change. A future version can
  swap in a full "ground snow + factors" calculator behind the same `SnowLoadSource` interface
  without changing the rest of the app.

**Load cases and combinations.** Each load belongs to a case (D, Lr, S, L, W later). Combinations
follow ASD (ASCE 7) by default — e.g. `D`, `D + L`, `D + (Lr or S)`, `D + 0.75L + 0.75(Lr or S)` —
editable. The solver runs every combination (cheap) and the table shows either a chosen combination or
the **envelope** (governing value per member). The canvas shows the selected combination.

**Moving loads.** For the walking person, the solver re-solves at each position (or uses
superposition of a precomputed unit-load influence response for speed), and the table can show the
**peak** member forces over the walk.

---

## 8. Visualization and animation

### 8.1 Cel-shaded sketch aesthetic

- **Stroke renderer**: every line is drawn as 2–3 slightly jittered, overshooting passes with
  varying width (a seeded RNG so lines don't "boil" every frame unless we want them to). Members are
  drawn as lumber outlines (true depth), not stick lines.
- **Cel shading**: flat fills with 2–3 quantized tones per member (base, shadow, highlight), a bold
  dark outline, and a hatch texture for the shadow band. Implemented as a Phaser post-FX / custom
  WebGL pipeline (quantize + outline + paper-grain overlay), with a Canvas fallback.
- **Paper background**: subtle grain, faint construction grid in pencil.
- **Labels**: handwritten-style font for dimensions, member names, force values.
- Optional "boil" toggle: lines re-jitter a few times per second for a lively hand-animated feel.

### 8.2 FEA visualizations

- **Stress color map**: member fill colored by utilization (CSI), on a perceptually ordered,
  color-blind-safe scale (cool → warm), with a separate mode for **tension vs. compression** (two
  hues, intensity = magnitude). Quantized into cel bands to fit the art style. Legend in the corner.
- Along-member gradient for chords (bending stress varies along the panel).
- **Deflected shape**: exaggeration slider (1× – 500×, auto default so max deflection ≈ 5% of span),
  ghost of the undeformed truss drawn in light pencil underneath. Chords drawn as curves using the
  element shape functions, not straight lines between nodes.
- Optional overlays: force arrows at loads, reaction arrows, axial force labels on members, moment
  diagram along chords, tension/compression glyphs (arrows pointing out/in).

### 8.3 Animation

- **Load ramp**: on "Apply", loads tween from 0 → 100% and the truss deflects and changes color
  smoothly (linear analysis scales directly, so this is free).
- **Snow**: snow particles fall (Matter.js bodies or particle emitter), pile up on the top chord as
  a sketched snow layer whose depth tracks the psf; load ramps as it accumulates.
- **Walking person**: a sketched figure walks up and down the top chord; the point load follows,
  the truss responds in real time; peak values captured.
- **Solar install**: panels are lowered onto the roof and "settle"; dead load steps in.
- **Mode/buckling playback** (later): oscillate the first buckling or vibration mode.
- **Failure preview**: members over CSI 1.0 pulse/shake; optional "what breaks first" sequence.
- Timeline controls: play/pause, speed, scrub.

---

## 9. Extensibility for environmental simulation

Everything that produces load implements one interface, so new environmental effects slot in without
touching the solver:

```ts
interface LoadProvider {
  id: string;
  loadCase: LoadCaseId;               // D, L, Lr, S, W, T, E ...
  update(dt: number, world: PhysicsWorld, model: TrussModel): void;
  loads(model: TrussModel): ElementLoad[];   // nodal / distributed / thermal
  render?(scene: SketchScene): void;
}

interface PhysicsWorld {             // Matter.js today, Rapier tomorrow
  addBody(...), step(dt), contacts(): Contact[], ...
}
```

Planned providers, in rough order:

1. **Wind** (ASCE 7 components & cladding / MWFRS simplified): pressure on each roof surface,
   windward/leeward, uplift — with animated streamlines. Needs the uplift and reversal checks
   already in place.
2. **Drifting/sliding snow**: snow mass redistribution over time; unbalanced loading emerges.
3. **Rain/ponding** on low-slope trusses (deflection-dependent load → iterate).
4. **Thermal and moisture**: element initial strains; wood shrinkage effects at joints.
5. **Creep / long-term deflection**: time-dependent multiplier on dead-load deflection (NDS Kcr).
6. **Seismic**: lateral inertial loads from roof mass.
7. **Time-of-year scenario**: a "season" scrubber that drives snow, wind, temperature together.

The solver also accepts **element initial strains** and **support settlements** from day one so
thermal/moisture/settlement effects need no solver changes.

### 9.1 Extensibility rules (apply to the whole codebase)

Every part that is likely to grow is a **registry** of self-describing entries. Adding a new one
means adding a file and registering it; nothing else changes.

| Extension point | Registry | An entry provides |
|---|---|---|
| Truss templates | `templateRegistry` | id, name, thumbnail, parameter schema (drives the form automatically), `build(params)` |
| Lumber species/grades | `lumberRegistry` (JSON) | species, grade, per-size design values, CF rules, metadata (source, edition) |
| Snow regions | `snowRegionRegistry` (JSON) | id, label, psf, notes |
| Load types | `loadTypeRegistry` | load case, input schema, `toElementLoads()`, glyph renderer |
| Load providers (physics/environment) | `loadProviderRegistry` | the `LoadProvider` interface above |
| Connection types | `connectionRegistry` | joint stiffness model, capacity check, renderer (nail plate, bolted; later screws, hangers) |
| Design checks / code editions | `checkRegistry` | check function, applicability, code edition label |
| Load combinations | `comboSetRegistry` | named sets (ASCE 7 ASD, LRFD, custom) |
| Visualization modes | `vizModeRegistry` | color-map function + legend (CSI, T/C, axial, bending, deflection) |
| Element types | `elementRegistry` | stiffness matrix, fixed-end forces, recovery (frame, truss bar, spring) |

Supporting rules:

- **Forms are generated from schemas** (parameter schemas on templates, loads, connections), so a
  new entry gets its UI for free.
- **Saved files are schema-versioned** with migration functions (`v1 → v2 → …`), so older saved
  trusses keep opening after the model changes.
- **Pure core, thin shell**: `model`, `geometry`, `loads`, `solver`, `checks` have no DOM, Phaser or
  physics-engine imports. They run in Node for tests and can move to a Web Worker if needed.
- **Adapters at the edges**: Phaser and Matter.js sit behind `Renderer` and `PhysicsWorld`
  interfaces, so swapping either (e.g. Matter.js → Rapier) touches one adapter.
- **Data with provenance**: every built-in table (lumber, snow, combinations) records its source
  and edition, shown in the UI, so values can be updated when codes change.

---

## 10. Persistence and sharing

- Truss definitions are plain JSON (schema-versioned): geometry params, node DSL, members,
  supports, connections, materials, loads, combinations.
- Save/load to localStorage, export/import JSON file, share via compressed URL hash.
- Export: PNG of the canvas, CSV of the results table, optional PDF summary sheet.

---

## 11. Testing and regression strategy

Correctness matters more than visuals. Tests are written alongside every phase (a phase is not done
until its tests are in CI), and Phase 9 completes the suite and closes the gaps. The goal: any
change that alters a computed number, a saved-file format, or what the user sees is caught
automatically before it merges.

### 11.1 Test layers

| Layer | Tool | Covers |
|---|---|---|
| Unit | Vitest | Units parsing/formatting, node DSL parser, geometry builder, element stiffness matrices, load conversion, each design check, registries |
| Solver verification | Vitest | Results against hand calculations and closed-form answers (11.2) |
| Golden-master regression | Vitest snapshots of JSON results | Every catalog template × a standard set of load cases: member forces, moments, reactions, deflections, CSI, joint checks |
| Property-based | fast-check | Random valid trusses: equilibrium holds, symmetric trusses give symmetric results, loads scale results linearly, rigid-body moves change nothing |
| Data validation | Vitest + JSON Schema | Every lumber, plate, snow-region and template record matches its schema; required provenance (source, edition) present |
| Save-file compatibility | Vitest | A frozen library of saved files from each schema version opens, migrates and gives the same results |
| Component / UI | Vitest + Testing Library | Schema-generated forms, input validation, results table sorting/CSV export, canvas↔table selection |
| End-to-end | Playwright (desktop Chromium + touch emulation) | Pick template → edit → apply loads → read table; drag a node; pinch-zoom; long-press menus; undo/redo; save/load/share URL |
| Visual regression | Playwright screenshots | Each template in each visualization mode, with a fixed random seed so sketch lines are repeatable; small pixel tolerance |
| Performance | Vitest bench + Playwright traces | Solve time per template, frames per second during the walking-person animation; fail on a significant slowdown versus the stored baseline |
| Accessibility | axe-core in Playwright | Input panel and results table |

### 11.2 Solver verification cases

- Hand-calc cases: king post and Fink under symmetric uniform load (method of joints), axial forces
  within 0.1%.
- Statically indeterminate cases (interior bearing, continuous chords) vs. a reference frame
  analysis program, results stored as fixtures with the inputs that produced them.
- Simple-beam and cantilever checks for frame elements (closed-form deflection/moment).
- Equilibrium on every solve: Σ reactions = Σ applied loads (also a debug assertion in the app).
- Mechanism detection: remove a web → instability reported, never NaNs.
- Geometry builder: pitch break, scissor, asymmetric, overhang lengths, heel heights.
- Design checks: worked examples for tension, compression with column stability, combined
  bending + axial, bearing, and plate checks, each with the expected numbers written out.

### 11.3 Regression rules

- **CI on every push and pull request** (GitHub Actions): type check, lint, unit, verification,
  golden-master, data validation, save-file compatibility, then E2E and visual tests.
- **Golden-master changes are never silent**: updating a stored result needs an explicit
  `npm run test:update-golden`, and the pull request must show the numeric diff (old vs. new per
  member) so a reviewer can see why the numbers moved.
- **Every bug fix adds a test** that failed before the fix.
- **Coverage floor**: 90% lines for `model`, `geometry`, `loads`, `solver`, `checks`; 70% overall;
  CI fails if coverage drops.
- **Data changes are tested like code**: changing a lumber or plate value re-runs every golden
  master that uses it and shows the effect.

---

## 12. Documentation

Like tests, documentation is updated in every phase, and Phase 10 completes and reviews it.

| Document | Audience | Contents |
|---|---|---|
| **User guide** (in-app help + web pages) | Users | Getting started, choosing a template, describing a truss, node language reference, supports, connections, loads and presets, reading the results table and colors, touch and mouse controls, saving and sharing, limitations and the "not for construction" notice |
| **Engineering reference** | Users who want to check the math | Element model, assumptions, load conversion, load combinations, every design check with its formula and code reference, plate checks, data sources and editions, verification results (generated from the test suite) |
| **Data reference** | Maintainers | Lumber, plate and snow-region tables as published, with sources; how to update for a new code edition |
| **Developer guide** | Contributors | Architecture, module boundaries, build/run/test commands, coding standards |
| **Extension guides** | Contributors | Step-by-step for each registry: adding a truss template, lumber species, plate product, load type, connection type, design check, visualization mode, environmental load provider |
| **API docs** | Contributors | Generated from TypeScript doc comments (TypeDoc) for the core modules |
| **Saved-file format** | Integrators | JSON schema per version and the migration history |
| **Changelog** | Everyone | Per release, including any change to computed results |

Docs live in `docs/` as Markdown, built into a static site (VitePress) and deployed with the app.
CI checks that docs build, links are valid and code samples compile; the verification tables in the
engineering reference are generated from test results so they cannot drift from the code.

---

## 13. Phased delivery

Every phase's definition of done includes: its tests in CI (section 11) and its user and developer
docs updated (section 12).

| Phase | Deliverable | Done when |
|---|---|---|
| **0. Scaffold** | Vite + TS + Phaser project, split-pane layout, registries skeleton, CI pipeline, test and docs tooling | Blank canvas + empty tabs deploy; pan/zoom works with mouse and touch; CI runs |
| **1. Model + geometry** | Data model, node DSL, geometry builder (pitch, span, overhang, heel, pitch break, scissor), Fink/King/Queen templates | Templates draw correctly (plain lines) at any span/pitch |
| **2. Solver** | Frame/truss FEM, supports, releases, reactions, mechanism detection, verification suite | Tests pass against hand calcs |
| **3. Loads + table** | TCDL/BCDL/snow (with regional presets)/Lr/person/solar/custom, combinations, envelope, results table, CSV | 30 psf snow on a 28' Fink shows correct forces |
| **4. FEA visuals** | Stress colors, deflected shape with exaggeration, overlays, canvas↔table selection | Visual matches numbers |
| **5. Sketch style** | Stroke renderer, cel shading pipeline, paper, handwritten labels | Art direction sign-off |
| **6. Animation + physics props** | Load ramp, snow accumulation, walking person (real-time re-solve), solar install | Smooth 60 fps on a laptop |
| **7. Connections + checks** | Built-in lumber data (verified), nail-plate vs bolted modelling, NDS checks, CSI, deflection limits, joint checks | Pass/fail shown per member and joint |
| **8. Full catalog + editor polish** | Remaining templates, drag-to-edit nodes (mouse + touch), long-press menus, undo/redo, custom templates, save/share | All catalog templates verified |
| **9. Full test suite** | Fill every layer in 11.1: golden masters for all templates × load cases, property-based tests, save-file compatibility library, full E2E + touch flows, visual baselines, performance baselines, coverage floors enforced | All layers green in CI; a deliberately introduced solver or rendering change is caught by the suite |
| **10. Documentation** | Complete every document in section 12; review the engineering reference against the code and tests; publish the docs site | A new user can model a truss from the guide alone; a new contributor can add a template by following the extension guide |
| **11. Environment (ongoing)** | Wind first, then items in section 9 | Each provider ships with tests, docs and visuals |

Phases 4 and 5 can run in parallel with 3 once the solver output format is fixed. Phases 9 and 10
can run in parallel with each other.

---

## 14. Decisions and open questions

Decided:

- **Rendering**: 2D only (section 2).
- **Devices**: desktop-first, touch-capable via Pointer Events (section 2.1).
- **Lumber**: built-in species/grade table, chosen by the project (section 6.5); users pick, not
  enter, values.
- **Snow**: one psf value with illustrative US regional presets, no factor calculator
  (section 7.1).
- **Extensibility**: registry + schema-driven design throughout (section 9.1).

- **Building code**: ASCE 7-22 loads, NDS 2024 allowable-stress design, ANSI/TPI 1 for plates.
- **Snow default**: 30 psf preset, selected by default.
- **Nail plates**: truss connector plates (MT20 as the first data set) with the four TPI 1 checks and
  plate area computed from geometry; hardware-store mending/tie plates are unrated and always
  flagged (section 4.5).

- **Quality**: dedicated full test suite (Phase 9) and documentation (Phase 10) phases, plus tests
  and docs in every phase's definition of done.

To do before Phase 7 release: transcribe MT20 tension/shear values, the Hem-Fir lateral values and
the TPI 1 heel-reduction formula from the source documents, and re-check the lumber table.
