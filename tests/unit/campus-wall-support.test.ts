import assert from "node:assert/strict";
import { test } from "node:test";
import type { Feature, FeatureCollection, MultiPolygon } from "geojson";
import { nativeWallSupport } from "../../scripts/indoor/campus-wall-support";

type Shape = Feature<MultiPolygon>;
const rect = (x: number, y: number, w: number, h: number) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
  [x, y],
];
function feature(
  rings: number[][][],
  properties: Record<string, unknown>,
): Shape {
  return {
    type: "Feature",
    geometry: { type: "MultiPolygon", coordinates: [rings] },
    properties: { levelId: 1, ...properties },
  };
}
function collection(...features: Shape[]): FeatureCollection<MultiPolygon> {
  return { type: "FeatureCollection", features };
}
const local = (p: number[]) => p;
const face = { nativePhysical: true, roomKeys: ["hall"] };
const wall = (x: number, y: number, w: number) =>
  feature([rect(x, y, w, 0.19)], { kind: "wall" });

test("Slab outlines and unassigned slivers cannot support a missing wing", () => {
  const site = rect(0, 0, 40, 25);
  const keep = nativeWallSupport(
    collection(
      feature([site], { ...face, nativeFloor: true }),
      feature([rect(15, 0, 5, 6)], { ...face, roomKeys: [] }),
      feature([site], { ...face, levelId: 2 }),
      feature([rect(0, 0, 40, 0.1)], { ...face, roomKeys: [] }),
      feature([rect(39, 0, 0.5, 0.5)], { ...face, roomKeys: [] }),
    ),
    local,
  );
  assert.deepEqual(keep([wall(0, 0, 40)]), []);
});

test("A long band crossing a courtyard is clipped on both sides without changing the source", () => {
  const native = feature([rect(0, 0, 40, 25), rect(10, 4, 20, 17)], face);
  const source = wall(0, 12, 40);
  const original = structuredClone(source);
  const [cut] = nativeWallSupport(collection(native), local)([source]);
  const parts = cut.geometry.coordinates;
  assert.equal(parts.length, 2);
  assert.equal(parts[0][0][0][0], 0);
  assert.ok(parts[0][0][1][0] < 11);
  assert.ok(parts[1][0][0][0] > 29);
  assert.equal(parts[1][0][1][0], 40);
  assert.deepEqual(source, original);
});

test("Skywalk assembly depth and door panels survive on a supported level", () => {
  const bridge = feature([rect(0, 0, 20, 2)], face);
  const keep = nativeWallSupport(collection(bridge), local);
  const panel = feature([rect(5, 3, 1, 0.15)], { kind: "door-panel" });
  const perimeter = [wall(0, 3, 5), panel, wall(6, 3, 14)];
  const detached = feature([rect(5, 8, 1, 0.15)], { kind: "door-panel" });
  assert.deepEqual(keep([...perimeter, detached]), perimeter);
});

test("Theatre covers and stair treads support only their own wall segments", () => {
  const theatre = feature([rect(0, 0, 8, 8)], { displayOnly: true });
  const stairs = [
    feature([rect(15, 0, 2, 2)], { nativeFloorBound: true }),
    feature([rect(20, 0, 6, 2)], { nativeFloorBound: true, overhead: true }),
  ];
  const keep = nativeWallSupport(
    collection(),
    local,
    collection(theatre),
    stairs,
  );
  const [cut] = keep([wall(0, 0, 30)]);
  const parts = cut.geometry.coordinates;
  assert.equal(parts.length, 2);
  assert.ok(parts[0][0][1][0] < 9);
  assert.ok(parts[1][0][0][0] > 14);
  assert.ok(parts[1][0][1][0] < 18);
});
