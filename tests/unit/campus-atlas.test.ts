import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import manifest from "../../app/campus-map/manifest.json" with { type: "json" };

const asset = (name: string) =>
  readFileSync(new URL(`../../app/campus-map/${name}`, import.meta.url));
const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

test("the campus SVG viewer contains the reviewed routing graph and planner", () => {
  const bytes = asset("atlas.bin");
  assert.equal(sha(bytes), manifest.asset);
  const html = gunzipSync(bytes);
  assert.equal(sha(html), manifest.atlas);
  const viewer = html.toString("utf8");
  const network = viewer.match(/"network":"([a-zA-Z0-9+/=]{5000,})"/);
  assert.ok(network);
  assert.equal(
    sha(gunzipSync(Buffer.from(network[1], "base64"))),
    manifest.graph,
  );
  assert.equal(sha(asset("network.json")), manifest.network);

  // sync-campus.py wraps the exact same planner body as an ES module.
  const planner = asset("planner.js")
    .toString("utf8")
    .split("\n")
    .slice(1, -2)
    .join("\n");
  assert.ok(planner.includes("function createPlanner("));
  assert.ok(viewer.includes(planner));
});
