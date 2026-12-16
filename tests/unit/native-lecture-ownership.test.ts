import pointInPolygon from "@turf/boolean-point-in-polygon";
import { geographicPoint } from "../../app/indoor-project/routing";
import {
  fittedLectureSurfaces,
  lectureRoomDetails,
} from "../../app/indoor-project/lecture-room-details";
import {
  precisionSurfaceMesh,
  precisionSurfaceColor,
} from "../../app/indoor-project/precision-surface-layer";
import type { FeatureCollection, Polygon } from "geojson";
import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "../fixtures/native-area-project";
import {
  nativeLectureFloorOwners,
  nativeLectureFloorOwner,
} from "../../app/indoor-project/native-lecture-ownership";
import { nativeExplorePlaces } from "../../app/indoor-project/native-explore";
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
function data() {
  const d = fixture();
  d.records = [
    {
      ...d.records[0],
      key: "theatre",
      name: "Lecture Theatre",
      ringsFeet: [rect(0, 0, 10, 10)],
    },
  ];
  d.floors = [
    { id: "one", name: "Floor 1", levelIds: [1, 2], elevationFeet: 0 },
  ];
  d.stairDisplay = {
    version: 1,
    generator: "reviter/native-stair-display-1",
    sourceModelSha256: d.source.modelSha256,
    flights: [],
    sourceFlights: [
      {
        stairElementId: 100,
        levelIds: [1, 2],
        buildings: ["01"],
        floorElevationFeet: 0,
        sourceGeometry: "native-cache",
        treads: [
          { runElementId: 101, elevationFeet: -1, ringFeet: rect(1, 1, 8, 1) },
        ],
      },
    ],
  };
  return d;
}
test("offset seating floor and entrance strip keep their exact physical holes and one theatre identity", () => {
  const d = data(),
    before = JSON.stringify(d),
    owners = nativeLectureFloorOwners(d);
  const rings = [rect(0, 0, 10, 8), rect(3, 3, 2, 2)];
  assert.equal(nativeLectureFloorOwner(owners, 2, rings), "theatre");
  assert.equal(
    nativeLectureFloorOwner(owners, 1, [rect(0, 8, 10, 2)]),
    "theatre",
  );
  const region = {
    id: "lower",
    levelId: 2,
    roomKeys: ["theatre"],
    lectureRoomKey: "theatre",
    ringsFeet: rings,
  } as Parameters<typeof nativeExplorePlaces>[1];
  assert.deepEqual(
    nativeExplorePlaces(d, region).map((r) => r.key),
    ["theatre"],
  );
  assert.deepEqual(
    nativeExplorePlaces(d, { ...region, lectureRoomKey: undefined }),
    [],
  );
  assert.deepEqual(rings[1], rect(3, 3, 2, 2));
  assert.equal(JSON.stringify(d), before);
});
test("same campus floor alone never authorizes another level, competing room, exposed apron or a real route", () => {
  const d = data();
  assert.equal(
    nativeLectureFloorOwner(nativeLectureFloorOwners(d), 3, [
      rect(0, 0, 10, 8),
    ]),
    undefined,
  );
  assert.equal(
    nativeLectureFloorOwner(nativeLectureFloorOwners(d), 2, [
      rect(0, 0, 20, 8),
    ]),
    undefined,
  );
  d.records.push({ ...d.records[0], key: "competing" });
  assert.deepEqual(nativeLectureFloorOwners(d), []);
  assert.equal(lectureRoomDetails(d, seatingCut()).tiers.features.length, 0);
  d.records.pop();
  d.edges = [
    {
      id: "real",
      from: "a",
      to: "b",
      kind: "stairs",
      nativeElementId: 100,
      lengthMetres: 4,
      pointsFeet: [
        [1, 1, 0],
        [1, 2, 12],
      ],
      roomKeys: [],
      enabled: true,
      accessible: "no",
      evidence: "native",
    },
  ];
  assert.deepEqual(nativeLectureFloorOwners(d), []);
  assert.equal(lectureRoomDetails(d, seatingCut()).tiers.features.length, 0);
});
test("cross-campus-floor steps, unmatched model and explicit seating without containment remain unclaimed", () => {
  for (const change of [
    (d: ReturnType<typeof data>) => {
      d.floors = [
        { id: "one", name: "Floor 1", levelIds: [1], elevationFeet: 0 },
        { id: "two", name: "Floor 2", levelIds: [2], elevationFeet: 12 },
      ];
    },
    (d: ReturnType<typeof data>) => {
      d.stairDisplay!.sourceModelSha256 = "bad";
    },
    (d: ReturnType<typeof data>) => {
      d.stairDisplay!.sourceFlights![0].context = "tiered-seating";
      d.records[0].ringsFeet = [rect(100, 100, 10, 10)];
    },
  ]) {
    const d = data();
    change(d);
    assert.deepEqual(nativeLectureFloorOwners(d), []);
    assert.equal(lectureRoomDetails(d, seatingCut()).tiers.features.length, 0);
  }
});

test("native Explore shows both offset pieces using native edges without editing the master", async () => {
  const { deriveNativeExplore } = await import(
    "../../app/indoor-project/native-explore"
  );
  const { pointInNativeArea } = await import(
    "../../app/indoor-project/native-area-review"
  );
  const d = data();
  d.nativeLevels = [
    { id: 1, name: "Entrance", elevationFeet: 0 },
    { id: 2, name: "Seating", elevationFeet: -3 },
  ];
  d.walkingSupport = {
    version: 1,
    sourceModelSha256: d.source.modelSha256,
    floors: [
      {
        nativeElementId: 201,
        elevationFeet: 0,
        ringsFeet: [rect(0, 8, 10, 2)],
      },
      {
        nativeElementId: 202,
        elevationFeet: -3,
        ringsFeet: [rect(0, 0, 10, 8), rect(3, 3, 2, 2)],
      },
    ],
  };
  const before = JSON.stringify(d),
    result = await deriveNativeExplore(d, [1, 2], "01");
  assert.equal(result.regions.length, 2);
  assert.equal(
    result.outlines.features.length,
    1,
    "a level seam is not a room partition",
  );
  assert.equal(
    result.outlines.features[0].geometry.coordinates.length,
    2,
    "the real opening remains in the combined outline",
  );
  for (const region of result.regions) {
    assert.deepEqual(
      nativeExplorePlaces(d, region).map((r) => r.key),
      ["theatre"],
    );
    assert.deepEqual(region.visitorPartsFeet, [region.ringsFeet]);
  }
  const lower = result.regions.find((r) => r.levelId === 2)!;
  assert.equal(pointInNativeArea([4, 4], lower.ringsFeet), false);
  assert.equal(JSON.stringify(d), before);
});

function seatingCut(): FeatureCollection<Polygon> {
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          key: "theatre",
          levelId: 2,
          base: 1,
          floorTop: 1.025,
          elevationFeet: -2,
          recessTop: 1.6096,
          nativeBoundaryPartsFeet: [[rect(0, 0, 10, 8), rect(3, 1.25, 1, 0.5)]],
        },
        geometry: { type: "Polygon", coordinates: [] },
      },
    ],
  };
}

test("visitor tiers keep measured elevations, slab holes and one upper landing without altering ownership or routes", () => {
  const d = data(),
    floor = seatingCut();
  d.stairDisplay!.sourceFlights![0].treads.push({
    runElementId: 101,
    elevationFeet: -0.5,
    ringFeet: rect(1, 2, 8, 1),
  });
  const before = structuredClone({ d, floor });
  const { tiers, rims, covers } = lectureRoomDetails(d, floor);
  assert.equal(covers.features.length, 1);
  const cover = covers.features[0];
  assert.equal(cover.geometry.coordinates[0].length, 2);
  assert.equal(cover.properties?.displayOnly, true);
  assert.equal(cover.properties?.base, 1.6096);
  assert.equal(cover.properties?.height, 1.6096 + 0.6);
  assert.equal(tiers.features.length, 2);
  assert.equal(rims.features.length, 1);
  assert.equal(rims.features[0].properties?.levelId, 1);
  assert.equal(rims.features[0].properties?.base, 1.6096);
  assert.equal(tiers.features[0].geometry.coordinates[0].length, 2);
  const mesh = precisionSurfaceMesh(tiers, d.alignment.originGeographic, {
    kind: "room",
    relativeHeights: true,
  });
  assert.deepEqual(
    mesh.ranges.map((r) => [r.base, r.top]),
    [
      [1.025, 1 + 0.3048],
      [1.025, 1 + 1.5 * 0.3048],
    ],
  );
  assert.equal(mesh.sides.vertices, 72);
  const shades = mesh.ranges.map((r) =>
    precisionSurfaceColor(r.properties, "room", "", 1, true).getHex(),
  );
  assert.notEqual(shades[0], shades[1]);
  assert.ok(shades.every((rgb) => rgb >> 16 > 0xf0));
  assert.deepEqual(
    mesh.sides.ranges.map((r) => r.properties.tierFraction),
    mesh.ranges.map((r) => r.properties.tierFraction),
  );
  assert.deepEqual({ d, floor }, before);
});
test("missing recess, conflicting owner, invalid rise or missing tread support suppresses the whole flight", () => {
  for (const change of [
    (d: ReturnType<typeof data>, floor: ReturnType<typeof seatingCut>) => {
      delete floor.features[0].properties!.recessTop;
    },
    (d: ReturnType<typeof data>) => {
      d.records.push({ ...d.records[0], key: "other" });
    },
    (d: ReturnType<typeof data>) => {
      d.stairDisplay!.sourceFlights![0].treads.push({
        runElementId: 101,
        elevationFeet: 2,
        ringFeet: rect(1, 2, 8, 1),
      });
    },
    (d: ReturnType<typeof data>) => {
      d.stairDisplay!.sourceFlights![0].treads.push({
        runElementId: 101,
        elevationFeet: -0.5,
        ringFeet: rect(1, 8.1, 8, 1),
      });
    },
  ]) {
    const d = data(),
      floor = seatingCut();
    change(d, floor);
    const { tiers, rims, covers } = lectureRoomDetails(d, floor);
    assert.equal(tiers.features.length, 0);
    assert.equal(rims.features.length, 0);
    assert.equal(covers.features.length, 0);
  }
});

test("solid theatre reaches the joined entrance, preserves both sets of voids and keeps the corridor clear", () => {
  const d = data();
  d.records[0].ringsFeet.push(rect(5, 9, 1, 0.5));
  const project = (pt: [number, number]) => geographicPoint(d, pt);
  const polygon = (...args: Parameters<typeof rect>) => {
    const corners = rect(...args);
    return [...corners, corners[0]].map(project);
  };
  const measured = lectureRoomDetails(d, seatingCut());
  const outline = {
    ring: polygon(-0.5, 0, 10.5, 10),
    sharedEdges: [[polygon(-0.7, 0, 1.2, 8)]],
  };
  const before = structuredClone({ measured, outline, d });
  const { solid, steps } = fittedLectureSurfaces(
    measured,
    new Map([["theatre", outline]]),
  );
  assert.equal(solid.features.length, 1);
  const cover = solid.features[0];
  assert.equal(cover.properties?.tierFraction, undefined);
  assert.ok(pointInPolygon(project([5, 8.5]), cover));
  assert.ok(pointInPolygon(project([-0.2, 4]), cover));
  assert.ok(!pointInPolygon(project([5, 10.07]), cover));
  assert.ok(!pointInPolygon(project([3.3, 1.5]), cover));
  assert.ok(!pointInPolygon(project([5.2, 9.2]), cover));
  assert.equal(steps.features.length, 2);
  assert.deepEqual(steps.features[0], measured.tiers.features[0]);
  const trim = steps.features[1];
  assert.equal(trim.properties?.displayOnly, true);
  assert.ok(pointInPolygon(project([-0.2, 4]), trim));
  assert.ok(!pointInPolygon(project([0.1, 4]), trim));
  assert.ok(!pointInPolygon(project([5, 8.5]), trim));
  assert.deepEqual({ measured, outline, d }, before);
});
test("a missing or disconnected outline falls back to the measured seating cut", () => {
  const d = data();
  const measured = lectureRoomDetails(d, seatingCut());
  assert.equal(measured.covers.features.length, 1);
  const far = rect(30, 30, 10, 10).map((pt) => geographicPoint(d, pt));
  for (const outlines of [
    new Map(),
    new Map([["theatre", { ring: far, sharedEdges: [] }]]),
  ]) {
    const { solid, steps } = fittedLectureSurfaces(measured, outlines);
    assert.deepEqual(solid, measured.covers);
    assert.deepEqual(steps, measured.tiers);
  }
});

test("an intervening staff face stays flat and requires two measured lower doors, a single intact face and a complete fit", () => {
  const d = data(),
    floor = seatingCut();
  d.records.push({
    ...d.records[0],
    key: "other",
    ringsFeet: [rect(14, 0, 10, 10)],
  });
  const flights = d.stairDisplay!.sourceFlights!;
  flights.push({
    ...flights[0],
    stairElementId: 200,
    treads: [
      { runElementId: 201, elevationFeet: -1, ringFeet: rect(15, 1, 8, 1) },
    ],
  });
  const room = floor.features[0];
  floor.features.push({
    ...room,
    properties: {
      ...room.properties,
      key: "other",
      nativeBoundaryPartsFeet: [[rect(14, 0, 10, 8)]],
    },
  });
  const source = rect(10.25, 0.25, 3.5, 7.5);
  const staff = {
    key: "storage",
    base: 1,
    levelId: 2,
    access: "staff",
    restricted: true,
    nativePhysical: true,
    boundarySource: "source-native-face",
    placeCount: 1,
    nativeBoundaryPartsFeet: [[source]],
  };
  floor.features.push({ ...room, properties: staff });
  d.doors = ["theatre", "other"].map((room, i) => ({
    id: "door" + i,
    levelId: 2,
    nativeElementId: 500 + i,
    pointFeet: [10 + 4 * i, 4],
    footprintFeet: rect(9.75 + 4 * i, 3, 0.5, 2),
    roomKeys: ["storage", room],
    state: "connected",
  }));
  const original = structuredClone({ d, floor });
  const lecture = lectureRoomDetails(d, floor);
  assert.equal(lecture.insets.length, 1);
  const fit = (width: number) =>
    fittedLectureSurfaces(
      lecture,
      new Map([
        [
          "storage",
          {
            ring: rect(10, 0, width, 8).map((pt) => geographicPoint(d, pt)),
            sharedEdges: [],
          },
        ],
      ]),
    );
  const { solid, steps } = fit(4);
  const inset = solid.features.find((f) => f.properties?.access === "staff")!;
  assert.equal(inset.properties?.key, "storage");
  assert.equal(inset.properties?.displayOnly, true);
  assert.equal(inset.properties?.base, inset.properties?.height);
  assert.equal(steps.features.length, 2);
  assert.equal(fit(2).solid.features.length, 2);
  assert.equal(fit(6).solid.features.length, 2);
  assert.deepEqual({ d, floor }, original);
  staff.nativeBoundaryPartsFeet[0].push(rect(11, 1, 1, 1));
  assert.equal(lectureRoomDetails(d, floor).insets.length, 0);
  staff.nativeBoundaryPartsFeet[0].pop();
  d.doors[0].levelId = 1;
  assert.equal(lectureRoomDetails(d, floor).insets.length, 0);
  d.doors.shift();
  assert.equal(lectureRoomDetails(d, floor).insets.length, 0);
});
