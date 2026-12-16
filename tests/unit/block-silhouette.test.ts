import test from "node:test";
import assert from "node:assert/strict";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import { simplifiedBlockSurfaces } from "../../app/indoor-project/block-silhouette";
import type { IndoorDataset } from "../../app/indoor-project/contract";
import { geographicPoint } from "../../app/indoor-project/routing";
import { nativeSurfacePerimeters } from "../../app/indoor-project/native-surface-perimeters";

type Point = [number, number];
const data = {
  alignment: {
    originFeet: [0, 0, 0],
    originGeographic: [-122, 53],
    projectionLatitude: 53,
    rotationRadians: 0.31,
    horizontalMetresPerFoot: 0.3048,
  },
} as IndoorDataset;
const project = (ring: Point[]) =>
  [...ring, ring[0]].map((p) => geographicPoint(data, p));
const box = (x: number, y: number, w: number, h: number): Point[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];
const jog = (depth = 0.2): Point[] => [
  [0, 0],
  [20, 0],
  [20, 10],
  [11, 10],
  [11, 10 + depth],
  [9, 10 + depth],
  [9, 10],
  [0, 10],
];
const block = (
  ring: Point[],
  parts: Point[][][] = [[ring]],
): Feature<MultiPolygon> => ({
  type: "Feature",
  id: "room",
  properties: {
    key: "room",
    base: 2,
    height: 2.61,
    nativePhysical: true,
    nativeBoundaryPartsFeet: [[ring]],
    nativeDisplayPartsFeet: parts,
  },
  geometry: {
    type: "MultiPolygon",
    coordinates: parts.map((p) => p.map(project)),
  },
});
const render = (
  features: Feature<MultiPolygon>[],
  doors: Feature<Polygon>[] = [],
) =>
  simplifiedBlockSurfaces(
    data,
    { type: "FeatureCollection", features },
    { type: "FeatureCollection", features: doors },
  );

test("the drawing groups cap cells, removes a small outward jog and uses the same perimeter for its sides", () => {
  const room = block(jog(), [[box(0, 0, 20, 10)], [box(9, 10, 2, 0.2)]]);
  const original = structuredClone(room);
  const mesh = render([room]);
  const cap = mesh.features[0];
  assert.deepEqual(cap.geometry.coordinates, [[project(box(0, 0, 20, 10))]]);
  assert.deepEqual(
    nativeSurfacePerimeters(data, mesh).features[0].geometry.coordinates,
    cap.geometry.coordinates[0],
  );
  assert.equal(cap.properties?.height, 2.61);
  assert.equal(cap.properties?.base, 2);
  assert.equal(cap.id, room.id);
  assert.deepEqual(room, original);
  const reverse = render([block(jog().reverse())]).features[0];
  assert.equal(reverse.geometry.coordinates[0][0].length, 5);
});
test("door panels and neighbouring blocks protect wall details", () => {
  const ring = jog(),
    room = block(ring);
  const panel: Feature<Polygon> = {
    type: "Feature",
    properties: {},
    geometry: {
      type: "Polygon",
      coordinates: [project(box(9.5, 10.2, 1, 0.1))],
    },
  };
  assert.deepEqual(render([room], [panel]).features[0].geometry, room.geometry);
  const next = block(box(8, 10.2, 4, 3));
  assert.deepEqual(render([room, next]).features[0].geometry, room.geometry);
});
test("keep deep corners, inward notches, and small rooms where the area change would be large", () => {
  for (const points of [
    jog(1.5),
    jog(-0.15),
    jog().map(([x, y]) => [x, y > 5 ? y - 9 : y] as Point),
  ]) {
    const room = block(points);
    assert.deepEqual(render([room]).features[0].geometry, room.geometry);
  }
});
test("holes, disconnected parts, earlier aperture cuts and a displaced equal-area outline retain their original paint", () => {
  const r = jog(),
    hole = box(1, 1, 2, 2);
  const withHole = block(r, [[r, hole]]);
  withHole.properties!.nativeBoundaryPartsFeet = [[r, hole]];
  const split = block(r, [[r], [box(25, 0, 2, 2)]]);
  split.properties!.nativeBoundaryPartsFeet =
    split.properties!.nativeDisplayPartsFeet;
  const cut = block(r);
  cut.properties!.nativeDisplayExactParts = [];
  const stale = block(r, [[r.map(([x, y]) => [x + 2, y] as Point)]]);
  for (const room of [withHole, split, cut, stale]) {
    assert.equal(render([room]).features[0], room);
  }
});

test("coincident out-and-back edges do not leave a freestanding side on the room mesh", () => {
  const contour = box(0, 0, 20, 10);
  const spike: Point[] = [
    [0, 0],
    [20, 0],
    [20, 10],
    [9, 10],
    [9, 12],
    [9, 10],
    [0, 10],
  ];
  const room = block(spike, [[contour]]);
  const mesh = render([room]);
  assert.deepEqual(mesh.features[0].geometry, room.geometry);
  assert.deepEqual(
    nativeSurfacePerimeters(data, mesh).features[0].geometry.coordinates,
    [project(contour)],
  );
  assert.deepEqual(room.properties?.nativeBoundaryPartsFeet, [[spike]]);
});
