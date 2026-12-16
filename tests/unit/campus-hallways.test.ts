import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  campusHallways,
  campusNavigationData,
  campusSharedName,
  campusVisitorRecords,
  campusStopPoint,
  campusArrivalChoices,
  campusFocusTargets,
  supportsCampusHallways,
} from "../../app/indoor-project/campus-hallways";
import { CAMPUS_SOURCE } from "../../app/indoor-project/campus-link";
import type { IndoorDataset } from "../../app/indoor-project/contract";
import { projectPlaceDisplayName } from "../../app/indoor-project/visitor-metadata";
import {
  progressivePlaceLabel,
  progressivePlaceSearchMatches,
} from "../../app/pages/progressive-instruction-preview";
import { geographicPoint } from "../../app/indoor-project/routing";

// Source alignment and exact level IDs from the reviewed project.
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
const one = [1_450_417, 311, 1_487_816, 1_425_915],
  two = [694],
  three = [400_176, 1_487_353],
  four = [402_367];
const view = (levels: number[], b = "all", excluded: number[] = []) => {
  const result = campusHallways(data, levels, b, excluded);
  assert.ok(result);
  return {
    paths: result.hallwayPaths.features,
    pins: result.pathConnections.features,
  };
};

test("campus preview requires both source checksums, current geometry, and a single campus floor", () => {
  assert.equal(supportsCampusHallways(data), true);
  for (const key of ["roomsSha256", "modelSha256"]) {
    const source = { ...data.source, [key]: "a".repeat(64) };
    assert.equal(campusHallways({ ...data, source }, one, "all"), undefined);
  }
  for (const key of ["boundaryPatchState", "doorAperturePatchState"])
    assert.equal(
      campusHallways({ ...data, [key]: { regenerated: false } }, two, "all"),
      undefined,
    );
  for (const levels of [[], [99], [311, 694], [311, 1]])
    assert.equal(campusHallways(data, levels, "all"), undefined);
  for (const levels of [[2_295_121], [1_425_915]])
    assert.deepEqual(view(levels), { paths: [], pins: [] });
  assert.deepEqual(view(two, "unknown"), { paths: [], pins: [] });
});

test("floor and building filters preserve the raised wing and both solid vestibule exits", () => {
  const all = new Set<number>();
  for (const levels of [one, two, three, four]) {
    const { paths, pins } = view(levels);
    assert.ok(paths.length > 0);
    for (const { properties: p, geometry } of paths) {
      assert.ok(p);
      assert.ok(p.role === "trunk" || p.role === "approach");
      assert.ok(!all.has(p.edgeId));
      all.add(p.edgeId);
      if (p.levelId === undefined) {
        assert.ok(
          levels.includes(p.fromLevelId) && levels.includes(p.toLevelId),
        );
      } else {
        assert.ok(levels.includes(p.levelId));
      }
      for (const [lng, lat] of geometry.coordinates)
        assert.ok(lng > -122.83 && lng < -122.8 && lat > 53.88 && lat < 53.91);
    }
    for (const { properties: p, geometry } of pins) {
      assert.equal(geometry.type, "Point");
      assert.equal(p?.role, "transition");
      assert.ok(p?.label);
      assert.ok(
        !["1298202", "unbc-05-library-east-lift"].includes(p?.connectorId),
      );
      if (p?.levelId !== undefined) assert.ok(levels.includes(p.levelId));
    }
  }
  assert.ok(view([1_487_353], "06").paths.length > 0);
  assert.equal(view([1_487_353], "06").pins.length, 0);
  const vestibule = view(two, "08");
  for (const id of [2532, 2884]) {
    assert.equal(
      vestibule.paths.find((f) => f.id === id)?.properties?.role,
      "trunk",
    );
    assert.equal(
      view(two, "04").paths.some((f) => f.id === id),
      false,
    );
  }
  assert.deepEqual(
    vestibule.paths.find((f) => f.id === 2532)?.geometry.coordinates[0],
    geographicPoint(data, [55.065_99, 535.861_92]),
  );
  assert.equal(all.has(3530), false); // Permission required at 03-1005.
  assert.equal(all.has(914), false); // Secondary shutter bypass.
  assert.equal(
    view(two, "03").paths.find((f) => f.id === 3166)?.properties?.warning,
    "03-1101",
  );
  assert.equal(
    view(three, "05").paths.find((f) => f.id === 4817)?.properties?.warning,
    "05-306",
  );
});

test("the 04 ramp, five steps and next staircase have separate scopes and exclusions", () => {
  const lower = view([311], "04"),
    upper = view([1_487_816], "04");
  const combined = view(one, "04");
  const landings = (scope: ReturnType<typeof view>, id: string) =>
    scope.pins.find((p) => p.properties?.connectorId === id);
  for (const id of ["1587605", "1588220"]) {
    const line = combined.paths.find((p) => p.properties?.connectorId === id);
    assert.ok(line);
    assert.equal(line.properties?.role, "trunk");
    assert.ok(line.geometry.coordinates.length > 4);
    assert.deepEqual(
      line.geometry.coordinates[0],
      landings(lower, id)?.geometry.coordinates,
    );
    assert.deepEqual(
      line.geometry.coordinates.at(-1),
      landings(upper, id)?.geometry.coordinates,
    );
    assert.ok(landings(combined, id));
    assert.ok(!lower.paths.some((p) => p.properties?.connectorId === id));
    assert.ok(!upper.paths.some((p) => p.properties?.connectorId === id));
  }
  assert.ok(!landings(lower, "2140032"));
  assert.equal(
    landings(upper, "2140032")?.properties?.label,
    "Stairs · Up to Floor 2",
  );
  assert.equal(
    landings(view(two, "04"), "2140032")?.properties?.label,
    "Stairs · Down to Floor 1",
  );
  assert.ok(!combined.paths.some((p) => p.properties?.kind === "stairs"));
  const blocked = view(one, "04", [2_140_032, 1_588_220]);
  assert.ok(!landings(blocked, "2140032") && !landings(blocked, "1588220"));
  assert.ok(
    !blocked.paths.some((p) => p.properties?.connectorId === "1588220"),
  );
  assert.ok(landings(blocked, "1587605"));
  assert.ok(landings(view(one, "04"), "1588220"));
});

test("all eight short changes draw only on the grouped first floor, including Building 09", () => {
  const rises = view(one).paths.filter((p) => p.properties?.connectorId);
  assert.deepEqual(
    rises.map((p) => p.properties?.connectorId).sort(),
    [
      "1586431",
      "1587605",
      "1588220",
      "1620957",
      "1622190",
      "1643796",
      "1644499",
      "1949419",
    ].sort(),
  );
  for (const id of ["1643796", "1644499"]) {
    assert.ok(
      view(one, "09").paths.some((p) => p.properties?.connectorId === id),
    );
    assert.ok(
      !view(one, "04").paths.some((p) => p.properties?.connectorId === id),
    );
  }
  for (const levels of [two, three, four])
    assert.equal(
      view(levels).paths.filter((p) => p.properties?.connectorId).length,
      0,
    );
});

test("each short rise has signed endpoint labels consistent with the physical levels", () => {
  const combined = view(one);
  const levels = [1_450_417, 311, 1_487_816];
  const shortPins = combined.pins.filter((p) => p.properties?.sameFloor);
  assert.equal(shortPins.length, 16);
  assert.equal(new Set(shortPins.map((p) => p.id)).size, 16);
  for (const path of combined.paths.filter((f) => f.properties?.connectorId)) {
    const p = path.properties!;
    const pair = shortPins.filter(
      (pin) => pin.properties?.connectorId === p.connectorId,
    );
    assert.equal(pair.length, 2);
    for (const pin of pair) {
      const q = pin.properties!;
      const names = new Map([
        ["1949419", "Side steps"],
        ["1620957", "Curved steps"],
        ["1644499", "West steps"],
      ]);
      assert.equal(q.landingName, names.get(q.connectorId));
      const here = levels.indexOf(q.levelId);
      const there = levels.indexOf(q.toLevelId);
      assert.notEqual(here, -1);
      assert.notEqual(there, -1);
      assert.equal(q.fromLevelId, q.levelId);
      const up = here < there;
      const verb = up ? "Up" : "Down";
      const item = p.kind === "ramp" ? "Ramp" : "Steps";
      assert.equal(q.label, item + " · " + verb + " 1 m on Floor 1");
      assert.equal(q.direction, verb);
      assert.equal(q.compactLabel, item + " · " + verb + " 1 m");
      assert.equal(
        q.detail,
        item +
          " · From " +
          (up ? "lower" : "upper") +
          " landing\n" +
          verb +
          " 1 m on Floor 1",
      );
      assert.ok(Math.abs(q.riseMetres - (up ? 1 : -1)) < 0.0001);
      assert.deepEqual(
        pin.geometry.coordinates,
        path.geometry.coordinates.at(q.fromLevelId === p.fromLevelId ? 0 : -1),
      );
      assert.deepEqual(
        view([q.levelId]).pins.find((f) => f.id === pin.id),
        pin,
      );
    }
  }
});

test("west 08 shows both stairs and the switchback ramp as separate walking paths on Floor 1", () => {
  const grouped = view(one);
  const closed = view(one, "all", [1_620_957, 1_949_419]);
  for (const [id, kind, approach, exit] of [
    ["1620957", "local-steps", 6684, 6686],
    ["1949419", "local-steps", 6689, 6691],
    ["1622190", "ramp", 625, 1952],
  ] as const) {
    const line = grouped.paths.find((f) => f.properties?.connectorId === id);
    assert.ok(line);
    assert.equal(line.properties?.kind, kind);
    assert.equal(line.properties?.role, "trunk");
    const [lower, upper] =
      id === "1949419"
        ? [
            [82.363_71, 466.346_86],
            [75.792_81, 470.140_58],
          ]
        : kind === "local-steps"
          ? [
              [61.959_33, 452.4],
              [61.959_33, 459.8],
            ]
          : [
              [48.2421, 461.5],
              [55.5, 466.5],
            ];
    assert.deepEqual(
      line.geometry.coordinates[0],
      geographicPoint(data, lower),
    );
    assert.deepEqual(
      line.geometry.coordinates.at(-1),
      geographicPoint(data, upper),
    );
    const marks = grouped.pins.filter((f) => f.properties?.connectorId === id);
    assert.equal(marks.length, 2);
    const heights = line.properties?.heightsFeet as number[];
    assert.equal(heights.length, line.geometry.coordinates.length);
    if (kind === "local-steps") {
      // Six risers, ascending from Agora to the Teaching Lab side.
      assert.equal(heights.length, 7);
      for (let i = 1; i < heights.length; i++)
        assert.ok(
          Math.abs(
            (heights[i] - heights[i - 1]) *
              data.alignment.verticalMetresPerFoot -
              1 / 6,
          ) < 0.0001,
        );
    }
    for (const [b, level, dir, index, join] of [
      ["07", 311, "Up", 0, approach],
      ["08", 1_487_816, "Down", -1, exit],
    ] as const) {
      const position = line.geometry.coordinates.at(index);
      const pin = marks.find((f) => f.properties?.levelId === level);
      assert.ok(pin);
      assert.deepEqual(pin.geometry.coordinates, position);
      assert.equal(
        pin.properties?.label,
        (kind === "ramp" ? "Ramp" : "Steps") + " · " + dir + " 1 m on Floor 1",
      );
      const side = view(one, b);
      assert.deepEqual(
        side.pins.filter((f) => f.properties?.connectorId === id),
        [pin],
      );
      const hallway = side.paths.find((f) => f.id === join);
      assert.ok(hallway);
      assert.equal(hallway.properties?.role, "trunk");
      assert.equal(hallway.properties?.levelId, level);
      assert.ok(
        [
          hallway.geometry.coordinates[0],
          hallway.geometry.coordinates.at(-1),
        ].some((q) => q?.[0] === position?.[0] && q?.[1] === position?.[1]),
      );
    }
    assert.equal(
      closed.paths.some((f) => f.properties?.connectorId === id),
      kind === "ramp",
    );
    assert.equal(
      closed.pins.filter((f) => f.properties?.connectorId === id).length,
      kind === "ramp" ? 2 : 0,
    );
  }
  for (const [active, inactive] of [
    [1_620_957, 1_949_419],
    [1_949_419, 1_620_957],
  ]) {
    const filtered = view(one, "all", [inactive]);
    assert.ok(
      filtered.paths.some((f) => f.properties?.connectorId === String(active)),
    );
    assert.ok(
      ![...filtered.paths, ...filtered.pins].some(
        (f) => f.properties?.connectorId === String(inactive),
      ),
    );
  }
  // Both legs of the promoted footway and its upper corridor are solid.
  assert.equal(
    grouped.paths.find((f) => f.id === 2100)?.properties?.role,
    "trunk",
  );
  for (const floor of [one, two, three, four]) {
    const { paths, pins } = view(floor);
    assert.ok(
      ![...paths, ...pins].some((f) => f.properties?.connectorId === "1982431"),
    );
  }
});

test("a stair flight changes floors in opposite directions at the two landings", () => {
  for (const [lower, upper, id, a, b] of [
    [one, two, "2140032", "1", "2"],
    [three, four, "1696006", "3", "4"],
  ] as const) {
    const from = (levels: number[]) =>
      view(levels).pins.find((p) => p.properties?.connectorId === id)
        ?.properties;
    const bottom = from(lower);
    const top = from(upper);
    assert.equal(bottom?.label, "Stairs · Up to Floor " + b);
    assert.equal(top?.label, "Stairs · Down to Floor " + a);
    assert.equal(bottom?.sameFloor, false);
    assert.equal(top?.sameFloor, false);
    assert.equal(bottom?.fromLevelId, top?.toLevelId);
    assert.equal(bottom?.toLevelId, top?.fromLevelId);
  }
});

test("a camera fallback uses only a unique Direct arrival on the original native level", () => {
  const landing = {
    key: "landing:local:07:311:08:1487816:1620957:1",
    levelId: 1_487_816,
  };
  const upper = campusStopPoint(data, landing);
  const graph = readCentralGraph();
  const saved = graph.places.find((p) => p.key === landing.key);
  assert.equal(saved?.d.length, 1);
  const [x, y, plane] = graph.v[saved!.d[0]];
  assert.equal(graph.levels[plane][0], landing.levelId);
  assert.deepEqual(upper, geographicPoint(data, [x, -y]));
  const step = view(one, "08").pins.find(
    (f) => f.properties?.connectorId === "1620957",
  );
  assert.notDeepEqual(upper, step?.geometry.coordinates);
  // 05-235 now has two independent native doors.
  assert.ok(
    campusStopPoint(data, { key: "rm-694-06d9c5812b9c", levelId: 694 }) ===
      undefined,
  );
  for (const [key, levelId] of [
    [landing.key, 311], // Other landing of the same flight.
    ["rm-311-1fae70ddb7c5", 311], // Arrival is on the upper plane instead.
    ["rm-1487816-45319af4157d", 1_487_816], // Two lecture hall doors.
    ["rm-402367-546352c9f38d", 402_367], // Permission required.
    ["rm-2295121-3986c8497708", 2_295_121], // Disconnected local stop.
    ["unknown", 694],
  ] as const)
    assert.equal(campusStopPoint(data, { key, levelId }), undefined);
  assert.equal(
    campusStopPoint(
      { ...data, source: { ...data.source, modelSha256: "0".repeat(64) } },
      landing,
    ),
    undefined,
  );
});

test("both Building 04 camera approaches use the raised arrival plane without changing the room level", () => {
  for (const [key, door, point] of [
    ["rm-311-1fae70ddb7c5", 1_032_294, [-71.714_427_5, 386.001_976]],
    [
      "rm-311-b7fa83011b32",
      null,
      [-79.919_523_125_166_12, 350.270_985_137_361_66],
    ],
  ] as const) {
    const record = { key, levelId: 311 };
    const [choice, ...others] = campusArrivalChoices(data, record);
    assert.equal(others.length, 0);
    assert.equal(choice.levelId, 1_487_816);
    assert.equal(choice.door, door);
    assert.deepEqual(choice.position, geographicPoint(data, point));
    assert.equal(record.levelId, 311);
    assert.deepEqual(
      campusArrivalChoices(data, { key, levelId: 1_487_816 }),
      [],
    );
  }
});

test("upper theatre door choices keep actual door identities, orientation and native order independent", () => {
  for (const [key, levelId, north, south] of [
    ["rm-311-538589f65d72", 311, 1_026_804, 1_028_509],
    ["rm-1487816-46268af4164d", 1_487_816, 2_064_122, 2_064_074],
    ["rm-1487816-45319af4157d", 1_487_816, 1_514_947, 2_064_154],
  ] as const) {
    const record = { key, levelId };
    const options = campusArrivalChoices(data, record);
    assert.equal(campusStopPoint(data, record), undefined);
    assert.deepEqual(
      options.map((c) => c.door),
      [north, south],
    );
    assert.ok(options.every((c) => c.levelId === levelId));
    assert.ok(options[0].position[1] > options[1].position[1]);
    assert.deepEqual(
      options.map((c) => c.label),
      ["North door · " + north, "South door · " + south],
    );
    assert.deepEqual(
      campusArrivalChoices(
        { ...data, source: { ...data.source, roomsSha256: "0".repeat(64) } },
        record,
      ),
      [],
    );
  }
  for (const [key, levelId] of [
    ["rm-2295121-3986c8497708", 2_295_121],
    ["rm-402367-546352c9f38d", 402_367],
  ] as const)
    assert.deepEqual(campusArrivalChoices(data, { key, levelId }), []);
});

test("central search locates the saved arrival before a room label and keeps native browsing unchanged", () => {
  const geographic: [number, number] = [-122.81, 53.89];
  const record = {
    key: "rm-1487816-93055f5b540e",
    levelId: 1_487_816,
    geographic,
  }; // 10-1084
  const anchor = campusStopPoint(data, record);
  assert.ok(anchor);
  assert.notDeepEqual(anchor, geographic);
  assert.deepEqual(campusFocusTargets(record, data), [
    { levelId: record.levelId, position: anchor, door: null, label: "" },
  ]);
  assert.deepEqual(campusFocusTargets(record)[0].position, geographic);
  assert.deepEqual(
    campusFocusTargets({ ...record, key: "unknown" }, data)[0].position,
    geographic,
  );
  assert.deepEqual(
    campusFocusTargets({ key: "unknown", levelId: 311 }, data),
    [],
  );
  for (const approach of [
    { key: "rm-311-1fae70ddb7c5", levelId: 311, geographic },
    { key: "rm-1487816-45319af4157d", levelId: 1_487_816, geographic },
  ]) {
    const options = campusFocusTargets(approach, data);
    assert.deepEqual(options, campusArrivalChoices(data, approach));
    assert.ok(
      options.length > 0 && options.every((o) => o.levelId === 1_487_816),
    );
    assert.deepEqual(campusFocusTargets(approach)[0].position, geographic);
  }
});

test("the occupied Floor 1 scope keeps every connector, path and approach", () => {
  assert.deepEqual(view([1_450_417, 311, 1_487_816]), view(one));
});

test("every Direct visitor stop locates every saved public arrival on its actual plane", () => {
  const graph = readCentralGraph();
  for (const place of graph.places) {
    if (place.status !== "Direct" || place.n === "04-445") continue;
    const { key } = place;
    const levelId = key.startsWith("rm-")
      ? Number(key.split("-")[1])
      : graph.levels[graph.v[place.d[0]][2]][0];
    const targets = campusFocusTargets({ key, levelId }, data);
    assert.equal(targets.length, place.d.length, place.n);
    for (const v of place.d) {
      const [x, y, plane] = graph.v[v];
      const door = place.doors?.find(([node]) => node === v)?.[1] ?? null;
      const match =
        place.d.length === 1
          ? targets[0]
          : targets.find((target) => target.door === door);
      assert.ok(match, place.n);
      assert.equal(match.levelId, graph.levels[plane][0], place.n);
      assert.deepEqual(match.position, geographicPoint(data, [x, -y]), place.n);
      if (place.n === "04-124") assert.equal(match.label, "Rotunda");
    }
  }
});

test("both Building 05 pairs and the east-west Building 10 pair remain individually selectable", () => {
  for (const [key, levelId, doors] of [
    ["rm-694-06d9c5812b9c", 694, [1_895_483, 1_895_901]],
    ["rm-400176-1000eb8130ee", 400_176, [514_510, 1_925_050]],
    ["rm-402367-ad63b2d433c2", 402_367, [2_291_156, 2_292_797]],
  ] as const) {
    const options = campusArrivalChoices(data, { key, levelId });
    assert.deepEqual(options.map((o) => o.door).sort(), [...doors].sort());
    if (levelId === 402_367) {
      assert.equal(options[0].label, "East door · 2292797");
      assert.equal(options[1].label, "West door · 2291156");
    }
  }
});

function readCentralGraph() {
  return JSON.parse(
    readFileSync(
      new URL("../../app/campus-map/network.json", import.meta.url),
      "utf8",
    ),
  ) as {
    places: {
      n: string;
      status: string;
      role?: string;
      key: string;
      d: number[];
      doors?: [number, number][];
    }[];
    v: [number, number, string][];
    levels: Record<string, [number, number]>;
  };
}

test("five shared hall labels change only in Central hallways on both hosts", () => {
  const { places } = readCentralGraph();
  const names = new Map([
    ["08-145", "Storage"],
    ["08-146", "Print"],
    ["08-149", "Office"],
    ["08-337", "Print"],
    ["08-436", "Print"],
  ]);
  const areas = places.filter((p) => p.role === "Shared area stop");
  assert.deepEqual(areas.map((p) => p.n).sort(), [...names.keys()]);
  assert.equal(areas.find((p) => p.n === "08-337")?.status, "Permission");
  for (const p of places) {
    assert.equal(
      campusSharedName(p.key, p.n),
      areas.includes(p) ? "Shared hallway" : undefined,
    );
  }
  const records = areas.map(({ key, n }) => ({
    key,
    number: n,
    name: names.get(n)!,
    levelId: Number(key.split("-")[1]),
    building: "08",
    elevationFeet: 0,
    elevationEvidence: "Source",
    surfaceId: key,
    circulation: false,
    stair: false,
    access: "unknown" as const,
    walkable: true,
    confidence: 1,
    ringsFeet: [],
    properties: {},
  }));
  const office = records.find((r) => r.number === "08-149")!;
  const other = { ...office, key: "another-project-key" };
  const stored: IndoorDataset = {
    ...data,
    records: [...records, other],
    nativeLevels: [],
    floors: [],
    visitor: {
      version: 1,
      buildings: {},
      places: { [office.key]: { displayName: "Office", description: "Kept" } },
    },
  };
  const before = JSON.stringify(stored);
  const projected = campusNavigationData(stored);
  const visitor = campusVisitorRecords(stored);
  assert.deepEqual(projected.records, visitor);
  assert.equal(campusNavigationData(projected), projected);
  assert.equal(projected.records.at(-1), other);
  assert.equal(campusSharedName(office.key, "08-162"), undefined);
  assert.equal(projected.visitor?.places[office.key].description, "Kept");
  for (const [i, record] of records.entries()) {
    const shown = projected.records[i];
    assert.deepEqual(shown, { ...record, name: "Shared hallway" });
    assert.equal(projectPlaceDisplayName(projected, shown), "Shared hallway");
    assert.equal(projectPlaceDisplayName(stored, record), record.name);
    assert.ok(
      progressivePlaceLabel(visitor[i], stored, true).startsWith(
        record.number + " Shared hallway",
      ),
    );
  }
  assert.equal(
    progressivePlaceSearchMatches(visitor, stored, "Shared hallway", true)
      .length,
    5,
  );
  assert.equal(
    progressivePlaceSearchMatches(stored.records, stored, "Shared hallway")
      .length,
    0,
  );
  const foreign = {
    ...stored,
    source: { ...stored.source, roomsSha256: "another-revision" },
  };
  assert.equal(campusNavigationData(foreign), foreign);
  assert.equal(campusVisitorRecords(foreign), foreign.records);
  assert.equal(JSON.stringify(stored), before);
});
