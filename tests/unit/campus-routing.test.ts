import {
  journeyLabel,
  asItinerary,
} from "../../app/indoor-project/campus-itinerary";
import {
  closedVestibuleDoors,
  defaultCampusFilters,
  type CampusFilters,
} from "../../app/indoor-project/campus-filters";
import { selectTrip } from "../../app/indoor-project/campus-selection";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import manifest from "../../app/campus-map/manifest.json";
import {
  makeCentralSolver,
  type CentralData,
  type CentralRequest,
  type CentralResponse,
} from "../../app/campus-map/solve";
import { relatedStop } from "../../app/indoor-project/campus-reference";
import { readProjectRouteLink } from "../../app/indoor-project/route-link";
import {
  campusHallways,
  campusNavigationData,
  campusVisitorRecords,
  campusFocusTargets,
} from "../../app/indoor-project/campus-hallways";
import {
  CAMPUS_SOURCE,
  campusProjectLink,
  campusViewerHash,
  rotundaWalkway,
  type CampusProfile,
} from "../../app/indoor-project/campus-link";
import {
  centralAvailable,
  centralEndpoint,
  centralProfileFromSearch,
  centralStepInstructions,
  routeCentral,
  toCentralRoute,
} from "../../app/indoor-project/central-routing";
import type {
  IndoorDataset,
  IndoorRecord,
} from "../../app/indoor-project/contract";
import { geographicPoint } from "../../app/indoor-project/routing";
import {
  progressiveInstructionPreview,
  progressivePlaceSearchMatches,
  showRouteHeights,
} from "../../app/pages/progressive-instruction-preview";

// Use the small compiled walking graph. No external project, published receipt
// or network request is needed to exercise the native directions adapter.
const network = readFileSync(
  new URL("../../app/campus-map/network.json", import.meta.url),
);
const db: CentralData = JSON.parse(network.toString());
const solve = makeCentralSolver(db);
const place = (number: string) => {
  const candidates = db.places.filter((p) => p.n === number);
  assert.equal(candidates.length, 1, number);
  return candidates[0];
};
const key = (number: string) => place(number).key;
const request = (
  a: string,
  b: string,
  mode: CampusProfile = "walk",
  closed: string[] = [],
) => ({
  from: key(a),
  to: key(b),
  mode,
  closed,
  avoidSills: false,
});
function trip(...args: Parameters<typeof request>) {
  const result = solve(request(...args));
  if ("error" in result) assert.fail(result.error);
  return result.path;
}
function refusal(...args: Parameters<typeof request>) {
  const result = solve(request(...args));
  assert.ok("error" in result);
  return result.error;
}

// Heights, transforms and grouped levels are independent of the routing graph.
// The source key for 04-124 starts with 311, but the stop is on the raised slab.
const raised = 1_487_816;
const levels = [
  [2_295_121, -2.2],
  [1_450_417, -1],
  [311, 0],
  [raised, 1],
  [1_425_915, 3],
  [694, 4.4],
  [400_176, 7.4],
  [1_487_353, 9.1],
  [402_367, 10.4],
];
const groups = [
  [2_295_121],
  [1_450_417, 311, raised, 1_425_915],
  [694],
  [400_176, 1_487_353],
  [402_367],
];
const data: IndoorDataset = {
  format: "reviter-indoor",
  version: 1,
  generator: "reviter/indoor-pipeline-1",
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
  nativeLevels: levels.map(([id, z]) => ({
    id,
    name: String(id),
    elevationFeet: z / 0.3048,
  })),
  floors: groups.map((levelIds, i) => ({
    id: String(i),
    name: "Floor " + i,
    levelIds,
    elevationFeet: levels.find(([id]) => id === levelIds[0])![1] / 0.3048,
  })),
  nodes: [],
  edges: [],
  records: [],
  walls: [],
  issues: [],
  report: {
    recordCount: 0,
    routableArrivals: 0,
    components: 0,
    largestComponentArrivals: 0,
    unmatchedDoors: 0,
    cellSizeFeet: 0,
    omittedSourceLabels: 0,
  },
};
const scopes = data.floors.map((f) => ({ ...f, building: "all" }));
function close(actual: number, expected: number, tolerance = 1e-8) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    actual + " differs from " + expected,
  );
}

test("campus routing checks both project digests, patch status, graph revision and review-only edges", () => {
  assert.ok(centralAvailable(data));
  assert.equal(centralAvailable(), false);
  for (const field of ["modelSha256", "roomsSha256"]) {
    const source = { ...data.source, [field]: "0".repeat(64) };
    assert.equal(centralAvailable({ ...data, source }), false);
    assert.throws(() => makeCentralSolver({ ...db, source }), /revisions/);
  }
  for (const field of ["boundaryPatchState", "doorAperturePatchState"])
    assert.equal(
      centralAvailable({ ...data, [field]: { regenerated: false } }),
      false,
    );
  assert.throws(
    () => makeCentralSolver({ ...db, graph: "other" }),
    /revisions/,
  );
  assert.throws(
    () => makeCentralSolver({ ...db, e: db.e.slice(1) }),
    /revisions/,
  );
  for (const flag of [
    "option",
    "need",
    "within",
    "staff",
    "entry",
    "permission",
  ]) {
    const e = [...db.e];
    e[0] = { ...e[0], [flag]: true };
    assert.throws(() => makeCentralSolver({ ...db, e }), /review-only/);
  }
});

test("only a single supported central profile activates the network", () => {
  for (const mode of ["walk", "nosteps", "strict"])
    assert.equal(
      centralProfileFromSearch("?accessible=1&central=" + mode),
      mode,
    );
  for (const search of [
    "",
    "?central",
    "?central=walk&central=walk",
    "?central=trial",
    "?central=staff",
    "?central=accessible",
    "?central=Walk",
  ])
    assert.equal(centralProfileFromSearch(search), null);
  const req = request("04-126", "04-258");
  assert.ok("error" in solve({ ...req, mode: "trial" as CampusProfile }));
  assert.ok("error" in solve({ ...req, from: "04-126" }));
});

test("public hallway aliases need no native arrival, but staff, void and unmapped stops are refused", () => {
  const alias = {
    key: key("04-124"),
    access: "unknown",
    walkable: true,
  } as const;
  assert.ok(centralEndpoint(alias));
  assert.ok(centralEndpoint({ ...alias, key: key("07-217") }));
  assert.equal(centralEndpoint(data.records.at(0)), false);
  assert.equal(centralEndpoint({ ...alias, access: "staff" }), false);
  assert.equal(centralEndpoint({ ...alias, walkable: false }), false);
  for (const k of ["04-124", key("04-445"), key("03-007")])
    assert.equal(centralEndpoint({ ...alias, key: k }), false);
  assert.match(refusal("04-126", "04-445"), /non-walkable/);
});

test("a direct start cannot cross a permission gap, but local routes stay usable on their own side", () => {
  for (const mode of ["walk", "nosteps", "strict"] as const) {
    assert.match(refusal("04-258", "03-009", mode), /permission/i);
    assert.match(refusal("03-009", "04-258", mode), /permission/i);
    assert.match(refusal("04-258", "05-402", mode), /local section/i);
  }
  for (const [a, b] of [
    ["05-402", "05-403"],
    ["03-009", "03-010"],
  ]) {
    const local = trip(a, b);
    if (a === "03-009")
      assert.match(local.warnings.join(" "), /requires permission/i);
    assert.match(
      local.warnings.join(" "),
      /disconnected|local section|isolated/i,
    );
    assert.ok(local.metres > 0 && local.edges.every((e) => e.kind === "walk"));
  }
});

test("06-276A remains a permission-only approach outside the narrow storage door", () => {
  const storage = place("06-276A");
  assert.equal(storage.status, "Permission");
  assert.deepEqual(storage.d, []);
  assert.equal(
    centralEndpoint({ key: storage.key, walkable: true, access: "public" }),
    false,
  );
  assert.equal(
    db.e.some((e) => e.door === 2_387_839),
    false,
  );
  for (const mode of ["walk", "nosteps", "strict"] as const)
    assert.match(refusal("04-258", "06-276A", mode), /permission/i);
});

test("shared stops retain both stable keys and produce a single zero-distance arrival", () => {
  for (const [a, b] of [
    ["04-S401", "04-401"],
    ["08-441", "08-440"],
  ]) {
    assert.notEqual(key(a), key(b));
    const route = toCentralRoute(data, trip(a, b));
    assert.equal(route.distanceMetres, 0);
    assert.equal(route.paths.length, 0);
    const steps = centralStepInstructions(data, route, a, b);
    assert.equal(steps.length, 1);
    assert.equal(steps[0].type, "arrive");
    assert.ok(steps[0].message.includes(b));
    assert.equal(
      progressiveInstructionPreview(scopes, "1", steps[0])?.scope.id,
      "4",
    );
  }
});

test("the central origin reaches every eligible direct stop and no controlled or isolated section", () => {
  const from = key("04-258");
  const buildings = new Set<string>();
  const floors = new Set<string>();
  for (const p of db.places) {
    if (
      p.key === from ||
      !centralEndpoint({ key: p.key, walkable: true, access: "unknown" })
    )
      continue;
    const result = solve({ from, to: p.key, mode: "walk", closed: [] });
    assert.equal("path" in result, p.status === "Direct", p.n + " " + p.status);
    if (!("path" in result)) continue;
    buildings.add(p.b);
    const last = result.path.nodes.at(-1)!;
    const scope = scopes.find((s) => s.levelIds.includes(last.levelId));
    assert.ok(scope, p.n);
    floors.add(scope.id);
  }
  assert.deepEqual([...buildings].sort(), [
    "03",
    "04",
    "05",
    "06",
    "07",
    "08",
    "09",
    "10",
  ]);
  assert.deepEqual([...floors].sort(), ["1", "2", "3", "4"]);
});

test("the five rotunda steps reach the upper landing before 04-S103 climbs to Floor 2", () => {
  const path = trip("04-126", "04-258");
  close(path.metres, 39.884, 0.01);
  assert.deepEqual(
    path.changes.map((c) => [c.id, c.kind, c.steps, c.from, c.to, c.rise]),
    [
      ["1588220", "local-steps", 5, 311, raised, 1],
      ["2140032", "stairs", 32, raised, 694, 3.4],
    ],
  );
  const route = toCentralRoute(data, path);
  assert.equal(route.departure?.levelId, 311);
  assert.equal(route.arrival?.levelId, 694);
  const nodes = route.reviewedPortalNodes!;
  assert.deepEqual(
    nodes[0].geographic,
    [-122.814_448_042_632_02, 53.892_942_844_087_116],
  );
  assert.deepEqual(
    nodes.at(-1)?.geographic,
    [-122.814_358_689_444_06, 53.892_927_284_831_856],
  );
  assert.equal(nodes.length, route.edges.length + 1);
  for (const [i, edge] of route.edges.entries()) {
    assert.equal(edge.from, nodes[i].id);
    assert.equal(edge.to, nodes[i + 1].id);
    assert.deepEqual(edge.pointsFeet[0], nodes[i].pointFeet);
    assert.deepEqual(edge.pointsFeet.at(-1), nodes[i + 1].pointFeet);
    assert.deepEqual(route.paths[i].pointsFeet, edge.pointsFeet);
    assert.equal(route.paths[i].centered, !edge.connectorId);
  }
  assert.deepEqual(
    route.edges
      .filter((e) => e.connectorId)
      .map((e) => [e.nativeElementId, e.pointsFeet.length, e.accessible]),
    [
      [1_588_220, 6, "no"],
      [2_140_032, 33, "no"],
    ],
  );
  assert.deepEqual(
    trip("04-126", "04-124").changes.map((c) => c.id),
    ["1588220"],
  );
  assert.deepEqual(
    trip("04-124", "04-258").changes.map((c) => c.id),
    ["2140032"],
  );
  const reverse = trip("04-258", "04-126");
  assert.deepEqual(
    reverse.changes.map((c) => [c.id, c.from, c.to, c.rise]),
    [
      ["2140032", 694, raised, -3.4],
      ["1588220", raised, 311, -1],
    ],
  );
  assert.deepEqual(
    reverse.edges.map((e) => e.pointsFeet),
    path.edges.map((e) => e.pointsFeet.toReversed()).toReversed(),
  );
});

test("rotunda instructions open at the departure landing and advance to the arrival after a change", () => {
  for (const [a, b, mode] of [
    ["04-126", "04-258", "walk"],
    ["04-258", "04-126", "walk"],
    ["04-126", "04-258", "nosteps"],
  ] as const) {
    const path = trip(a, b, mode);
    const steps = centralStepInstructions(
      data,
      toCentralRoute(data, path),
      a,
      b,
    );
    const changes = steps.filter((step) => step.type === "floor-change");
    assert.equal(changes.length, 2);
    const ascending = a === "04-126";
    assert.deepEqual(
      changes.map((s) => s.floorsTraversed),
      ascending ? [0, 1] : [1, 0],
    );
    if (mode === "nosteps") {
      assert.match(changes[0].message, /ramp up 1 m on Floor 1/);
      assert.match(changes[1].message, /lift up 3\.4 m to Floor 2/);
    } else {
      assert.match(
        changes[ascending ? 0 : 1].message,
        ascending ? /5 steps up 1 m on Floor 1/ : /5 steps down 1 m on Floor 1/,
      );
      assert.match(
        changes[ascending ? 1 : 0].message,
        ascending
          ? /32 steps up 3\.4 m to Floor 2/
          : /32 steps down 3\.4 m to Floor 1/,
      );
    }
    let current = ascending ? "1" : "2";
    for (const [i, step] of changes.entries()) {
      const focus = progressiveInstructionPreview(scopes, current, step);
      assert.ok(focus);
      assert.equal(step.fromLevel, path.changes[i].from);
      assert.equal(step.toLevel, path.changes[i].to);
      assert.equal(step.levelId, step.fromLevel);
      assert.equal(step.building, path.changes[i].fromBuilding);
      assert.deepEqual(
        focus.position,
        geographicPoint(data, step.pointsFeet[0]),
      );
      assert.deepEqual(
        step.arrivalPosition,
        geographicPoint(data, step.pointsFeet.at(-1)!),
      );
      assert.ok(focus.scope.levelIds.includes(step.levelId));
      assert.equal(current, focus.scope.id);
      const next = steps[steps.indexOf(step) + 1];
      assert.ok(next);
      const advanced = progressiveInstructionPreview(scopes, current, next);
      assert.ok(advanced?.scope.levelIds.includes(path.changes[i].to));
      assert.equal(current === advanced?.scope.id, step.floorsTraversed === 0);
      current = advanced!.scope.id;
    }
    assert.equal(steps.at(-1)?.type, "arrive");
  }
});

test("avoid stairs uses the curved ramp and lift, while strict refuses the lower approach", () => {
  const alternative = trip("04-126", "04-258", "nosteps");
  close(alternative.metres, 42.815, 0.01);
  assert.deepEqual(
    alternative.changes.map((c) => [c.id, c.from, c.to]),
    [
      ["1587605", 311, raised],
      ["unbc-04-lift", raised, 694],
    ],
  );
  assert.ok(alternative.edges.every((e) => e.accessible !== "no"));
  assert.match(refusal("04-126", "04-258", "strict"), /conservative/);
  assert.deepEqual(
    trip("04-124", "04-258", "strict").changes.map((c) => c.id),
    ["unbc-04-lift"],
  );
  const blocked = trip("04-126", "04-258", "walk", ["1588220"]);
  assert.deepEqual(
    blocked.changes.map((c) => c.id),
    ["1587605", "2140032"],
  );
  assert.equal(blocked.changes[0].to, blocked.changes[1].from);
  assert.deepEqual(
    trip("04-126", "04-258", "walk", ["2140032"]).changes.map((c) => c.id),
    ["1587605", "unbc-04-lift"],
  );
  const off = ["1587605", "1588220", "1586431", "1622190"];
  assert.deepEqual(
    trip("04-126", "04-258", "walk", [...off, "1620957"]).changes.map(
      (c) => c.id,
    ),
    ["1949419", "unbc-tea-lab-lift"],
  );
  assert.deepEqual(
    trip("04-126", "04-258", "walk", off).changes.map((c) => c.id),
    ["1620957", "unbc-tea-lab-lift"],
  );
  assert.match(
    refusal("04-126", "04-258", "walk", [...off, "1620957", "1949419"]),
    /closures/,
  );
});

test("the native lift stops reach all four campus floors without flattening the upper landing", () => {
  const destinations = ["04-124", "04-258", "04-303", "04-401"];
  const native = [raised, 694, 400_176, 402_367];
  for (const [i, from] of destinations.entries())
    for (const [j, to] of destinations.entries()) {
      if (i === j) continue;
      const path = trip(from, to, "nosteps");
      assert.deepEqual(
        path.changes.map((c) => [c.kind, c.id, c.from, c.to]),
        [["elevator", "unbc-04-lift", native[i], native[j]]],
      );
      const step = centralStepInstructions(
        data,
        toCentralRoute(data, path),
        from,
        to,
      ).find((s) => s.type === "floor-change");
      assert.ok(step);
      assert.equal(
        progressiveInstructionPreview(scopes, String(i + 1), step)?.scope.id,
        String(i + 1),
      );
    }
});

test("both Building 08 vestibule exits reach the corridor and switch sides when one door closes", () => {
  for (const [n, door, other] of [
    ["08-217", 1_998_054, 2_463_762],
    ["08-216", 2_463_762, 1_998_054],
  ] as const) {
    const open = trip(n, "08-233");
    const detour = trip(n, "08-233", "walk", [String(door)]);
    const doors = (path: typeof open) =>
      path.edges.filter((e) => e.kind === "door").map((e) => e.nativeElementId);
    assert.deepEqual(doors(open), [door]);
    assert.deepEqual(doors(detour), [1_513_787, other]);
    assert.ok(detour.metres > open.metres);
    assert.ok(detour.changes.length === 0);
  }
  assert.match(
    refusal("08-216", "08-217", "walk", ["1513787", "1998054"]),
    /closures/,
  );
});

test("Building 08 west stair stays on Floor 1 and the ramp is a separate alternative", () => {
  for (const [a, b] of [
    ["07-179", "08-S101"],
    ["08-S101", "07-179"],
  ]) {
    const w = trip(a, b),
      alt = trip(a, b, "nosteps"),
      off = trip(a, b, "walk", ["1620957"]);
    close(w.metres, 33.319, 0.001);
    close(alt.metres, 45.95, 0.001);
    close(off.metres, 41.065_882_02, 0.0001);
    for (const id of ["1949419", "1948987"]) {
      const reroute = trip(a, b, "walk", ["1620957", id]);
      close(reroute.metres, alt.metres, 0.0001);
      assert.deepEqual(
        reroute.changes.map((c) => c.id),
        ["1622190"],
      );
    }
    assert.deepEqual(
      w.changes.map((c) => c.id),
      ["1620957"],
    );
    assert.deepEqual(
      alt.changes.map((c) => c.id),
      ["1622190"],
    );
    assert.deepEqual(
      off.changes.map((c) => c.id),
      ["1949419"],
    );
    assert.match(alt.warnings.join(" "), /9\.52%.*1195 mm.*4\.30 mm/);
    assert.match(w.warnings.join(" "), /six curved steps/);
    assert.match(refusal(a, b, "strict"), /conservative/);
  }
});

test("Building 09 to 08-S101 uses the side entrance or two ramps on Floor 1", () => {
  for (const reverse of [false, true]) {
    const a = reverse ? "08-S101" : "09-201",
      b = reverse ? "09-201" : "08-S101";
    const w = trip(a, b),
      r = trip(a, b, "nosteps");
    close(w.metres, 25.844_27, 0.0001);
    close(r.metres, 63.1556, 0.0001);
    assert.deepEqual(
      w.changes.map((c) => c.id),
      reverse ? ["1949419", "1644499"] : ["1644499", "1949419"],
    );
    assert.deepEqual(
      r.changes.map((c) => c.id),
      reverse ? ["1622190", "1643796"] : ["1643796", "1622190"],
    );
    assert.ok(
      w.changes.every((c) => c.steps === 6 && c.rise === (reverse ? -1 : 1)),
    );
    assert.match(w.warnings.join(" "), /1948987/);
    for (const item of [w, r]) assert.match(item.warnings.join(" "), /50 mm/);
    assert.doesNotMatch(r.warnings.join(" "), /1948987/);
    for (const id of ["1948987", "1949419"]) {
      const detour = trip(a, b, "walk", [id]);
      assert.ok(detour.changes.some((c) => c.id === "1620957"));
      close(detour.metres, 33.926_04, 0.0001);
    }
    assert.match(refusal(a, b, "walk", ["1951047"]), /closures/);
    assert.match(refusal(a, b, "strict"), /conservative/);
  }
});

test("repeated short changes give distinct directions in boarding order on Floor 1", () => {
  for (const reverse of [false, true]) {
    const a = reverse ? "08-S101" : "09-201",
      b = reverse ? "09-201" : "08-S101";
    for (const [mode, closures, actions] of [
      ["walk", [], ["6 west steps", "6 side steps"]],
      ["walk", ["1948987"], ["6 west steps", "6 curved steps"]],
      ["nosteps", [], ["the west ramp", "the switchback ramp"]],
    ] as const) {
      const path = trip(a, b, mode, [...closures]);
      const route = toCentralRoute(data, path);
      const movements = centralStepInstructions(data, route, a, b).filter(
        (s) => s.type === "floor-change",
      );
      assert.deepEqual(
        movements.map((s) => s.message),
        (reverse ? [...actions].reverse() : actions).map(
          (action) =>
            "Take " + action + (reverse ? " down" : " up") + " 1 m on Floor 1.",
        ),
      );
      assert.deepEqual(
        movements.map((s) => s.levelId),
        path.changes.map((c) => c.from),
      );
      assert.ok(movements.every((s) => s.floorsTraversed === 0));
    }
  }
});

test("Building 09 keeps the west steps and ramp distinct and carries model warnings", () => {
  const walk = trip("04-126", "09-200");
  const noSteps = trip("04-126", "09-200", "nosteps");
  assert.equal(walk.changes.at(-1)?.id, "1644499");
  assert.equal(noSteps.changes.at(-1)?.id, "1643796");
  assert.match(walk.warnings.join(" "), /west steps/i);
  assert.match(noSteps.warnings.join(" "), /770 mm/i);
  assert.match(noSteps.warnings.join(" "), /50 mm/i);
  assert.ok(
    noSteps.changes.every((c) => !["stairs", "local-steps"].includes(c.kind)),
  );
  assert.match(refusal("04-126", "09-200", "strict"), /conservative/);
});

test("lecture theatre routes stop on the hall side in both directions", () => {
  for (const n of ["07-152", "08-164", "08-166"]) {
    const incoming = trip("04-258", n),
      outgoing = trip(n, "04-258");
    assert.ok(incoming.toDoor && outgoing.fromDoor);
    for (const path of [incoming, outgoing])
      assert.match(path.warnings.join(" "), /corridor side/i);
  }
});

test("all native level elevations and transfer profiles agree with the reviewed floor heights", () => {
  const heights = new Map(levels.map(([id, z]) => [id, z]));
  for (const [id, feet] of Object.values(db.levels)) {
    assert.ok(heights.has(id));
    close(feet * 0.3048, heights.get(id)!);
  }
  const changes = db.e.filter((e) => e.change !== undefined);
  assert.equal(changes.length, manifest.transfers);
  for (const e of changes) {
    const change = db.t[e.change!];
    const [from, z0] = db.levels[db.v[e.a][2]];
    const [to, z1] = db.levels[db.v[e.b][2]];
    assert.equal(change.k, e.k);
    close((z1 - z0) * 0.3048, change.up);
    assert.equal(
      groups.some((g) => g.includes(from) && g.includes(to)),
      ["ramp", "local-steps"].includes(change.k),
    );
    if (e.z) {
      assert.equal(e.z.length, (e.via?.length ?? 0) + 2);
      close(e.z[0], z0);
      close(e.z.at(-1)!, z1);
      assert.ok(e.z.every(Number.isFinite));
    }
  }
});

test("every visible corridor, short rise and landing aligns with its exact routing segment", () => {
  const overlay = readFileSync(
    new URL("../../app/indoor-project/campus-hallways.json", import.meta.url),
  );
  assert.equal(
    createHash("sha256").update(network).digest("hex"),
    manifest.network,
  );
  assert.equal(
    createHash("sha256").update(overlay).digest("hex"),
    manifest.overlay,
  );
  const segments = new Map(db.e.map((e) => [e.sourceIndex, e]));
  // The preview rounds local coordinates to five decimals of a foot.
  const check = (actual: number[], [x, y]: number[]) => {
    const projected = geographicPoint(data, [x, -y]);
    close(actual[0], projected[0], 3e-11);
    close(actual[1], projected[1], 3e-11);
  };
  let rises = 0,
    pins = 0;
  for (const levels of groups.slice(1)) {
    const view = campusHallways(data, levels, "all");
    assert.ok(view && view.hallwayPaths.features.length > 0);
    for (const { id, geometry, properties } of view.hallwayPaths.features) {
      const edge = segments.get(Number(id));
      assert.ok(edge && properties);
      const a = db.v[edge.a],
        b = db.v[edge.b];
      const source = [a, ...(edge.via ?? []), b];
      assert.equal(geometry.coordinates.length, source.length);
      for (const [i, point] of source.entries())
        check(geometry.coordinates[i], [point[0], point[1]]);
      const from = db.levels[a[2]][0],
        to = db.levels[b[2]][0];
      assert.ok(levels.includes(from) && levels.includes(to));
      if (edge.change === undefined) {
        assert.equal(properties.levelId, from);
        assert.equal(from, to);
      } else {
        rises++;
        assert.equal(properties.connectorId, db.t[edge.change].id);
        assert.equal(properties.fromLevelId, from);
        assert.equal(properties.toLevelId, to);
        assert.deepEqual(properties.heightsFeet, edge.z);
      }
    }
    for (const { geometry, properties } of view.pathConnections.features) {
      if (properties?.levelId === undefined) continue;
      assert.equal(geometry.type, "Point");
      pins++;
      for (const edgeId of properties.edgeIds) {
        const edge = segments.get(edgeId);
        assert.ok(edge && edge.change !== undefined);
        assert.equal(db.t[edge.change].id, properties.connectorId);
        const vertex = [db.v[edge.a], db.v[edge.b]].find(
          (v) => db.levels[v[2]][0] === properties.levelId,
        );
        assert.ok(vertex);
        check(geometry.coordinates, [vertex[0], vertex[1]]);
      }
    }
  }
  assert.equal(rises, 8);
  assert.ok(pins > 0);
});

// Substitute only worker transport. Requests, solver, native closures, route
// conversion and instruction generation all run through production code.
function workerTransport(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  const calls: CentralRequest[] = [];
  const pending = new Set<object>();
  class InlineWorker {
    onmessage?: (reply: { data: CentralResponse }) => void;
    postMessage(input: CentralRequest) {
      calls.push(input);
      pending.add(this);
      queueMicrotask(() => {
        if (pending.has(this)) this.onmessage?.({ data: solve(input) });
      });
    }
    terminate() {
      pending.delete(this);
    }
  }
  Object.defineProperty(globalThis, "Worker", {
    value: InlineWorker,
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Worker", previous);
    else Reflect.deleteProperty(globalThis, "Worker");
    assert.equal(pending.size, 0);
  });
  return calls;
}

function host(...numbers: string[]) {
  const records = numbers.map(
    (number) =>
      ({
        key: key(number),
        number,
        walkable: true,
        access: "unknown",
      }) as IndoorRecord,
  );
  return { ...data, records };
}
function directions(
  project: IndoorDataset,
  a: string,
  b: string,
  mode: CampusProfile = "walk",
  exclude: number[] = [],
  signal = new AbortController().signal,
) {
  return routeCentral(project, key(a), key(b), mode, exclude, signal);
}

test("native routes reject incompatible sources and blocked endpoints before starting a worker", async (t) => {
  const calls = workerTransport(t);
  const source = { ...data.source, roomsSha256: "0".repeat(64) };
  const run = (model: IndoorDataset) => directions(model, "04-126", "04-258");
  const wrong = await run({ ...data, source });
  assert.equal(wrong.route, null);
  assert.match(wrong.error!, /project/);
  const full = host("04-126", "04-258");
  for (const project of [
    host("04-126"),
    {
      ...full,
      records: full.records.map((p) => ({ ...p, access: "staff" as const })),
    },
  ]) {
    const result = await run(project);
    assert.equal(result.route, null);
    assert.match(result.error!, /walkable/);
  }
  assert.equal(calls.length, 0);
});

test("native disabled doors, stair exclusions and named lift closures reach the central solver", async (t) => {
  const calls = workerTransport(t);
  const vestibule = host("08-217", "08-233");
  const door = trip("08-217", "08-233").edges.find(
    (e) => e.nativeElementId === 1_998_054,
  );
  assert.ok(door);
  vestibule.edges = [{ ...door, enabled: false }];
  const rerouted = await directions(vestibule, "08-217", "08-233");
  assert.deepEqual(calls[0], request("08-217", "08-233", "walk", ["1998054"]));
  assert.ok(rerouted.route);
  assert.deepEqual(
    rerouted.route.edges
      .filter((e) => e.kind === "door")
      .map((e) => e.nativeElementId),
    [1_513_787, 2_463_762],
  );
  assert.deepEqual(rerouted.route.unknownAccessAreas, [
    key("08-217"),
    key("08-233"),
  ]);
  assert.ok(rerouted.route.unknownAccessibilityEdges > 0);
  const rotunda = host("04-126", "04-258");
  const alternate = await directions(
    rotunda,
    "04-126",
    "04-258",
    "walk",
    [1_588_220, 1_588_220],
  );
  assert.deepEqual(calls[1], request("04-126", "04-258", "walk", ["1588220"]));
  assert.deepEqual(
    alternate.route?.campusChanges.map((c) => c.id),
    ["1587605", "2140032"],
  );
  const lift = trip("04-126", "04-258", "nosteps").edges.find(
    (e) => e.kind === "elevator",
  );
  assert.ok(lift);
  rotunda.edges = [{ ...lift, enabled: false }];
  const detour = await directions(rotunda, "04-126", "04-258", "nosteps");
  assert.deepEqual(
    calls[2],
    request("04-126", "04-258", "nosteps", ["unbc-04-lift"]),
  );
  assert.ok(
    detour.route &&
      detour.route.campusChanges.every(
        (c) => c.id !== "unbc-04-lift" && ["elevator", "ramp"].includes(c.kind),
      ),
  );
});

test("compact directions validate every intermediate height and never fall back to walking on strict failure", async (t) => {
  workerTransport(t);
  const result = await directions(data, "04-126", "04-258", "strict");
  assert.equal(result.route, null);
  assert.match(result.error!, /conservative/);
  const changed = data.nativeLevels.map((l) =>
    l.id === raised ? { ...l, elevationFeet: l.elevationFeet + 0.01 } : l,
  );
  for (const nativeLevels of [
    changed,
    changed.filter((l) => l.id !== raised),
  ]) {
    const invalid = await directions(
      { ...data, nativeLevels },
      "04-126",
      "04-258",
    );
    assert.equal(invalid.route, null);
    assert.match(invalid.error!, /elevations/);
  }
  const normal = await directions(data, "04-126", "04-258");
  assert.equal(normal.route?.campusChanges.length, 2);
});

test("aborting a reselected route cancels its worker without publishing stale results", async (t) => {
  const calls = workerTransport(t);
  const controller = new AbortController();
  const run = () =>
    directions(data, "04-126", "04-258", "walk", [], controller.signal);
  const inFlight = run();
  controller.abort(new Error("Departure changed"));
  await assert.rejects(inFlight, /Departure changed/);
  await assert.rejects(run(), /Departure changed/);
  assert.equal(calls.length, 1);
});

test("08 and 09 west and 03 stair instructions name the correct landing in both directions", () => {
  for (const [a, b, mode, same, sign, n] of [
    ["07-179", "08-S101", "walk", true, "up", 6],
    ["08-S101", "07-179", "walk", true, "down", 6],
    ["07-179", "08-S101", "nosteps", true, "up", 0],
    ["08-S101", "07-179", "nosteps", true, "down", 0],
    ["07-179", "09-201", "walk", true, "down", 6],
    ["09-201", "07-179", "walk", true, "up", 6],
    ["07-179", "09-201", "nosteps", true, "down", 0],
    ["09-201", "07-179", "nosteps", true, "up", 0],
    ["03-S201", "03-S301", "walk", false, "up", 24],
    ["03-S301", "03-S201", "walk", false, "down", 24],
  ] as const) {
    const path = trip(a, b, mode),
      route = toCentralRoute(data, path);
    const steps = centralStepInstructions(data, route, a, b);
    const index = steps.findIndex((s) => s.type === "floor-change");
    assert.ok(index !== -1);
    const change = steps[index];
    assert.equal(change.floorsTraversed, same ? 0 : 1);
    assert.equal(
      change.message,
      "Take " +
        (n > 0 ? n + " steps" : "the ramp") +
        " " +
        sign +
        (same
          ? " 1 m on Floor 1."
          : " 3 m to Floor " + (sign === "up" ? "4" : "3") + "."),
    );
    assert.equal(change.levelId, change.fromLevel);
    const entry = progressiveInstructionPreview(scopes, "1", change);
    assert.ok(entry);
    assert.equal(entry.scope.id, same ? "1" : sign === "up" ? "3" : "4");
    assert.deepEqual(entry.position, change.position);
    const exit = progressiveInstructionPreview(
      scopes,
      entry.scope.id,
      steps[index + 1],
    );
    assert.ok(exit);
    assert.equal(exit.scope.id, same ? "1" : sign === "up" ? "4" : "3");
  }
});

test("one signed cue per flight starts at the boarded side of the current trip", () => {
  for (const [a, b, mode] of [
    ["07-179", "09-201", "walk"],
    ["09-201", "07-179", "nosteps"],
    ["04-258", "04-126", "walk"],
    ["04-126", "04-258", "nosteps"],
    ["03-S201", "03-S301", "walk"],
    ["03-S301", "03-S201", "walk"],
  ] as const) {
    const route = toCentralRoute(data, trip(a, b, mode));
    assert.equal(asItinerary(route), route);
    for (const change of route.campusChanges) {
      const label = journeyLabel(route, change.id, change.from);
      assert.ok(label);
      assert.equal(label.direction, change.rise > 0 ? "Up" : "Down");
      assert.match(
        label.label,
        change.kind === "ramp"
          ? /^Ramp/
          : change.kind === "elevator"
            ? /^Lift/
            : new RegExp("^" + change.steps + " steps"),
      );
      assert.ok(label.label.includes(Math.abs(change.rise) + " m"));
      assert.equal(journeyLabel(route, change.id, change.to), undefined);
    }
  }
  assert.equal(asItinerary(null), null);
});

test("central-only endpoints are paused for prepared mode and rechecked on return", () => {
  const owner = {};
  const pair = { start: "09-201", end: "07-179" };
  const off = selectTrip(
    owner,
    pair,
    { central: "walk", next: null, mode: "public" },
    (k) => k === pair.end,
  );
  assert.equal(off.start, "");
  assert.match(off.notice, /Switch back/);
  const resume = (
    data: object,
    start: string,
    allowed: (k: string) => boolean,
  ) =>
    selectTrip(
      data,
      { start, end: off.end },
      { central: null, next: "walk", mode: off.mode },
      allowed,
      off.save,
    );
  const ok = resume(owner, "", () => true);
  assert.deepEqual([ok.start, ok.end], [pair.start, pair.end]);
  assert.equal(
    resume(owner, "Another choice", () => true).start,
    "Another choice",
  );
  assert.equal(resume({}, "", () => true).start, "");
  assert.equal(resume(owner, "", (k) => k !== pair.start).start, "");
  assert.equal(ok.save, undefined);
});

test("switching networks cannot silently turn stair avoidance into ordinary walking", () => {
  const owner = {},
    pair = { start: "07-179", end: "09-201" };
  for (const preferred of ["nosteps", "strict"] as const) {
    const before = selectTrip(
      owner,
      pair,
      { central: preferred, next: null, mode: "public" },
      () => true,
    );
    assert.equal(before.mode, "accessible");
    const after = selectTrip(
      owner,
      pair,
      { central: null, next: "strict", mode: before.mode },
      () => true,
      before.save,
    );
    assert.equal(after.next, preferred);
  }
});

test("central guides and the chosen trip change height only with the detailed floor", () => {
  for (const native of [true, false]) {
    for (const mode of ["2d", "3d", "relative"]) {
      const sequence = [false, true, false].map((loaded) =>
        showRouteHeights(loaded, mode, native),
      );
      const raised = mode === "relative" || (mode === "3d" && native);
      assert.deepEqual(sequence, [false, raised, false]);
    }
  }
});

test("a raised sill can block either west approach to 09 without relaxing the profile", async (t) => {
  const calls = workerTransport(t);
  for (const mode of ["walk", "nosteps"] as const) {
    for (const [a, b] of [
      ["07-179", "09-201"],
      ["09-201", "07-179"],
    ]) {
      const from = key(a),
        to = key(b);
      for (const avoidSills of [false, true, false]) {
        const result = await routeCentral(
          data,
          from,
          to,
          mode,
          [],
          new AbortController().signal,
          { ...defaultCampusFilters, avoidSills },
        );
        assert.deepEqual(calls.at(-1), {
          from,
          to,
          mode,
          closed: [],
          avoidSills,
        });
        if (avoidSills) {
          assert.equal(result.route, null);
          assert.match(result.error!, /sill/i);
        } else {
          assert.ok(
            result.route?.edges.some((e) => e.nativeElementId === 1_951_047),
          );
          assert.equal(
            result.route?.campusChanges[0].kind,
            mode === "walk" ? "local-steps" : "ramp",
          );
        }
      }
    }
  }
});

test("the nearest open Building 10 vestibule works in both directions in every profile", async (t) => {
  const calls = workerTransport(t);
  const north = [2_293_604, 2_293_631],
    south = [1_501_543, 1_501_544];
  for (const mode of ["walk", "nosteps", "strict"] as const) {
    for (const close1500 of [false, true])
      for (const close1600 of [false, true]) {
        const filters: CampusFilters = {
          close1500,
          close1600,
          avoidSills: false,
        };
        for (const a of ["10-1312", "10-1302"])
          for (const reverse of [false, true]) {
            const b = "10-1502";
            const from = key(reverse ? b : a),
              to = key(reverse ? a : b);
            // Exercise both the compact shell and the project with a stair exclusion.
            const result = await routeCentral(
              reverse ? host(a, b) : data,
              from,
              to,
              mode,
              [1_588_220],
              new AbortController().signal,
              filters,
            );
            const closed = ["1588220", ...closedVestibuleDoors(filters)];
            assert.deepEqual(calls.at(-1), {
              from,
              to,
              mode,
              closed,
              avoidSills: false,
            });
            if (close1500 && close1600) {
              assert.equal(result.route, null);
              assert.match(result.error!, /10-1500 and 10-1600/);
              continue;
            }
            const expected =
              close1500 || (!close1600 && a === "10-1302") ? south : north;
            const doors = result.route?.edges
              .filter((e) => e.kind === "door")
              .map((e) => e.nativeElementId);
            assert.deepEqual(doors, reverse ? expected.toReversed() : expected);
            if (close1500 || close1600)
              assert.match(
                result.warnings.join(" "),
                close1500 ? /10-1500/ : /10-1600/,
              );
          }
      }
  }
  assert.equal(calls.length, 48);
});

test("a simulated vestibule closure never reopens the project's disabled door", async (t) => {
  const calls = workerTransport(t);
  const a = "10-1312",
    b = "10-1502",
    project = host(a, b);
  const door = trip(a, b).edges.find((e) => e.nativeElementId === 2_293_604);
  assert.ok(door);
  project.edges = [{ ...door, enabled: false }];
  const result = await routeCentral(
    project,
    key(a),
    key(b),
    "walk",
    [],
    new AbortController().signal,
    { ...defaultCampusFilters, close1600: true },
  );
  assert.equal(result.route, null);
  assert.deepEqual(calls[0].closed, ["1501543", "1501544", "2293604"]);
});

test("07-239 hall stops are central choices only, separate from the lounge and before either slope", async (t) => {
  const calls = workerTransport(t);
  const a = "07-239 East landing",
    b = "07-239 West landing";
  const native = host("07-179");
  Object.assign(native.records[0], {
    name: "Hall",
    building: "07",
    levelId: 311,
  });
  const before = JSON.stringify(native.records);
  const project = campusNavigationData(native);
  const visitor = campusVisitorRecords(native);
  assert.equal(JSON.stringify(native.records), before);
  assert.equal(project.edges, native.edges);
  assert.equal(project.nodes, native.nodes);
  assert.equal(project.walls, native.walls);
  assert.deepEqual(visitor, project.records);
  assert.deepEqual(
    progressivePlaceSearchMatches(visitor, native, "07-239", true).map(
      (r) => r.number,
    ),
    [a, b],
  );
  const search =
    "?from=" + encodeURIComponent(key(a)) + "&to=" + encodeURIComponent(key(b));
  assert.equal(readProjectRouteLink(search, native).start, "");
  const linked = readProjectRouteLink(search, project, centralEndpoint);
  assert.equal(linked.start, key(a));
  assert.equal(linked.end, key(b));
  assert.equal(campusNavigationData(project), project);
  for (const number of [a, b]) {
    const record = project.records.find((r) => r.key === key(number));
    assert.ok(record && centralEndpoint(record));
    assert.equal(record.levelId, 311);
    assert.equal(record.access, "unknown");
    assert.equal(record.arrivalNodeId, undefined);
    assert.deepEqual(record.ringsFeet, []);
    assert.match(record.name, /upper hall.*stop before the slope/i);
    const [target] = campusFocusTargets(record, project);
    const [u] = place(number).d;
    const [x, y] = db.v[u];
    assert.equal(target.levelId, 311);
    assert.deepEqual(target.position, geographicPoint(native, [x, -y]));
  }
  for (const current of [project, data])
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      const result = await directions(current, from, to);
      assert.ok(result.route);
      assert.equal(result.route.campusChanges.length, 0);
      assert.ok(result.route.edges.every((e) => e.kind === "walk"));
      assert.ok(
        result.route.reviewedPortalNodes?.every((n) => n.levelId === 311),
      );
      assert.match(result.warnings.join(" "), /upper hall.*07-239.*excluded/i);
    }
  assert.equal(calls.length, 4);
});

test("the hall stop supplement never replaces a source record or crosses into another project", () => {
  for (const input of [
    { ...data, source: { ...data.source, roomsSha256: "0".repeat(64) } },
    {
      ...data,
      nativeLevels: data.nativeLevels.filter(
        (x) => x.id !== 311 && x.id !== 402_367,
      ),
    },
    {
      ...data,
      nativeLevels: data.nativeLevels.map((x) => ({
        ...x,
        elevationFeet: x.elevationFeet + 3,
      })),
    },
    {
      ...data,
      boundaryPatchState: { regenerated: false, patchIds: ["stale"] },
    },
  ])
    assert.equal(campusNavigationData(input), input);
  const original = host("07-239 East landing");
  original.records[0].access = "staff";
  const projected = campusVisitorRecords(original);
  assert.equal(projected.length, 5);
  assert.equal(projected[0], original.records[0]);
  assert.equal(centralEndpoint(projected[0]), false);
});

test("two public hall approaches are distinct from the held rooms on Floors 1 and 4", async (t) => {
  const calls = workerTransport(t);
  const native = host("04-258", "04-127", "04-420");
  const full = campusNavigationData(native);
  assert.deepEqual(full.records, campusVisitorRecords(native));
  assert.equal(native.records.length, 3);
  for (const [number, levelId, hall] of [
    ["04-127", 311, "04-126"],
    ["04-420", 402_367, "04-402"],
  ] as const) {
    const name = number + " hall approach",
      k = key(name);
    const held = place(number),
      real = place(name);
    assert.equal(held.relatedKey, k);
    assert.equal(held.status, "Hold");
    assert.deepEqual(held.d, []);
    assert.equal(real.status, "Direct");
    assert.equal(real.d.length, 1);
    const target = full.records.find((x) => x.key === k);
    assert.ok(target && centralEndpoint(target));
    assert.equal(target.levelId, levelId);
    assert.equal(target.access, "unknown");
    assert.equal(target.arrivalNodeId, undefined);
    assert.equal(target.stair, false);
    assert.deepEqual(target.ringsFeet, []);
    assert.match(target.name, /no room entry/i);
    const [x, y] = db.v[real.d[0]];
    assert.deepEqual(
      campusFocusTargets(target, full)[0].position,
      geographicPoint(data, [x, -y]),
    );
    const original = native.records.find((r) => r.key === held.key)!;
    assert.ok(!centralEndpoint(original));
    const hint = relatedStop(original, full.records);
    assert.equal(hint?.target, target);
    assert.match(hint!.text, /no entry/i);
    assert.equal(
      relatedStop(original, [{ ...target, access: "staff" }])?.target,
      undefined,
    );
    assert.equal(
      relatedStop({ ...original, access: "staff" }, full.records),
      undefined,
    );
    assert.equal(
      relatedStop(original, [{ ...target, levelId: 694 }])?.target,
      undefined,
    );
    const link = "?to=" + encodeURIComponent(k);
    assert.equal(readProjectRouteLink(link, native).end, "");
    assert.equal(readProjectRouteLink(link, full, centralEndpoint).end, k);
    for (const [a, b] of [
      ["04-258", name],
      [name, "04-258"],
    ]) {
      const result = await directions(full, a, b);
      assert.ok(result.route);
      assert.match(
        result.warnings.join(" "),
        new RegExp(hall + ".*No room entry", "i"),
      );
      const tip = result.route.reviewedPortalNodes?.at(a === name ? 0 : -1);
      assert.equal(tip?.id, "central:" + real.d[0]);
      assert.equal(tip?.levelId, levelId);
      assert.equal(tip?.roomKey, k);
    }
    assert.equal((await directions(full, "04-258", number)).route, null);
    assert.match(refusal("04-258", number), /no supported hallway stop/i);
    const absent = campusNavigationData({
      ...native,
      nativeLevels: native.nativeLevels.filter((l) => l.id !== levelId),
    });
    assert.ok(!absent.records.some((r) => r.key === k));
    assert.ok(absent.records.some((r) => r.key.startsWith("approach:04-")));
  }
  assert.equal(calls.length, 4);
});

test("controlled and staff references do not introduce visitor endpoints or imply entry", async (t) => {
  const calls = workerTransport(t);
  const hostData = campusNavigationData(
    host(
      "04-258",
      "04-106",
      "04-107",
      "04-109",
      "04-118",
      "04-121",
      "05-103",
      "05-117",
    ),
  );
  for (const n of ["04-109", "04-118", "04-121"]) {
    const name = n + " hall approach",
      p = place(name);
    assert.equal(p.status, "Permission");
    assert.deepEqual(p.d, []);
    assert.ok(!hostData.records.some((r) => r.key === p.key));
    assert.ok(
      !centralEndpoint({ key: p.key, walkable: true, access: "unknown" }),
    );
    assert.equal(
      readProjectRouteLink(
        "?from=" + encodeURIComponent(p.key),
        hostData,
        centralEndpoint,
      ).start,
      "",
    );
    assert.equal((await directions(hostData, name, "04-258")).route, null);
    for (const mode of ["walk", "nosteps", "strict"] as const) {
      assert.match(refusal("04-258", name, mode), /permission/i);
      assert.match(refusal(name, "04-258", mode), /permission/i);
    }
  }
  for (const n of [
    "04-106",
    "04-107",
    "04-109",
    "04-118",
    "04-121",
    "05-103",
  ]) {
    const record = hostData.records.find((r) => r.number === n)!;
    const hint = relatedStop(record, hostData.records);
    assert.ok(hint);
    assert.equal(hint.target, undefined);
    assert.match(hint.text, /permission|authorization/i);
    assert.equal(
      relatedStop({ ...record, access: "staff" }, hostData.records),
      undefined,
    );
    assert.ok(!("path" in solve(request("04-258", n))));
  }
  assert.equal(calls.length, 0);
});

test("the high 06-213 label only refers to the separate Floor 2 theatre stop", () => {
  const entries = db.places.filter((p) => p.n === "06-213");
  assert.equal(entries.length, 2);
  const upper = entries.find((p) => p.volumeOnly)!,
    theatre = entries.find((p) => !p.volumeOnly)!;
  assert.equal(upper.key, "rm-1487353-3dc24c998731");
  assert.equal(theatre.key, "rm-694-2530f6583825");
  assert.equal(upper.relatedKey, theatre.key);
  assert.equal(upper.status, "Hold");
  assert.deepEqual(upper.d, []);
  const original: Pick<
    IndoorRecord,
    "key" | "levelId" | "access" | "walkable"
  > = {
    key: upper.key,
    levelId: 1_487_353,
    walkable: true,
    access: "unknown" as const,
  };
  const lower = { ...original, key: theatre.key, levelId: 694 };
  const hint = relatedStop(original, [original, lower]);
  assert.equal(hint?.target, lower);
  assert.match(hint!.text, /above the seats.*Floor 2/i);
  assert.equal(
    relatedStop(original, [{ ...lower, access: "staff" }])?.target,
    undefined,
  );
  assert.ok(!centralEndpoint(original));
  assert.ok(centralEndpoint(lower));
  const req = { ...request("06-207", "04-258"), to: upper.key };
  const blocked = solve(req);
  assert.ok("error" in blocked && /Floor 2/.test(blocked.error));
  const result = solve({ ...req, to: theatre.key });
  assert.ok("path" in result);
  assert.equal(result.path.nodes.at(-1)?.id, "central:737");
  assert.equal(result.path.nodes.at(-1)?.levelId, 694);
});

test("the washroom entrance is only a nearby reference for 07-220", () => {
  const project = host("07-220", "07-225");
  const [original, target] = project.records;
  target.levelId = 311;
  assert.equal(place("07-220").status, "Hold");
  const hint = relatedStop(original, project.records);
  assert.equal(hint?.target, target);
  assert.match(hint!.text, /outside 07-225.*does not reach 07-220/i);
  assert.ok(!centralEndpoint(original));
});

test("storage 04-443 and its internal service door stay separate in the public view", () => {
  assert.equal(place("04-443").status, "Direct");
  assert.deepEqual(place("04-443").d, [4651]);
  for (const name of ["04-443 inside", "04-443A"]) {
    assert.equal(place(name).status, "Local");
    assert.deepEqual(place(name).d, []);
    assert.equal(
      centralEndpoint({ key: key(name), walkable: true, access: "public" }),
      false,
    );
    for (const mode of ["walk", "nosteps", "strict"] as const) {
      refusal("04-443", name, mode);
      refusal(name, "04-443", mode);
      refusal("04-443 inside", "04-443A", mode);
      refusal("04-443A", "04-443 inside", mode);
    }
  }
  assert.ok(!db.e.some((e) => e.door === 2_131_378));
});

test("Conference wing trips distinguish a preferred walk from a closed lift", () => {
  for (const [a, b] of [
    ["06-308", "06-368"],
    ["06-368", "06-308"],
  ]) {
    const active = trip(a, b);
    const stopped = trip(a, b, "walk", ["unbc-agora-conference-lift"]);
    assert.match(
      active.warnings.join(" "),
      /lift with an unconfirmed landing/i,
    );
    assert.doesNotMatch(active.warnings.join(" "), /disconnected/i);
    assert.match(stopped.warnings.join(" "), /disconnected/i);
    assert.doesNotMatch(stopped.warnings.join(" "), /unconfirmed landing/i);
  }
});

test("Floor 4 Rotunda routes use only the walkway beside the opening", async (t) => {
  const calls = workerTransport(t);
  const source = host("04-445", "04-422");
  const area = source.records[0];
  area.walkable = false;
  area.levelId = 402_367;
  const project = campusNavigationData(source);
  const alias = project.records.find((r) => r.key === rotundaWalkway.key)!;
  assert.ok(alias);
  assert.equal(alias.number, "04-445 walkway");
  assert.equal(alias.levelId, 402_367);
  assert.equal(centralEndpoint(area), false);
  assert.equal(centralEndpoint(alias), true);
  assert.equal(relatedStop(area, project.records)?.target, alias);
  assert.deepEqual(project.records, campusVisitorRecords(source));
  assert.equal(campusFocusTargets(area, source).length, 0);
  const [x, y] = db.v[4852];
  assert.deepEqual(
    campusFocusTargets(alias, source)[0].position,
    geographicPoint(source, [x, -y]),
  );
  assert.equal(key("04-445"), rotundaWalkway.atlasKey);
  assert.match(refusal("04-422", "04-445"), /non-walkable/);
  for (const [from, to] of [
    [key("04-422"), alias.key],
    [alias.key, key("04-422")],
  ]) {
    const target = campusProjectLink(CAMPUS_SOURCE, {
      from,
      to,
      mode: "walk",
    })!;
    const handoff = campusViewerHash(target.slice("/projects/campus".length))!;
    assert.equal(
      new URLSearchParams(handoff.slice(9)).get(
        from === alias.key ? "from" : "to",
      ),
      area.key,
    );
    for (const mode of ["walk", "nosteps", "strict"] as const) {
      const result = await routeCentral(
        project,
        from,
        to,
        mode,
        [],
        new AbortController().signal,
      );
      assert.ok(result.route);
      assert.match(result.warnings.join(" "), /Rotunda walkway/);
      const node = result.route.reviewedPortalNodes?.at(
        from === alias.key ? 0 : -1,
      );
      assert.equal(node?.id, "central:4852");
      assert.equal(node?.roomKey, alias.key);
      assert.ok(
        result.route.edges.every(
          (e) => e.kind !== "stairs" && e.kind !== "elevator",
        ),
      );
    }
  }
  assert.equal(calls.length, 6);
  const moved = structuredClone(db);
  moved.places.find((p) => p.n === "04-445")!.d = [4751];
  const no = makeCentralSolver(moved)({
    from: alias.key,
    to: key("04-422"),
    mode: "walk",
    closed: [],
  });
  assert.ok("error" in no);
});
