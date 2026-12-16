// Evaluate the exact router text shipped in the standalone document.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
const out = process.argv[2],
  base = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(base, "router.js"), "utf8");
const html = fs.readFileSync(path.join(out, "UNBC-Straightened.html"), "utf8");
assert(html.includes(source));
const data = JSON.parse(
  fs.readFileSync(path.join(out, "display.json"), "utf8"),
);
assert(
  html.includes(
    fs
      .readFileSync(path.join(out, "display.json"), "utf8")
      .replaceAll("</", "<\\/"),
  ),
);
const { route, search } = vm.runInNewContext(source + ";hallwayRouter(data)", {
  data,
});
const { stats, places, coords, links } = data;
const n = places.length;
const samples = JSON.parse(
  fs.readFileSync(path.join(out, "checkpoints.json"), "utf8"),
);
let distanceTests = 0;
assert(html.includes(fs.readFileSync(path.join(base, "viewer.js"), "utf8")));
let original = 0,
  extended = 0,
  newDirections = 0,
  shorter = 0,
  totalGain = 0,
  maxGain = 0,
  pairs = 0,
  inter = 0;
const orig = Buffer.alloc(n * n),
  next = Buffer.alloc(n * n);
const baseline = places.map((p) => p[4]),
  updated = places.map((p) => p[5]);
for (let i = 0; i < n; i++) {
  const { dist: d0 } = search(baseline[i], false),
    { dist: d1, via } = search(updated[i]);
  for (let v = 0; v < coords.length; v++) {
    if (v === updated[i] || !Number.isFinite(d1[v])) continue;
    const e = links[via[v]];
    assert(e && [e[0], e[1]].includes(v));
    const u = e[0] === v ? e[1] : e[0];
    assert(Math.abs(d1[u] + e[4] - d1[v]) < 1e-6);
  }
  for (let j = 0; j < n; j++) {
    if (i === j) continue;
    pairs++;
    const before = d0[baseline[j]],
      after = d1[updated[j]];
    const series = samples[places[i][9]];
    if (series) {
      distanceTests++;
      assert(
        series[j] === null
          ? !Number.isFinite(after)
          : Math.abs(after - series[j]) < 1e-5,
      );
    }
    if (Number.isFinite(before)) {
      orig[i * n + j] = 1;
      original++;
      assert(Number.isFinite(after));
      const improvement = before - after;
      if (improvement > 0.01) {
        shorter++;
        totalGain += improvement;
        maxGain = Math.max(maxGain, improvement);
      }
    }
    if (Number.isFinite(after)) {
      next[i * n + j] = 1;
      extended++;
      if (!Number.isFinite(before)) {
        newDirections++;
        if (places[i][2] !== places[j][2]) inter++;
      }
    }
  }
}
assert.equal(pairs, stats.checkedPairs);
assert.equal(original, stats.originalDirections);
assert.equal(extended, stats.candidateDirections);
assert.equal(newDirections, stats.newDirections);
assert.equal(inter, stats.newInterbuilding);
function hash(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}
assert.equal(hash(orig), stats.baselineHash);
assert.equal(hash(next), stats.candidateHash);
const reports = [];
const lookup = (num) => {
  const i = places.findIndex((p) => p[0] === num);
  assert(i >= 0);
  return i;
};
function check(i, j) {
  const r = route(i, j);
  assert.equal(Boolean(r), Boolean(next[i * n + j]));
  if (!r) return null;
  let v = r.start,
    len = 0;
  for (const e of r.edges) {
    assert.equal(v, e.u);
    v = e.v;
    len += links[e.id][4];
  }
  assert.equal(v, r.end);
  assert(Math.abs(len - r.distance) < 1e-6);
  assert(
    Math.abs(
      r.legs.reduce((n, l) => n + l.walk + (l.transfer?.distance || 0), 0) -
        len,
    ) < 1e-6,
  );
  return r;
}
const cross = [
  "03-014",
  "04-239",
  "05-183",
  "06-209",
  "07-158",
  "08-160",
  "09-232",
  "10-4588",
].map(lookup);
for (const i of cross) for (const j of cross) if (i !== j) assert(check(i, j));
let examples = 0;
for (const [i, p] of places.entries())
  if (p[7] === "Campus" && p[6] !== "Campus") {
    for (const j of cross) {
      assert(check(i, j));
      assert(check(j, i));
      examples += 2;
    }
  }
for (const [a, b] of [
  ["03-014", "03-2068"],
  ["10-1001", "10-1504"],
  ["10-1001", "03-014"],
  ["10-1504", "03-014"],
  ["06-250", "06-250A"],
  ["06-250", "03-014"],
  ["08-321", "03-014"],
  ["03-2063", "03-2068"],
  ["03-3024", "03-014"],
  ["03-2068", "10-3032"],
  ["10-3032", "10-3034"],
  ["05-158", "10-3034"],
  ["10-3026", "10-3060"],
  ["07-152", "07-158"],
  ["08-164", "08-160"],
  ["08-166", "08-160"],
]) {
  const i = lookup(a),
    j = lookup(b),
    r = check(i, j),
    s = check(j, i);
  assert.equal(Boolean(r), Boolean(s));
  if (r) assert(Math.abs(r.distance - s.distance) < 1e-6);
  reports.push({
    from: a,
    to: b,
    distance: r?.distance ?? null,
    before: route(i, j, false)?.distance ?? null,
    added: r?.added,
    legs: r?.legs.map((l) => [l.floor, l.walk, l.transfer?.name]),
  });
}
assert(reports.slice(0, 8).every((r) => r.distance !== null));
assert(reports.slice(1, 7).every((r) => r.before === null));
assert(reports.slice(-3).every((r) => r.distance === null));
const result = {
  distanceTests,
  pairs,
  original,
  extended,
  newDirections,
  inter,
  shorter,
  totalGain,
  maxGain,
  anchorChecks: 56,
  additionalRouteChecks: examples,
  baselineHash: hash(orig),
  candidateHash: hash(next),
  router: hash(source),
  html: hash(html),
  reports,
};
console.log(JSON.stringify(result, null, 2));
fs.writeFileSync(
  path.join(out, "router-tests.json"),
  JSON.stringify(result, null, 2),
);
