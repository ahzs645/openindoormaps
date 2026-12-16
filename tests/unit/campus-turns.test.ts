import assert from "node:assert/strict";
import test from "node:test";
import {
  centralStepInstructions,
  toCentralRoute,
} from "../../app/indoor-project/central-routing";
import type { CentralPath } from "../../app/campus-map/solve";
import type { IndoorDataset } from "../../app/indoor-project/contract";

const data = {
  records: [],
  nodes: [],
  alignment: {
    originFeet: [0, 0, 0],
    originGeographic: [0, 0],
    projectionLatitude: 0,
    rotationRadians: 0,
    horizontalMetresPerFoot: 1,
    verticalMetresPerFoot: 1,
  },
} as unknown as IndoorDataset;

type Point = [number, number, number];

function trip(points: Point[], door?: number, enter?: number) {
  const nodes: CentralPath["nodes"] = points.map((pointFeet, i) => ({
    id: String(i),
    levelId: 311,
    pointFeet,
    building: enter !== undefined && i >= enter ? "10" : "08",
    roomKey: i === 0 ? "start" : i === points.length - 1 ? "end" : "",
    kind: "junction",
    surfaceId: "1",
  }));
  const edges: CentralPath["edges"] = points.slice(1).map((point, i) => ({
    id: "edge" + i,
    from: String(i),
    to: String(i + 1),
    pointsFeet: [points[i], point],
    kind: i === door ? "door" : "walk",
    lengthMetres: Math.hypot(point[0] - points[i][0], point[1] - points[i][1]),
    roomKeys: [],
    enabled: true,
    accessible: "unknown",
    evidence: "test",
  }));
  return toCentralRoute(data, {
    nodes,
    edges,
    changes: [],
    warnings: [],
    fromDoor: false,
    toDoor: false,
    metres: edges.reduce((n, edge) => n + edge.lengthMetres, 0),
  });
}

test("a straight run split by door taps still gives every real corner, at the corner", () => {
  const points: Point[] = [
    [0, 0, 0],
    [1, 0, 0],
    [3, 0, 0],
    [3, 1.56, 0],
    [3, 3.5, 0],
    [2, 3.5, 0],
    [1, 3.5, 0],
    [-3, 3.5, 0],
    [-3, 5.5, 0],
    [-3, 7, 0],
  ];
  const route = trip(points, 2);
  const before = JSON.stringify(route);
  const steps = centralStepInstructions(data, route, "A", "B");
  const turns = steps.filter((s) => s.type === "turn");
  assert.deepEqual(
    turns.map((s) => s.message),
    ["Turn left", "Turn left", "Turn right"],
  );
  assert.deepEqual(
    turns.map((s) => s.pointsFeet[0]),
    [points[2], points[4], points[7]],
  );
  assert.deepEqual(steps.at(-1)!.pointsFeet, [points.at(-1)]);
  assert.deepEqual(
    steps
      .flatMap((s) => s.pointsFeet.slice(0, -1))
      .concat([steps.at(-1)!.pointsFeet[0]]),
    points,
  );
  assert.ok(
    Math.abs(
      steps.reduce((n, s) => n + s.distanceMeters, 0) - route.distanceMetres,
    ) < 1e-8,
  );
  assert.equal(JSON.stringify(route), before);
});

test("building and threshold events survive inside a straight central route", () => {
  const points: Point[] = [
    [0, 0, 0],
    [1, 0, 0],
    [2, 0, 0],
    [3, 0, 0],
    [4, 0, 0],
    [5, 0, 0],
    [8, 0, 0],
  ];
  const route = trip(points, 4, 2);
  route.reviewedDoorSills = [{ edgeId: "edge4", heightFeet: 0.1 }];
  const steps = centralStepInstructions(data, route, "A", "B");
  assert.deepEqual(
    steps.find((s) => s.type === "building-change")?.pointsFeet[0],
    points[2],
  );
  assert.deepEqual(
    steps.find((s) => s.networkType === "raised-threshold")?.pointsFeet,
    [points[4], points[5]],
  );
  assert.ok(!steps.some((s) => s.type === "turn"));
});

test("the short branch to 10-1084 gets a turn at the tee in both directions", () => {
  const points: Point[] = [
    [0, -5.22, 0],
    [0, 0, 0],
    [1.265, 0, 0],
    [1.831, 0.906, 0],
    [3.265, 0.009, 0],
    [2.877, -0.612, 0],
  ];
  for (const reverse of [false, true]) {
    const ordered = reverse ? [...points].reverse() : points;
    const route = trip(ordered);
    const steps = centralStepInstructions(data, route, "A", "B");
    const atJunction = steps.find(
      (s) =>
        s.type === "turn" &&
        s.pointsFeet[0][0] === 0 &&
        s.pointsFeet[0][1] === 0,
    );
    assert.equal(atJunction?.turnDirection, reverse ? "left" : "right");
    assert.deepEqual(
      steps
        .flatMap((s) => s.pointsFeet.slice(0, -1))
        .concat([steps.at(-1)!.pointsFeet[0]]),
      ordered,
    );
    assert.ok(steps.every((s) => s.distanceMeters >= 0));
    assert.ok(
      Math.abs(
        steps.reduce((n, s) => n + s.distanceMeters, 0) - route.distanceMetres,
      ) < 1e-8,
    );
    if (reverse) assert.equal(steps[1].turnDirection, "left");
  }
});
test("an isolated short doorway tap or a jog back to the same axis adds no corner cue", () => {
  for (const end of [
    [1.2, 0, 0],
    [1.5, 0.5, 0],
    [0.2, 1.5, 0],
  ] as Point[]) {
    const route = trip([[0, -5, 0], [0, 0, 0], [1, 0, 0], end]);
    assert.ok(
      !centralStepInstructions(data, route, "A", "B").some(
        (s) => s.type === "turn",
      ),
    );
  }
});
