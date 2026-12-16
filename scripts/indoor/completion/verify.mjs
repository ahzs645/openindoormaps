import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)),
  root = process.argv[2];
const read = (f) => fs.readFileSync(path.join(root, f), "utf8"),
  digest = (x) => createHash("sha256").update(x).digest("hex");
const source = fs.readFileSync(path.join(here, "router.js"), "utf8"),
  view = fs.readFileSync(path.join(here, "viewer.js"), "utf8");
const html = read("UNBC-Navigator.html"),
  raw = read("display.json"),
  data = JSON.parse(raw),
  expected = JSON.parse(read("expected.json"));
assert(
  html.includes(raw.replaceAll("</", "<\\/")) &&
    html.includes(source) &&
    html.includes(view),
);
const { places, links, coords } = data,
  n = places.length;
const router = vm.runInNewContext(source + ";hallwayRouter(data)", { data });
const profiles = ["initial", "previous", "direct", "model"],
  cols = [13, 4, 5, 10],
  buf = profiles.map(() => Buffer.alloc(n * n));
let stat = {
    html: digest(html),
    pairs: 0,
    noPriorLoss: true,
    longerThanOriginal: 0,
    longerThanPrevious: 0,
    originalSelected: 0,
    prevSelected: 0,
    modelOnly: 0,
  },
  examples = [];
for (let i = 0; i < n; i++) {
  const maps = profiles.map((s, k) => router[s].search(places[i][cols[k]]));
  for (let j = 0; j < n; j++) {
    if (i === j) continue;
    stat.pairs++;
    const [a, b, c, d] = maps.map(({ dist }, k) => {
      const z = dist[places[j][cols[k]]] ?? Infinity;
      buf[k][i * n + j] = Number.isFinite(z) ? 1 : 0;
      return z;
    });
    if (Number.isFinite(b)) assert(Number.isFinite(c));
    if (Number.isFinite(c)) assert(Math.abs(d - c) < 1e-5);
    if (!Number.isFinite(c) && Number.isFinite(d)) stat.modelOnly++;
    let shortest = c;
    if (b < shortest - 1e-7) {
      shortest = b;
      stat.prevSelected++;
    }
    if (a < shortest - 1e-7) {
      shortest = a;
      stat.originalSelected++;
    }
    if (shortest > a + 1e-6) stat.longerThanOriginal++;
    if (shortest > b + 1e-6) stat.longerThanPrevious++;
  }
}
assert(
  stat.pairs === 2577630 &&
    stat.longerThanOriginal === 0 &&
    stat.longerThanPrevious === 0,
);
for (const [k, tag] of profiles.entries()) {
  assert.equal(digest(buf[k]), expected[tag]);
  if (k >= 2) {
    const folder = k === 2 ? "Hallways" : "Room-access";
    const engine = JSON.parse(read(folder + "/engine-tests.json"));
    assert.equal(
      engine.fileSha256,
      digest(read(folder + "/UNBC-indoorRoutes.geojson")),
    );
    assert.equal(engine.candidateHash, expected[tag]);
  }
}
const idx = (q) => places.findIndex((x) => x[0] === q);
function verify(i, j, access, short) {
  const r = router.route(i, j, true, access, short);
  assert.equal(Boolean(r), Boolean(buf[access ? 3 : 2][i * n + j]));
  if (!r) return;
  const set =
    r.kind === "initial" || r.kind === "previous" ? data[r.kind] : data;
  const code = cols[profiles.indexOf(r.kind)];
  let vertex = places[i][code],
    m = 0;
  assert.equal(r.start, vertex);
  for (const e of r.edges) {
    assert(e.u === vertex);
    const link = set.links[e.id];
    assert(link.slice(0, 2).includes(e.u) && link.slice(0, 2).includes(e.v));
    m += link[4];
    vertex = e.v;
    if (r.kind !== "model") assert(!(link[7] >= 14));
  }
  assert.equal(vertex, places[j][code]);
  assert(Math.abs(m - r.distance) < 1e-6);
  return r;
}
const base = idx("03-014");
let tested = 0;
for (let i = 0; i < n; i++) {
  if (places[i][6] === "Campus") continue;
  for (const access of [false, true]) {
    verify(i, base, access, true);
    verify(base, i, access, true);
    tested += 2;
  }
}
for (const [a, b] of [
  ["03-014", "03-2068"],
  ["07-150", "09-222"],
  ["03-014", "03-2021"],
  ["03-014", "03-007"],
  ["03-014", "03-1001"],
  ["06-340", "06-342"],
  ["03-014", "06-280"],
  ["03-014", "10-3044"],
  ["03-014", "10-B506"],
  ["03-014", "07-152"],
  ["03-014", "07-702"],
  ["10-1001", "10-1504"],
  ["03-014", "Native flat landing"],
  ["03-014", "03-S204"],
]) {
  const i = idx(a),
    j = idx(b);
  assert(i >= 0 && j >= 0);
  const direct = verify(i, j, false, false),
    shortest = verify(i, j, false, true),
    opt = verify(i, j, true, true);
  if (b === "03-2068")
    assert(
      shortest.edges.some((z) => z.id === 8418) && shortest.kind === "direct",
    );
  examples.push({
    a,
    b,
    previous: router.route(i, j, false)?.distance ?? null,
    direct: direct?.distance ?? null,
    shortest: shortest?.distance ?? null,
    optional: opt?.distance ?? null,
    kind: opt?.kind || "unavailable",
  });
}
stat.reviewTrips = tested;
stat.examples = examples;
fs.writeFileSync(
  path.join(root, "browser-router-checks.json"),
  JSON.stringify(stat, null, 2),
);
console.log(stat);
