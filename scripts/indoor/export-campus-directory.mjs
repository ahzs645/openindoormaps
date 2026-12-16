// Derive the small search index exclusively from the published atlas. Never
// load the private project or create additional stops for restricted rooms.
import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
const dir = "app/campus-map/";
const read = (name) => JSON.parse(readFileSync(dir + name));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const manifest = read("manifest.json");
const archive = readFileSync(dir + "atlas.bin");
assert.equal(sha(archive), manifest.asset);
const line = gunzipSync(archive)
  .toString()
  .split("\n")
  .find((l) => l.startsWith("const ARCHIVE="));
const entries = JSON.parse(
  line.slice(line.indexOf("{"), line.lastIndexOf("}") + 1),
);
const bytes = gunzipSync(Buffer.from(entries.network, "base64"));
const scene = read("scene/scene.json");
assert.equal(sha(bytes), scene.graph);
const atlas = new Map(JSON.parse(bytes).places.map((p) => [p.key, p]));
const items = read("scene/places.json").map(({ key, number }) => {
  const p = atlas.get(key);
  assert.equal(p.n, number);
  const [o, x, y] = scene.transform;
  const mm = (i) =>
    Math.round(
      1000 * (o[i] + (x[i] - o[i]) * p.xy[0] - (y[i] - o[i]) * p.xy[1]),
    );
  assert.ok([mm(0), mm(1)].every(Number.isFinite));
  return [p.t, p.b, mm(0), -mm(1)];
});
writeFileSync(
  dir + "directory.json",
  JSON.stringify({
    graph: scene.graph,
    places: sha(readFileSync(dir + "scene/places.json")),
    items,
  }) + "\n",
);
