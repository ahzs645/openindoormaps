import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync, gunzipSync } from "node:zlib";
import { encodeDrawing } from "../../scripts/indoor/visitor-3d-floor";
import {
  decodeDrawing,
  floorEntry,
  floorFormat,
  type Visitor3dIndex,
} from "../../app/indoor-project/visitor-3d-floor";
import type {
  ProgressiveManifest,
  ProgressiveScope,
} from "../../app/indoor-project/progressive-delivery";

const origin = [-123.092_801_234_567_89, 52.9];
const near = [origin[0] + 1e-12, origin[1]];
const ring = [origin, near, [-123, 52.8], [-123, 52.9], origin];
const hole = [
  [-123.02, 52.88],
  [-123.01, 52.88],
  [-123.01, 52.89],
  [-123.02, 52.88],
];
function collection(type: string, coordinates: unknown) {
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        id: 3,
        geometry: { type, coordinates },
        properties: { key: "place", roomKeys: ["a", "b"], access: "staff" },
      },
    ],
  };
}
test("visitor drawing keeps holes, islands, near-coincident points, ownership and original picks", () => {
  const room = collection("MultiPolygon", [[ring, hole], [ring]]);
  const payload = {
    room,
    picks: structuredClone(room),
    floor: collection("Polygon", [ring, hole]),
    door: collection("Point", origin),
    markers: collection("MultiPoint", [near, origin]),
    wall: collection("LineString", ring),
    edges: collection("MultiLineString", [ring, hole]),
    empty: collection("MultiPolygon", []),
  };
  const original = structuredClone(payload);
  const wire = encodeDrawing(payload);
  assert.equal(wire.readUInt32LE(), 7);
  assert.deepEqual(wire, encodeDrawing(payload));
  assert.deepEqual(decodeDrawing(gunzipSync(gzipSync(wire))), original);
  assert.deepEqual(payload, original);
});
test("point index deltas include long jumps, repeated vertices and reversals", () => {
  const points = Array.from({ length: 10_000 }, (_, i) => [i / 17, i / 23]);
  const input = collection("LineString", [
    ...points,
    points[0],
    points.at(-1),
    ...points.reverse(),
  ]);
  assert.deepEqual(decodeDrawing(encodeDrawing(input)), input);
});
test("damaged topology, truncated records and unsupported dimensions fail closed", () => {
  const wire = encodeDrawing(collection("Point", origin));
  const damaged = Buffer.from(wire);
  damaged[24] = 4;
  assert.throws(() => decodeDrawing(damaged), /Unknown drawing point/);
  assert.throws(() => decodeDrawing(wire.subarray(0, 24)));
  assert.throws(() => encodeDrawing(collection("Point", [1, 2, 3])));
  assert.throws(() => encodeDrawing(collection("Point", [0, Number.NaN])));
  assert.throws(() => encodeDrawing(collection("Unexpected", [])));
});
test("a floor must match the requested scope, geometry, revision, project and pinned details", () => {
  const manifest = {
    revisionSha256: "R",
    provenance: { datasetSha256: "D" },
  } as ProgressiveManifest;
  const scope = {
    id: "floor",
    display: { descriptor: { bindingSha256: "B" } },
  } as ProgressiveScope;
  const item = {
    id: "floor",
    binding: "B",
    hash: "a".repeat(64),
    bytes: 100,
    expanded: 1000,
  };
  const index: Visitor3dIndex = {
    format: floorFormat,
    revision: "R",
    dataset: "D",
    details: "T",
    floors: [item],
  };
  const get = (i: Visitor3dIndex) => floorEntry(i, manifest, scope, "T");
  assert.equal(get(index), item);
  for (const k of ["format", "revision", "dataset", "details"])
    assert.throws(() => get({ ...index, [k]: "stale" }));
  for (const invalid of [
    { binding: "old" },
    { id: "other" },
    { hash: "../other" },
    { bytes: 0 },
    { expanded: 200_000_000 },
  ])
    assert.throws(() => get({ ...index, floors: [{ ...item, ...invalid }] }));
});
