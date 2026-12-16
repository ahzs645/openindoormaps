# UNBC hallway network · Prince George

Open **UNBC-Hallways.html** in a JavaScript-enabled browser. It works offline. Try **Across campus**, select each floor change and switch to **Original atlas** to compare. You can also select a room on the plan or search for its number. Orange marks added links. The highlighted route gives the path between hallway stops.

This package is a walking map for review. It has no live positioning, opening hours, service information or emergency routing. The model does not certify access or a step-free path. Confirm actual conditions with the university. It leaves the Drive master, production application and published caches unchanged.

## Coverage and next review

The source directory has 1,606 entries in buildings 03 through 10. It includes spaces with restricted or unverified access. The campus group grew from 685 to 855 entries. An additional 204 entries can reach another destination locally, four have isolated stops and 543 lack a supported public stop. Of those 543, 491 have no verified hall entrance, 42 have no cleared connection to the hall and ten have a staff restriction. No stop is a statement about the available evidence.

The workbook is the easiest way to inspect results. Filter Outstanding by Network, then match the group name to Held walks. Source walks are a subset of the routing graph. The 17 held walks describe the failed proposals in that subset. They do not account for every inaccessible or unconnected room.

1. Start with Building 10, floor 1.25. Group 01 has 43 entries including 10-1504. Verify the shell boundary and doorway 1501543 on the east lift side. Group 02 has 31 entries including 10-1001. Check both sides of 2170178 toward 2190048. Three withheld walks in native cell 3.280840:467 touch those groups. Do not connect by proximity or enlarge an opening to force a path.
2. Review Building 05, floor 4, group 03 (14 entries), then groups 04 and 05 (ten each). Identify a public entrance and continuous floor support before creating any missing branch.
3. Confirm the public approaches for lecture theatres 07-152, 08-164 and 08-166. All three deliberately remain unavailable. Any source corrections need a new Reviter master and renewed route validation before promotion.

## Data

- **UNBC-indoorRoutes.geojson** is the simplified OpenIndoorMaps walking layer. It was serialized by hallwayNetworkToIndoorRoutes and read back with IndoorDirections.loadMapData. The application and its base floor layers are separate. Match destinations by space_id and route to the exported point. The snap limit is 1 cm to avoid silently substituting an adjacent route for an unverified location. The accessible-only profile is intentionally disabled. An is_accessible value of false here withholds qualification and does not diagnose a physical barrier.
- The GeoJSON uses the model's geographic alignment and the application's floor indexes. Native elevations are retained in the native_levels table and link attributes. The exporter disambiguates coincident vertices at ten decimal places. Do not round or merge these coordinates. Use **network.json** for original model geometry and identity.
- **network.json** contains 4,412 vertices and 8,403 bidirectional links. The two reverse shapes were checked before compacting the original 16,516 directed arcs. Vertex IDs are stable within this package. Positions and link polylines are three-dimensional model feet. The metres field includes vertical travel and represents geometric length, without lift waits. Each link stores [u, v, kind, evidence, origin, metres, pointsFeet]. The GeoJSON link_id is its zero-based index. Origin 0 is the original atlas, 1 a checked flat source walk, 2 a same-hall connection between existing guide points, 3 a dead-end branch to an entrance. The new links total 120 + 7 + 18. Twenty-two more entries use existing hall portals without a new branch.
- Directory rows store [label, use, building, directoryFloor, priorVertex, extendedVertex, priorStatus, extendedStatus, evidence, recordID]. A vertex of -1 means no stop. Different directory records can share a stop. There are 1,063 records with stops and 1,062 distinct stop vertices. Journeys are measured to the hallway side of the entrance. The directory floor may differ from the physical level.
- **pairs.npz** contains the record order and two boolean reachability matrices, baseline and candidate. Index by row origin and column destination. The diagonal is false. Compare **router-tests.json**, **engine-tests.json** and **confirmed.json** for verification. Every ordered pair was checked for reachability. The browser router also checked shortest-distance non-regression. The engine pathfinder separately checked 2,299 cases, including disconnected controls.
- **proof/** contains per-walk results, entrance candidates, eligible branches, spans, test logs and screenshots. Geometry proposals in proposals.json and bends.json cannot approve a link. The checker applies source identity, permission, floor and clearance tests. Crossings in the drawing never create vertices. This build checks a two-foot walking strip where applicable, which is not an accessibility standard. The original comparison uses the same shortest-path solver on the original links and stops.

## Reproduce

Use OpenIndoorMaps commit d89a9355587aaa8c470a8b2796d1a5e3c84e3a65 with its locked dependencies and the matching public routing cache. Copy the included scripts/indoor/hallway-extension directory under that checkout. The source inputs are in the [UNBC Drive handoff](https://drive.google.com/drive/folders/1PdyETAWsVOPcPPC-RAOUSaJmqXEh-rWU). Restore the whole archives before running. The code checks the internal source, route and stop hashes and the walking atlas file. Input names are UNBC.rotunda.reviter.zip, UNBC-upper-landing-viewer.zip and UNBC-campus-walking-atlas.zip.

From the checkout root, using Node 24, Python 3.12, Bash and unzip, with a new work directory and several GB of free memory, run the following commands. Replace the three example paths.

```sh
npm ci
python -m pip install numpy scipy networkx shapely xlsxwriter
D=scripts/indoor/hallway-extension
bash "$D/rebuild.sh" /path/to/input /path/to/new-work /path/to/unpacked/proposals.json
```

The release directory contains the generated files. To repeat the optional UI checks, install the Python playwright package and Chromium, then run the following in the same shell.

```sh
python "$D/browser.py" /path/to/new-work/release /path/to/new-work/screens
node --import tsx --test tests/unit/hallway-*.test.ts tests/unit/native-stair-hallway-approaches.test.ts
npm run build:pages
```

The browser checks load the exact HTML contents into offline Chromium at desktop and high-density phone sizes. They cover all 26 building and directory-floor combinations. Direct file navigation was blocked in the test environment. The script does not test a public site.

For exploration, propose.py generates alternate polylines from shapes, halves and checked results in the final directory. Pass a separate output filename and repeat all checks in a new work directory. The included proposals are the frozen inputs for this build. New source revisions need fresh verification and updated review evidence.
