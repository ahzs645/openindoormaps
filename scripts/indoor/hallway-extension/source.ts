import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { createImmutableRoutingWorkerDataset } from "../../../app/indoor-project/verified-routing-dataset";
import { routeWorkerDataset } from "../../../app/indoor-project/route-worker-dataset";
import {
  createPublishedRouteCalculator,
  decodePublishedRouteCells,
  publishedRouteCellReceipt,
} from "../../../app/indoor-project/published-route-cells";
import { createImmutableRoutingSession } from "../../../app/indoor-project/routing-cache";
import { initializeNativeExactGeosOverlay } from "../../../app/indoor-project/native-exact-geos-overlay";
import type { SharedGuidePoint as Point } from "../../../app/indoor-project/shared-corridor-guides";
const [master, viewer, cache, out, proposalPath] = process.argv.slice(2);
assert(
  master && viewer && cache && out,
  "MASTER.zip VIEWER.zip CACHE.json.gz OUTPUT_DIR [PROPOSALS.json]",
);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
function load(file: string, entry: string, hash: string) {
  const bytes = unzipSync(readFileSync(file), {
    filter: (e) => e.name === entry,
  })[entry];
  assert.equal(sha(bytes), hash, entry);
  return JSON.parse(new TextDecoder().decode(bytes));
}
const sourceHash =
  "28140a977977564e410af86585928533c43c2ea584f6a2530b2e4c3cb531b748";
const arcHash =
  "a34aeaea9c441d1967214665d1c3f58f7296a0e88cf45536836246e0c4bd6e18";
const arcs: { f: string; t: string; e: string; p: Point[] }[] = load(
  viewer,
  "verification/arcs.json",
  arcHash,
);
const old = new Set(arcs.map((a) => a.e));
const positions = new Map<string, Point>();
for (const a of arcs)
  for (const [v, p] of [
    [a.f, a.p[0]],
    [a.t, a.p.at(-1)!],
  ] as const) {
    if (positions.has(v)) assert.deepEqual(positions.get(v), p);
    positions.set(v, p);
  }
const data = createImmutableRoutingWorkerDataset(
  routeWorkerDataset(load(master, "viewer/indoor.json", sourceHash)),
);
globalThis.gc?.();
await initializeNativeExactGeosOverlay();
const receipt = publishedRouteCellReceipt(data);
assert(
  receipt,
  "Unknown source. This builder needs its original verified cache.",
);
const bytes = readFileSync(cache);
const entries = decodePublishedRouteCells(data, receipt, bytes);
const same = (a: Point, b: Point) => a.every((v, i) => v === b[i]);
const write = (key: string, value: unknown) =>
  writeFileSync(join(out, key + ".json"), JSON.stringify(value));
mkdirSync(out, { recursive: true });
const run = createImmutableRoutingSession(data);

export {
  sha,
  sourceHash,
  arcHash,
  bytes,
  arcs,
  positions,
  old,
  data,
  out,
  same,
  write,
  proposalPath,
  viewer,
};
export function verified<T>(cb: () => T) {
  return run(() => {
    createPublishedRouteCalculator(data, entries);
    return cb();
  });
}
