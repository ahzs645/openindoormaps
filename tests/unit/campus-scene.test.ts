import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import {
  decodeScene,
  floorJourney,
  floorOf,
} from "../../app/campus-map/scene-data";
import info from "../../app/campus-map/scene/scene.json";
import places from "../../app/campus-map/scene/places.json";
import {
  makeCentralSolver,
  type CentralData,
} from "../../app/campus-map/solve";
import { campusViewerHash } from "../../app/indoor-project/campus-link";

import {
  campusInstructions,
  geocoder,
  stacks,
  destinations,
  levelOf,
} from "../../app/campus-map/venue";
import index from "../../app/campus-map/directory.json";
const base = new URL("../../app/campus-map/", import.meta.url);
const data: CentralData = JSON.parse(
  readFileSync(new URL("network.json", base), "utf8"),
);
const stops = new Set<string>(
  JSON.parse(readFileSync(new URL("stops.json", base), "utf8")),
);
const directory = new Map(data.places.map((p) => [p.key, p.n]));
const asset = (id: string) =>
  readFileSync(new URL("scene/" + id + ".bin", base));

test("Public 3D contains only simplified drawings and a subset of atlas stops", () => {
  assert.equal(info.graph, data.graph);
  const drawings = ["1", "2", "3", "4", "B", "campus"];
  assert.deepEqual(
    readdirSync(new URL("scene/", base)).sort(),
    [...drawings.map((id) => id + ".bin"), "places.json", "scene.json"].sort(),
  );
  assert.equal(
    new Set(places.map((p) => p.label.toLowerCase())).size,
    places.length,
  );
  for (const p of places) {
    assert.deepEqual(Object.keys(p).sort(), [
      "floor",
      "key",
      "label",
      "number",
    ]);
    assert.equal(directory.get(p.key), p.number);
    assert.ok(stops.has(p.key));
    assert.ok(
      campusViewerHash("?to=" + encodeURIComponent(p.key) + "&profile=walk"),
      p.number,
    );
  }
  for (const id of drawings) {
    const bytes = asset(id);
    const config = info.floors[id as keyof typeof info.floors];
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      id === "campus" ? info.outline : config.hash,
    );
    const scene = decodeScene(gunzipSync(bytes));
    assert.ok(scene.common > 0 && scene.labels.length > 0);
    assert.equal(scene.positions.length, scene.colors.length);
    assert.equal(scene.indices.length > scene.solidEnd, config?.steps ?? false);
    const roomNumbers = new Set(
      places.filter((p) => p.floor === id).map((p) => p.number),
    );
    for (const [text] of scene.labels) {
      if (id === "campus") assert.match(text, /^\d{2}$/);
      else assert.ok(roomNumbers.has(text), id + " " + text);
    }
  }
});

test("Reject malformed and out-of-bounds triangles before upload", () => {
  const bytes = gunzipSync(asset("campus"));
  assert.throws(
    () => decodeScene(bytes.subarray(0, 100)),
    /Invalid campus drawing/,
  );
  bytes.writeInt32LE(-1, 20 + 16 * bytes.readUInt32LE(4));
  assert.throws(() => decodeScene(bytes), /Invalid campus triangle/);
});

test("Projection keeps the original central path, elevation and endpoints", () => {
  const solve = makeCentralSolver(data);
  const key = (label: string) => places.find((p) => p.label === label)!.key;
  const response = solve({
    from: key("08-155"),
    to: key("10-1060"),
    mode: "walk",
    closed: [],
  });
  if ("error" in response) assert.fail(response.error);
  const { path } = response;
  const original = structuredClone(path);
  const floor = floorJourney(path, "1");
  assert.equal(path.metres.toFixed(1), "30.1");
  assert.equal(floor.segments.length, 21);
  assert.deepEqual(
    floor.stops.map((p) => p.label),
    ["A", "B"],
  );
  assert.deepEqual(floor.segments[0][0], floor.stops[0].point);
  assert.deepEqual(floor.segments.at(-1)?.at(-1), floor.stops[1].point);
  assert.deepEqual(floorJourney(path, "2"), { segments: [], stops: [] });
  assert.deepEqual(path, original);
});

test("Building 10 crossings remain routable on each floor with the original distances", () => {
  const solve = makeCentralSolver(data);
  for (const [id, metres] of [
    ["1", 23.26],
    ["2", 19.59],
    ["3", 19.07],
    ["4", 19.26],
  ] as const) {
    const [from, to] = ["000", "500"].map(
      (s) => places.find((p) => p.number === "10-" + id + s)!.key,
    );
    const result = solve({ from, to, mode: "walk", closed: [] });
    if ("error" in result) assert.fail(result.error);
    assert.equal(Number(result.path.metres.toFixed(2)), metres);
    assert.ok(result.path.nodes.every((n) => floorOf(n.levelId) === id));
  }
});

test("Atlas doors keep their original corridor arrivals across room display changes", () => {
  const solve = makeCentralSolver(data);
  for (const [start, stop, vertex] of [
    ["07-236", "07-240", 957],
    ["10-1060", "10-1040", 1505],
    ["10-1580", "10-1586", 1483],
    ["10-1502", "10-1590", 1488],
    ["09-218", "09-218-1", 230],
  ] as const) {
    const from = places.find((p) => p.number === start)!.key;
    const to = places.find((p) => p.number === stop)!.key;
    const [x, y, level] = data.v[vertex];
    assert.deepEqual(data.places.find((p) => p.key === to)?.d, [vertex]);
    for (const mode of ["walk", "nosteps", "strict"] as const) {
      const trip = solve({ from, to, mode, closed: [] });
      if ("error" in trip) assert.fail(trip.error);
      const last = trip.path.nodes.at(-1)!;
      assert.equal(last.levelId, data.levels[level][0], stop);
      assert.ok(
        Math.hypot(last.pointFeet[0] - x, last.pointFeet[1] + y) < 0.01,
        stop,
      );
    }
  }
  // 10-1046 shares the office footprint but has no public route stop.
  assert.ok(!places.some((p) => p.number === "10-1046"));
});

test("Concourse routes, suite approaches and permission checks survive schematic room display", () => {
  const solve = makeCentralSolver(data);
  const key = (n: string) => places.find((p) => p.number === n)!.key;
  for (const mode of ["walk", "nosteps", "strict"] as const) {
    for (const [a, b, m] of [
      ["04-123", "07-163", 10.81],
      ["06-388", "06-370", 2.97],
      ["06-388", "06-390", 4.14],
      ["06-214", "06-213", 14.18],
    ] as const) {
      const trip = solve({ from: key(a), to: key(b), closed: [], mode });
      if ("error" in trip) assert.fail(trip.error);
      assert.equal(Number(trip.path.metres.toFixed(2)), m, b);
    }
    const dining = solve({
      from: key("07-236"),
      to: key("07-301"),
      mode,
      closed: [],
    });
    assert.ok("error" in dining && /permission/i.test(dining.error));
  }
  const pickup = solve({
    from: key("07-236"),
    to: key("07-312"),
    mode: "walk",
    closed: [],
  });
  if ("error" in pickup) assert.fail(pickup.error);
  assert.equal(pickup.path.metres.toFixed(2), "64.20");
});

test("Search, place cards and the level selector use exactly the published campus stops", () => {
  assert.equal(index.graph, info.graph);
  assert.equal(
    index.places,
    createHash("sha256")
      .update(readFileSync(new URL("scene/places.json", base)))
      .digest("hex"),
  );
  assert.equal(destinations.length, places.length);
  for (const p of destinations) {
    assert.equal(p.name, places[p.id].label);
    assert.equal(p.floor, levelOf(places[p.id].floor));
    assert.ok(
      stacks
        .find((b) => b.id === p.buildingId)
        ?.floors.some((f) => f.level === p.floor),
    );
    assert.ok(p.coordinates.every(Number.isFinite));
  }
  assert.equal(geocoder.indoorGeocodeInput("Bookstore").name, "07-240");
  assert.equal(geocoder.indoorGeocodeInput("10-1590").name, "10-1590");
  assert.ok(
    geocoder.getAutocompleteResults("café").some((s) => s.name === "07-312"),
  );
  assert.deepEqual(
    stacks.find((b) => b.id === "06")?.floors.map((f) => f.level),
    [3, 2],
  );
});

test("Shared directions preserve the original path and board the lift on the departure floor", () => {
  const solve = makeCentralSolver(data);
  for (const [from, to] of [
    ["08-155", "10-1060"],
    ["10-1000", "10-2000"],
  ]) {
    const key = (label: string) => places.find((p) => p.label === label)!.key;
    const response = solve({
      from: key(from),
      to: key(to),
      mode: "walk",
      closed: [],
    });
    if ("error" in response) assert.fail(response.error);
    const original = structuredClone(response.path);
    const steps = campusInstructions(response.path, from, to);
    assert.deepEqual(response.path, original);
    assert.ok(
      steps[0].message.includes(from) && steps.at(-1)?.message.includes(to),
    );
    if (from === "08-155")
      assert.ok(
        steps.some((s) => s.type === "building-change" && s.building === "10"),
      );
    else {
      const i = steps.findIndex((s) => s.type === "floor-change");
      assert.ok(i > 0);
      assert.equal(floorOf(steps[i].levelId), "1");
      assert.equal(floorOf(steps[i + 1].levelId), "2");
      assert.match(steps[i].message, /lift up/);
    }
  }
});
