# Connectors to the foundation

Reference for the connector design of the building (`src/building/connectors/`, catalog in `src/data/connectors/simpson.json`): hold-downs and their anchor bolts, post bases, post caps, sill anchor bolts, and the truss ties and lateral clips. The steel option (welded base plates) is in [Base plates and anchors](/reference/base-plates). Educational tool: not a sealed design.

## Disclaimer

The Simpson Strong-Tie values are transcribed from published catalog pages and ICC-ES evaluation reports. They are **not** a substitute for the current Simpson Strong-Tie Wood Construction Connectors catalog (C-C-2026 at the time of writing) or the governing code report. Values change between catalog editions: each product carries the edition and page it was read from. Check every value, the installation requirements (fasteners, member sizes, edge distances, concrete strength, special inspection) and the load direction definitions against the current catalog before using a result, and have the design reviewed by a licensed engineer. The same text is in the file (`provenance.disclaimer`), in the connector view and in the report.

## The catalog

`simpson.json` holds 74 products in eight families. Each product has a model, a description, the variants (fastener schedule, minimum member size, footprint, deflection where tabulated), the allowable loads by direction with the load duration, the DF/SP and the SPF/HF values, the anchorage data (embedment, edge, spacing, stem wall width, minimum f'c), a source reference (catalog edition, page and URL) and notes. `validateCatalog` runs on load and rejects duplicate ids, unknown source references, products without variants, non-positive allowables and an SPF/HF value above the DF/SP value.

| Family | Products | Source (page) |
|---|---|---|
| Truss ties | H1, H2A, H2.5A, H2.5T, H3, H8, H10A, H10S, H10A-2, H11Z, H14 | C-C-2021, H/TSP (p. 277) |
| Twist straps | LTS12/16/20, MTS12/16/20/24C/30, HTS16/20/24/30 | C-C-2021 (p. 283) |
| Lateral clips | LTP4 (nails), A35 | C-C-2026 (p. 310) |
| Hold-downs | HDUE3/5/7/9/13/17, DTT1Z, DTT2Z, DTT2Z-SDS2.5 | C-C-2026 (p. 61) |
| Hold-downs (legacy) | HDU2/4/5/8/11/14 | C-C-2021 (p. 53) |
| Tension ties | HTT4, HTT5, HTT5-3/4, HTTH6.5 | C-C-2026 (p. 63) |
| Hold-down anchors | SSTB16/20/24/28/34/36 (p. 5), SB5/8x24, SB7/8x24, SB1x30 (p. 6) | ICC-ES ESR-2611 |
| Sill anchor | MASA (2x, 3x and double 2x sills) | C-C-2024 (p. 31) |
| Post bases | ABA44Z, ABU44Z, ABA46Z, ABU46Z, ABA66Z, ABU66Z, ABU88Z, ABU1010Z, ABU1212Z; CBSQ44, 46, 66, 86, 88-SDS2 | C-C-2021 (p. 69, p. 77) |
| Post caps | BC4, BC6; CCQ44, 46, 66, 88 SDS2.5 | C-C-2021 (p. 83, p. 89) |

Conventions:

- **Load duration.** An allowable is tabulated at the 160 duration (wind and earthquake) unless it carries `100` or `fixed`. For combinations without W or E the 160 value is divided by 1.6 and multiplied by the CD of the shortest-duration load of the combination (0.9 D, 1.0 L, 1.15 S, 1.25 Lr). Fixed values (post base downloads, MASA, anchors) are never adjusted.
- **SDC C to F.** Products with a separate earthquake column (CBSQ, MASA, the anchors) use it for every combination with E when the SDC is C, D, E or F. An SDC C detached one- or two-family dwelling may use the wind column (the IBC 1613.1 exception, option `detachedDwelling`).
- **SPF/HF.** The tabulated SPF/HF value is used where there is one. Where the catalog tabulates only DF/SP (the post bases and caps) the DF/SP value times 0.86 is used and the row is flagged "assumed".
- **Cracked concrete.** The cracked-concrete values are the default; the uncracked values are in the file for reference.
- **Directions.** F1 is parallel to the wall (the plate), F2 perpendicular. For a clip with the catalog directions G and H the smaller of the two is checked against the horizontal resultant (conservative).

## Selection method

Demands come from the base reactions of the lateral system (`BaseReactions`), unfactored per ASCE 7 load type (D, L, Lr, S, W, E), fz positive up, and from the truss bearings. Both signs of W and E are checked when the reaction has a reversed set.

1. **Catalog items, ASD.** ASCE 7-22 2.4.1 combinations: D, D + L, D + Lr, D + S, the 0.75 combinations, D + 0.6W, **0.6D + 0.6W**, D + 0.7E and **0.6D + 0.7E**. Vertical earthquake effect Ev = 0.2 SDS D enters the D coefficient: (1 + 0.14 SDS) D and (0.6 - 0.14 SDS) D with 0.7E (option `sds`). W is the nominal wind (0.6W in ASD).
2. **Anchors in concrete, strength.** ASCE 7-22 2.3.1 combinations (0.9D + W, 0.9D + E and the others, Ev as above) against the ACI 318-19 Chapter 17 design strengths ([Base plates and anchors](/reference/base-plates)).
3. **Lightest passing.** Candidates are sorted by their tabulated primary capacity (uplift; download for post bases) and the first whose allowable covers the demand in every direction is chosen. When a connector is loaded in more than one direction, the ratio is the smaller of Simpson's Unity Equation (sum of the ratios) and the 75% rule (largest ratio / 0.75).
4. **No catalog connector.** When nothing passes the row reads "No catalog connector", `ok` is false, the location is listed in `details.failures` and the note says what to do (a larger post, a double hold-down, an engineered anchor).

All ratios are demand / allowable (or demand / design strength), so 1.00 is the limit.

### Hold-downs at shear wall ends

The hold-down is chosen for the largest uplift over the combinations, subject to the minimum member size of the variant (a 4x4 post is 3.5 x 3.5 in), then the lightest anchor bolt of the diameter the hold-down calls for (or larger) whose ESR-2611 tension at the location (end of wall, corner or mid-wall; wind, SDC A-B or SDC C-F column) covers the uplift. The anchor is tabulated for f'c of 2,500 psi; the SB7/8x24 has a higher value at 3,000 psi and above in a continuous wall, which the 3000, 4000 and 5000 psi options all reach. The result gives the anchor embedment to the foundation design.

### Post bases and caps

A base is chosen for the post size by its tabulated download and uplift. The anchor rod it uses (diameter and quantity from the catalog) is sized with ACI 318-19 Chapter 17 at the strength level; the embedment is solved from a practical minimum of 12 rod diameters up to 30 in and depends on f'c and the edge distance (`footingEdge`, default 12 in). When no post base takes the uplift, a hold-down on the post is tried. The post cap that carries the same uplift and download is reported as a detail.

### Sill anchor bolts

For each bolt diameter (1/2, 5/8, 3/4 in) and spacing (72 down to 12 in) the largest spacing that passes both checks is found:

- **Bolt in the sill, NDS 12.3.** Single shear of a bolt through the sill into rigid concrete: yield modes Im, IIIm and IV with the reduction terms 4 K, 3.2 K, K = 1 + 0.25 theta/90, Fyb = 45 ksi, G = 0.50 (DF/SP) or 0.42 (SPF/HF). Z perpendicular to grain times CD of the combination against the shear per bolt. Hand calculation (`tests/building/connectors/wood.test.ts`): a 1/2 in bolt in a 1.5 in sill, G 0.50: Fe,perp = 3,159 psi, Im 474 lb, IIIm 436 lb (governs), IV 598 lb.
- **Bolt in the concrete, ACI 318-19.** Tension and shear per bolt at the strength level with the stem wall edge distances (`stemWidth`, default 6 in), embedment from the IRC R403.1.6 minimum of 7 in.

MASA mudsill anchors (catalog allowables for uplift and F2, cracked concrete) are compared in the same way and the largest spacing wins, bolts first on a tie. With no lateral or uplift demand the IRC R403.1.6 minimum is reported: 1/2 in bolts at 72 in with 7 in embedment, within 12 in of each plate end (not closer than 7 bolt diameters), two bolts per plate piece. In SDC D to F the 3 x 3 x 0.229 in plate washers apply.

### Truss ties and lateral clips

The lightest tie or twist strap that carries the uplift and the lateral loads (F1, F2 by the wall direction of the bearing) with the combined-load rule is chosen. If no tie carries the lateral load alone, the lightest tie that carries the uplift is paired with the lightest clip (LTP4, A35) that carries the horizontal resultant; the label reads "tie + clip".

The schedule row of a truss connection carries its quantity: the trusses on the wall for each wall bearing row (both walls when one row stands for the building), so a building with 21 trusses has 21 ties on each long wall.

#### Steel truss

The Simpson ties are wood hardware, so a steel truss gets its own connection (`src/building/connectors/trussBearing.ts`).

- **Steel truss on a steel beam:** two bent steel tie plates per bearing, one on each side of the heel (a flat bar welded to the side face of the bottom chord, bent 90 degrees and welded to the inner face of the beam, a hurricane tie in steel), and fillet welds along both sides of the bottom chord on the beam top. The ties carry the whole uplift on their own (the chord welds are not counted on for it): per tie, plate tension yield and rupture (AISC 360-22 D2), the bend (Tu/phiTn + Tu e/phiMn with e = the plate thickness) and the fillet welds all around both legs (J2.4, 0.75 x 0.60 x 70 ksi x 0.7071 w). The chord welds carry the horizontal shear along and across the wall. The thinnest standard plate (3/16 to 3/8 in, 2 in wide, 3 in legs) that passes is chosen; weld sizes run from the J2.4 minimum to the J2.2b maximum, with a length of at least 4w. The beam wall under the weld is taken as not thicker than the chord wall. The tie plates also stiffen the chord walls at the bearing.
- **Steel truss on a wood wall:** a clip angle L2x2x1/4 x 2 per bearing, a 1/2 in through bolt in the chord (shear and bearing, J3) and two 1/2 in lag screws into the wood (NDS 12.2 withdrawal with the load duration factor). The lateral load on the lags is not checked.
- **Wood truss on a steel beam:** the Simpson tie, with the wood top plate nailed to the beam (the plate-to-beam connection is not designed).

In the 3D view every connector is drawn where it is, in contact with the members it joins and not inside them: a hurricane tie is a thin galvanized plate on the side face of the bottom chord bent down onto the inner face of the beam or top plate, at every truss on both walls; the steel tie plates (steel colour) are on both faces with thin weld beads along the chord on the beam top; a clip angle is galvanized; a hold-down or strap is a plate on the inward side face of the post or stud; a post base is two side plates on the post; a base plate is under the post. Plate and strap sizes that the catalog data does not give (tie width 1.25 in, leg lengths, 18 gauge) are nominal drawing values.

## Assumptions and limits

- The post-top connection (cap) is assumed to carry the same uplift and download as the base.
- Truss ties of a wood truss on a steel frame assume a wood top plate nailed to the steel beam; the plate-to-beam connection is not designed. A steel truss has the welded connection above.
- Stem wall reinforcement, the footing design and the hold-down post and stud design (the post must carry the tension) are not checked here; the anchor embedment goes to the foundation design.
- Special inspection and the installation requirements of the catalog (nail types, SDS screws, hole sizes) are in the notes of each row.
- Simpson has no standard knee-brace or gusset hardware in the catalog sections used, so none is included.

## Values not verified or left out

The catalog follows the rule "verify every number, leave out what cannot be verified":

- **Left out:** PBS and PAB post bases (the tables could not be read).
- SSTB and SB thread lengths are not read (null in the file); the embedment and tension values are from ESR-2611 (April 2026 reissue). Only ESR-2611 was read; the other ESR numbers are not in the file. ESR-3096 and ESR-2613 PDFs could not be decoded.
- H14, SPF/HF F2: the printed value exceeds the DF/SP value; it is capped at the DF/SP value (230 lb).
- SB1x30 and the SSTB28/34/36 corner value 9,505 lb, and the HDU11 value printed in red, were read from the rendered pages and are the least certain.
- The SPF/HF factor of 0.86 for the post bases, post caps and similar items is an assumption (flagged in the row).
- The A35 type-4 mapping to F1 and F2 and the LTP4 directions G and H are interpreted from the catalog drawings.
- HDU and the H truss ties are from C-C-2021; the current edition is C-C-2026 (HDUE replaces HDU). Check the values before use.
- The ASCE 7 combination and the 160 duration rule for the catalog values follow the Simpson notes; the catalog notes of each product (hardware, fastener, deflection) are in the row.

## API

```ts
import { designConnectors, renderConnectors, connectorReportBlocks } from '@/building/connectors';

const result = designConnectors(reactions, trussBearings, {
  fc: 4000,            // 3000 | 4000 | 5000 psi
  material: 'wood',    // 'wood' (Simpson) | 'steel' (welded base plates)
  species: 'DF-SP',    // 'DF-SP' | 'SPF-HF'
  sdc: 'D',
});
// result.connectors: FoundationConnector[] (id, at, kind, label, embedment, footprint, ratio)
// result.details:    rows, basePlates, postCaps, failures, disclaimer
// result.notes, result.ok
```

Other options: `sds`, `detachedDwelling`, `postNominal`, `steelPost`, `plateGrade`, `rodGrade`, `footingEdge`, `stemWidth`, `sillThickness`, `grout`, `condition`, `baseMoments` and `labels`. `renderConnectors(container, result)` fills the connector tab; `connectorReportBlocks(result)` returns the report blocks (heading, status, schedule table `connectors`, base plate calculation sheets, notes).
