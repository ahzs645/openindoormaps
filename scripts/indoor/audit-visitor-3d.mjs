// Run with node --import tsx against a local progressive visitor data directory.
import assert from "node:assert/strict";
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
  const { detailed, exterior } = visitorWallViews(source, areas, {
    lines: nativeSurfacePerimeters(shell, areas),
    doors: doorFootprints,
  });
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
  return {
    scope: scope.label,
    source: source.features.length,
    detailed: detailed.features.length,
    repeatedBefore: repeatedCuts(source),
    repeatedAfter: repeats,
    facadeSegments: exterior.features.reduce(
      (sum, f) => sum + f.geometry.coordinates.length,
      0,
    ),
    roomBlocks: blocks.features.length,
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
