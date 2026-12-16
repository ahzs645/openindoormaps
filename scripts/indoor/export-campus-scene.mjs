// Public paint only. Run with node --import tsx from the repository root.
// The private prepared export, shell, directory, native IDs, graph and hit
// polygons are never copied to Pages. Only emit triangles and atlas labels.
import { Buffer } from "node:buffer";
import process from "node:process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { gunzipSync, gzipSync } from "node:zlib";
import { Color } from "three";
import maplibre from "maplibre-gl";
import {
  decodeDrawing,
  floorEntry,
} from "../../app/indoor-project/visitor-3d-floor.ts";
import {
  validateProgressiveManifest,
  verifyProgressiveAssetBytes,
} from "../../app/indoor-project/progressive-delivery.ts";
import {
  campusFloorForLevels,
  matchesCampusSource,
} from "../../app/indoor-project/campus-link.ts";
import {
  precisionSurfaceMesh,
  precisionSurfaceColor,
} from "../../app/indoor-project/precision-surface-layer.ts";
import { precisionWallMesh } from "../../app/indoor-project/precision-wall-layer.ts";
import { geographicPoint } from "../../app/indoor-project/routing.ts";

const [root, pin, output] = process.argv.slice(2);
assert(
  root && output && /^[a-f0-9]{64}$/.test(pin),
  "Expected private data folder, compact index SHA-256 and output folder",
);
const hash = (b) => createHash("sha256").update(b).digest("hex");
function read(name, sha) {
  const bytes = readFileSync(path.join(root, name));
  if (sha) assert.equal(hash(bytes), sha);
  return bytes;
}
const manifest = JSON.parse(read("unbc/manifest.json"));
validateProgressiveManifest(manifest);
const index = JSON.parse(read("visitor-3d/" + pin + ".json", pin));
const asset = manifest.assets[manifest.shellAssetId];
const carrier = asset.representations.find((r) => r.encoding === "gzip");
const shellBytes = gunzipSync(read("unbc/" + carrier.path, carrier.sha256));
verifyProgressiveAssetBytes(asset, shellBytes);
const shell = JSON.parse(shellBytes);
assert(
  matchesCampusSource(shell.source) &&
    matchesCampusSource(manifest.provenance.source),
);
const graph = JSON.parse(readFileSync("app/campus-map/network.json"));
const stops = new Set(JSON.parse(readFileSync("app/campus-map/stops.json")));
const eligible = new Set(
  shell.records
    .filter((r) => r.walkable && r.access !== "staff" && stops.has(r.key))
    .map((r) => r.key),
);
const places = graph.places.filter((p) => eligible.has(p.key) && p.d.length);
const directory = new Map(places.map((p) => [p.key, p.n]));
const duplicates = new Set(
  places
    .filter((p, i) => places.findIndex((z) => z.n === p.n) !== i)
    .map((p) => p.n),
);
const origin = shell.alignment.originGeographic;
const centre = maplibre.MercatorCoordinate.fromLngLat(origin);
const unit = centre.meterInMercatorCoordinateUnits();
function local(ll) {
  const m = maplibre.MercatorCoordinate.fromLngLat(ll);
  return [(m.x - centre.x) / unit, (centre.y - m.y) / unit];
}
const model = (p) => local(geographicPoint(shell, p));
const round = (n) => Math.round(n * 1000);
class Paint {
  ids = new Map();
  vertices = [];
  indices = [];
  labels = [];
  vertex(x, y, z, color) {
    // Local millimetres only. Omit authoring and selection coordinates.
    const p = [round(x), round(z), round(-y), color];
    assert(p.every(Number.isSafeInteger));
    const key = p.join();
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.ids.size;
      this.ids.set(key, id);
      this.vertices.push(...p);
    }
    this.indices.push(id);
  }
  surfaces(fc, kind, perimeters) {
    const mesh = precisionSurfaceMesh(fc, origin, {
      kind,
      relativeHeights: true,
      perimeters,
    });
    for (const group of [mesh, mesh.sides]) {
      for (const r of group.ranges) {
        const top = precisionSurfaceColor(
          r.properties,
          kind,
          "",
          1,
          false,
          true,
        );
        const color =
          group === mesh
            ? top.getHex()
            : r.properties.recessTop !== undefined
              ? 0xd9d6d0
              : top.multiplyScalar(0.7).getHex();
        for (let i = r.start; i < r.start + r.count; i++) {
          this.vertex(
            group.positions[3 * i],
            group.positions[3 * i + 1],
            group === mesh || group.topVertices[i] ? r.top : r.base,
            color,
          );
        }
      }
    }
  }
  prism(features, style) {
    const shapes = {
      type: "FeatureCollection",
      features: features.map((f) => ({
        ...f,
        properties: { ...f.properties, ...style?.(f.properties) },
        geometry:
          f.geometry.type === "MultiPolygon"
            ? f.geometry
            : { type: "MultiPolygon", coordinates: [f.geometry.coordinates] },
      })),
    };
    const mesh = precisionWallMesh(shapes, origin);
    const c = new Color();
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const [x, y, z] = mesh.positions.subarray(i, i + 3);
      const tri = i - (i % 9);
      const side =
        mesh.positions[tri + 2] !== mesh.positions[tri + 5] ||
        mesh.positions[tri + 2] !== mesh.positions[tri + 8];
      c.fromArray(mesh.colors, i);
      if (style && side) c.multiplyScalar(0.68);
      this.vertex(x, y, z, c.getHex());
    }
  }
  save(name, common = this.indices.length, solidEnd = this.indices.length) {
    // Fixed-width numeric planes, followed by a small list of public labels.
    const count = this.ids.size;
    const header = Buffer.alloc(20);
    [1, count, this.indices.length, common, solidEnd].forEach((v, i) =>
      header.writeUInt32LE(v, i * 4),
    );
    const buffer = Buffer.alloc(count * 16 + this.indices.length * 4);
    this.vertices.forEach((v, i) =>
      buffer.writeInt32LE(v, ((i % 4) * count + Math.floor(i / 4)) * 4),
    );
    let prev = 0;
    this.indices.forEach((v, i) => {
      buffer.writeInt32LE(v - prev, count * 16 + 4 * i);
      prev = v;
    });
    const bytes = gzipSync(
      Buffer.concat([header, buffer, Buffer.from(JSON.stringify(this.labels))]),
      { level: 9 },
    );
    writeFileSync(path.join(output, name + ".bin"), bytes);
    console.log(
      name,
      bytes.length,
      count,
      this.indices.length / 3,
      this.labels.length,
    );
    return hash(bytes);
  }
}
mkdirSync(output, { recursive: true });
// Search uses only the existing public atlas and a checked subset of its stops.
const occurrences = new Map();
const choices = places.map((p) => {
  const [, , level] = graph.v[p.d[0]];
  const floor = campusFloorForLevels([graph.levels[level][0]]);
  assert(floor);
  const name = duplicates.has(p.n)
    ? p.n +
      " · " +
      (floor === "B" ? "Basement" : "Floor " + floor) +
      " · Building " +
      p.b
    : p.n;
  const seen = occurrences.get(name) ?? 0;
  occurrences.set(name, seen + 1);
  return {
    number: p.n,
    key: p.key,
    floor,
    label: seen ? name + " (" + (seen + 1) + ")" : name,
  };
});
writeFileSync(path.join(output, "places.json"), JSON.stringify(choices) + "\n");
const info = {
  graph: graph.graph,
  outline: "",
  floors: {},
  transform: [model([0, 0]), model([1, 0]), model([0, 1])],
};
const buildings = new Map();
let outline;
for (const scope of manifest.scopes) {
  const id = campusFloorForLevels(scope.levelIds);
  // The combined reference view duplicates occupied levels and includes
  // overhead geometry. Use the same occupied Floor 1 as the visitor.
  if (
    !id ||
    !scope.levelIds.every((level) =>
      Object.values(graph.levels).some(([n]) => n === level),
    )
  )
    continue;
  assert(!info.floors[id]);
  const entry = floorEntry(index, manifest, scope, index.details);
  const bytes = gunzipSync(
    read("visitor-3d/" + entry.hash + ".bin", entry.hash),
  );
  assert.equal(bytes.length, entry.expanded);
  const { floor, drawing: d, context } = decodeDrawing(bytes);
  const paint = new Paint();
  const datum = context.floorDatumFeet;
  paint.surfaces(d.areas, "floor", d.drops.length ? d.areaEdges : undefined);
  paint.surfaces(d.blocks, "room", d.blockEdges);
  const display = floor.presentation.display;
  paint.prism(
    display.doorFootprints.features.filter(
      (f) =>
        f.properties.state === "connected" && !f.properties.roomDisplayFilled,
    ),
    () => ({ nativeWindowColor: "#9ecbf1" }),
  );
  paint.prism(floor.nativeStairs.features, (p) => ({
    nativeWindowColor: p.color,
    base: p.descending ? p.base : (p.displayBase ?? p.base),
  }));
  for (const ramp of context.rampDisplay?.ramps ?? []) {
    if (!ramp.levelIds.some((i) => scope.levelIds.includes(i))) continue;
    const faces = [
      ...(ramp.bodyTrianglesFeet ?? []),
      ...(ramp.platforms?.flatMap((p) => p.trianglesFeet) ?? []),
    ];
    for (const [tris, col, offset] of [
      [faces, 0xd3d6d4, 0.025],
      [
        ramp.displayTrianglesFeet ?? ramp.trianglesFeet,
        ramp.circulation || context.rampEdges.some((e) => e.id === ramp.edgeId)
          ? 0xd5eef6
          : 0xd3d6d4,
        ramp.bodyTrianglesFeet?.length ? 0.026 : 0.025,
      ],
    ]) {
      for (const tri of tris)
        for (const p of tri)
          paint.vertex(
            ...model(p),
            (p[2] - datum) * shell.alignment.verticalMetresPerFoot + offset,
            col,
          );
    }
  }
  const common = paint.indices.length;
  paint.prism(d.theatres?.solidWalls.features ?? d.walls.features);
  if (d.theatres) paint.surfaces(d.theatres.solid, "room");
  const solidEnd = paint.indices.length;
  if (d.theatres) {
    paint.prism(d.walls.features);
    paint.surfaces(d.theatres.steps, "room");
  }
  const levels = new Map(
    [...d.blocks.features, ...(d.theatres?.solid.features ?? [])].map((f) => [
      f.properties.key,
      f.properties.height,
    ]),
  );
  const seen = new Set();
  for (const f of display.labels.features) {
    const p = f.properties;
    const number = directory.get(p.key);
    if (!number || p.access === "staff" || seen.has(number) || p.restricted)
      continue;
    seen.add(number);
    const [x, y] = local(f.geometry.coordinates);
    const z = levels.get(p.key) ?? p.height ?? p.floorTop ?? 0;
    paint.labels.push([number, round(x), round(z), round(-y)]);
    const b = number.split("-")[0];
    if (!/^\d{2}$/.test(b)) continue;
    if (!buildings.has(b)) buildings.set(b, []);
    buildings.get(b).push([x, y]);
  }
  info.floors[id] = {
    hash: paint.save(id, common, solidEnd),
    datum,
    steps: !!d.theatres,
  };
  outline ??= d.buildings;
}
assert.equal(Object.keys(info.floors).length, 5);
const outer = new Paint();
for (const f of outline.features) {
  const wall = precisionWallMesh(
    { type: "FeatureCollection", features: [f] },
    origin,
  );
  const top = new Color(f.properties.color);
  const side = top.clone().multiplyScalar(0.68);
  for (let j = 0; j < wall.positions.length; j += 9) {
    const level =
      wall.positions[j + 2] === wall.positions[j + 5] &&
      wall.positions[j + 2] === wall.positions[j + 8];
    for (let k = 0; k < 9; k += 3)
      outer.vertex(
        ...wall.positions.subarray(j + k, j + k + 3),
        (level ? top : side).getHex(),
      );
  }
}
for (const [number, pts] of buildings) {
  const mean = (i) => pts.reduce((sum, p) => sum + p[i], 0) / pts.length;
  outer.labels.push([number, round(mean(0)), 10000, round(-mean(1))]);
}
info.outline = outer.save("campus");
writeFileSync(
  path.join(output, "scene.json"),
  JSON.stringify(info, null, 2) + "\n",
);
