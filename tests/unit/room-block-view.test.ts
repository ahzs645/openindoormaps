import { solidRoomGaps } from "../../app/indoor-project/solid-room-gaps";
import contains from "@turf/boolean-point-in-polygon";
import assert from "node:assert/strict";
import test from "node:test";
import type {
  Feature,
  FeatureCollection,
  MultiPolygon,
  MultiLineString,
  Polygon,
} from "geojson";
import {
  closedRoomBlocks,
  recessedAreas,
  visitorWallViews,
} from "../../app/indoor-project/room-block-view";
import {
  precisionSurfaceColor,
  precisionSurfaceMesh,
} from "../../app/indoor-project/precision-surface-layer";

const ring = (left: number, bottom: number, right: number, top: number) =>
  [
    [left, bottom],
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ].map(([x, y]) => [x / 111_320, y / 111_320]);

function shape(
  properties: Record<string, unknown>,
  ...rings: number[][][]
): Feature<MultiPolygon> {
  return {
    type: "Feature",
    properties,
    geometry: { type: "MultiPolygon", coordinates: [rings] },
  };
}
const collection = (
  ...features: Feature<MultiPolygon>[]
): FeatureCollection<MultiPolygon> => ({ type: "FeatureCollection", features });
const wall = (x: number, levelId: number, id: number, kind = "wall") =>
  shape(
    {
      levelId,
      base: levelId,
      height: levelId + 0.61,
      kind,
      nativePhysical: true,
      nativeElementId: id,
    },
    ring(x, 2, x + 0.2, 7),
  );

const slab = (a: number, b: number, c: number, d: number, levelId = 1) =>
  shape({ levelId, base: levelId, nativeFloor: true }, ring(a, b, c, d));
function views(
  walls: FeatureCollection<MultiPolygon>,
  floor: FeatureCollection<MultiPolygon>,
  doors?: FeatureCollection<Polygon>,
  rims?: FeatureCollection<MultiLineString>,
) {
  const lines: FeatureCollection<MultiLineString> = {
    type: "FeatureCollection",
    features: floor.features.map((f) => ({
      ...f,
      geometry: {
        type: "MultiLineString",
        coordinates: f.geometry.coordinates.flat(),
      },
    })),
  };
  return visitorWallViews(walls, floor, {
    lines,
    rims,
    doors: doors ?? { type: "FeatureCollection", features: [] },
  });
}

test("a joined facade skips split-level seams and enclosed stairwells", () => {
  const west = slab(0, 0, 10, 10),
    east = slab(10, 0, 20, 10, 2);
  west.geometry.coordinates[0].push(ring(3, 1, 6, 8));
  const walls = collection(
    wall(0, 1, 1),
    wall(10, 2, 2),
    wall(19.7, 2, 5, "column"),
    wall(29, 1, 6),
  );
  const result = views(walls, collection(east, west));
  assert.equal(result.detailed, walls);
  assert.deepEqual(
    result.exterior.features.map((f) => [
      f.properties?.base,
      f.geometry.coordinates.length,
    ]),
    [
      [2, 3],
      [1, 3],
    ],
  );
});

test("a hidden column leaves a continuous facade but an actual door cuts it", () => {
  const floor = collection(slab(0, 0, 10, 10));
  const walls = collection(wall(0, 1, 1), wall(0, 1, 2, "column"));
  const door: Feature<Polygon> = {
    type: "Feature",
    properties: { state: "closed" },
    geometry: { type: "Polygon", coordinates: [ring(-0.2, 4, 0.2, 6)] },
  };
  const whole = views(walls, floor).exterior.features[0];
  assert.equal(whole.geometry.coordinates.length, 4);
  const cut = views(walls, floor, {
    type: "FeatureCollection",
    features: [door],
  }).exterior.features[0];
  assert.equal(cut.geometry.coordinates.length, 5);
  for (const [edge] of cut.geometry.coordinates) {
    const xs = edge.map(([x]) => x * 111_320),
      ys = edge.map(([, y]) => y * 111_320);
    assert.ok(
      Math.min(...xs) > 0.2 ||
        Math.max(...ys) <= 4 + 1e-8 ||
        Math.min(...ys) >= 6 - 1e-8,
    );
  }
});

function notchedSlab(depth: number, width = 1, seam = 0) {
  const points = [
    [0, 0],
    [0, 3],
    [depth, 3],
    [depth, 3 + width],
    [0, 3 + width],
    [0, 12],
    [10, 12],
    [10, 0],
  ];
  const outline = [...points.slice(seam), ...points.slice(0, seam)];
  return collection(
    shape(
      { levelId: 1, base: 1, nativeFloor: true },
      [...outline, outline[0]].map(([x, y]) => [x / 111_320, y / 111_320]),
    ),
  );
}

test("window returns and pillar offsets become a straight fascia across ring seams", () => {
  const walls = collection(wall(0, 1, 1), wall(0, 1, 2, "column"));
  const original = structuredClone(walls);
  for (const depth of [-0.12, 0.12]) {
    for (const seam of [0, 2, 4]) {
      const floor = notchedSlab(depth, 4.2, seam);
      const before = structuredClone(floor);
      const { exterior, detailed } = views(walls, floor);
      const parts = exterior.features[0].geometry.coordinates;
      assert.equal(parts.length, 4);
      const west = parts.find(([r]) =>
        r.every(([x]) => Math.abs(x * 111_320) < 0.1),
      );
      assert.ok(west);
      assert.equal(contains([0, 5 / 111_320], exterior.features[0]), true);
      assert.equal(detailed, walls);
      assert.deepEqual(floor, before);
    }
  }
  assert.deepEqual(walls, original);
});

test("a second slab along a shallow recess interrupts the facade", () => {
  const floor = notchedSlab(0.12, 4.2);
  floor.features.push(slab(-6, 4, 0.12, 6, 2));
  const { exterior } = views(collection(wall(0, 1, 1)), floor);
  for (const facade of exterior.features) {
    for (const x of [0, 0.12]) {
      assert.equal(contains([x / 111_320, 5 / 111_320], facade), false);
    }
  }
  assert.ok(exterior.features.some((f) => contains([0, 2 / 111_320], f)));
});

test("a rotated window run uses local metres at high latitude", () => {
  const floor = notchedSlab(0.12, 4.2);
  const [profile] = floor.features[0].geometry.coordinates[0];
  const rotate = ([x, y]: number[]) => [
    -122 + (0.8 * x - 0.6 * y) * 2,
    60 + 0.6 * x + 0.8 * y,
  ];
  floor.features[0].geometry.coordinates = [[profile.map(rotate)]];
  const { exterior } = views(collection(wall(0, 1, 1)), floor);
  assert.equal(exterior.features[0].geometry.coordinates.length, 4);
  assert.ok(contains(rotate([0, 5 / 111_320]), exterior.features[0]));
});

test("large setbacks and door recesses keep their original corners and panel", () => {
  const walls = collection(wall(0, 1, 1));
  for (const floor of [notchedSlab(0.45), notchedSlab(0.12, 6)]) {
    assert.equal(
      views(walls, floor).exterior.features[0].geometry.coordinates.length,
      8,
    );
  }
  const door: Feature<Polygon> = {
    type: "Feature",
    properties: { id: "entrance", levelId: 1, state: "closed" },
    geometry: { type: "Polygon", coordinates: [ring(0.02, 3.5, 0.22, 4.5)] },
  };
  const { exterior, panels } = views(walls, notchedSlab(0.12, 2), {
    type: "FeatureCollection",
    features: [door],
  });
  assert.equal(panels.features.length, 1);
  assert.equal(panels.features[0].properties?.sourceDoor, "entrance");
  assert.equal(
    contains([0.12 / 111_320, 4 / 111_320], panels.features[0]),
    true,
  );
  assert.equal(contains([0, 4 / 111_320], exterior.features[0]), false);
  assert.equal(exterior.features[0].geometry.coordinates.length, 9);
});

test("identical cuts with unrelated IDs use the supporting slab and different shapes with a reused ID survive", () => {
  const floor = collection(slab(0, 0, 10, 10, 2));
  const supported = wall(0, 2, -1),
    other = wall(9.8, 2, -1),
    duplicate = wall(0, 3, 44),
    below = wall(0, 1, -21);
  const walls = collection(below, other, supported, duplicate),
    before = structuredClone(walls);
  assert.deepEqual(views(walls, floor).detailed.features, [other, supported]);
  assert.deepEqual(walls, before);
  assert.deepEqual(
    views(collection(duplicate, supported), floor).detailed.features,
    [supported],
  );
  assert.equal(views(walls, collection()).detailed, walls);
  assert.equal(views(walls, collection()).exterior.features.length, 0);
});

test("a lone high section over a different slab is filtered even when no outline repeats", () => {
  const low = slab(0, 0, 10, 10, 1),
    high = slab(10, 0, 20, 10, 3);
  const overLow = wall(2, 3, 45),
    supported = wall(14, 3, 46),
    unknown = wall(25, 3, 47);
  const output = views(
    collection(overLow, supported, unknown),
    collection(low, high),
  );
  assert.deepEqual(output.detailed.features, [supported, unknown]);
});

test("an unnamed sunken area gets one measured reveal and no extra cap or partition", () => {
  const lower = shape(
    {
      key: "r",
      nativePhysical: true,
      placeCount: 1,
      boundarySource: "source-native-face",
      nativeBoundaryPartsFeet: [[]],
      levelId: 4,
      base: 0,
      elevationFeet: -2,
      floorTop: 0.025,
    },
    ring(0, 0, 8, 8),
  );
  const records = [{ key: "r", levelId: 7 }];
  const data = {
    nativeLevels: [{ id: 7, elevationFeet: 4 }],
    alignment: { verticalMetresPerFoot: 0.3048 },
  };
  const surfaces = collection(lower);
  const prepared = recessedAreas(surfaces, records, data, collection());
  assert.equal(prepared.drops.get("r")?.metres, 6 * 0.3048);
  assert.deepEqual(prepared.drops.get("r")?.centre, [4 / 111_320, 4 / 111_320]);
  const perimeters: FeatureCollection<MultiLineString> = {
    type: "FeatureCollection",
    features: [
      {
        ...lower,
        geometry: {
          type: "MultiLineString",
          coordinates: lower.geometry.coordinates[0],
        },
      },
    ],
  };
  const m = precisionSurfaceMesh(prepared.areas, [0, 0], {
    kind: "floor",
    relativeHeights: true,
    perimeters,
  });
  assert.equal(m.ranges[0].top, 0.025);
  assert.equal(m.sides.ranges[0].base, 0.025);
  assert.equal(m.sides.ranges[0].top, 6 * 0.3048);
  assert.equal(m.sides.vertices, 24);
  assert.equal(lower.properties?.recessTop, undefined);
  assert.equal(
    recessedAreas(surfaces, records, data, collection(lower)).areas,
    surfaces,
  );
  assert.equal(recessedAreas(surfaces, [], data, collection()).areas, surfaces);
  assert.equal(
    recessedAreas(collection(lower, lower), records, data, collection()).drops
      .size,
    0,
  );
});

test("only prepared closed room blocks rise, retaining holes, native height and custom colours", () => {
  const block = (properties: Record<string, unknown>) =>
    shape(
      { base: 2, height: 2.61, key: "a", color: "#eee7d5", ...properties },
      ring(1, 1, 9, 9),
      ring(3, 3, 4, 4),
    );
  const lab = block({}),
    custom = block({ color: "#559911", key: "b" });
  const rooms = collection(
    lab,
    custom,
    block({ circulation: true }),
    block({ access: "staff" }),
    block({ restricted: true }),
    block({ displayOnly: true }),
    block({ boundaryReviewRequired: true }),
    block({ boundarySource: "prepared-native-fixture" }),
    block({ height: 2 }),
  );
  const blocks = closedRoomBlocks(rooms, [
    { key: "a", name: "Teaching laboratory" },
  ]);
  assert.equal(blocks.features.length, 2);
  assert.equal(blocks.features[0].geometry, lab.geometry);
  assert.equal(blocks.features[0].properties?.color, "#bba9e6");
  assert.equal(blocks.features[1].properties?.color, "#559911");
  assert.equal(lab.properties?.color, "#eee7d5");
  const mesh = precisionSurfaceMesh(blocks, [0, 0], {
    kind: "room",
    relativeHeights: true,
  });
  assert.equal(mesh.ranges[0].base, 2);
  assert.equal(mesh.ranges[0].top, 2.61);
  assert.ok(mesh.sides.vertices > 0);
});

test("bright simplified paths keep access and selection paint independent of room tint", () => {
  const paint = (p: Record<string, unknown>, simple: boolean) =>
    precisionSurfaceColor(
      p,
      "floor",
      "selected",
      1,
      false,
      simple,
    ).getHexString();
  assert.equal(paint({ circulation: true }, true), "ffffff");
  assert.notEqual(paint({ circulation: true }, false), "ffffff");
  assert.equal(
    paint({ access: "staff" }, true),
    paint({ access: "staff" }, false),
  );
  assert.equal(paint({ key: "selected" }, true), "ffe09d");
});

test("a recessed room joins the facade once and preserves its doorway without cutting an unrelated level", () => {
  const floor = collection(slab(0, 0, 10, 10), slab(12, 0, 22, 10, 2));
  const walls = collection(wall(0, 1, 1));
  const rims: FeatureCollection<MultiLineString> = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { key: "A", levelId: 1, base: 1 },
        geometry: {
          type: "MultiLineString",
          coordinates: [ring(0.3, 2, 6, 8)],
        },
      },
    ],
  };
  const door: Feature<Polygon> = {
    type: "Feature",
    properties: { levelId: 1, state: "closed" },
    geometry: { type: "Polygon", coordinates: [ring(5.8, 4, 6.2, 6)] },
  };
  const other: Feature<Polygon> = {
    ...door,
    properties: { levelId: 2 },
    geometry: { type: "Polygon", coordinates: [ring(-0.2, 4, 0.2, 6)] },
  };
  const { exterior, panels } = views(
    walls,
    floor,
    { type: "FeatureCollection", features: [door, other] },
    rims,
  );
  assert.equal(panels.features.length, 1);
  const panel = panels.features[0];
  assert.equal(panel.properties?.levelId, 1);
  assert.equal(panel.properties?.state, "closed");
  assert.equal(panel.properties?.base, 1);
  assert.equal(panel.properties?.height, 1 + 0.61);
  const span = panel.geometry.coordinates[0][0].map(([, y]) => y * 111_320);
  assert.ok(
    Math.abs(Math.min(...span) - 4) < 1e-8 &&
      Math.abs(Math.max(...span) - 6) < 1e-8,
  );
  const facade = exterior.features.find(
    (f) => f.properties?.levelId === 1 && !f.properties.roomRim,
  )!;
  assert.equal(facade.geometry.coordinates.length, 4);
  const rim = exterior.features.find((f) => f.properties?.roomRim === "A")!;
  assert.equal(rim.geometry.coordinates.length, 4);
  for (const [edge] of rim.geometry.coordinates) {
    const xs = edge.map(([x]) => x * 111_320),
      ys = edge.map(([, y]) => y * 111_320);
    assert.ok(Math.max(...xs) > 5.8);
    assert.ok(Math.max(...ys) <= 4 + 1e-8 || Math.min(...ys) >= 6 - 1e-8);
  }
});

test("measured unmatched doors close visually, without a route or a perpendicular panel", () => {
  const floor = collection(slab(0, 0, 10, 10));
  const door: Feature<Polygon> = {
    type: "Feature",
    properties: { levelId: 1, state: "unmatched", id: "opening" },
    geometry: { type: "Polygon", coordinates: [ring(0.05, 0.1, 0.23, 2.3)] },
  };
  const before = structuredClone(door);
  const { panels } = views(collection(wall(0, 1, 1)), floor, {
    type: "FeatureCollection",
    features: [door],
  });
  assert.equal(panels.features.length, 1);
  const { properties: p } = panels.features[0];
  assert.equal(p?.sourceDoor, "opening");
  assert.equal(p?.state, "unmatched");
  assert.equal(p?.kind, "door-panel");
  assert.equal(p?.key, undefined);
  assert.deepEqual(door, before);
});

test("a nearby facade turn joins both sides of the room fill without leaving an angled sliver", () => {
  const rim = ring(0.3, 0.4, 6, 8);
  const { roomOutlines } = views(
    collection(wall(0, 1, 1)),
    collection(slab(0, 0, 10, 10)),
    undefined,
    {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { key: "A", levelId: 1, base: 1 },
          geometry: { type: "MultiLineString", coordinates: [rim] },
        },
      ],
    },
  );
  const joined = roomOutlines.get("A")!;
  assert.deepEqual(joined.ring[0], [0, 0]);
  assert.deepEqual(joined.ring.at(-1), joined.ring[0]);
  assert.equal(joined.sharedEdges.length, 2);
  assert.deepEqual(rim, ring(0.3, 0.4, 6, 8));
});

test("an inset can follow existing walls but cannot bridge an open end", () => {
  const run = (top: number) =>
    visitorWallViews(
      collection(wall(0, 1, 1)),
      collection(slab(0, 0, 10, 10)),
      {
        doors: { type: "FeatureCollection", features: [] },
        lines: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { nativeFloor: true, base: 1, levelId: 1 },
              geometry: {
                type: "MultiLineString",
                coordinates: [ring(0, 0, 10, 10)],
              },
            },
          ],
        },
        rims: {
          type: "FeatureCollection",
          features: [0, 6].map((x, i) => ({
            type: "Feature",
            properties: { base: 1, key: String(i), levelId: 1 },
            geometry: {
              type: "MultiLineString",
              coordinates: [ring(x, 0, x + 4, top)],
            },
          })),
        },
        insets: [
          {
            key: "private",
            lowerCorners: ring(4, 0.35, 6, 9.65),
            lowerBase: 0,
            lowerLevelId: 0,
            base: 1,
            neighbours: ["0", "1"],
            ring: ring(4.1, 0.2, 5.9, top - 0.2) as [number, number][],
          },
        ],
      },
    );
  const closed = run(10);
  assert.ok(closed.roomOutlines.has("private"));
  const retaining = closed.exterior.features.filter(
    (f) => f.properties?.displayOnly,
  );
  assert.equal(retaining.length, 1);
  assert.equal(retaining[0].geometry.coordinates.length, 2);
  for (const [edge] of retaining[0].geometry.coordinates)
    for (const [, y] of edge)
      assert.ok(y * 111_320 >= 0.35 - 1e-9 && y * 111_320 <= 9.65 + 1e-9);
  assert.equal(retaining[0].properties?.base, 0);
  assert.equal(retaining[0].properties?.height, 1);
  assert.ok(!run(8).exterior.features.some((f) => f.properties?.displayOnly));
  assert.ok(!run(8).roomOutlines.has("private"));
});

test("adjacent solid rooms leave a floor gap only along the shared partition", () => {
  const props = { levelId: 1, base: 1, height: 1.6, displayOnly: true };
  const left = shape(
    { ...props, key: "left" },
    ring(0, 0, 5, 10),
    ring(1, 1, 2, 2),
  );
  const right = shape({ ...props, key: "right" }, ring(5, 0, 10, 10));
  const rooms = collection(left, right);
  const rim = shape(
    { levelId: 1, roomRim: "left" },
    ring(4.905, -0.095, 5.095, 10.095),
  );
  const hall = [ring(0, -0.095, 4.905, 0.095)];
  rim.geometry.coordinates.push(hall);
  const rear = shape({ levelId: 1 }, ring(0, 9.905, 10, 10.095));
  const below = shape(
    { levelId: 2, displayOnly: true },
    ring(0, 9.905, 10, 10.095),
  );
  const walls = collection(rim, rear, below);
  const before = structuredClone({ rooms, walls });
  const view = solidRoomGaps(rooms, walls);
  assert.equal(view.dividers, 1);
  assert.deepEqual(view.walls.features[0].geometry.coordinates, [hall]);
  assert.equal(view.walls.features[1], rear);
  assert.equal(view.walls.features[2], below);
  const [a, b, ...floor] = view.rooms.features;
  const at = (x: number, y = 5) => [x / 111_320, y / 111_320];
  assert.ok(contains(at(4.9), a) && contains(at(5.1), b));
  assert.ok(!contains(at(4.95), a) && !contains(at(5.05), b));
  assert.ok(!contains(at(1.5, 1.5), a));
  assert.equal(floor.length, 2);
  for (const patch of floor) {
    assert.equal(patch.properties?.displayOnly, true);
    assert.equal(patch.properties?.base, patch.properties?.height);
    assert.equal(patch.properties?.key, undefined);
  }
  for (const x of [4.95, 5.05])
    assert.ok(floor.some((f) => contains(at(x), f)));
  assert.deepEqual({ rooms, walls }, before);
});

test("a different level, an open passage, a void and an incomplete cut keep the whole wall", () => {
  const props = { levelId: 1, base: 1, height: 1.6, displayOnly: true };
  const a = shape({ ...props, key: "A" }, ring(0, 0, 5, 10));
  const b = { ...props, key: "B" };
  const walls = collection(
    shape({ roomRim: "A", levelId: 1 }, ring(4.905, 0, 5.095, 10)),
  );
  for (const other of [
    shape({ ...b, levelId: 2 }, ring(5, 0, 10, 10)),
    shape(b, ring(5.05, 0, 10, 10)),
    shape(b, ring(5, 0, 10, 10), ring(5.01, 7, 5.09, 8)),
    shape(b, ring(5, 0, 5.095, 10)),
    shape(b, ring(0, 0, 5, 10)),
  ]) {
    const rooms = collection(a, other);
    const view = solidRoomGaps(rooms, walls);
    assert.equal(view.dividers, 0);
    assert.equal(view.walls, walls);
    assert.equal(view.rooms, rooms);
  }
});
