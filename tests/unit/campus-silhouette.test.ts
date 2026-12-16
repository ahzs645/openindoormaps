import test from "node:test";
import assert from "node:assert/strict";
import inside from "@turf/boolean-point-in-polygon";
import type { IndoorDataset } from "../../app/indoor-project/contract";
import { geographicPoint } from "../../app/indoor-project/routing";
import { campusSilhouette } from "../../app/indoor-project/campus-silhouette";
import desk from "../fixtures/unbc-library-services-desk-display.json";

const rect = (
  x: number,
  y: number,
  w: number,
  h: number,
): [number, number][] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];
function fixture() {
  const d = structuredClone(desk) as unknown as IndoorDataset;
  d.nativeLevels = [0, 3, 11].map((z, id) => ({
    name: String(id),
    id,
    elevationFeet: z,
  }));
  d.floors = [
    { name: "Upper", id: "up", elevationFeet: 11, levelIds: [2] },
    { name: "Main", id: "main", elevationFeet: 0, levelIds: [0, 1] },
  ];
  d.walkingSupport = {
    version: 1,
    sourceModelSha256: d.source.modelSha256,
    floors: [
      {
        nativeElementId: 1,
        elevationFeet: 0,
        ringsFeet: [rect(0, 0, 30, 30), rect(5, 5, 10, 10)],
      },
      {
        nativeElementId: 2,
        elevationFeet: 3,
        ringsFeet: [rect(30, 0, 20, 20)],
      },
      {
        nativeElementId: 3,
        elevationFeet: 11,
        ringsFeet: [rect(18, 0, 12, 30)],
        partsFeet: [[rect(18, 0, 12, 30)], [rect(70, 0, 12, 30)]],
      },
    ],
  };
  return d;
}
test("campus silhouette merges split levels without bridging gaps or filling courtyard holes", () => {
  const d = fixture(),
    original = structuredClone(d);
  const drawing = campusSilhouette(d);
  assert.equal(drawing.features.length, 2);
  const [main, upper] = drawing.features;
  assert.ok(main.properties!.height < upper.properties!.height);
  assert.equal(main.geometry.coordinates.length, 1);
  assert.equal(upper.geometry.coordinates.length, 2);
  assert.equal(inside(geographicPoint(d, [9, 8]), main), false);
  assert.equal(inside(geographicPoint(d, [34, 8]), main), true);
  assert.equal(inside(geographicPoint(d, [36, 8]), upper), false);
  assert.equal(inside(geographicPoint(d, [75, 8]), upper), true);
  assert.equal(campusSilhouette(d), drawing);
  assert.deepEqual(d, original);
});
test("missing or mismatched floor profiles retain the existing overview", () => {
  const d = fixture();
  d.walkingSupport!.sourceModelSha256 = "unrelated";
  assert.equal(campusSilhouette(d).features.length, 0);
  delete d.walkingSupport;
  assert.equal(campusSilhouette(d).features.length, 0);
});

test("a progressive visitor draws only verified native slabs on its loaded floor", () => {
  const d = fixture();
  delete d.walkingSupport;
  const slab = {
    type: "Feature" as const,
    properties: {
      nativeFloor: true,
      nativeBoundaryPartsFeet: [[rect(0, 0, 20, 20)]],
    },
    geometry: { type: "MultiPolygon" as const, coordinates: [] },
  };
  const floor = {
    type: "FeatureCollection" as const,
    features: [
      slab,
      {
        ...slab,
        properties: {
          nativeFloor: false,
          nativeBoundaryPartsFeet: [[rect(50, 0, 20, 20)]],
        },
      },
    ],
  };
  const drawing = campusSilhouette(d, floor);
  assert.equal(drawing.features.length, 1);
  assert.equal(inside(geographicPoint(d, [4, 10]), drawing.features[0]), true);
  assert.equal(
    inside(geographicPoint(d, [60, 10]), drawing.features[0]),
    false,
  );
  assert.equal(campusSilhouette(d, floor), drawing);
  assert.equal(
    campusSilhouette(d, { ...floor, features: [] }).features.length,
    0,
  );
});
