# Loads and presets

How to apply dead, live and snow loads. Top chord dead load (TCDL), snow and roof live load are psf on the horizontal projection of the roof (the MiTek convention; tick "Along the slope" on the TCDL to apply it per unit length of rafter instead, which is slightly larger). Bottom chord dead load (BCDL) is applied per unit length along the bottom chord. Dead and live loads are entered as psf. Snow can be entered directly as the roof snow load or calculated from ASCE 7 inputs.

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

The **Unbalanced** checkbox adds two extra cases, heavy side left and heavy side right, following ASCE 7 section 7.6.1 (7-10 and 7-16; 7-22 section 7.6.1 is the same procedure). It needs the ground snow load pg: the calculator starting from pg uses it as entered, the calculator starting from pf back-calculates pg = pf / (0.7 Ce Ct Is) (no Is in 7-22), and a directly entered snow load has its own **Ground snow load pg** field. With no pg the old simplified rule is used (leeward 1.5 times, windward 0.3 times the balanced load) and the report says so.

- **Slope limits.** Required only for roof slopes from 1/2 on 12 (2.38 degrees) to 7 on 12 (30.26 degrees). Outside that range no unbalanced case is made. W is the horizontal eave-to-ridge distance of each side; each side uses its own mean slope.
- **General case (trusses, and any W over 20 ft).** Windward side 0.3 ps, leeward side ps, plus a rectangular surcharge on the leeward side next to the ridge: hd γ / sqrt(S) psf over 8 hd sqrt(S) / 3 ft, where hd = 0.43 W^(1/3) (pg + 10)^(1/4) - 1.5 ft (Eq. 7.7-1 with lu = W), γ = 0.13 pg + 14 pcf (at most 30) and S = run/rise.
- **Rafter rule.** W of 20 ft or less with simply supported prismatic rafters spanning ridge to eave: windward 0, leeward Is pg uniform (pg in 7-22). A truss is not a prismatic member, so the rule is not used for trusses. For an A-frame rafter pair, tick **Members are simply supported prismatic rafters**; the rule applies only if W is 20 ft or less.
- **Templates.** Mono-slope roofs have no ridge and no unbalanced case. Dual pitch is treated as a gable with each side's own W and slope. Gambrel and other multi-slope sides are treated as a gable using the mean slope of each side, which is an approximation (7.6.2 curved and 7.6.3 multiple-fold roofs are not modelled).
- The 7-22 drift equation is taken as the 7-16 one; check it against the 7-22 text. The report and the JSON export show W, the rule applied, pg, hd, gamma, S, the surcharge and its width, and the windward and leeward loads.

Example: 36 ft span, 5 on 12, pf 25 psf, Ce 1.0, Ct 1.1, Is 1.0 gives pg = 32.47 psf and W = 18 ft. General case: hd = 1.38 ft, γ = 18.2 pcf, S = 2.4, surcharge 16.2 psf over 5.69 ft, windward 7.5 psf, leeward 25 psf. Rafter rule: windward 0, leeward 32.47 psf.

## Limits

Drift against taller roofs, sliding snow and ponding are not modelled. See [Limitations](limitations.md).
