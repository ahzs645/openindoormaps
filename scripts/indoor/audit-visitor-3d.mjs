// Run with node --import tsx against a local progressive visitor data directory.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { fetchHostedProject } from "../../app/indoor-project/hosted-project.ts";
import { solidRoomGaps } from "../../app/indoor-project/solid-room-gaps.ts";
import pointInPolygon from "@turf/boolean-point-in-polygon";
import {
  fittedLectureSurfaces,
  lectureRoomDetails,
} from "../../app/indoor-project/lecture-room-details.ts";
import process from "node:process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  progressiveSha256,
  validateProgressiveManifest,
  verifyProgressiveAssetBytes,
} from "../../app/indoor-project/progressive-delivery.ts";
import { decodeStoredProgressiveFloor } from "../../app/indoor-project/progressive-stored-floor.ts";
import { nativeSurfacePerimeters } from "../../app/indoor-project/native-surface-perimeters.ts";
import {
  visitorWallViews,
  closedRoomBlocks,
  recessedAreas,
} from "../../app/indoor-project/room-block-view.ts";

const root = process.argv[2];
if (!root)
  throw new Error(
    "Pass the directory containing the progressive manifest.json",
  );
const manifest = JSON.parse(
  await readFile(join(root, "manifest.json"), "utf8"),
);
validateProgressiveManifest(manifest);

async function readJson(id) {
  const asset = manifest.assets[id];
  const carrier = asset.representations.find(
    (r) => r.encoding === "gzip" || r.encoding === "identity",
  );
  const bytes = await readFile(join(root, carrier.path));
  assert.equal(progressiveSha256(bytes), carrier.sha256);
  const logical = carrier.encoding === "gzip" ? gunzipSync(bytes) : bytes;
  verifyProgressiveAssetBytes(asset, logical);
  return JSON.parse(logical.toString("utf8"));
}

const shell = await readJson(manifest.shellAssetId);

// The lightweight shell omits native seating. Accept a matching, local
// hosted project for the same source checks that the full viewer performs.
async function readViewer(directory) {
  const { bytes, sha256 } = await fetchHostedProject(
    "https://local.invalid/project.json",
    {
      signal: new AbortController().signal,
      fetcher: async (url) =>
        new Response(await readFile(join(directory, new URL(url).pathname))),
    },
  );
  assert.equal(sha256, manifest.provenance.packageSha256);
  const name = "viewer/indoor.json";
  const indoor = unzipSync(bytes, { filter: (f) => f.name === name })[name];
  assert.equal(
    createHash("sha256").update(indoor).digest("hex"),
    manifest.provenance.datasetSha256,
  );
  return JSON.parse(new TextDecoder().decode(indoor));
}
const viewer = process.argv[3] ? await readViewer(process.argv[3]) : undefined;
function repeatedCuts(walls) {
  const levels = new Map(),
    repeated = new Set();
  for (const { geometry, properties: p } of walls.features) {
    if (!p.nativePhysical) continue;
    const k = p.kind + JSON.stringify(geometry.coordinates);
    if (levels.has(k) && levels.get(k) !== p.levelId) repeated.add(k);
    levels.set(k, p.levelId);
  }
  return repeated.size;
}

async function review(scope) {
  const { preparedFloor: floor } = await decodeStoredProgressiveFloor(
    manifest,
    scope,
    (_asset, carrier) => readFile(join(root, carrier.path)),
  );
  const context = await readJson(scope.contextAssetId);
  assert.deepEqual(context.binding, scope.display.descriptor.binding);
  const source = context.extrusionWalls;
  const { records, doorFootprints } = floor.presentation.display;
  const { areas, drops } = recessedAreas(
    floor.stairCutAreas,
    records,
    shell,
    floor.stairCutRooms,
  );
  const blocks = closedRoomBlocks(floor.stairCutRooms, records);
  const lecture = viewer ? lectureRoomDetails(viewer, areas) : undefined;
  const { detailed, exterior, panels, roomOutlines } = visitorWallViews(
    source,
    areas,
    {
      rims: lecture?.rims,
      insets: lecture?.insets,
      lines: nativeSurfacePerimeters(shell, areas),
      doors: doorFootprints,
    },
  );
  const repeats = repeatedCuts(detailed);
  assert.equal(repeats, 0, scope.label);
  for (const { properties: p } of blocks.features) {
    assert.ok(
      !p.circulation &&
        !p.restricted &&
        p.access !== "staff" &&
        !p.boundaryReviewRequired &&
        !drops.has(p.key),
      scope.label,
    );
  }
  const slabBases = new Map(
    areas.features
      .filter((f) => f.properties.nativeFloor)
      .map((f) => [f.properties.levelId, f.properties.base]),
  );
  for (const { properties: p } of exterior.features)
    assert.equal(p.base, slabBases.get(p.levelId), scope.label);
  const doorIds = new Set();
  for (const { properties: p } of panels.features) {
    assert.equal(p.base, slabBases.get(p.levelId), scope.label);
    assert.ok(
      doorFootprints.features.some(
        ({ properties: d }) =>
          d.id === p.sourceDoor &&
          d.levelId === p.levelId &&
          d.state === p.state,
      ),
      scope.label,
    );
    doorIds.add(p.sourceDoor);
  }
  const tiers = {};
  const fittedDoors = new Set();
  let interiorDividersRemoved = 0;
  const staffInsets = [];
  const sourceDoors = new Map(viewer?.doors?.map((d) => [d.id, d]) ?? []);
  const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (lecture) {
    for (const { properties: p } of lecture.tiers.features) {
      const room = areas.features.find(
        (f) => f.properties.key === p.key,
      )?.properties;
      assert.ok(
        room &&
          drops.has(p.key) &&
          room.floorTop === p.base &&
          p.height > p.base &&
          p.height < room.recessTop,
        scope.label,
      );
      const number = records.find((r) => r.key === p.key)?.number ?? p.key;
      (tiers[number] ??= []).push(Number((p.height - room.base).toFixed(4)));
    }
    assert.equal(
      lecture.covers.features.length,
      lecture.rims.features.length,
      scope.label,
    );
    const fitted = fittedLectureSurfaces(lecture, roomOutlines);
    const solid = solidRoomGaps(fitted.solid, exterior);
    interiorDividersRemoved = solid.dividers;
    // The outside and retaining walls must pass through unmodified.
    const kept = new Set(solid.walls.features);
    for (const f of exterior.features)
      if (!f.properties.roomRim) assert.ok(kept.has(f), scope.label);
    const gapCount = solid.rooms.features.length - fitted.solid.features.length;
    assert.ok(solid.dividers ? gapCount >= 2 : gapCount === 0, scope.label);
    for (const cover of solid.rooms.features) {
      if (!cover.properties.key) {
        const p = cover.properties;
        assert.ok(p.displayOnly && p.base === p.height, scope.label);
        continue;
      }
      const key = cover.properties.key;
      if (cover.properties.access === "staff") {
        const p = cover.properties;
        assert.ok(
          p.displayOnly && p.base === p.height && !drops.has(key),
          scope.label,
        );
        const room = records.find((r) => r.key === key);
        assert.equal(room?.access, "staff", scope.label);
        staffInsets.push(room.number ?? key);
        continue;
      }
      const rim = lecture.rims.features.find((f) => f.properties.key === key);
      // A fitted room ends at the panel. Its corridor side must stay clear.
      for (const panel of panels.features) {
        const { sourceDoor, levelId } = panel.properties;
        if (
          levelId !== rim.properties.levelId ||
          !sourceDoors.get(sourceDoor)?.roomKeys?.includes(key)
        )
          continue;
        const [a, b, c, d] = panel.geometry.coordinates[0][0];
        assert.notEqual(
          pointInPolygon(midpoint(a, b), cover),
          pointInPolygon(midpoint(c, d), cover),
          scope.label + " door " + sourceDoor,
        );
        fittedDoors.add(sourceDoor);
      }
    }
    for (const { properties: p } of lecture.covers.features)
      assert.ok(
        p.displayOnly && p.height > p.base && drops.has(p.key),
        scope.label,
      );
    for (const { properties: p } of lecture.rims.features)
      assert.ok(
        exterior.features.some((f) => f.properties.roomRim === p.key),
        scope.label,
      );
  }
  return {
    scope: scope.label,
    ...(lecture
      ? {
          tierElevationsAboveSlabMetres: tiers,
          fittedTheatreDoors: fittedDoors.size,
          staffInsets,
          interiorDividersRemoved,
        }
      : {}),
    source: source.features.length,
    detailed: detailed.features.length,
    repeatedBefore: repeatedCuts(source),
    repeatedAfter: repeats,
    facadeSegments: exterior.features.reduce(
      (sum, f) =>
        sum + (f.properties.roomRim ? 0 : f.geometry.coordinates.length),
      0,
    ),
    staffRetainingSegments: exterior.features.reduce(
      (n, f) =>
        n + (f.properties.displayOnly ? f.geometry.coordinates.length : 0),
      0,
    ),
    roomBlocks: blocks.features.length,
    doorsWithPanels: doorIds.size,
    dropsMetres: Object.fromEntries(
      [...drops].map(([key, d]) => [
        records.find((r) => r.key === key)?.number ?? key,
        d.metres,
      ]),
    ),
  };
}

const scopes = [];
for (const scope of manifest.scopes) scopes.push(await review(scope));
process.stdout.write(
  JSON.stringify({ revision: manifest.revisionSha256, scopes }, null, 2) + "\n",
);
