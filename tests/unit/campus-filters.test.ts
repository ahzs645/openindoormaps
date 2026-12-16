import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { CAMPUS_SOURCE } from "../../app/indoor-project/campus-link";
import {
  campusFilterHandoff,
  campusFilterNote,
  closedVestibuleDoors,
  defaultCampusFilters,
  loadCampusFilters,
  saveCampusFilters,
} from "../../app/indoor-project/campus-filters";

test("the tab remembers only explicit central exclusions for this campus", (t) => {
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  assert.deepEqual(loadCampusFilters(), defaultCampusFilters);
  const choice = { ...defaultCampusFilters, avoidSills: true, close1600: true };
  const extra = {
    ...choice,
    staff: true,
    permission: true,
    trial: true,
    closed: ["1234"],
  };
  saveCampusFilters(extra);
  const key = [...storage.keys()][0];
  assert.ok(key.endsWith(CAMPUS_SOURCE.modelSha256));
  assert.deepEqual(JSON.parse(storage.get(key)!), choice);
  assert.deepEqual(loadCampusFilters(), choice);
  saveCampusFilters(defaultCampusFilters);
  assert.deepEqual(loadCampusFilters(), defaultCampusFilters);
  for (const raw of [
    "{",
    "null",
    "[]",
    '{"avoidSills":"1","close1500":1,"closed":["1234"],"trial":true}',
  ]) {
    storage.set(key, raw);
    assert.deepEqual(loadCampusFilters(), defaultCampusFilters);
  }
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    get() {
      throw new Error("Blocked");
    },
  });
  saveCampusFilters(choice);
  assert.deepEqual(loadCampusFilters(), choice);
  saveCampusFilters(defaultCampusFilters);
});

test("only known vestibule doors, checked stair IDs and a boolean enter the embedded atlas", () => {
  const hash = "#handoff?profile=walk";
  const db = {
    t: [
      { k: "stairs", id: "101" },
      { k: "local-steps", id: "202" },
      { k: "ramp", id: "303" },
      { k: "elevator", id: "404" },
    ],
  };
  for (const avoidSills of [false, true])
    for (const close1500 of [false, true])
      for (const close1600 of [false, true]) {
        const filters = {
          avoidSills,
          close1500,
          close1600,
          staff: true,
          permission: true,
          trial: true,
          closed: ["999"],
        };
        const settings = { closed: [] as string[], avoidSills: !avoidSills };
        const expression = campusFilterHandoff(
          hash,
          [101, 202, 303, 404, 0, -11, Number.NaN],
          filters,
        );
        assert.equal(runInNewContext(expression, { db, settings }), hash);
        const ids = [
          ...(close1500 ? ["2293604", "2293631"] : []),
          ...(close1600 ? ["1501543", "1501544"] : []),
        ];
        assert.deepEqual(closedVestibuleDoors(filters), ids);
        assert.deepEqual([...settings.closed], ["101", "202", ...ids]);
        assert.equal(settings.avoidSills, avoidSills);
        assert.deepEqual(Object.keys(settings), ["closed", "avoidSills"]);
      }
});

test("conservative screening indicates the locked sill filter without changing a remembered preference", () => {
  assert.equal(campusFilterNote("walk", defaultCampusFilters), "");
  assert.match(
    campusFilterNote("strict", defaultCampusFilters),
    /raised sills/,
  );
  assert.equal(campusFilterNote("nosteps", defaultCampusFilters), "");
});
