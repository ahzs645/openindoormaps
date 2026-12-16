// A walking-only indoorRoutes file for the simplified OpenIndoorMaps engine.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync } from "fflate";
import IndoorDirections from "../../../app/indoor-directions/directions/main";
import Pathfinder from "../../../app/indoor-directions/pathfinding/pathfinder";
import type Graph from "../../../app/indoor-directions/pathfinding/graph";
import type { IndoorDataset } from "../../../app/indoor-project/contract";
import {
  createHallwayRouter,
  EDGE_STEPS,
  type HallwayEdgeKind,
  type HallwayNetwork,
} from "../../../app/indoor-project/hallway-network";
import { hallwayNetworkToIndoorRoutes } from "../../../app/indoor-project/hallway-network-routes";
import { WALKING_SPEED } from "../../../app/utils/route-summary";
const [master, out] = process.argv.slice(2);
const hash = (buf: Uint8Array | string) =>
  createHash("sha256").update(buf).digest("hex");
const bytes = unzipSync(readFileSync(master), {
  filter: (f) => f.name === "viewer/indoor.json",
})["viewer/indoor.json"];
const raw = JSON.parse(readFileSync(join(out, "network.json"), "utf8")) as {
  source: string;
  positions: number[][];
  links: [
    number,
    number,
    HallwayEdgeKind,
    string,
    number,
    number,
    number[][],
  ][];
  directory: [
    string,
    string,
    string,
    string,
    number,
    number,
    string,
    string,
    string,
    string,
  ][];
};
assert.equal(hash(bytes), raw.source);
const data: IndoorDataset = JSON.parse(new TextDecoder().decode(bytes));
function level(z: number) {
  const lev = data.nativeLevels.find(
    (l) => Math.abs(l.elevationFeet - z) < 1e-6,
  );
  assert(lev, "Unresolved native level " + z);
  return lev.id;
}
const nodes: HallwayNetwork["nodes"] = raw.positions.map(([x, y, z]) => [
  level(z),
  x,
  y,
]);
const edges: HallwayNetwork["edges"] = raw.links.map(([a, b, k, , , m, p]) => [
  a,
  b,
  m,
  k,
  ["stairs", "local-steps", "escalator"].includes(k) ? EDGE_STEPS : 0,
  p.slice(1, -1).flatMap(([x, y]) => [x, y]),
]);
const arrivals = Object.fromEntries(
  raw.directory.filter((p) => p[5] >= 0).map((p) => [p[9], p[5]]),
);
// Neither the writer nor the reference router consumes the spine compiler's report.
const net = {
  version: 1,
  sourceModelSha256: data.source.modelSha256,
  nodes,
  edges,
  arrivals,
} as HallwayNetwork;
const output = hallwayNetworkToIndoorRoutes(net, data, {
  walkingSpeedMetresPerSecond: WALKING_SPEED,
  digits: 10,
});
const byKey = new Map(raw.directory.map((r) => [r[9], r]));
let count = 0;
for (const f of output.features) {
  const attr = f.properties!;
  if (f.geometry.type === "LineString") {
    // No certified accessible routes. Fail closed for the step-free profile.
    const [u, v, , , origin] = raw.links[count];
    Object.assign(attr, {
      is_accessible: false,
      accessibility_review: "unverified",
      link_id: count,
      origin,
      source_reference: raw.links[count][3],
      room_access_review: origin >= 14,
      endpoint_only: origin === 13 || origin === 11,
      through_door_alternative: origin === 8,
      from_vertex: u,
      to_vertex: v,
      from_native_level: nodes[u][0],
      to_native_level: nodes[v][0],
    });
    count++;
  } else {
    const rec = byKey.get(attr.space_id)!;
    assert(rec && rec[5] >= 0 && attr.level_id !== null);
    Object.assign(attr, {
      vertex: rec[5],
      native_level: nodes[rec[5]][0],
      directory_number: rec[0],
      building_id: rec[2],
      connection: rec[7],
      endpoint_type: rec[8],
    });
  }
}
assert.equal(count, edges.length);
Object.assign(output, {
  profile: raw.links.some((row) => row[4] >= 14)
    ? "Room access review required. Consult access restrictions before use."
    : "Direct walking model with destination approaches",
  max_snap_distance_m: 0.01,
  source_indoor_sha256: raw.source,
  levels: data.floors.map(({ name, levelIds }, level_id) => ({
    level_id,
    name,
    levelIds,
  })),
  native_levels: data.nativeLevels,
});
const file = join(out, "UNBC-indoorRoutes.geojson");
writeFileSync(file, JSON.stringify(output));
const encoded = readFileSync(file);
const loaded: GeoJSON.FeatureCollection = JSON.parse(encoded.toString());
const engine = Object.create(IndoorDirections.prototype) as {
  pathFinder: Pathfinder;
  graph: Graph;
  loadMapData(d: GeoJSON.FeatureCollection): void;
};
engine.pathFinder = new Pathfinder();
engine.loadMapData(loaded);
const coord = new Map<string, GeoJSON.Position>();
for (const f of loaded.features)
  if (f.geometry.type === "Point")
    coord.set(f.properties!.space_id, f.geometry.coordinates);
assert.equal(coord.size, Object.keys(arrivals).length);
// Recompute the complete connectivity matrix from the actual imported adjacency.
const components = new Map<string, number>();
let nc = 0;
for (const id of engine.graph.getVertexs()) {
  if (components.has(id)) continue;
  nc++;
  components.set(id, nc);
  const stack = [id];
  while (stack.length) {
    const v = stack.pop()!;
    for (const { to, metadata } of engine.graph.getEdges(v)) {
      assert(
        metadata?.direction === "both" && metadata?.is_accessible === false,
      );
      if (!components.has(to)) {
        components.set(to, nc);
        stack.push(to);
      }
    }
  }
}
const labels = raw.directory.map((place) => {
  if (place[5] < 0) return 0;
  const group = components.get(JSON.stringify(coord.get(place[9])));
  assert(group);
  return group;
});
const buf = Buffer.alloc(labels.length ** 2);
for (const [i, x] of labels.entries())
  for (const [j, y] of labels.entries())
    if (i !== j && x && x === y) buf[i * labels.length + j] = 1;
const tests = JSON.parse(readFileSync(join(out, "router-tests.json"), "utf8"));
assert.equal(hash(buf), tests.candidateHash);
const route = createHallwayRouter(net);
let checks = 0,
  connected = 0,
  maxDeltaMetres = 0;
function test(a: string, b: string) {
  if (a === b) return;
  checks++;
  const ref = route(a, b, "walking");
  let p: GeoJSON.Position[] = [];
  try {
    p = engine.pathFinder.dijkstra(coord.get(a)!, coord.get(b)!);
  } catch (e) {
    assert.match(String(e), /No accessible indoor route/);
  }
  assert.equal(Boolean(p.length), Boolean(ref));
  if (!ref) return;
  connected++;
  let m = 0;
  for (let i = 1; i < p.length; i++)
    m +=
      engine.graph.getEdgeBetween(
        JSON.stringify(p[i - 1]),
        JSON.stringify(p[i]),
      )!.weight * WALKING_SPEED;
  const delta = Math.abs(m - ref.metres);
  maxDeltaMetres = Math.max(delta, maxDeltaMetres);
  assert(delta < 1e-6);
}
const ref = raw.directory.find((p) => p[0] === "03-014")![9];
const first = new Map<number, string>();
for (const [i, p] of raw.directory.entries()) {
  if (!labels[i]) continue;
  test(ref, p[9]);
  test(p[9], ref);
  if (!first.has(labels[i])) first.set(labels[i], p[9]);
  if (labels[i] !== components.get(JSON.stringify(coord.get(ref))))
    test(first.get(labels[i])!, p[9]);
}
const result = {
  fileSha256: hash(encoded),
  sourceModelSha256: net.sourceModelSha256,
  lines: count,
  stops: coord.size,
  engineVertices: components.size,
  orderedPairs: labels.length * (labels.length - 1),
  candidateHash: hash(buf),
  pathfinderChecks: checks,
  connected,
  unconnected: checks - connected,
  maxDeltaMetres,
  profile: "walking",
};
writeFileSync(join(out, "engine-tests.json"), JSON.stringify(result, null, 2));
console.log(result);
