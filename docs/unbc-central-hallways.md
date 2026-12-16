# UNBC central hallways

Open **UNBC · Four campus floors** from the home screen, or use `#/projects/campus` under the app's base path. The atlas runs in the browser and includes its own map and planner. It covers the modeled portions of Buildings 03–10. Buildings 02, 11, 12, 14 and 19 have reference drawings only.

## Try the west entrance

Open **Directions**, select **07-179** and **08-S101**, and show the route. Walking climbs six curved steps. **Avoid stairs and marked steps** follows the switchback ramp. Both trips rise one metre on Floor 1. The rounded lengths on the map are 33 m and 46 m. The ramp's grade and turning space still matter. Neither this filter nor the clearance test establishes accessibility.

Campus floors group nearby elevations for display. The route keeps the physical elevations, landings, and signed height changes. An open hall can have several names. A named area or a nearby door alone does not establish a passage. Follow local signs, access policies, and current lift information.

## Reproduce the browser checks

Use Node.js 24 and the locked dependencies. Run from the repository root.

```sh
npm ci
npx tsc -p tsconfig.indoor-project.json
node --import tsx --test --test-concurrency=2 tests/unit/campus-*.test.ts tests/unit/visitor-offline-shell.test.ts
npm run build:pages
npx playwright install chromium
npm run test:pages -- --grep 'UNBC west entrance'
```

The two browser cases load the actual bundled atlas under the Pages base path and check both route profiles on desktop and phone. The full Pages suite also checks imports, reloads and export. The broader compiler parity tests use the sibling Reviter checkout specified in the repository workflow.

## Match the offline edition

The prepared visitor includes **UNBC · Central hallways** for 2D, 3D and directions. Its **Prepared project** option retains the original paths. The visitor needs its own package, manifest and associated assets. The standard Pages build can open the four-floor atlas independently.

The December development snapshot pairs OpenIndoorMaps `1b51f1e370042ecac0120869edcae3ed51d039c0` with Reviter `d215d4e698ebc02af0fdabcc9adfaa0a7d9924c7`. Use the matched archives for a local visitor. Keep authoring records, native models and private review files outside the public repository.

| File | SHA-256 |
| --- | --- |
| Reviewed graph, `graph/publish.json` | `f68e372aef813427e9cad54ee3e76de118e1bb8a700eb67be4956baaaa156286` |
| Prepared visitor, `UNBC.campus-viewer.zip` | `7a14cc29fed8810d863f9446a7a19d06308fe05b861ea92b047acf66e26e2991` |

To compare a checkout with the issued map, extract `UNBC-OpenIndoorMaps-Developer.zip` and run the following from the repository root. Set `DEV` to the extracted developer directory.

```sh
DEV=../UNBC-OpenIndoorMaps-Developer
python3 -B "$DEV/check-central.py" "$PWD"
python3 -B scripts/indoor/test_campus_stair_heights.py "$DEV/graph/publish.json"
```

The first check runs [the synchronizer](../scripts/indoor/sync-campus.py) in a temporary directory and compares eight generated assets. The [stair checks](../scripts/indoor/campus_stair_heights.md) cover measured geometry and landing joins. Keep the graph, viewer, source identity and door evidence together. A different project must pass its own import and validation.

The [hallway extension](../scripts/indoor/hallway-extension/README.md), [centreline](../scripts/indoor/centreline/README.md) and [connectivity](../scripts/indoor/completion/README.md) scripts replay earlier studies against their own inputs. Use the matching plan toolkit for the December graph, door studies and sign intake. Earlier reports describe the networks at the time of each study.
