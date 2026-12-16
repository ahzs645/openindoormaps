import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { Triangle, Vector3 } from "three";
import {
  decodeScene,
  floorOf,
  routePoint,
  type SceneData,
} from "../../app/campus-map/scene-data";
import type { CentralData } from "../../app/campus-map/solve";
import info from "../../app/campus-map/scene/scene.json";
import {
  campusLifts,
  type CampusLift,
} from "../../scripts/indoor/campus-lifts";

const root = new URL("../../app/campus-map/", import.meta.url);
const graph: CentralData = JSON.parse(
  readFileSync(new URL("network.json", root), "utf8"),
);

function onPath(scene: SceneData, lift: CampusLift) {
  // Look for the actual same-height walking surface in both theatre modes.
  // An underlying slab or an empty shaft cannot substitute for it.
  const { indices, common, positions, colors } = scene;
  const point = new Vector3(lift.x, lift.y, lift.z);
  const tri = new Triangle();
  const corners = [tri.a, tri.b, tri.c];
  for (let i = 0; i < common; i += 3) {
    if (
      !corners.every((pt, j) => {
        const offset = indices[i + j] * 3;
        if (
          colors[offset] !== 0xdc ||
          colors[offset + 1] !== 0xeb ||
          colors[offset + 2] !== 0xf2
        )
          return false;
        pt.fromArray(positions, offset).multiplyScalar(1000).round();
        return pt.y === lift.y;
      })
    )
      continue;
    if (tri.containsPoint(point)) return true;
  }
  return false;
}

test("Every exported lift symbol marks a real lobby on its own floor", () => {
  const edges = graph.e.filter((e) => e.k === "elevator");
  assert.equal(edges.length, 43);
  assert.equal(new Set(edges.flatMap((e) => [e.a, e.b])).size, 32);
  const counts = { B: 0, "1": 9, "2": 9, "3": 8, "4": 6 };
  for (const floor of Object.keys(counts) as (keyof typeof counts)[]) {
    const { datum, lifts } = info.floors[floor];
    const levels = Object.values(graph.levels)
      .map(([id]) => id)
      .filter((id) => floorOf(id) === floor);
    // The route projection uses the exported local axes. Mercator curvature
    // at the far campus boundary accounts for up to 7 mm of difference.
    const expected = campusLifts(graph, levels, datum, ([x, y]) => {
      const [east, , south] = routePoint([x, y, datum], floor);
      return [east, -south];
    });
    assert.equal(expected.length, counts[floor]);
    assert.equal(lifts.length, expected.length);
    const scene = decodeScene(
      gunzipSync(readFileSync(new URL("scene/" + floor + ".bin", root))),
    );
    for (const stop of expected) {
      const key = floor + " " + stop.name;
      const lift = lifts.find((v) => v.name === stop.name);
      assert.ok(lift, key);
      assert.equal(lift.uncertain, stop.uncertain, key);
      assert.equal(lift.y, stop.y, key);
      assert.ok(Math.hypot(lift.x - stop.x, lift.z - stop.z) <= 10, key);
      assert.ok(onPath(scene, lift), key);
    }
    if (floor !== "B") {
      for (const side of ["East", "West"])
        assert.ok(
          lifts.some((v) => v.name === "Lift 10 " + side && !v.uncertain),
        );
    }
  }
});

test("Only stops without a confirmed connection carry a landing warning", () => {
  const warnings = Object.entries(info.floors).flatMap(([f, level]) =>
    level.lifts.filter((l) => l.uncertain).map((l) => f + " " + l.name),
  );
  assert.deepEqual(warnings.sort(), [
    "1 Lift 05 Library East",
    "2 Lift 05 Library East",
    "3 Lift 05 Library East",
    "3 Lift Agora Conference",
  ]);
  const upper = info.floors["3"].lifts.find(
    (l) => l.name === "Lift Agora Conference",
  );
  assert.equal(upper?.y, 1725);
  const lower = info.floors["1"].lifts.find((l) => l.name === "Lift 09");
  assert.equal(lower?.y, 25);
});
