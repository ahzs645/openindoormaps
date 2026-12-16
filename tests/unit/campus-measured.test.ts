import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {
  makeCentralSolver,
  type CentralData,
  type CentralRequest,
} from "../../app/campus-map/solve";
import {
  campusFilterHandoff,
  campusFilterNote,
  closedCampusLinks,
  defaultCampusFilters,
} from "../../app/indoor-project/campus-filters";
import {
  campusStairRibbon,
  stairStrokeStations,
} from "../../app/indoor-project/campus-stair-ribbon";

const db: CentralData = JSON.parse(
  readFileSync(
    new URL("../../app/campus-map/network.json", import.meta.url),
    "utf8",
  ),
);
const solve = makeCentralSolver(db);
function key(name: string) {
  const found = db.places.filter((p) => p.n === name && p.d.length > 0);
  assert.equal(found.length, 1, name);
  return found[0].key;
}
function plan(a: string, b: string, options: Partial<CentralRequest> = {}) {
  const result = solve({
    mode: "walk",
    closed: [],
    ...options,
    from: key(a),
    to: key(b),
  });
  return "path" in result ? result.path : null;
}

test("Eleven stair placements and only their measured approaches can be added", () => {
  assert.equal(db.checkedEdges.length, 38);
  assert.equal(db.checkedEdges.filter((e) => e.k === "stairs").length, 11);
  assert.equal(
    new Set([...db.e, ...db.checkedEdges].map((e) => e.sourceIndex)).size,
    db.e.length + 38,
  );
  assert.ok(db.e.every((e) => !e.checked));
  assert.ok(db.checkedEdges.every((e) => e.checked === true));
  const flight = db.checkedEdges.findIndex((e) => e.k === "stairs");
  const transfer = db.checkedEdges[flight].change!;
  for (const mutate of [
    (d: CentralData) => {
      d.checkedEdges.pop();
    },
    (d: CentralData) => {
      delete d.checkedEdges[0].checked;
    },
    (d: CentralData) => {
      d.checkedEdges[flight].a++;
    },
    (d: CentralData) => {
      d.checkedEdges[flight].z!.pop();
    },
    (d: CentralData) => {
      d.checkedEdges[0].sourceIndex = d.e[0].sourceIndex;
    },
    (d: CentralData) => {
      d.t[transfer].nativeId = "bad";
    },
    (d: CentralData) => {
      d.e[0].checked = true;
    },
    (d: CentralData) => {
      d.t[transfer].checked = false;
    },
    (d: CentralData) => {
      Object.assign(d.checkedEdges[0], { need: ["Interior"] });
    },
    (d: CentralData) => {
      Object.assign(d.t[transfer], { option: 0 });
    },
  ]) {
    const modified = structuredClone(db);
    mutate(modified);
    assert.throws(() => makeCentralSolver(modified), /review-only|revisions/);
  }
});

test("Preserve all measured XYZ steps in both directions, including flat landings", () => {
  let stations = 0,
    rises = 0;
  for (const e of db.checkedEdges) {
    if (e.change == null) continue;
    const h = db.t[e.change];
    const pts = [db.v[e.a], ...(e.via ?? []), db.v[e.b]].map(
      ([x, y], i): [number, number, number] => [
        x * 0.3048,
        y * 0.3048,
        e.z![i] * 0.3048,
      ],
    );
    const count = pts
      .slice(1)
      .filter((p, index) => Math.abs(p[2] - pts[index][2]) > 0.001).length;
    assert.equal(count, h.steps);
    assert.ok(Math.abs(pts.at(-1)![2] - pts[0][2] - h.up) < 0.001);
    stations += pts.length;
    rises += count;
    for (const run of [pts, [...pts].reverse()]) {
      const line = stairStrokeStations(run);
      let i = 0;
      for (const p of run) {
        i = line.indexOf(p, i);
        assert.ok(i >= 0);
      }
      const triangles = campusStairRibbon(run);
      assert.ok(
        triangles.length > 0 &&
          triangles.length % 9 === 0 &&
          triangles.every(Number.isFinite),
      );
    }
  }
  assert.deepEqual([stations, rises], [275, 252]);
});

test("The four-floor flight stays inside the stair beyond closed hall doors and never appears under Avoid stairs", () => {
  for (const forward of [true, false]) {
    const [a, b] = forward ? ["10-1012", "10-4012"] : ["10-4012", "10-1012"];
    const closed = ["elevator"];
    assert.equal(plan(a, b)?.metres.toFixed(2), "41.29");
    assert.equal(plan(a, b, { closed }), null);
    for (const mode of ["nosteps", "strict"] as const)
      assert.equal(plan(a, b, { mode, closed, measured: true }), null);
    assert.equal(
      plan(a, b, { closed, measured: 1 as unknown as boolean }),
      null,
    );
    // The alternative through Building 08 reaches the upper flights
    // without using the lower door. It is longer, but remains connected.
    for (const id of ["2190850", "2178327"]) {
      const fallback = plan(a, b, { measured: true, closed: [...closed, id] })!;
      assert.equal(fallback.metres.toFixed(2), "227.25");
      assert.ok(fallback.changes.some((h) => h.id === "1515631"));
      assert.ok(fallback.edges.every((e) => String(e.nativeElementId) !== id));
    }
    for (const id of ["1500252", "2282753"])
      assert.equal(
        plan(a, b, { measured: true, closed: [...closed, id] }),
        null,
      );
    const trip = plan(a, b, {
      measured: true,
      closed: [...closed, "1499602", "2255522"],
    });
    assert.ok(trip);
    assert.equal(trip.metres.toFixed(2), "51.55");
    const ids = ["2190850", "1500252", "1500252"];
    assert.deepEqual(
      trip.changes.map((h) => h.id),
      forward ? ids : ids.reverse(),
    );
    assert.equal(
      trip.changes.reduce((n, h) => n + h.steps!, 0),
      61,
    );
    assert.equal(
      trip.changes.reduce((n, h) => n + h.rise, 0).toFixed(1),
      forward ? "9.4" : "-9.4",
    );
    assert.ok(trip.warnings.some((w) => w.includes("Measured stairs")));
  }
  const a = "10-S104",
    b = "10-S204";
  assert.equal(plan(a, b, { measured: true })?.metres.toFixed(2), "17.22");
  for (const measured of [true, false]) {
    assert.equal(plan(a, b, { measured, closed: ["1499602"] }), null);
    assert.equal(plan(b, a, { measured, closed: ["1499602"] }), null);
  }
});

test("Closing a flight respects its physical ID within a shared group", () => {
  const f = "08-S102",
    mid = "08-S202",
    u = "08-S302";
  const ab = plan(f, u, { measured: true })!;
  assert.equal(ab.metres.toFixed(2), "28.14");
  assert.deepEqual(
    ab.changes.map((h) => h.id),
    ["1515631", "2046769"],
  );
  assert.deepEqual(
    plan(f, mid, { measured: true, closed: ["2046769"] })!.changes.map(
      (h) => h.id,
    ),
    ["1515631"],
  );
  assert.deepEqual(
    plan(mid, u, { measured: true, closed: ["1515631"] })!.changes.map(
      (h) => h.id,
    ),
    ["2046769"],
  );
  const reroute = plan(f, u, {
    measured: true,
    closed: ["08-s02", "elevator"],
  })!;
  assert.equal(reroute.metres.toFixed(2), "213.12");
  assert.deepEqual(
    reroute.changes.map((h) => h.id),
    ["2190850", "2047572"],
  );
});

test("Only local visitor choices can turn on the measured setting in a walking handoff", () => {
  const filters = {
    ...defaultCampusFilters,
    measured: true,
    avoidLifts: true,
    closeSideDoor: true,
    closeWestLanding: true,
    close149: true,
    close140: true,
    closeWest10: true,
    closeEast10: true,
  };
  const closed = [
    "elevator",
    "1948987",
    "1630256",
    "2014854",
    "2014934",
    "1501580",
    "1501582",
  ];
  assert.deepEqual(closedCampusLinks(filters), closed);
  assert.match(campusFilterNote("walk", filters), /Measured stairs/);
  assert.doesNotMatch(campusFilterNote("strict", filters), /Measured stairs/);
  for (const mode of ["walk", "strict", "nosteps"]) {
    const settings = {
      closed: [] as string[],
      measured: false,
      avoidSills: false,
    };
    const hash = "#handoff?profile=" + mode;
    const expression = campusFilterHandoff(
      hash,
      [1_515_631, 0, -1, 1_630_256, 9_999_999],
      filters,
    );
    assert.equal(runInNewContext(expression, { db, settings }), hash);
    assert.deepEqual([...settings.closed], ["1515631", ...closed]);
    assert.equal(settings.measured, mode === "walk");
  }
  const settings = { measured: false };
  runInNewContext(
    campusFilterHandoff(
      "#handoff?profile=walk&measured=true",
      [],
      defaultCampusFilters,
    ),
    { db, settings },
  );
  assert.equal(settings.measured, false);
});
