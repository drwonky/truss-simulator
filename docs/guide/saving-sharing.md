# Saving and sharing

Keep your designs in the browser, move them between devices as JSON files, and load them back. For the PDF report and the full results as JSON, see [The design report](/guide/report).

## The Designs tab

Open the **Designs** tab (the last tab). Everything is stored in your browser's local storage on this device; nothing is sent anywhere.

- **Save design** keeps the working design as a new entry. Type a name first, or leave it empty: the default is the truss type, span and date (for example "Fink, 40'-0" span, 2026-12-06").
- **Save** overwrites the saved design you are working on (the one you last saved or loaded) and updates its time. The line at the top says which design that is and whether there are unsaved changes.
- The list shows the saved designs, newest first: name, truss type and key dimensions, and when each was saved and created (your local time).
  - **Load** puts the design into every tab and re-runs the analysis. If you have unsaved changes in another design, it asks before replacing them.
  - **Rename** edits the name in place.
  - **Duplicate** makes a copy named "... (copy)".
  - **Download JSON** saves that one design as a file.
  - **Delete** asks you to confirm first.

The buttons are large enough for touch.

### What a saved design contains

Everything you can set: the truss type and all its parameters; every load (including the ASCE 7 snow calculator settings and the unbalanced snow options); heel fixity and stiffness; truss plate or bolted joints and the bolt settings; the deflection limits on the Checks tab; and the whole Walls & Beams tab. Chart settings (colours, deflection view, selected member) are not saved. Results are not saved either: they are recomputed when you load.

If a design uses a setting this version no longer has, that setting is dropped, the default is used, and a notice tells you which.

### Your last session

The working design is also autosaved in a separate slot (not in the list), so reloading the page brings back where you left off, including which saved design you were editing. Nothing in the list changes until you press Save.

### If saving fails

If the browser storage is full or blocked (some private modes), a red message says so and nothing is lost: the working design is still on screen. Delete designs you no longer need, or use **Download JSON** to keep a file. When storage is blocked entirely, the tab works in memory and warns that designs last only until the page closes.

## Files

- **Export all (JSON)** downloads every saved design in one file (`truss-designs-YYYY-MM-DD.json`).
- **Import JSON** opens a file picker and adds the designs in the file. It accepts:
  - a single design (from **Download JSON**),
  - an export of all designs,
  - the data file from the report's **Download data (JSON)**, which contains the inputs.
- Import never overwrites. A design whose id is already saved is added as "... (imported copy)". Files that are not valid JSON, not from this app, or from a newer version are rejected with a message saying why; in a file with several designs, the readable ones are still imported.

### File formats

A saved design (`truss-simulator-profile/1`):

```json
{
  "schema": "truss-simulator-profile/1",
  "id": "uuid",
  "name": "Shop roof",
  "createdAt": "2026-12-06T18:20:00.000Z",
  "updatedAt": "2026-12-06T18:31:00.000Z",
  "appVersion": "0.0.0",
  "input": {
    "templateId": "fink",
    "params": { "span": 480 },
    "loads": [],
    "heelFixity": "pinned",
    "heelStiffness": 0,
    "connection": "plate",
    "bolt": { "diameter": 0.625, "perPiece": 3, "plateThickness": 0.25 },
    "checks": { "liveLimit": 240, "totalLimit": 180 },
    "walls": {}
  }
}
```

An export of all designs (`truss-simulator-profiles/1`) is `{ "schema", "exportedAt", "appVersion", "designs": [ ...profiles ] }`. Lengths are in inches and loads in the units of the app's inputs, as in the report JSON. The format number is checked on load, and older numbers are migrated; a file from a newer version is refused rather than misread.

In the browser, each design is the local-storage key `truss.design.<id>` and the autosave is `truss.session`.
