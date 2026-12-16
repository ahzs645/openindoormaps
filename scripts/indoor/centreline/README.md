# UNBC hallway network · Prince George

Open **release/UNBC-Straightened.html** in a browser with JavaScript. It works offline. The map starts on the last leg from 03-014 to 03-2068. Switch between **Previous** and **Straightened** to compare the same area. Use **Level 1.25** to see the new trip between 10-1001 and 10-1504. **New stops** shows the two added Building 06 approaches. Hide **Network** to see only the route. The comparison image and the screens folder show actual browser output.

This is a model-based walking network for review. It leaves the Google Drive sources, local source models, deployed application and published routing caches unchanged. Door locations and clearance were checked against the supplied model. Access permissions in practice, hours, lift service, construction and step-free travel require local verification. Do not use this package for emergency guidance.

## Findings

| What was checked | Previous | Revised |
|---|---:|---:|
| Directory entries with a campus connection | 855 | 948 |
| Entries with a hallway stop | 1,063 | 1,065 |
| Bends over 5° along 468 comparable runs | 958 | 340 |
| Reachable trips, counting each direction | 733,656 | 898,462 |
| Existing door-side positions checked | 1,375 | 1,375 |
| Original door-crossing links | 173 | 173 |

The eight buildings have 26 building and floor combinations with directory entries. A separate physical section on Building 04 level 1.25 contains guides and doors but no directory records. It is included in the 27 audit rows. On Building 10 level 0 no through-run required straightening. Floor labels follow the model elevations, which can differ from the first digit of a room number.

The new network removes 618 measured bends, or 64.5%. The count uses the same through-runs in both versions. It excludes the individual door approaches and does not count every turn a person might make. We moved 2,199 distinct plan points, updating 5,711 walk links. A guide can be part of several links. At 235 shared junctions, 262 walks now reuse the section they have in common with another walk. This avoids forcing a person to walk past the turn and then backtrack.

All prior routes remain available. The median existing trip became 0.57 m shorter. Of the 733,656 existing trips, 474,234 shortened by over 10 cm and 211,650 lengthened by over 10 cm. The largest increase was 4.29 m. Distances measure motion along the revised geometry between hallway stops including floor transfers.

## New links and unresolved areas

- Six gaps closed within the same approved public hall in buildings 03, 05 and 08. One short connection in Building 05 joins local sections without adding campus destinations.
- In Building 10 at level 1.25, two connections at source doors 1501543 and 2170178 join groups of 43 and 31 entries. Both initial checks found a discontinuity. The native slab join calculation supported both paths across a numerical seam between slabs. Both sides had to lie within the same original public corridor. The check rejected obstacles, other thresholds, holes, other circulation cells, room overlaps and access restrictions. The longest new approach there is 7.745 m. The discontinuities themselves are below 0.000000001 ft. They do not represent physical openings of that length.
- The two new Building 06 approaches are at 06-250 and 06-250A. A separate, wider discrepancy at door 1350732 remains unresolved. The two shared-doorway links in buildings 09 and 10 are zero-length joins between coincident guide stations at the same doorway. All 173 existing door crossings remain unchanged.
- The gains by building were 74 in 10, ten in 08, seven in 03 and two in 06. The new graph supports 164,806 additional directional trips, of which 120,968 cross buildings.
- Of 1,606 directory records, 113 still have only local routes, four are isolated and 541 have no cleared stop. The last group includes 491 without a verified hall entrance, 40 without a cleared hall connection and ten with a staff restriction. For follow-up use **Outstanding** in **release/UNBC-Centreline-checks.xlsx**. Prioritize checking public entrances and the local networks, including Building 05 level 4. Confirm 07-152, 08-164 and 08-166 against source drawings and on site before connecting them.

## Drawing and data

The route uses a blue stroke with rounded corners and ends, a light border and direction arrows. Muted hallways and smaller door markers provide context. The design draws on the supplied Situm and Pointr examples in the [reference folder](https://drive.google.com/drive/folders/1fxEZyofBctIhmmqicgelsdreg81KoAlV). Reference code, third-party assets and credentials are excluded. The geometry changes apply to the routing graph as well as the drawing. The earlier and revised graphs share the same renderer.

**release/UNBC-indoorRoutes.geojson** is the OpenIndoorMaps walking layer with 8,418 bidirectional LineStrings and 1,065 arrival Points. Use the included level mapping and vertex identities. Do not connect lines by visual intersection. The accessibility flag remains false because this package has no certified step-free routes.

**release/network.json** includes the original stable vertex identifiers and the current positions in native feet. Use positions for geometry. Opaque identifiers can contain earlier guide coordinates. The links array uses the field order recorded in linkFields. Lengths are in metres. Origins 0 through 3 are inherited. Origin 4 joins two coincident guides at a doorway, 5 is a new link inside one hall, 6 crosses a qualified numerical slab seam and 7 is a new approach. The two split maps describe how to follow prior links through new or reused junctions. Three newly inserted junctions subdivide old links without adding distance.

The CSVs list changed geometry, door-side checks, junctions, new links, floor totals and directory records. geometry.csv compares the full original walk with its complete revised path, including split sections. The two Boolean matrices in pairs.npz exclude self-trips. The directory key order is included. Input contains the earlier network snapshot. Its own comparison predates this release. Use its current graph as the baseline.

## Checks and reproducibility

The source is the [UNBC Drive handoff](https://drive.google.com/drive/folders/1PdyETAWsVOPcPPC-RAOUSaJmqXEh-rWU). Model and route payload digests are bound in proof/evidence.json and scripts/indoor/hallway-extension/source.ts. The graph uses the existing public walking projection. Physical doors, transfers, level identities and access masks stay fixed. Candidate changes require two-foot walking-strip support and clearance at shifted junctions, with original terminal halves where applicable. That clearance is a geometry check, not an accessibility certification. Unsuccessful alternatives remain in the proof logs for review. The checks for 5,879 final geometry requests, 15 connection requests and 685 shared-junction requests all passed. Some checks repeat the same underlying geometry.

All 2,577,630 ordered pairs of distinct directory entries were checked. The independent graph computation, offline JavaScript and the reimported OpenIndoorMaps GeoJSON yielded the same reachability matrix. The engine also ran 2,220 pathfinder checks, including 234 expected unavailable routes. In addition, the scoped TypeScript check, 48 focused tests and the application build passed. Browser checks used the exact HTML contents loaded into offline Chromium at two viewport sizes, including every directory floor. Direct file navigation was restricted in the test browser. No live site was tested.

From the unpacked directory, verify the snapshot and rerun the offline checks with Python, NumPy and Node.js. The JavaScript check rewrites the router test report.

```sh
sha256sum -c SHA256SUMS
python scripts/indoor/centreline/audit.py .
node scripts/indoor/centreline/verify.mjs release
```

For a full regeneration use the matching OpenIndoorMaps checkout at d89a9355587aaa8c470a8b2796d1a5e3c84e3a65 with the included script directories at the same relative paths. The repository's Node dependencies, routing cache, native exact geometry runtime and original UNBC.rotunda.reviter.zip and UNBC-upper-landing-viewer.zip are required. The source archives are not redistributed. The supplied shell script combines the individual build stages. Assembly and router verification were replayed from the final receipts. A separate fresh end-to-end run of the shell wrapper has not been performed.

```sh
bash scripts/indoor/centreline/rebuild.sh /path/to/original-archives /path/to/unpacked/input /path/to/new-work-directory
```

The build used Node 24, Python 3.12, NumPy 2.3.5, SciPy 1.17, NetworkX 3.7, Shapely 2.2, XlsxWriter 3.2.9, openpyxl 3.1.5, Playwright 1.62 and Chromium. The proposed geometry is specific to the source hashes above.
