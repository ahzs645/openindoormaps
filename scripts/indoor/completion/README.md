# UNBC · Prince George indoor walking network

This is an offline review copy derived from the supplied UNBC model. It leaves the master, Drive materials and any live site unchanged. It has no on-site, step-free, emergency or real-time access verification.

## Start here

Open `release/UNBC-Navigator.html` in a browser. It contains its map and routing data and works offline. The initial selection shows the revised turn near 03-2058 on the trip from 03-014 to 03-2068. Select **Previous** to compare at the same zoom. The comparison is also saved in `release/UNBC-Door-comparison.png`.

- **Shortest route** starts on. It compares complete paths from the revised network and the two earlier networks, retaining the revised route on a tie. Turn it off to examine just the revised centreline. Earlier routes can retain earlier bends.
- **Allow room crossings** starts off. Enable it to inspect additional routes through spaces such as offices and teaching rooms. The map flags these sections in amber. Check permission for the actual trip, including any listed rooms. Treat the route as a candidate until confirmed. Staff restrictions and disabled links are retained.
- Select a leg to inspect a floor. Use a room number, room name or the eight characters beside a room in the field sheets to search. A label such as “Directory 1 · Plan 0.5” distinguishes the source record's nominal level from its floor-plan elevation. The geometry stays at the supplied elevation.
- In `release/UNBC-Connectivity-review.xlsx`, **Review 658** follows the original exception list by stable ID. **Outstanding** gives the reason, next check and corresponding PDF page. **Review priorities** ranks spaces by the number of conditional paths from 03-014 using them. Counts overlap and depend on the origin.
- `release/UNBC-Field-checks.pdf` covers all 116 unresolved records. Each plan highlights the target. A nearby line alone cannot support a new connection. Record findings and their sources in the workbook. Changes there do not edit the network.

## Coverage

The 1,606 directory records span eight buildings and 26 building and directory-floor combinations. The plans cover 29 building and elevation combinations. Eleven records have different directory and plan levels. Duplicate room numbers are separate records.

| Result | Entries | Interpretation |
| --- | ---: | --- |
| Retained | 948 | Previously on the campus network |
| Newly direct | 79 | Reached without using another ordinary room as a passage |
| Conditional | 463 | Additional connections on the separate room-access layer |
| Unresolved | 116 | No supported campus route to the recorded destination |
| Total | 1,606 | Each directory ID appears once |

A campus route means a path to the same connected component as Reception 03-014. The direct network reaches 1,027 entries and the optional one reaches 1,490 in total. A destination can be the mapped doorway, its own arrival point or a landing. Building 08's native flat landing matches the existing source connector exactly. The conditional route to 03-S204 ends on the display-area side of the measured door. The stair flight is disabled.

Of the 116 remaining records, 10 are staff restricted, 73 other records have no saved arrival and 33 have arrivals outside the campus component. Across the optional graph, 17 of these 116 still have local trips, four are isolated stops and 95 have no admitted stop. The primary reasons in the workbook group these cases by the specific issue. They include 57 records with no verified entrance, 19 stair issues, 27 local or detached cases, 10 staff restrictions, two failed circulation checks and one floor opening.

The independent source check considered 7,192 unblocked bidirectional model edges, including candidates omitted from the new paths. All remaining records lack a connected owned source node and a usable entrance attached to the campus roots. This is a statement about the supplied data. A field survey or a corrected source model may establish other entrances.

## Geometry and distance

The prior path followed two saved doorway points offset by 0.0705 m at Revit door 1688263. The new alternative extends the long lobby axis through the same measured opening. The 17.4237 m straight segment reaches the corner above 03-2058. The complete trip measures 83.8122 m, down from 84.3835 m. The physical door and both original sides are unchanged. See `bend.json` for coordinates and route link IDs.

The build admitted seven connections between separated hallway sections and 247 shorter straight segments on existing public runs. It kept the original branches and door links. The revised display draws the aligned crossing and avoids drawing overlapping shortcut candidates on the muted background. Actual selected paths display their stored vertices. Turning the network overlay off leaves the selected route visible.

The native geometry replay passed 11 of 11 tests at the example doorway. Other proposal batches returned 1,389 of 1,410 and 642 of 699 passes. A proposal needed every associated test to pass. Tests cover the applicable two-foot walking strip, doorway support, openings, cell boundaries, other room ownership, cross-door identity and access masks. The example uses the existing reviewed lift lobby only on its own side at that door. A two-foot model strip tests geometry only. Accessibility requires an independent assessment. The added source branches retain their original point sequences and policy. Seventeen held walks remain excluded.

All 1,375 earlier door-side coordinates and all 173 earlier door crossings were retained. For each door side, every formerly reachable directory ID is still reachable on the direct layer. The all-pairs test covers 2,577,630 ordered combinations of distinct record IDs, including disconnected cases. Connected trip counts include local trips.

| Version | Reachable ordered pairs |
| --- | ---: |
| Initial | 733,656 |
| Previous straightened | 898,462 |
| Revised direct | 1,054,432 |
| With room access | 2,218,650 |

In the default shortest mode no prior journey disappeared or increased against either earlier map. This works by selecting one whole trip and never splicing versions at nearby points. The initial path was shorter for 130,500 ordered pairs. The revised centreline on its own never increases a trip from the previous straightened map, but adds up to 4.14 m against the initial map. The largest former increase was 07-150 to 09-222. Its initial, previous, revised and shortest distances are 244.0054, 248.2955, 247.7543 and 244.0054 m.

## Integration and evidence

- `release/Hallways/` is the direct walking layer. `release/Room-access/` is the access-review layer. Each contains a complete OpenIndoorMaps indoorRoutes GeoJSON, an indexed graph, a connectivity fingerprint and an engine test receipt. Import only the intended layer. The optional file requires separate access review. Any application consuming this layer must enforce its own access policy.
- Shortest selection across earlier versions is implemented by the offline navigator. Each GeoJSON contains just its own graph. Preserve vertex identity and level, including at coincident positions. Do not merge links by proximity or a visible intersection.
- `network.json` uses zero-based vertex indices, model coordinates in feet and link lengths in metres. Link fields are declared in the file. The directory columns are number, name, building, directory floor, previous vertex, chosen vertex, previous status, chosen status, endpoint description and stable key. A vertex of -1 means no stop. Links with origin codes 8–11 represent the aligned threshold, corridor joins, straight shortcuts and checked approaches. Codes 12–13 are source connections and endpoint branches. Codes 14–16 are conditional joins, conditional endpoints and local branches.
- `release/distances.npz` contains keys and five square matrices in metres. The arrays are initial, previous, direct, shortest and withRoomAccess. The last is the extended graph alone. Positive infinity denotes an unavailable pair or the diagonal. The navigator prefers direct paths before considering the optional layer. The distance worksheet reports the largest previous difference per eligible origin. The full matrices support arbitrary comparisons.
- `proof/` contains desktop and mobile captures, tests, build logs and the replay result. The actual OpenIndoorMaps importer and pathfinder ran 2,362 direct and 3,031 conditional-layer checks. Both reloaded networks matched the independently computed reachability matrices. The offline browser router also checked both directions from Reception for each of 658 records in both modes. All 48 scoped repository tests passed. The scoped TypeScript check and the pages build passed.

## Reproduce the offline result

From the extracted folder, use `sha256sum -c SHA256SUMS` and `bash replay.sh`. The replay builds both networks and the navigator in a temporary directory, checks the tables and distance matrices, and runs the JavaScript router against the stored native receipts. It was tested with Python 3.12, NetworkX 3.7, NumPy 2.3.5, SciPy 1.17.0 and Node 24.22.3.

The snapshot includes the two earlier graphs, derived model data, policy and exact strip receipts. The replay verifies the saved inputs and results. Fresh native geometry qualification and GeoJSON export require the source archives and the OpenIndoorMaps checkout. Workbook generation uses XlsxWriter and openpyxl. Field sheet generation uses ReportLab, PyMuPDF, Shapely and Open Sans. Browser tests use Chromium and Playwright.

The project-specific scripts are under `scripts/indoor/completion/`. The source checkout was based on revision `d89a9355587aaa8c470a8b2796d1a5e3c84e3a65`. The source archives are not redistributed here.

| Input | SHA-256 |
| --- | --- |
| UNBC.rotunda.reviter.zip | `8e397ddf461a5ec997269848091972a71a0e5231a5dd9c7a4d8407d285db4f52` |
| UNBC-upper-landing-viewer.zip | `79b08d1a5848a04e7d06bf485fd80f5184dc0a8462c04d692dd153f1a20acc43` |
| Master viewer/indoor.json | `28140a977977564e410af86585928533c43c2ea584f6a2530b2e4c3cb531b748` |
| Verified arcs | `a34aeaea9c441d1967214665d1c3f58f7296a0e88cf45536836246e0c4bd6e18` |
