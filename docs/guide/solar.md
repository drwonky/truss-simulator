# Solar panels

The Solar tab puts a rooftop array on one plane of the roof: it draws the panels in 3D, centres them on the plane, checks that they fit, and adds their weight to the dead load of the trusses, the walls, the lateral design (seismic weight) and the foundation.

::: warning
Educational tool. The array is a hint and a check, not a solar design: the racking attachments, wind uplift on the panels (ASCE 7-22 sections 29.4.3 and 29.4.4), snow sliding off the glass and the fire access rules of your jurisdiction are not designed here. Several code readings below come from secondary sources and are marked as not verified.
:::

## Inputs

| Input | Default | Notes |
|---|---|---|
| Put solar panels on the roof | off | Off: no panels and no added load. |
| Panel size | 72-cell | 60-cell (65 x 39 in, 40 lb), 72-cell (77 x 39 in, 50 lb), 108 half-cut, about 400 W (67.8 x 44.6 in, 47 lb), 144 half-cut, about 540 W (89.7 x 44.6 in, 60 lb) or Custom (length, width and weight are editable). |
| Racking weight | 1 psf of panel area | Rails, clamps and flashed attachments. Rail racking runs about 0.5 to 1 psf; 1 psf is a typical assumption, not a code value. |
| Number of panels | 10 | With **Automatic** rows and columns the panels fill the room as evenly as possible (the grid with the least overflow, then the fewest empty places, then the footprint nearest to square). **I choose the rows and columns** gives the rows up the slope and the columns along the building; the count is rows times columns. |
| Orientation | Portrait | Portrait puts the long side of the panel up the slope, landscape the short side. |
| Roof plane | the larger plane of the left side | See below. |
| Gap between panels | 1 in | The clamp gap. |
| Setbacks | 18 in from the eave, ridge and rakes; 6 in from a break in the pitch | A hint and a check, not a block: the tab warns when the array does not fit. |

### The panel presets

The sizes and weights are rounded from manufacturer datasheets; a given model can differ by 10 % in weight, so use Custom for a specific panel.

| Preset | Size | Weight | Sources |
|---|---|---|---|
| 60-cell | 65 x 39 in | 40 lb | A retail 60-cell datasheet (1650 x 991 mm, 18.2 kg = 40.9 lb); EcoFlow solar panel size guide (about 65 x 39 in, 40 to 50 lb) |
| 72-cell | 77 x 39 in | 50 lb | Canadian Solar 77.17 x 39.37 in and Hyundai 77.17 x 39.29 in datasheets; 72-cell weights run from about 45 lb (LG NeON 2) to 62 lb (REC TwinPeak 72) |
| 108 half-cut | 67.8 x 44.6 in (1722 x 1134 mm) | 47 lb | Sharp NU-JC400B 21.8 kg, LONGi LR5-54HPB-400M 20.8 kg, CertainTeed CTM10400HC11-08 20.5 kg |
| 144 half-cut | 89.7 x 44.6 in (2279 x 1134 mm) | 60 lb | A 540 W HT540W datasheet 27.4 kg (60.4 lb), Amerisolar AS-7M144-HC 27 kg |

### Which roof plane

The planes come from the top chord of the truss you built: runs of top chord of one slope from the eave to the ridge or to a break in the pitch. Only planes that exist are listed. A Fink, king post or scissor truss has one plane on each side; a dual-pitch or gambrel truss has a lower and an upper plane on each side, for example "Left side: Upper 8.5/12, 7.9 ft" and "Left side: Lower 4/12, 5.9 ft". When there is more than one plane the choice is required; the default is the larger plane of the chosen side. Left and right are the sides of the truss as drawn in 2D.

### Centring and fit

The array is centred up the slope on the plane between the setbacks (the eave or break at the lower end, the ridge or break at the upper end), and centred along the building length between the rake setbacks. The tab shows:

- the room between the setbacks, the array footprint (up the slope x along the building), its area, the position on the plane;
- the weight (panels plus racking), the dead load in psf over the array and averaged over the plan area of the whole roof;
- the load added to one truss in psf along the slope, and in lb per truss, and how many trusses are under the array;
- the most panels that fit with this orientation, gap and setbacks. When the count does not fit, a warning says so, shows the maximum and the ways out (fewer panels, the other orientation, the other plane, smaller setbacks). The array is still laid out and loaded as asked, so the effect of an oversized array is visible; the part that runs past the end of the plane is loaded on the plane with the weight of all the panels.

**Reset to defaults** puts the whole tab back.

The panels are drawn 5 in above the roof covering (measured from the rib tops of a steel covering, or from the shingles), with a silver frame and dark glass with a cell grid; they follow the roof covering you choose in the 3D view.

## Loads on the truss and the building

- **Truss.** The weight of the panels and racking over the array footprint is a dead load per unit of roof surface along the slope, applied only over the part of the top chord the array covers: a partial, unbalanced dead load that combines with D in every ASCE 7 combination (it is the same mechanism as the top chord dead load; see [Loads and presets](/guide/loads)). The analysed truss is a truss under the array, the governing case. The total added to the truss is the array weight times the truss spacing divided by the length of the array along the building. Trusses beyond the ends of the array carry no solar load.
- **Walls, beams, posts, foundation.** The reactions of the loaded truss are the line load of the walls, so the beams, posts, connectors and footings are designed for the loaded truss along the whole wall: conservative, since the array covers only part of the length.
- **Seismic weight.** The array weight is added to the roof dead load of the effective seismic weight W (ASCE 7-22 12.7.2).
- **Not changed:** the roof live load and the snow load keep the whole top chord.

## Code notes (not computed)

These notes are shown on the tab and in the report. They come from secondary sources (code summaries of the City of Portland and ICC, county fire access handouts); the text of the standards was not read, so check the numbers against the codes adopted where you build.

- **Roof live load, ASCE 7-22 4.17.** Roof live load need not be applied to the roof area covered by panels where the clear space between the panels and the roof is 24 in or less; with a higher clearance it applies. The program does not remove it under the array (conservative).
- **Snow.** Glass is a slippery surface (the slope factor Cs), and snow slides off the panels onto the roof below. Not computed.
- **Wind on rooftop panels.** ASCE 7-22 29.4.3 and 29.4.4 give the pressures on the panels and attachments. Not computed.
- **Fire access.** IFC 1205.2 and IRC R324.6 (2021) for one- and two-family dwellings: pathways 36 in wide from the eave to the ridge, and a setback of 18 in on each side of a ridge for arrays covering a third or less of the plan area of the roof (36 in for more). Roofs at 2:12 or flatter and detached garages and carports are generally exempt, and local amendments differ. The default 18 in setback is that ridge setback; the other setbacks are working room, not code values.

## Saving and the report

The Solar tab is saved with the design (older designs open with solar off) and written to the report: a Solar panels block in the design inputs section with the array, its weight, the load on the truss and the code notes, a line in the load cases table through the dead load total, and the `solar` input in the JSON.
