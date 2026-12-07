# Loads and presets

How to apply dead, live and snow loads. Dead and live loads are entered as psf. Snow can be entered directly as the roof snow load or calculated from ASCE 7 inputs.

## Snow load

The snow row has a **Snow input** choice.

### Roof snow load (enter directly)

The default. The roof snow load is a single value in psf on the horizontal projection; the region dropdown fills in a typical value (30 psf default) that you can overwrite. Designs saved before the calculator existed open in this mode.

### Calculate (ASCE 7)

Computes the sloped roof snow load `ps = Cs * pf` from the same inputs a truss design sheet lists (for example "Pf = 25.0 psf (flat roof snow), category II, Exp C, partially exposed, Ct = 1.1"). The calculation steps are shown live under the fields and are repeated in the report and the JSON export.

| Input | Notes |
| --- | --- |
| Code edition | ASCE 7-22 (default), 7-16 or 7-10. 7-10 and 7-16 use the same method and the same slope factor chart. |
| Starting value | **pf**, the flat roof snow load, is used as given (Ce, Ct and Is are not applied again). **pg**, the ground snow load, gives `pf = 0.7 Ce Ct Is pg` (Eq. 7.3-1). |
| Exposure category and roof exposure | B, C, D and fully exposed, partially exposed or sheltered give Ce (Table 7.3-1). Only used when starting from pg. |
| Risk category | I to IV give Is = 0.8, 1.0, 1.1, 1.2 (Table 1.5-2). 7-10 and 7-16 with pg only. |
| Thermal condition | Ct (Table 7.3-2): 1.0 heated, 1.1 just above freezing or cold ventilated roof (R over 25), 1.2 unheated or open air, 1.3 freezer, or enter Ct. Ct always selects the slope factor chart, even when you start from pf. |
| Roof surface | Non-slippery (asphalt shingles) or slippery (metal, slate, glass, membranes; unobstructed with space below the eaves). |

**Slope factor Cs** (Figure 7.4-1, section 7.4). The roof slope is taken from the truss itself: every top chord segment gets the Cs of its own slope, so dual-pitch and gambrel trusses load each slope separately. Cs is 1.0 up to a break angle and falls linearly to 0 at 70 degrees. Break angles for non-slippery / slippery roofs: Ct up to 1.0, 30 / 5 degrees (chart a); Ct 1.1, 37.5 / 10 degrees (chart b); Ct 1.2 and over, 45 / 15 degrees (chart c). A Ct between the chart values interpolates the break angle.

Example (5/12 roof, 22.6 degrees, pf 25 psf, Ct 1.1): non-slippery gives Cs = 1.00 and ps = 25.0 psf; slippery gives Cs = 1 - (22.62 - 10) / 60 = 0.79 and ps = 19.7 psf.

**Low slope minimum** (7.3.4, 7-10 and 7-16, roofs under 15 degrees, starting from pg): `pm = Is pg` for pg up to 20 psf, otherwise `20 Is`. ps is not less than pm.

**Rain-on-snow surcharge** (7.10, starting from pg): 5 psf (7-10 and 7-16; 8 psf in 7-22) is added when pg is 20 psf or less and the slope is less than W/50 degrees, with W the eave-to-ridge distance in feet (taken as half the top chord extent). It is not part of the minimum load.

**ASCE 7-22 differences.** Ground snow load pg comes from the site-specific maps or the ASCE Hazard Tool for the building's risk category, so the importance factor Is is not applied (pf = 0.7 Ce Ct pg). Ct for heated roofs depends on the roof R-value and pg (Tables 7.3-2 and 7.3-3); the presets use the 7-16 values, so choose **Enter Ct** to use a 7-22 table value. The 7-22 minimum snow load (Table 7.3-4) is not computed; check it for roofs under 15 degrees.

### Unbalanced snow

The **Unbalanced** checkbox adds the leeward-heavy cases with a fixed-factor approximation (leeward 1.5 times, windward 0.3 times the balanced load of that slope, split at the peak). It is not the ASCE 7 section 7.6.1 procedure (no slope limits, drift surcharge or the 20 ft rafter rule); check the governing code case yourself.

## Limits

Drift against taller roofs, sliding snow and ponding are not modelled. See [Limitations](limitations.md).
