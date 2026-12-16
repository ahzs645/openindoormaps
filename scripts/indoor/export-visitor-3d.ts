import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import type { FeatureCollection, MultiPolygon } from "geojson";
import {
  progressiveSha256,
  validateProgressiveManifest,
  verifyProgressiveAssetBytes,
  type ProgressiveManifest,
  type ProgressiveScope,
  type ProgressiveShell,
  type ProgressivePresentationContext,
  type ProgressiveOverview,
} from "../../app/indoor-project/progressive-delivery";
import { decodeStoredProgressiveFloor } from "../../app/indoor-project/progressive-stored-floor";
import { decodeVisitorDetails } from "../../app/indoor-project/visitor-3d-details";
import {
  decodeDrawing,
  floorEntry,
  floorFormat,
  type Visitor3dIndex,
  type Visitor3dFloor,
} from "../../app/indoor-project/visitor-3d-floor";
import { compileDrawing, encodeDrawing } from "./visitor-3d-floor";

const [root, detailsFile, dest, reportFile] = process.argv.slice(2);
if (!root || !detailsFile || !dest || !reportFile)
  throw new Error(
    "Expected progressive directory, checked <sha256>.json visitor details, output directory and audit file",
  );
const manifest: ProgressiveManifest = JSON.parse(
  await readFile(path.join(root, "manifest.json"), "utf8"),
);
validateProgressiveManifest(manifest);
const detailBytes = await readFile(detailsFile);
const hash = progressiveSha256(detailBytes);
if (!detailsFile.endsWith(hash + ".json"))
  throw new Error("Use the pinned visitor details file");
const details = await decodeVisitorDetails(detailBytes, hash, manifest);
const index: Visitor3dIndex = {
  format: floorFormat,
  revision: manifest.revisionSha256,
  dataset: manifest.provenance.datasetSha256,
  details: hash,
  floors: [],
};

async function readJson<T>(id: string): Promise<T> {
  const asset = manifest.assets[id];
  const carrier = asset.representations.find(
    (r) => r.encoding === "gzip" || r.encoding === "identity",
  );
  if (!carrier) throw new Error("Missing visitor asset");
  const stored = await readFile(path.join(root, carrier.path));
  assert.equal(stored.length, carrier.bytes);
  assert.equal(progressiveSha256(stored), carrier.sha256);
  const bytes = carrier.encoding === "gzip" ? gunzipSync(stored) : stored;
  verifyProgressiveAssetBytes(asset, bytes);
  return JSON.parse(bytes.toString("utf8"));
}
const shell = await readJson<ProgressiveShell>(manifest.shellAssetId);
assert.deepEqual(shell.source, manifest.provenance.source);
const digest = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
function vertices(shapes: Pick<FeatureCollection<MultiPolygon>, "features">) {
  let count = 0;
  for (const f of shapes.features)
    for (const polygon of f.geometry.coordinates)
      for (const ring of polygon) count += ring.length - 1;
  return count;
}
async function compile(scope: ProgressiveScope) {
  const { preparedFloor } = await decodeStoredProgressiveFloor(
    manifest,
    scope,
    (_asset, carrier) => readFile(path.join(root, carrier.path)),
  );
  const context = await readJson<ProgressivePresentationContext>(
    scope.contextAssetId,
  );
  const overview = await readJson<ProgressiveOverview>(scope.overviewAssetId);
  const { descriptor } = scope.display;
  assert.deepEqual(context.binding, descriptor.binding);
  assert.deepEqual(overview.binding, descriptor.binding);
  const value = compileDrawing(
    shell,
    preparedFloor,
    context,
    overview,
    details,
  );
  const raw = encodeDrawing(value);
  const stored = gzipSync(raw, { level: 9 });
  const entry = {
    id: scope.id,
    binding: descriptor.bindingSha256,
    hash: progressiveSha256(stored),
    bytes: stored.length,
    expanded: raw.length,
  };
  index.floors.push(entry);
  floorEntry(index, manifest, scope, hash);
  const decoded = decodeDrawing<Visitor3dFloor>(gunzipSync(stored));
  const sha256 = digest(value);
  assert.equal(digest(decoded), sha256, "Drawing round trip");
  const { drawing, floor } = decoded;
  const rooms = floor.stairCutRooms.features.map((f, i) => {
    const after = drawing.blocks.features[i];
    assert.equal(f.properties?.key, after.properties?.key);
    const input = vertices({ features: [f] }),
      rendered = vertices({ features: [after] });
    return {
      key: f.properties?.key,
      policy: rendered < input ? "reduced" : "preserved",
      input,
      rendered,
    };
  });
  assert.equal(
    digest(floor.selectionAreas.features.map((f) => f.geometry)),
    digest(preparedFloor.selectionAreas.features.map((f) => f.geometry)),
    "Selection geometry",
  );
  await writeFile(path.join(dest, entry.hash + ".bin"), stored);
  return {
    label: scope.label,
    id: scope.id,
    sha256,
    originalBytes: [
      scope.overviewAssetId,
      scope.contextAssetId,
      ...scope.display.chunkAssetIds,
    ].reduce(
      (n, id) =>
        n +
        manifest.assets[id].representations.find(
          (r) => r.encoding === "gzip" || r.encoding === "identity",
        )!.bytes,
      0,
    ),
    drawingBytes: entry.bytes,
    uniquePairs: raw.readUInt32LE(),
    storage: {
      coordinateBytes: raw.readUInt32LE() * 16,
      topologyBytes: raw.readUInt32LE(4),
      metadataBytes:
        raw.length - 8 - raw.readUInt32LE() * 16 - raw.readUInt32LE(4),
    },
    simplified: {
      roomVerticesBefore: vertices(floor.stairCutRooms),
      roomVerticesAfter: vertices(drawing.blocks),
      wallAndDoorSections: drawing.walls.features.reduce(
        (n, f) => n + f.geometry.coordinates.length,
        0,
      ),
      buildingFeatures: drawing.buildings.features.length,
    },
    exact: {
      selectionFeatures: floor.selectionAreas.features.length,
      roomHits: floor.stairCutRooms.features.length,
      doorFootprints: floor.presentation.display.doorFootprints.features.length,
      labels: floor.presentation.display.labels.features.length,
      stairSurfaces: floor.nativeStairs.features.length,
    },
    rooms,
    onDemand: {
      preparedWalls: context.extrusionWalls.features.length,
      nativeWindows: preparedFloor.presentation.nativeWindows.features.length,
    },
  };
}
await mkdir(dest, { recursive: true });
const views = [];
for (const scope of manifest.scopes) {
  console.error("Exporting", scope.label);
  views.push(await compile(scope));
}
const bytes = Buffer.from(JSON.stringify(index));
const pin = progressiveSha256(bytes);
await writeFile(path.join(dest, hash + ".json"), detailBytes);
await writeFile(path.join(dest, pin + ".json"), bytes);
await writeFile(
  reportFile,
  JSON.stringify(
    {
      index: pin,
      source: shell.source.modelSha256,
      dataset: index.dataset,
      revision: index.revision,
      details: hash,
      views,
    },
    null,
    2,
  ) + "\n",
);
console.log(pin);
