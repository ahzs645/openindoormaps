import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  makeCentralSolver,
  type CentralData,
  type CentralRequest,
} from "../../app/campus-map/solve";
import { rotundaWalkway } from "../../app/indoor-project/campus-link";

const data: CentralData = JSON.parse(
  readFileSync(
    new URL("../../app/campus-map/network.json", import.meta.url),
    "utf8",
  ),
);
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("GeoToolkit preserves the public visitor's paths, warnings and refusals", () => {
  const solve = makeCentralSolver(data);
  const ref = data.places[data.reference].key;
  const keys = [
    ...data.places.map((p) => p.key),
    rotundaWalkway.key,
    "unmapped",
  ];
  // Recorded against the unmodified b37dee6 visitor before extraction. Review
  // changes against the previous public solver before accepting a new digest.
  const responses: string[][] = [];
  function record(request: CentralRequest) {
    const answer = solve(request);
    responses.push(["error" in answer ? "error" : "route", hash(answer)]);
  }
  const closures = [
    [],
    ["elevator"],
    ["2293604", "2293631"],
    ["1501543", "1501544"],
    ["1948987"],
  ];
  for (const mode of ["walk", "nosteps", "strict"] as const) {
    for (const to of keys) record({ from: ref, to, mode, closed: [] });
    for (let i = 0; i < 550; i++) {
      record({
        from: keys[(i * 871) % keys.length],
        to: keys[(i * 13 + 547) % keys.length],
        mode,
        closed: closures[i % 5],
        avoidSills: i % 2 === 0,
        measured: i % 3 === 0,
      });
    }
  }
  assert.equal(responses.length, 7257);
  assert.equal(responses.filter(([result]) => result === "route").length, 3537);
  assert.equal(
    hash(responses),
    "391f4fde81b814e5dcfb37d9e9cf685bb0e22846164c94153d99b5e8d0f31a93",
  );
});
test("a projection with unexpected access annotations cannot grant public access", () => {
  for (const invalid of [
    { access: "private" },
    { enabled: false },
    { restricted: true },
    { staff: true },
    { permission: true },
  ]) {
    const e = [...data.e];
    e[0] = { ...e[0], ...invalid };
    assert.throws(() => makeCentralSolver({ ...data, e }), /review-only/);
  }
});
