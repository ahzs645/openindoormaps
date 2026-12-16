import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { campusHallways } from "../../app/indoor-project/campus-hallways";
import { landingCue } from "../../app/indoor-project/campus-landing-layer";
import {
  CAMPUS_SOURCE,
  campusFloorForLevels,
} from "../../app/indoor-project/campus-link";
import { geographicPoint } from "../../app/indoor-project/routing";
import type { IndoorDataset } from "../../app/indoor-project/contract";
import { toCentralRoute } from "../../app/indoor-project/central-routing";
import {
  makeCentralSolver,
  type CentralData,
} from "../../app/campus-map/solve";

// Read the worker's independent projection. Rendering the serialized overlay
// twice would miss wrong station IDs, feet orientation or level assignments.
const db: CentralData = JSON.parse(
  readFileSync(
    new URL("../../app/campus-map/network.json", import.meta.url),
    "utf8",
  ),
);
const data = {
  source: { ...CAMPUS_SOURCE, modelFileName: "UNBC.rvt" },
  alignment: {
    originFeet: [
      -1.513_144_881_531_786_7, 287.294_823_368_69, -7.217_847_769_028_872,
    ],
    originGeographic: [-122.814_018_088_512_6, 53.892_922_780_400_426],
    projectionLatitude: 53.894_657_620_000_004,
    rotationRadians: 0.283_250_080_758_484_9,
    horizontalMetresPerFoot: 0.3048,
    verticalMetresPerFoot: 0.3048,
    rmsMetres: 0.144_164_987_041_235_5,
    referenceCount: 2,
  },
} as IndoorDataset;
const floors = [
  [1_450_417, 311, 1_487_816, 1_425_915],
  [694],
  [400_176, 1_487_353],
  [402_367],
];
const xy = (v: number) => [db.v[v][0], db.v[v][1]];
const level = (v: number) => db.levels[db.v[v][2]][0];
function view(
  levelIds: number[],
  building = "all",
  excluded: number[] = [],
  measured = true,
  avoidLifts = false,
) {
  const guides = campusHallways(
    data,
    levelIds,
    building,
    excluded,
    measured,
    avoidLifts,
  );
  assert.ok(guides);
  return {
    paths: guides.hallwayPaths.features,
    pins: guides.pathConnections.features,
  };
}
function optional(excluded: number[] = []) {
  const views = floors.map((levelIds) => view(levelIds, "all", excluded));
  return {
    paths: views.flatMap((v) => v.paths).filter((f) => f.properties?.measured),
    pins: views.flatMap((v) => v.pins).filter((f) => f.properties?.measured),
  };
}
function position(actual: number[], [x, y]: number[]) {
  const [lon, lat] = geographicPoint(data, [x, -y]);
  assert.ok(Math.hypot(actual[0] - lon, actual[1] - lat) < 1e-10);
}

test("Measured guides are off by default and never leak between floors or source projects", () => {
  for (const ids of floors) {
    const original = campusHallways(data, ids, "all")!;
    const ordinary = view(ids, "all", [], false);
    const enabled = view(ids);
    assert.deepEqual(original.hallwayPaths.features, ordinary.paths);
    assert.deepEqual(original.pathConnections.features, ordinary.pins);
    assert.deepEqual(
      enabled.paths.filter((f) => !f.properties?.measured),
      ordinary.paths,
    );
    assert.deepEqual(
      enabled.pins.filter((f) => !f.properties?.measured),
      ordinary.pins,
    );
    const stairsOnly = view(ids, "all", [], true, true);
    assert.deepEqual(stairsOnly.paths, enabled.paths);
    assert.deepEqual(
      stairsOnly.pins,
      enabled.pins.filter((f) => f.properties?.kind !== "elevator"),
    );
  }
  assert.equal(campusHallways(data, [311, 694], "all", [], true), undefined);
  assert.equal(
    campusHallways(
      { ...data, source: { ...data.source, modelSha256: "" } },
      [311],
      "all",
      [],
      true,
    ),
    undefined,
  );
  assert.deepEqual(view([694], "unknown"), { paths: [], pins: [] });
});

test("All 27 measured paths stay on their source plane and preserve every guide point", () => {
  const { paths, pins } = optional();
  assert.equal(paths.length, 27);
  assert.equal(pins.length, 22);
  assert.equal(new Set(paths.map((p) => p.id)).size, 27);
  assert.equal(new Set(pins.map((p) => p.id)).size, 22);
  for (const { a, b, via, sourceIndex, change } of db.checkedEdges) {
    const path = paths.find((p) => p.id === sourceIndex);
    if (change !== undefined) {
      assert.equal(
        path,
        undefined,
        "a rising stair cannot become a through line",
      );
      continue;
    }
    assert.ok(path);
    assert.equal(path.properties?.role, "trunk");
    assert.equal(path.properties?.levelId, level(a));
    assert.equal(level(a), level(b));
    const pts = [xy(a), ...(via ?? []), xy(b)];
    assert.equal(path.geometry.coordinates.length, pts.length);
    pts.forEach((pt, i) => position(path.geometry.coordinates[i], pt));
    assert.ok(
      view([level(a)], db.buildings[a]).paths.some((p) => p.id === sourceIndex),
    );
  }
});

test("Each of the 11 flights has two signed pins on the real landings, joined to the floor guides", () => {
  const flights = db.checkedEdges.filter((e) => e.change !== undefined);
  assert.deepEqual(
    flights.map((e) => e.sourceIndex),
    [6707, 6709, 6715, 6717, 6725, 6727, 6736, 6739, 6741, 6757, 6763],
  );
  for (const { a, b, z, change, sourceIndex } of flights) {
    assert.ok(z && change !== undefined);
    const t = db.t[change];
    assert.ok(t.nativeId);
    assert.match(t.nativeId, /^\d+$/);
    for (const [at, to, dir] of [
      [a, b, "Up"],
      [b, a, "Down"],
    ] as const) {
      const guide = view([level(at)], db.buildings[at]);
      const hits = guide.pins.filter(
        (p) => p.properties?.edgeId === sourceIndex,
      );
      assert.equal(hits.length, 1);
      const { geometry, properties: p } = hits[0];
      assert.ok(p && geometry.type === "Point");
      assert.equal(p.connectorId, t.nativeId);
      assert.equal(p.steps, t.steps);
      assert.equal(p.sameFloor, false);
      assert.equal(p.direction, dir);
      assert.equal(p.fromLevelId, level(at));
      assert.equal(p.toLevelId, level(to));
      assert.ok(
        p.label.includes(
          dir + " to Floor " + campusFloorForLevels([level(to)]),
        ),
      );
      assert.ok(p.detail.includes(t.name));
      position(geometry.coordinates, xy(at));
      assert.ok(
        Math.abs(db.levels[db.v[at][2]][1] - z[at === a ? 0 : z.length - 1]) <
          1e-8,
      );
      assert.ok(
        guide.paths.some((path) =>
          path.geometry.coordinates.some(
            (xy) =>
              xy[0] === geometry.coordinates[0] &&
              xy[1] === geometry.coordinates[1],
          ),
        ),
        sourceIndex + " unbound at " + at,
      );
      assert.equal(
        view([level(at)], "03").pins.some(
          (p) => p.properties?.edgeId === sourceIndex,
        ),
        false,
      );
    }
  }
});

test("Native stair exclusions keep a shared approach until its last flight closes", () => {
  const all = optional();
  const ids = [
    ...new Set(all.pins.map((p) => Number(p.properties?.connectorId))),
  ];
  assert.deepEqual(optional(ids), { paths: [], pins: [] });
  for (const closed of ids) {
    const x = optional([closed]);
    assert.deepEqual(
      x.pins,
      all.pins.filter((p) => p.properties?.connectorId !== String(closed)),
    );
    assert.deepEqual(
      x.paths.map((p) => p.id),
      all.paths
        .filter((p) =>
          p.properties?.stairIds.some((s: string) => s !== String(closed)),
        )
        .map((p) => p.id),
    );
  }
  for (const [arm, a, b] of [
    [6704, 1_500_252, 2_190_850],
    [6705, 1_500_252, 2_190_850],
    [6732, 1_515_631, 2_046_769],
    [6743, 1_307_177, 1_307_578],
  ]) {
    const owners = (exclude: number[]) =>
      optional(exclude).paths.find((p) => p.id === arm)?.properties?.stairIds;
    assert.deepEqual(owners([a]), [String(b)]);
    assert.deepEqual(owners([b]), [String(a)]);
    assert.equal(owners([a, b]), undefined);
  }
});

test("Every measured journey boards at exactly one correct pin, including the repeated runs on Floor 3", () => {
  const solver = makeCentralSolver(db);
  const pinSet = optional().pins;
  const key = (name: string) => {
    const matches = db.places.filter((p) => p.n === name);
    assert.equal(matches.length, 1);
    return matches[0].key;
  };
  // These are the named stops used in the printable Measured stairs guide.
  for (const [edge, lower, upper] of [
    [6707, "10-S204", "10-S304"],
    [6709, "10-S304", "10-S404"],
    [6715, "08-S203", "08-S304"],
    [6717, "08-S304", "08-S404"],
    [6725, "08-S102", "08-S202"],
    [6727, "08-S202", "08-S302"],
    [6736, "10-S104", "10-S204"],
    [6739, "05-S203", "05-303"],
    [6741, "05-303", "05-S403"],
    [6757, "07-236", "06-S201"],
    [6763, "05-142", "05-S202"],
  ] as const) {
    for (const [a, b, direction] of [
      [lower, upper, "Up"],
      [upper, lower, "Down"],
    ]) {
      const answer = solver({
        from: key(a),
        to: key(b),
        mode: "walk",
        measured: true,
        closed: ["elevator"],
      });
      assert.ok("path" in answer, a + " to " + b);
      const journey = toCentralRoute(data, answer.path);
      const cues = pinSet.flatMap((pin) => {
        const p = pin.properties!;
        const cue = landingCue(journey, p.connectorId, p.levelId, p.toLevelId);
        return cue
          ? [{ edge: p.edgeId, direction: cue.direction, target: p.toLevelId }]
          : [];
      });
      assert.equal(journey.campusChanges.length, 1);
      assert.deepEqual(cues, [
        { edge, direction, target: journey.campusChanges[0].to },
      ]);
    }
  }
});
