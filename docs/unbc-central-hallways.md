# UNBC central hallways

Open **UNBC · Four campus floors** from the home screen, or use `#/projects/campus` under the app's base path. The atlas runs in the browser and includes its own map and planner. It covers the modeled portions of Buildings 03–10. Buildings 02, 11, 12, 14 and 19 have reference drawings only.

## General access reminder

The campus viewer, visitor preview and embedded directions hide the general
“Verify access on site” message by default. To restore the reminder, set
`VITE_CAMPUS_ACCESS_REMINDER=true` when building this app or its embedded
viewer. This setting leaves the routing graph, filters, threshold warnings,
lift information and access restrictions unchanged.

## Reuse the 3D view

`npm run build:campus` produces `build/campus/campus.js` and its workers and
drawings under `assets/`. The build skips the site's public directory.
PGMaps loads the named `campus` export from its development server. Version 2
uses GeoToolkit's visitor and directory interfaces. Use
`campus.directory.search(query)` for suggestions, `get(key)` for a saved
destination and `pick(number, floor)` for a label on the drawing.
OpenIndoorMaps provides the room names and locations, approved targets for
repeated labels and search ranking. Directions accept the same opaque keys
as the public map. See [embed.ts](../app/campus-map/embed.ts). Call the
mounted viewer's `dispose()` when leaving the page.

The visitor also exposes `campus.manifest`, a GeoToolkit version 1
description of the public site, buildings, available floors and drawing
hashes. The revision must match the directory, drawing metadata and
public graph. The scene worker checks each encoded asset before decoding.
GeoToolkit manages worker requests, cancellation and shutdown. The source
adapters in this app supply the worker entry points and implement the public
projection, network translation and package-specific checks.

An optional fifth argument to `mount` receives the public outline after its
checksum passes. Treat the arrays as read-only. They are shared with the
indoor renderer. `outlineHash` identifies the matching drawing. Place
`local` coordinates are X and Z in metres. The PGMaps development page
uses its own City control points to place the exterior and room markers.
Calling `focusBuilding(id)` returns to the selected building indoors.

For a combined journey, the host supplies explicit entrance matches and a
function that returns a walk on the outdoor graph. `campus.selectIndoorJourney`
compares valid combinations. PGMaps currently offers this in walking mode
only. The proposed matches and trail links still need field review.

`campus.mount` takes the host's own room names as its last argument
(GeoToolkit's `IndoorRoomLabels`). PGMaps ranks rooms there, so a change to
which rooms are named needs no new visitor. Without it the visitor shows
room numbers, as the standalone site does.

The embedded visitor also exposes GeoToolkit's `campus.renderIndoorGuide`.
PGMaps supplies the schematic data for the two UNBC guide sheets. Printed
keys open an indoor destination only through a separate directory lookup.
The printed entrance marks do not change the walking graph.

## Public routing and toolkit updates

[visitor-network.ts](../app/campus-map/visitor-network.ts) checks the public
projection against the campus manifest and rejects review or controlled
links before constructing a GeoToolkit router. [unbc-policy.ts](../app/campus-map/unbc-policy.ts)
holds local thresholds, exclusions, the Rotunda walkway alias and warnings.
The worker retains the source geometry, route instructions and refusal
messages. The downloadable atlas continues to use its own generated planner.

The standalone app includes compiled GeoToolkit modules for `local-scene`,
`indoor` and `indoor/rendering` with the applicable licenses and notices.
A restored checkout builds independently. This revision uses GeoToolkit
`cef98d1dcefab57b435b53bc3f99ab2248b1d80b` with the
[map motion changes](../scripts/indoor/geo-toolkit-motion.patch). The patch
contains the TypeScript sources for gesture handling, label placement and
triangle culling. To reproduce the bundled modules from OpenIndoorMaps,
build the patched sources in a temporary directory. The sibling checkout
stays unchanged.

```sh
toolkit=$(mktemp -d)
git -C ../geo-toolkit archive cef98d1dcefab57b435b53bc3f99ab2248b1d80b | tar -x -C "$toolkit"
git -C "$toolkit" apply "$PWD/scripts/indoor/geo-toolkit-motion.patch"
(cd "$toolkit" && npm ci && npm run build)
node scripts/indoor/sync-local-scene.mjs "$toolkit"
node --import tsx --test tests/unit/campus-*.test.ts
npm run build:campus
npm run build:pages
```

For a newer toolkit revision, review the patch against the new renderer
and remove it once the toolkit includes these changes. Run the campus
browser tests for both the standalone site and the PGMaps development page. [campus-toolkit.test.ts](../tests/unit/campus-toolkit.test.ts)
compares 7,257 public visitor responses with revision `b37dee6`, including
route geometry, warnings and refusals. Inspect any differences before
accepting an updated reference.

## Try the west entrance

Open **Directions**, select **07-179** and **08-S101**, and show the route. Walking climbs six curved steps. **Avoid stairs and marked steps** follows the switchback ramp. Both trips rise one metre on Floor 1. The rounded lengths on the map are 33 m and 46 m. The ramp's grade and turning space still matter. Neither this filter nor the clearance test establishes accessibility.

Campus floors group nearby elevations for display. The route keeps the physical elevations, landings, and signed height changes. An open hall can have several names. A named area or a nearby door alone does not establish a passage. Follow local signs, access policies, and current lift information.

## Open the simplified 3D map

Choose **UNBC · 3D campus map** on the home screen or **3D map** in the
atlas. The public route is `#/projects/campus/3d`. It works without an import.
Tap a building or zoom in for rooms. Use **Fit campus** for the outlines.
On Floor 1, **Theatre steps** shows the stepped seating instead of solid rooms.
To check the central path, choose **Try 08-155 to 10-1060** and **Get directions**.
The trip is 30.1 m. **Step-by-step directions in 2D** opens the same endpoints
and profile in the atlas. Check access in person.

The first drawing is the campus outline. After it renders, a worker fetches,
checks and decodes the selected floor in the background. A hidden floor uploads
offscreen once. A visible floor uploads on its first draw. Zooming before
completion leaves the outline visible until the floor is ready. One drawing
covers all connected buildings on a floor, so panning between them needs no
further download. The map retains two floor drawings and cancels stale
downloads. Tap a floor to load it directly.

Building heights are schematic. Each simplified floor contains local triangles,
colours and selected atlas labels. Public labels use existing atlas destinations.
The route worker still uses the central graph and access filters. The 3D view
projects the route onto each floor separately. It does not infer paths or public
access from drawing gaps. The detailed viewer, authoring files, room records,
selection polygons and native-height layers remain separate.

### Simple 2D and shared floor areas

Choose **Simple 2D** from the atlas or the 3D map, or open
`#/projects/campus/plan`. It uses the same floor drawing and WebGL renderer
as 3D with an overhead camera. **2D map** retains the original detailed SVG
atlas. A trip stays active while switching between Simple 2D and 3D.

**Map key** explains retail, dining and elevator symbols. A number can
identify a point in a shared walking space. Raised shapes show destinations
at a schematic height. An open frontage can still be passable. A shutter
selection proposal does not establish a physical barrier or operating hours.

The simplified drawing uses the prepared native floor faces, their holes,
room blocks and wall geometry. Use the same `isDisplayPassage` decision as
the visitor. A reviewed hallway or atrium takes priority over names such
as Lounge, Coffee or Computer Lab. A mixed face can have a non-circulation
primary owner. Check all eligible members before choosing the floor colour.
Use a pale blue fill for walking surfaces, including skywalks. Use
checked atlas boundaries for destination colours. Never paint or subdivide
a floor using a reference contour. Intersect passage references with their
supporting native face only to place numbers. Keep restricted areas, stairs
and recessed theatres separate.

A numbered approach without a region of its own can share a generated
landing's label position only with a matching level, arrival identity and
overlapping reference. For example, 04-123 and 04-126 refer to different
ramp landings. Repeated numbers keep separate directory entries. In the
Agora the single 07-203 map label selects Plaza Street.

At campus scale, each exposed 3.5 m band retains its source colour and
darker side shading. The exporter works from the roof down. Each band
extends only to the next level, retaining setbacks and courtyards. The
heights are illustrative.

### Camera motion and route labels

In **Simple 2D** and **3D map**, drag to take over an animated move. Zoom,
tilt and focus controls use short transitions and respect the browser’s reduced
motion setting. A pinch in Simple 2D follows the moving midpoint. In 3D, two
fingers still rotate the map. The camera frames a trip in the space left by
the directions panel. Try **03-002 → 10-4000** on a phone. The first leg
should show both **A** and **To 4** above the panel. Switch to Floor 4 and
check **From 1** and **B**. After a manual pan or zoom, moving the panel
preserves that view. In 3D, **Fit campus** returns to the outlines while
retaining the directions. Zoom in again to show the line.

The drawing worker bounds consecutive groups of 128 triangles. The renderer
skips groups completely outside the view and preserves source order and
theatre mode for the rest. During a drag or small zoom it can translate or
scale the previous floor image while it covers every screen edge. It redraws
at native resolution on release or cancellation. Labels, route pins and hit
tests follow the displayed camera. A number that would cover the line can
move to a nearby position with a short leader. Its floor anchor, the measured
route vertices and the gaps between floors stay unchanged.
On short trips, the camera makes room for both pins. For example, travel from
**08-155** to **03-1032** and check Floor 2. The lift button, **From 1**,
the **B** pin and the destination number should be separate.

The detailed **2D map** checks and decompresses its package in a worker.
Its zoom buttons and keyboard shortcuts ease over 250 ms, or move instantly
with reduced motion enabled. It groups gesture updates by animation frame
and refreshes the exact SVG view and labels on release, after 120 ms without
input or during a large zoom. Panning at a fixed zoom leaves the distance
scale unchanged. A floor, layer or route change cancels pending transforms.

Run `npm run test:campus-drawings` for projection, motion and visibility
checks. After `npm run build:pages`, run
`npm run test:pages -- --grep 'Campus map gestures|cross-campus trip|UNBC west entrance'`
for touch, wheel, route placement and stair/ramp checks in Chromium.

### Detailed atlas and simplified floor agreement

The exporter reads the verified **2D map** archive directly for room
identities, names, floor cells and anchors. It checks the archive digest
and the hash of its route directory. Simple 2D and 3D share the resulting
drawing. The prepared model supplies floor support, openings and raised
volumes. “Named space” is a directory category and “Direct” describes a
route endpoint. Neither establishes a closed volume or permission to enter.

- Match the key, number and physical level. A one-to-one match requires 98%
  overlap relative to each footprint, including holes. 08-127 and 04-333
  now have schematic tops. 08-129 keeps its native lab block.
- The previous hallway rule coloured all 30 members of the bookstore's
  native region blue. A marker-only test enforced the regression. Where a
  hallway also supports separate named atlas cells, clip those cells to
  the original top triangles. Leave the rest of the hallway intact. Check
  both sides of the shutter and the interior independently of the label.
- When several rooms share a native region, compare their atlas union
  against the full region. Require 98% combined coverage and at least 95%
  support for each cell, with the anchor inside the intersection. Reject
  overlapping cells, missing members and mixed hallway assignments. Paint
  10-1586 and 10-1590 separately. Retain one tint for the open 10-1040 and
  10-1046 suite. Only 10-1040 has a public stop. No split adds a wall or door.
- A recessed theatre may share its atlas cell with an upper platform. Match
  an unassigned upper face to a unique theatre cover over more than half
  the face and require contact with its measured entrance on that level.
  Check the union for 08-165. Keep public approaches including 08-159 blue.
  The 08-166 association of door 1514947 still requires field verification.
- Elevator lobbies come from the atlas route graph. Deduplicate each lift
  and endpoint, then project the lobby on its actual floor. Show an amber
  warning if every incident transfer is uncertain. The 32 locations across
  nine groups include both Building 10 lifts on Floors 1–4. Only a verified
  public destination, such as 09-218-1, can also supply a numbered stop.
  No marker fills a shaft or establishes wheelchair access.

### Concourse and room display

The exporter used to leave an unnumbered floor finish neutral even inside
a hallway. Check for a public passage owner in the atlas on the same level.
Require 99.5% coverage of the anonymous face, exclude staff areas, slabs
and recesses, and recolour only that face. This restores the passage past
04-122 between 04-123 and 07-163 and the approaches beside 07-148.
The existing 04-123 to 07-163 route measures 10.81 m in all three profiles.

The native visitor omits raised blocks pending enclosure review. For the
simplified views only, add 0.575 m of schematic height to supported atlas
destinations. Use the intersection with the existing finished floor and
retain holes. Never derive access, real walls or a new route from a coloured
top. In the current export 125 shapes represent 146 numbered records.
Shared suites have one perimeter and keep separate eligible stops.

- The 07-240 atlas cell follows the Flexiglide frontage. The dining cell
  includes 07-301, 07-312, 07-300, 07-302 and the stair. Trace its perimeter
  between the spiral stair return and opposite column for one dining and
  pickup shape. This display seam is a presentation choice. Keep the
  vestibule, corridor and stair outside it. Preserve the original check
  for permission to approach 07-301.
- 06-370, 06-372 and 06-376 share an atlas face containing reception and
  an open work area. The NUGSS suite caption is user supplied. It has no
  tap target or routing alias. Keep the 06-388 vestibule blue. A room can
  have a shape without a public route stop, as with 06-356 and 06-358.
- The second 06-213 entry is an overhead reference. In **Solid rooms**
  show the lecture theatre on Floor 2 and a muted view down through the
  actual slab opening on Floor 3. The cutaway uses the measured height
  difference and a simplified backdrop. It adds no floor-level triangles
  across the opening. **Theatre steps** adds the seating run over the
  backdrop and hides the raised theatre top on Floor 2. Ordinary stairs remain available in either view.

The source stair export omitted seating context on several flights. Drawing
all treads in the shared mesh made them visible even in **Solid rooms**.
The model-bound run list in `scripts/indoor/campus-seating.ts` places the
07-212 and 07-238 arcs, the six central platforms and the 06-213 seating
in **Theatre steps**. Keep adjacent stair runs in both modes. Check model
identity, exact run, tread type and connector bindings before moving any
additional treads. The middle platforms are a display choice. For the
historical flight decisions see [the outdoor stair review](continuation/unbc-20261016/outdoor/REPORT.md).

Thin roof and slab strips could support wall bands around an empty wing.
Clip the simplified exterior bands to nearby native faces on their level,
including verified theatre covers and occupied stair landings. The allowance
is 0.9 m for facade depth plus 0.35 m for jambs and short corner returns.
Ignore detached anonymous material and narrow unassigned slivers.
These tolerances are for drawing only. Preserve interior openings and the
original navigation dataset. An arrival on another floor must never supply
a number here, even when the room number looks right.

### Checks before publication

`npm run build:pages` runs `npm run test:campus-drawings` first. Both the
pull request workflow and Pages deployment use this build command. The
checks read the actual exported buffers, including all five floor drawings
and the campus outline. They verify the following properties.

- Each storey has its original roof and side colours, with no duplicate
  side triangles or walls spanning more than one band.
- The 292 distinct numbered pathways and eight other reviewed open spaces
  have a label at the floor elevation with light blue walking space below it.
- The crossing between the two wings of Building 10 stays visible and
  routable on Floors 1–4. There is no basement crossing at that location.
- Review flat rooms, stair mesh groups, building edges and the theatre
  toggle on each affected floor. Inspect 04-245 for empty perimeters.
- The bookstore and simulation rooms retain their own floor colours and
  corridor-side arrivals. Check all 32 elevator markers on the actual
  walking surface at the graph elevation, including four uncertain stops.
- The manifest records the start and end indices of the schematic additions.
  Compare those triangles separately from all original floor, room and
  facade geometry. Retain the original full and vertical geometry digests
  for every level. The tests hash expanded triangle coordinates in
  millimetres after sorting, independent of draw order and vertex sharing.
  The campus overview and route directory stay byte-identical.

The approved numbers and geometry digests live in
`tests/fixtures/campus-pathways.json`. Keep them independent of the exporter.
When a source revision intentionally changes a floor, review that floor's
native walls, openings, open paths and labels in both Simple 2D and 3D,
document the decision, and update only the affected expectations. A new
asset checksum alone does not verify a visual change.

### Refresh the public drawings

Use the checked private export under **Export compact 3D floors** below. From
the repository root, run the following with the matching private data directory
and the compact index digest. Keep that directory outside the Pages build.

```sh
node --max-old-space-size=6200 --import tsx scripts/indoor/export-campus-scene.mjs \
  "$ROOT/data" "$FLOOR_SHA" app/campus-map/scene
node scripts/indoor/export-campus-directory.mjs
npm run build:pages
npm run test:pages -- --grep 'public 3D map|Simple 2D|Neighbouring buildings'
```

Review the six drawing files, the public stop list and the drawing manifest
before committing them. The scene must match the public graph revision.
Only the five occupied floor choices and the outline are included. The
combined and reference views remain in the private export. Preserve the
compressed drawing bytes when hosting the static files.

## Inspect the detailed local 3D project

Use the local **UNBC · Central hallways** project in OpenIndoorMaps. The public `#/projects/campus` link opens the self-contained 2D atlas. The 3D workspace at `#/projects/indoor` needs the matching visitor data. Its project, progressive manifest and prepared assets are separate from this repository.

1. In the indoor project, select **Central hallways** and **Walking**. Enter **08-155** (Agora) and **10-1060** (Corridor). Both endpoints are on the raised part of Floor 1.
2. Choose **3D rooms** and **Fit route**. Wait for the room details to finish loading. You should see a single blue line between A and B, two turns, 30.1 m and no floor changes. The same trip in the atlas uses 21 edges and 22 points.
3. Turn on **Show hallway paths** to inspect the surrounding network. Light blue lines can continue beyond A or B. Turn it off to isolate the dark blue route. The optional CAD comparison drawing does not determine the route.
4. Choose **3D relative heights** to inspect detailed walls and windows at the same elevations. Use **2D floor map** to check the native plan. Verify access on site. The sample has unconfirmed public and step-free access.

For an offline build, extract the matched `UNBC-OpenIndoorMaps` application and keep its original `app/data` directory and `serve.py` together. Build into a fresh directory next to the extracted copy. Use the locked dependencies and Node.js 24.

```sh
original=/path/to/UNBC-OpenIndoorMaps
preview=$(mktemp -d)
SITE_DEMOS=indoor PAGES_BASE_PATH=/ VITE_UNBC_CENTRAL_BUNDLE=1 VITE_UNBC_PROGRESSIVE=1 \
  npm run build:pages -- --outDir "$preview/app"
cp -R "$original/app/data" "$preview/app/"
python3 "$original/serve.py" --root "$preview/app" --no-browser
```

With the server running on port 8618, [open the example trip](http://127.0.0.1:8618/#/projects/indoor?package=%2Fdata%2Funbc-full%2Fproject.json&manifest=%2Fdata%2Funbc%2Fmanifest.json&view=3d&central=walk&paths=0&from=rm-1487816-800e4ffde566&to=rm-1487816-1949cc41e164). An explicit hosted view works on the first load. A manual ZIP import still opens the main map and may take several minutes to validate.

### How the wall and route layers work

- [Map layers](../app/indoor-project/map-layers.tsx) use the same height reference for both native visitor 3D views. The physical route ribbon replaces the flat line and its halo. [Trip markers](../app/indoor-project/campus-landing-layer.ts) follow the endpoint elevations even when the hallway network is hidden.
- [Room and wall display](../app/indoor-project/room-block-view.ts) uses prepared room solids and retains their original rings, holes and heights. Circulation, staff-only surfaces, unresolved outlines and assumed blocks receive no raised room cap. Name-based pastel colours help distinguish room uses and do not confer access. Small gaps preserve the space previously occupied by partitions.
- [Source level ownership](../app/indoor-project/native-wall-level-owner.ts) resolves known native elements. The display also groups identical ordered polygon rings of the same kind, including repeated repair pieces with unrelated IDs. It favours the level with the most nearby slab support, breaking ties toward the higher cut. The renderer also hides a section if a nearby slab exists but none of the samples at the centre and around its longest edge touch the assigned level. A void without any supporting evidence is inconclusive. IDs alone never determine which unrelated shapes to hide.
- **Joined exterior.** The simplified view traces the original slab perimeters at their own elevations. A bounded grid samples all visible slabs together at about 20 cm or coarser on large sites. A segment must have exterior air on one side and matching slab support on the other. The resulting 19 cm wide strip follows the edge past hidden columns and glazing. A spatial index finds nearby doorway footprints. The renderer projects each matching footprint onto the supported wall run and replaces that span of grey wall with a separate door panel. Doors on other levels and perpendicular door returns do not cut this strip. Enclosed stairwells and internal seams remain open. Narrow returns and door recesses can be approximate. Use the detailed view to inspect them.
- **Lower rooms.** A single named source face with a lower slab, a known higher record level, an explicit boundary and no prepared room block can show the drop. Multi-face, restricted and circulation areas are excluded. The cap stays on the surveyed lower surface. Its sides stop at the entry plane. The label moves to the centre only if that point falls inside the room. On Floor 1 the rule identifies 08-164 and 08-166. Both lecture theatre floors are 2 m below the hall. The grey retaining sides illustrate the drop. The outlines still require source review. Directions finish on the corridor side.
- [Theatre tiers](../app/indoor-project/lecture-room-details.ts) appear in both 3D modes when the full viewer provides internal seating steps. Each flight must match a single room on the same campus floor. Each tread must fit between the slab and entrance elevations and intersect the cut surface. The renderer clips each cap to that surface, including holes. A missing or invalid tread suppresses the flight. Both 08-164 and 08-166 have seven measured treads, roughly 0.25 m apart vertically. Tint follows elevation. The mesh adds no navigation steps, markers, seating positions or route edges.
- **Theatre outlines.** In 3D rooms, the low grey outline follows the entrance footprint, including the landing beyond the top tread. It joins nearby same-height exterior or shared walls within 65 cm and skips overlapping runs. This schematic outline uses the visible slab and door checks above. It does not certify an enclosure or a usable entrance. The detailed view retains its native wall sections. The [surface renderer](../app/indoor-project/precision-surface-layer.ts) orders overlapping paint with a fixed depth bias so that zoom and pitch do not push the floor or treads through the walls.
- **Doors and access.** In 3D rooms, blue panels show the location and width of mapped doors on the simplified outline. An explicitly closed source door gets a muted red panel. A panel can appear even if the source has no matching navigation edge. For example, the three upper theatre entrances at 08-164 and 08-166 have unmatched thresholds. No panel changes a door state or establishes access. The 2D plan, native sections and test closures keep their own behaviour.
- **Steps or solid rooms.** When the visible floor has measured tiers, the **Theatres** menu in **3D rooms** starts on **Steps**. **Solid rooms** swaps the steps for an amber cover at the standard room height above the entrance. The cover follows the same joined outline as the grey walls and mapped door panels. It spans the room-side landing, preserves openings in the seating and entrance floors and leaves the corridor clear. A missing or unusable outline falls back to the measured seating footprint. In Steps a thin grey strip finishes the exposed ledge along shared walls. Both choices keep the same labels, back walls, door panels and route. Append `&theatres=solid` to the 3D example URL to start with the covers in place. The setting stays with the open viewer until reload. **3D relative heights** always shows the measured steps. No cover enters the list of verified rooms or the selection layer.
- [Interior gaps](../app/indoor-project/solid-room-gaps.ts) in **Solid rooms** follow the existing partition widths. The renderer checks that the long sides of a simplified room wall fall in two different covers on the same level and that the room footprints cover the strip between them away from the corners. It removes the wall and cuts its footprint out of both covers, leaving flat floor paint at the entry elevation. If a cut would erase or split a cover, the original geometry stays visible. On Floor 1 this replaces the shared wall between the two theatres and four segments next to storage. The back wall, lower retaining face and hall-facing door panels remain. **Steps** keeps the full outline around the lower floors.
- **The room between the theatres.** The pink wedge is 08-162, AV Support Storage. Its floor sits 2 m below the hall. Two lower doors connect it to the theatres. It remains staff-only and has no public directions. In Solid rooms, a flat pink surface represents the room at the entrance plane. Steps and 3D relative heights keep its measured floor visible. Both simplified views extend the exterior wall down to the lower slab along exposed edges where there is no existing lower facade. This display rule requires one intact restricted source face with no openings, measured doors to two separate theatres on the same lower level, a common entry elevation, and existing wall runs around the entire fit. If the outline cuts the source face or overlaps a neighbouring cover, the viewer keeps the lower floor. This adds no enclosure, selection target or routing connection.
- The [central planner](../app/campus-map/solve.ts), hallway graph, door access rules, source measurements and exports are independent of these display choices. For display checks run `node --import tsx --test tests/unit/{room-block-view,native-lecture-ownership,native-wall-level-owner,precision-surface-layer,campus-landing-layer}.test.ts` in Bash. Repeat the trip at phone and desktop sizes and switch the path guides on and off.

### Replay the geometry checks on another visitor

Run the [3D audit](../scripts/indoor/audit-visitor-3d.mjs) on the extracted progressive data directory. It reads the manifest, checks stored assets and replays every available scope through the renderer’s geometry functions. It reports repeated identical cuts, room blocks, exterior segments and measured drops. It fails on repeated native cuts across levels, a facade detached from its level, or conflicting raised and recessed geometry. The optional second directory supplies the matching full project for stair ownership, tread elevations, optional covers and theatre outline checks. The report counts distinct doors represented by panels, even where one door spans multiple wall segments. The full run checks that each linked upper theatre panel has one side inside the fill and one outside. It also checks that staff insets stay flat, counts removed interior dividers and verifies that all exterior and retaining walls survive the change. The audit checks the ZIP and dataset hashes before reading its geometry. Omit that directory for a shell-only run that skips tiers. This automated check complements visual inspection. It cannot establish the accuracy of every room or opening.

```sh
node --max-old-space-size=6500 --import tsx scripts/indoor/audit-visitor-3d.mjs "$preview/app/data/unbc" "$preview/app/data/unbc-full" > "$preview/3d-report.json"
```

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

## Rebuild and time the SVG renderer

The [viewer patch](../scripts/indoor/campus-svg.patch) applies to the unpacked December atlas from commit `32aad7b`. It keeps a parsed source for each visited campus floor (at most four), reuses the mounted drawing for a route on that floor and batches caption measurements. Building sheets and CAD comparisons still use fresh drawings. The embedded graph, planner and artwork remain unchanged. For example, **08-155 → 10-1060** follows the revised hall and measures 30.15 m. The optional CAD model overlay is a separate static drawing.

To reproduce the viewer and compare it with the packaged asset, run these commands from the repository root with GNU patch and gzip installed.

```sh
work=$(mktemp -d)
git show 32aad7b:app/campus-map/atlas.bin > "$work/before.bin"
gzip -dc "$work/before.bin" > "$work/UNBC-Campus-Atlas.html"
patch -d "$work" -p1 -F0 < scripts/indoor/campus-svg.patch
gzip -dc app/campus-map/atlas.bin | cmp - "$work/UNBC-Campus-Atlas.html"
node scripts/indoor/benchmark-campus-svg.mjs "$work/before.bin" > "$work/results.json"
```

The benchmark uses Playwright Chromium and accepts `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. It runs the two unpacked viewers in alternating order at desktop and phone sizes. After warming the drawings it times six sample buttons, grouping by whether the displayed floor changes. Version 0 is the original and version 1 is the current asset. Each record contains milliseconds from click to viewer completion (`ms`) and to a second animation frame (`frames`). Neither measures download, the entire opacity transition or the solver in isolation. The run fails if a route, view, overlay or directions digest changes.

To regenerate all eight files from the developer kit, keep the scratch directory above and set `DEV` as described below. Run the synchronizer into a separate directory first.

```sh
mkdir -p "$work/app/campus-map" "$work/app/indoor-project"
python3 -B scripts/indoor/sync-campus.py --repo "$work" \
  --graph "$DEV/graph" --viewer "$work/UNBC-Campus-Atlas.html" \
  --source "$DEV/inputs/levels-ramps.json" --checks "$DEV/inputs"
```

The only changes from the December package should be `atlas.bin` and the `atlas` and `asset` digests in its manifest. Compressor versions can affect the compressed digest. Check the unpacked HTML too.

## Match the offline edition

The prepared visitor includes **UNBC · Central hallways** for 2D, 3D and directions. Its **Prepared project** option retains the original paths. The visitor needs its own package, manifest and associated assets. The standard Pages build can open the four-floor atlas independently.

The December development snapshot pairs OpenIndoorMaps `1b51f1e370042ecac0120869edcae3ed51d039c0` with Reviter `d215d4e698ebc02af0fdabcc9adfaa0a7d9924c7`. Use the matched archives for a local visitor. Keep authoring records, native models and private review files outside the public repository.

| File | SHA-256 |
| --- | --- |
| Reviewed graph, `graph/publish.json` | `f68e372aef813427e9cad54ee3e76de118e1bb8a700eb67be4956baaaa156286` |
| Prepared visitor, `UNBC.campus-viewer.zip` | `7a14cc29fed8810d863f9446a7a19d06308fe05b861ea92b047acf66e26e2991` |

The original verification script pins the issued viewer and manifest. Run it on a clean checkout of `32aad7b` before applying the SVG changes. Extract `UNBC-OpenIndoorMaps-Developer.zip` and run the following from the repository root. Set `DEV` to the extracted developer directory.

```sh
DEV=../UNBC-OpenIndoorMaps-Developer
python3 -B "$DEV/check-central.py" "$PWD"
python3 -B scripts/indoor/test_campus_stair_heights.py "$DEV/graph/publish.json"
```

The first check runs [the synchronizer](../scripts/indoor/sync-campus.py) in a temporary directory and compares eight generated assets. The [stair checks](../scripts/indoor/campus_stair_heights.md) cover measured geometry and landing joins. Keep the graph, viewer, source identity and door evidence together. A different project must pass its own import and validation.

The [hallway extension](../scripts/indoor/hallway-extension/README.md), [centreline](../scripts/indoor/centreline/README.md) and [connectivity](../scripts/indoor/completion/README.md) scripts replay earlier studies against their own inputs. Use the matching plan toolkit for the December graph, door studies and sign intake. Earlier reports describe the networks at the time of each study.

## Building outlines and drawing detail

In **3D rooms**, choose all buildings, enable room reveal and zoom out. The viewer joins measured floor profiles by logical storey and uses their silhouettes at campus scale. A height increment of 3.5 m and the tints indicate storey order. They are schematic. A progressive floor without whole-campus profiles uses its own verified slab boundaries. Missing profiles keep the flat overview. The building shapes collapse at zoom 17–18. Detailed room fills appear across zoom 17.5–18.5, followed by wall detail. The viewer reuses the selected floor and route.

The simplified renderer groups numeric cells into a single cap when the prepared perimeter and the cells agree. It can trim shallow outward jogs up to 0.35 ft over spans up to 6 ft, subject to a 0.5% area limit, nearby door and neighbour checks. It skips holes, multi-part blocks, exact or residual cells and ambiguous geometry. The original shapes remain available for picking, the 2D floor, relative heights and route calculations. Smaller meshes reduce drawing work. They do not reduce the size of the source files.

In the ordinary 3D view, the exterior wall follows the supported edge of each floor. The viewer draws a continuous strip across shallow window recesses and pillar projections when the line returns to its original direction and position. Each offset can be at most 18 cm deep and 5 m wide. This is a geometric rule, so it also applies to similar shallow trim. It skips door areas, gaps in support, changes of level and theatre rims. A grid sample that lands on an adjacent corner gets a second check inside the same end cell. A short return missed by the grid can only align supported strips perpendicular to that return. The viewer keeps the original outlines for fitting theatres and the original cuts for door panels. Choose **Native heights 3D** to inspect architectural detail.

The Floor 1 regression case on private visitor revision `ef67ddb8` has 398 ordinary room blocks. Grouping cap cells and trimming eligible bends reduces their initial cap and side mesh from 121,590 to 91,422 vertices (24.8%). Separately, joining straight exterior runs and shallow offsets reduces the solid-view wall rectangles from 2,011 to 1,436 (28.6%), excluding the 46 unchanged door panels. These figures cover different geometry and cannot be added. They measure neither download size nor frame time. The central walking example from 08-155 to 10-1060 retains 21 edges, 22 points and a displayed length of 30.1 m.

## Private visitor web setup

The public Pages build continues to accept a local viewer ZIP. A separately hosted progressive visitor can start in 3D and load the selected floor on demand. Use a private origin with access checks on every path, including static assets and all data files. Anyone who can open the visitor site can download the files it serves. An unlisted link offers no access control.

With a current checked private delivery tree and its exact visitor JSON, generate the optional measurement file outside the repository. Use the existing progressive manifest in the delivery tree. In this example `ROOT` points at a staging directory with `data/unbc`, `data/unbc-plans`, `data/unbc-routing` and `data/unbc-full`. Keep staging and build output separate.

```sh
DETAIL_SHA=$(node --max-old-space-size=5400 --import tsx scripts/indoor/visitor-3d-details.ts \
  "$VISITOR_JSON" "$ROOT/data/unbc/manifest.json" "$ROOT/data/visitor-3d")
SITE_DEMOS=indoor PAGES_BASE_PATH=/ VITE_UNBC_CENTRAL_BUNDLE=1 VITE_UNBC_PROGRESSIVE=1 \
  VITE_VISITOR_3D_SHA256="$DETAIL_SHA" npm run build:pages
```

Merge the built app with its matching private data for staging. Serve from the root of the private origin. Keep .gz, .part and .bin assets byte-exact. HTTP compression can be used for regular HTML, JavaScript, JSON and CSS. Follow the repository publication and restore checks before a release.

An example link for a fresh browser is `/#/projects/visitor?manifest=%2Fdata%2Funbc%2Fmanifest.json&central=walk&view=3d&theatres=solid&paths=0`. Add `&from=rm-1487816-800e4ffde566&to=rm-1487816-1949cc41e164` to preselect the Floor 1 example. Choose **Get directions** to check the 30.1 m result. Select **Fit campus** to see the buildings again.

The optional drawing contains native slab profiles, internal seating flights screened against enabled routes, and door evidence for theatre insets. Its hash is fixed at build time. The viewer checks the project and manifest revision before drawing. The worker receives its original routing data. When the file is missing or differs, the viewer falls back to the prepared floor and omits the optional controls. The normal public build has no file configured.

### Export compact 3D floors

The optional export uses the checked progressive visitor delivery above. Each
available scope gets a separate compressed drawing, including combined levels
and reference levels. A new model still needs the reviewed rooms, alignment
and navigation preparation described in the project guide. Check the
manifest's unavailable scopes before claiming complete coverage.

Run this after generating `DETAIL_SHA` and before the private build. Choose
a fresh output directory outside the repository. Keep the audit file outside
the served tree because it contains room keys.

```sh
FLOOR_SHA=$(node --max-old-space-size=6200 --import tsx scripts/indoor/export-visitor-3d.ts \
  "$ROOT/data/unbc" "$ROOT/data/visitor-3d/$DETAIL_SHA.json" \
  "$ROOT/data/visitor-3d" "$AUDIT_DIR/visitor-3d-report.json")
SITE_DEMOS=indoor PAGES_BASE_PATH=/ VITE_UNBC_CENTRAL_BUNDLE=1 VITE_UNBC_PROGRESSIVE=1 \
  VITE_VISITOR_3D_SHA256="$DETAIL_SHA" VITE_VISITOR_FLOORS_SHA256="$FLOOR_SHA" \
  npm run build:pages
```

Stage the built application with the original delivery and the generated
`data/visitor-3d` directory. Regenerate both pins when the dataset, revision
or drawing rules change. The ordinary public build needs neither pin.
A link cannot override them. Serve the gzip streams in `.bin` files
unchanged as binary data, without an HTTP Content-Encoding header.

| Treatment | What the exporter does |
| --- | --- |
| Simplified paint | Build the same closed room blocks, exterior wall bands, door panels, solid and stepped theatres, and campus outlines as the standard 3D view. Union the eligible pieces of each surface separately using the precision worker's exact routine. |
| Exact geometry | Keep original selection polygons and closed-block hit areas, door footprints, labels, treads, ramp context, holes and ownership. Reuse equal point pairs and geometries. Store geographic coordinates as two doubles and encode only the order of their indices as integer differences. |
| On demand | Leave the full prepared floor and native-height architecture in the original assets. The existing plan and navigation loaders still own 2D and directions. |

The viewer checks the index digest, project, revision, details hash, selected
scope and prepared binding before loading a drawing. It checks the stored
digest and both lengths before using geometry. Missing, damaged or stale
drawings fall back to the original loader. Saved offline maps follow the
existing offline path. The compact drawing is never registered as a verified
authoring floor or used as a source of routes.

The report lists input and output bytes, point counts, exact selection
counts and room keys per scope. The room label `reduced` means fewer ring
vertices after simplification and union. The counts exclude ring-closing
duplicates and are distinct from triangulated GPU vertex counts. These
labels describe the drawing only. They cannot approve an enclosure or
change access. Deduplicate overlapping room keys and shared asset paths
when reporting totals across scopes.

For regression testing, compare fixed views with and without the floor pin.
Check the campus overview, route, zoomed wall edges, solid and stepped seats,
selection and native heights. Test missing or corrupt binaries and confirm
the legacy floor loads. Time navigation through the **Map drawn** status,
including source indexing and the rendered frame, with the same viewport,
browser and compression on both builds.

### Shared campus controls

Simple 2D and 3D share the hospital discovery panel, location cards, building
and level menus, direction inputs, share links and step preview. The campus
adapter in `app/campus-map/venue.ts` keeps the public stop key, building and
display floor together. Always use the atlas floor assignment. Room numbers
do not encode the displayed floor. The camera follows native route points and
changes the drawing after a lift or stair instruction.

Refresh the directory after exporting a scene. It binds the search descriptions
and anchor points to the public graph and the ordered public place list. The
standalone detailed 2D atlas retains its own sandbox and accepts the same
checked place or trip keys. Neither scene view needs the private viewer ZIP.
Keep solving in the campus worker so closure rules and all three route
profiles stay in effect. Use the Pages tests to check the sample walk,
bookstore card, lift and shared mobile directions before publication.
