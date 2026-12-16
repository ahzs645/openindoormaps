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
import clip from "polygon-clipping";
import { Color } from "three";
import { campusLifts } from "./campus-lifts.ts";
import {
  atlasRoomFaces,
  matchingRoomPoint,
  atlasRoomPaint,
  tintTriangles,
  theatrePlatform,
} from "./campus-atlas-rooms.ts";
import { nativeWallSupport } from "./campus-wall-support.ts";
import { theatreTreads } from "./campus-seating.ts";
import { roomUseColor } from "../../app/indoor-project/room-block-view.ts";
import {
  referencePoint,
  isPathway,
  landingReferences,
  markerKind,
  drawingPoint,
  exposedTiers,
  triangles,
  polygonArea,
  markerColors,
} from "./campus-drawing.ts";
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
function parts(geometry) {
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.map((poly) =>
    poly.map((ring) => ring.map((p) => drawingPoint(local(p)))),
  );
}

// Keep walls, openings, top faces and perimeter order from the native drawing.
const atlas = JSON.parse(readFileSync("app/campus-map/manifest.json"));
const roomFace = atlasRoomFaces(
  readFileSync("app/campus-map/atlas.bin"),
  atlas.asset,
  graph.graph,
  (p) => drawingPoint(model(p)),
);
const dining = roomFace.diningArea();
assert(dining, "Review the cafeteria display seam against the current atlas");
const roomRise = 0.575;
const pathwayColor = "#dcebf2";
// These tints describe use once the atlas has supplied a verified cell.
// One shared suite gets one tint, regardless of which member is first.
function atlasTint(room) {
  if (room.owners.length > 1) return "#dcd7ed";
  const kind = markerKind(room.record);
  if (kind) return markerColors[kind];
  if (/\bsim tech\b/i.test(room.name)) return "#bde5ef";
  if (/\bsim room\b/i.test(room.name)) return "#bba9e6";
  return roomUseColor(room.name);
}

function theatreLandings(areas, theatres, doors) {
  const covers = (theatres?.solid.features ?? []).flatMap((f) => {
    const { levelId, key, color } = f.properties;
    const route = places.find((p) => p.key === key);
    if (!route?.doors?.length) return [];
    const ids = new Set(route.doors.map(([, id]) => id));
    return [
      {
        levelId,
        key,
        color,
        footprint: parts(f.geometry),
        doors: doors.features
          .filter(
            ({ properties: p }) =>
              p.nativePhysical &&
              p.levelId === levelId &&
              ids.has(p.nativeElementId),
          )
          .map((d) => parts(d.geometry)),
      },
    ];
  });
  const platforms = [];
  if (covers.length)
    for (const f of areas.features) {
      const p = f.properties;
      if (
        !p.nativePhysical ||
        p.nativeFloor ||
        p.roomKeys?.length ||
        p.circulation ||
        p.restricted ||
        p.access === "staff" ||
        !Number.isFinite(p.floorTop) ||
        Number.isFinite(p.recessTop)
      )
        continue;
      const localCovers = covers.filter((c) => c.levelId === p.levelId);
      if (!localCovers.length) continue;
      const footprint = parts(f.geometry);
      const owner = theatrePlatform(footprint, localCovers);
      if (owner)
        platforms.push({
          id: p.nativeRegionId,
          levelId: p.levelId,
          footprint,
          color: localCovers.find((c) => c.key === owner).color,
        });
    }
  return platforms;
}

function prepareFloor(areas, records, raised, platforms) {
  const byKey = new Map(records.map((r) => [r.key, r]));
  const flatColors = new Map(platforms.map((p) => [p.id, p.color]));
  const divided = new Map();
  const anchors = new Map();
  const eligible = records.filter(
    (r) =>
      directory.has(r.key) && r.walkable && !r.stair && r.access !== "staff",
  );
  const relief = [];
  const hallways = new Set(eligible.filter(isPathway).map((r) => r.key));
  let approaches = 0;
  function addRelief(p, footprint, color, keys) {
    if (!footprint.length) return;
    const names = keys.map((k) => byKey.get(k).number);
    const theatre =
      p.levelId === 694 && names.length === 1 && names[0] === "06-213";
    const suite =
      p.levelId === 1487353 &&
      names.slice().sort().join() === "06-370,06-372,06-376";
    relief.push({ footprint, color, keys, base: p.floorTop, theatre, suite });
    console.log("Relief", names.join(" "));
  }
  const members = new Map(eligible.map((r) => [r.key, r]));
  for (const r of eligible) {
    if (isPathway(r))
      assert(
        !raised.has(r.key),
        "A pathway was exported as a room: " + r.number,
      );
  }
  const landingLabels = landingReferences(
    eligible,
    new Set(areas.features.flatMap((f) => f.properties.roomKeys ?? [])),
  );
  const references = new Map();
  const features = areas.features.map((feature) => {
    const p = feature.properties;
    if (
      !p.roomKeys?.length &&
      p.nativePhysical &&
      !p.restricted &&
      p.access !== "staff" &&
      !p.nativeFloor &&
      !p.circulation &&
      !Number.isFinite(p.recessTop) &&
      Number.isFinite(p.floorTop) &&
      roomFace.passage(p.levelId, parts(feature.geometry), hallways)
    ) {
      approaches++;
      return { ...feature, properties: { ...p, circulation: true } };
    }
    if (
      !p.roomKeys?.length ||
      p.restricted ||
      p.access === "staff" ||
      p.nativeFloor ||
      Number.isFinite(p.recessTop) ||
      !Number.isFinite(p.floorTop)
    )
      return feature;
    let face;
    const recordsOnFace = p.roomKeys.map((k) => byKey.get(k));
    const rooms = p.nativePhysical
      ? recordsOnFace.flatMap((r) => {
          if (
            !r ||
            r.levelId !== p.levelId ||
            !r.walkable ||
            r.stair ||
            isPathway(r) ||
            r.access === "staff"
          )
            return [];
          const room = roomFace(r.key, r.number, r.levelId);
          return room ? [{ ...room, record: r }] : [];
        })
      : [];
    if (
      rooms.length === 1 &&
      rooms[0].owners.length === 1 &&
      p.roomKeys.length === 1 &&
      p.key === p.roomKeys[0] &&
      !p.circulation &&
      (p.boundaryReviewRequired || raised.has(p.key))
    ) {
      const room = rooms[0];
      face = parts(feature.geometry);
      let point = matchingRoomPoint(face, room.rings);
      if (point && !raised.has(p.key)) {
        addRelief(
          p,
          clip.intersection(face, room.rings),
          roomUseColor(room.name, p.color),
          [p.key],
        );
      }
      // The atlas can group an upper platform with an adjoining support
      // room. Check their union, but keep each native floor and its owner.
      if (!point && !raised.has(p.key))
        for (const platform of platforms) {
          if (
            platform.levelId === p.levelId &&
            matchingRoomPoint([...face, ...platform.footprint], room.rings)
          ) {
            point = referencePoint(face, room.rings);
            break;
          }
        }
      if (point) {
        if (!raised.has(p.key))
          flatColors.set(p.nativeRegionId, roomUseColor(room.name, p.color));
        anchors.set(p.key, { point, height: p.floorTop });
      }
    } else if (
      p.roomKeys.length > 1 &&
      rooms.length &&
      !p.roomKeys.some((k) => raised.has(k))
    ) {
      const open =
        p.circulation || recordsOnFace.some((r) => r && isPathway(r));
      // Subdivide only with checked atlas cells. A mixed circulation
      // surface can host named rooms, never a patch cut from a label hint.
      const candidates = open
        ? rooms.filter(
            (r) => r.owners.length === 1 && members.has(r.record.key),
          )
        : rooms;
      const complete = candidates.every((r) =>
        r.owners.every((k) => candidates.some((c) => c.record.key === k)),
      );
      if (
        candidates.length &&
        complete &&
        (open || candidates.length === p.roomKeys.length)
      ) {
        face = parts(feature.geometry);
        const paint = atlasRoomPaint(face, candidates, !open);
        if (paint) {
          const tiles = paint.map((room) => ({
            rings: room.rings,
            color: new Color(atlasTint(room)).getHex(),
          }));
          for (const room of paint)
            addRelief(
              p,
              clip.intersection(face, room.rings),
              atlasTint(room),
              room.owners,
            );
          if (!open && tiles.length === 1)
            flatColors.set(p.nativeRegionId, tiles[0].color);
          else divided.set(p.nativeRegionId, tintTriangles(tiles));
          for (const r of candidates)
            anchors.set(r.record.key, {
              point:
                r.owners.length === 1
                  ? (referencePoint(face, r.rings) ?? r.point)
                  : r.point,
              height: p.floorTop,
            });
          console.log(
            "Atlas rooms",
            candidates.map((r) => r.record.number).join(" "),
          );
        }
      }
    }
    if (
      p.levelId === 311 &&
      p.nativePhysical &&
      dining.owners.every(
        (k) =>
          p.roomKeys.includes(k) &&
          members.has(k) &&
          markerKind(members.get(k)) === "dining" &&
          !raised.has(k),
      )
    ) {
      face ??= parts(feature.geometry);
      const entries = dining.owners.map((key, i) => ({
        ...dining,
        point: dining.points[i],
        name: byKey.get(key).name,
      }));
      assert(
        atlasRoomPaint(face, entries, false),
        "Unsupported cafeteria footprint",
      );
      addRelief(
        p,
        clip.intersection(face, dining.rings),
        markerColors.dining,
        dining.owners,
      );
      for (const [i, key] of dining.owners.entries())
        anchors.set(key, { point: dining.points[i], height: p.floorTop });
    }
    let passage = false;
    const owners = p.roomKeys.flatMap((key) => {
      const r = members.get(key);
      return r && r.levelId === p.levelId ? [r, ...landingLabels(r)] : [];
    });
    for (const r of owners) {
      const key = r.key;
      const path = isPathway(r);
      if (path) passage = true;
      if (
        !r.number ||
        !r.ringsFeet?.length ||
        raised.has(key) ||
        (!path && p.boundaryReviewRequired)
      )
        continue;
      const number = directory.get(key);
      // Prefer the named destination when a second unnamed reference
      // shares the same directory number on this floor.
      const previous = references.get(number);
      if (previous && !previous.unnamed) continue;
      face ??= parts(feature.geometry);
      const hint = r.ringsFeet.map((ring) =>
        ring.map((pt) => drawingPoint(model(pt))),
      );
      const point = anchors.get(key)?.point ?? referencePoint(face, hint);
      if (!point) continue;
      references.set(number, {
        key,
        point,
        height: p.floorTop,
        kind: markerKind(r),
        unnamed: !r.name || r.name === "Unnamed area",
      });
    }
    if (!passage || p.circulation) return feature;
    return { ...feature, properties: { ...p, circulation: true } };
  });
  console.log("Atlas approaches", approaches);
  return {
    relief,
    references,
    surfaces: { ...areas, features },
    flatColors,
    anchors,
    divided,
  };
}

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
  // Schematic relief belongs to the map only. Its index range is
  // independent of the native floor mesh and of every routing surface.
  relief({ footprint, base, color }, height = base + roomRise) {
    const top = new Color(color),
      side = top.clone().multiplyScalar(0.7).getHex();
    const emit = ([x, y], z, c) => this.vertex(x / 1000, y / 1000, z, c);
    triangles(footprint, (p) => emit(p, height, top.getHex()));
    for (const poly of footprint)
      for (const ring of poly)
        for (let i = 1; i < ring.length; i++) {
          const a = ring[i - 1],
            b = ring[i];
          emit(a, base, side);
          emit(b, base, side);
          emit(b, height, side);
          emit(a, base, side);
          emit(a, height, side);
          emit(b, height, side);
        }
  }
  surfaces(fc, kind, perimeters, flatColors, divided) {
    // The precision mesh retains only the paint key. Use the physical
    // region for this pass because a rear platform has no room key.
    // Keep original keys for perimeter matching on recessed surfaces.
    const input =
      kind === "floor"
        ? {
            ...fc,
            features: fc.features.map((f) => {
              const id = f.properties.nativeRegionId;
              if (!id || (!flatColors?.has(id) && !divided?.has(id))) return f;
              return { ...f, properties: { ...f.properties, key: id } };
            }),
          }
        : fc;
    const mesh = precisionSurfaceMesh(input, origin, {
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
        const p = r.properties;
        if (
          kind === "floor" &&
          !p.nativeFloor &&
          p.access !== "staff" &&
          p.recessTop === undefined
        ) {
          if (p.circulation) top.set(pathwayColor);
          else if (flatColors?.has(p.key)) top.set(flatColors.get(p.key));
          const partition = divided?.get(p.key);
          if (partition && group === mesh) {
            // Replace the top once. Never stack a second coloured plane
            // on the hallway or run new side walls down a colour boundary.
            const emit = ([x, y], color) =>
              this.vertex(x / 1000, y / 1000, r.top, color);
            const point = (i) =>
              drawingPoint([
                group.positions[3 * i],
                group.positions[3 * i + 1],
              ]);
            const base = top.getHex();
            for (let i = r.start; i < r.start + r.count; i += 3)
              partition([point(i), point(i + 1), point(i + 2)], base, emit);
            continue;
          }
        }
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
const floorByKey = new Map(choices.map((p) => [p.key, p.floor]));
const info = {
  colors: Object.fromEntries(
    Object.entries(markerColors).map(([k, v]) => [
      k,
      "#" + v.toString(16).padStart(6, "0"),
    ]),
  ),
  pathwayColor,
  graph: graph.graph,
  outline: "",
  duplicateTargets: [],
  markers: [],
  floors: {},
  transform: [model([0, 0]), model([1, 0]), model([0, 1])],
};
const buildings = new Map();
let outline;
let auditorium;
function theatreBelow(areas, seating, paint, datum) {
  // The upper label is not another destination. The lower room, the
  // descending seating run and a hole in this exact slab must coincide.
  const tread = seating.find(
    (t) => t.properties.runElementId === 1779476 && t.properties.descending,
  );
  if (!tread) return [];
  assert(auditorium);
  const slab = areas.features.find(
    (f) =>
      f.properties.nativeFloor &&
      f.properties.levelId === 1487353 &&
      f.properties.nativeFloorId === 1779842,
  );
  assert(slab);
  const pieces = parts(slab.geometry);
  // Seal millimetre tessellation seams inward for this backdrop only.
  // Never extend the open area through any part of the supporting floor.
  const shifted = (dx, dy) =>
    pieces.map((poly) => poly.map((r) => r.map(([x, y]) => [x + dx, y + dy])));
  const merged = clip.union(
    pieces,
    shifted(2, 2),
    shifted(-2, -2),
    shifted(2, -2),
    shifted(-2, 2),
  );
  const openings = merged
    .flatMap((poly) => poly.slice(1).map((r) => [r]))
    .filter(
      (p) =>
        polygonArea(p) > 300e6 &&
        polygonArea(p) < 330e6 &&
        clip.intersection(p, parts(tread.geometry)).length,
    );
  assert.equal(openings.length, 1, "Review the theatre opening");
  const footprint = clip.difference(openings, pieces);
  const stage = clip.intersection(footprint, auditorium.footprint);
  const point = referencePoint(footprint, openings[0]);
  assert(stage.length && point);
  const lower =
    auditorium.base +
    (auditorium.datum - datum) * shell.alignment.verticalMetresPerFoot;
  const rim = slab.properties.floorTop;
  assert(rim - lower > 4 && rim - lower < 5);
  // A cutaway of the auditorium at the floor below. No top at hall
  // height, no pick target, and no added floor or route in the model.
  paint.relief({ footprint, base: rim, color: 0xe7dac3 }, lower);
  triangles(stage, ([x, y]) =>
    paint.vertex(x / 1000, y / 1000, lower + 0.015, 0xf1e7d3),
  );
  return [
    {
      type: "cutaway",
      text: "Theatre below · Floor 2",
      x: Math.round(point[0]),
      z: -Math.round(point[1]),
      y: round((rim + lower) / 2),
    },
  ];
}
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
  paint.surfaces(d.blocks, "room", d.blockEdges);
  const display = floor.presentation.display;
  const raised = new Set(
    [...d.blocks.features, ...(d.theatres?.solid.features ?? [])].map(
      (f) => f.properties.key,
    ),
  );
  const platforms = theatreLandings(
    d.areas,
    d.theatres,
    display.doorFootprints,
  );
  console.log(id, "Theatre platforms", platforms.length);
  const { relief, references, surfaces, flatColors, anchors, divided } =
    prepareFloor(d.areas, display.records, raised, platforms);
  paint.surfaces(
    surfaces,
    "floor",
    d.drops.length ? d.areaEdges : undefined,
    flatColors,
    divided,
  );
  console.log(id, "Matched flat room faces", flatColors.size);
  paint.prism(
    display.doorFootprints.features.filter(
      (f) =>
        f.properties.state === "connected" && !f.properties.roomDisplayFilled,
    ),
    () => ({ nativeWindowColor: "#9ecbf1" }),
  );
  const isSeating = theatreTreads(shell.source, context.stairSelectionKeys);
  const seating = [],
    stairs = [];
  for (const f of floor.nativeStairs.features)
    (isSeating(f.properties) ? seating : stairs).push(f);
  const stairStyle = (p) => ({
    nativeWindowColor: p.color,
    base: p.descending ? p.base : (p.displayBase ?? p.base),
  });
  paint.prism(stairs, stairStyle);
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
  const supportedWalls = nativeWallSupport(
    d.areas,
    local,
    d.theatres?.solid,
    stairs,
  );
  const walls = supportedWalls(d.walls.features);
  if (!d.theatres) paint.prism(walls);
  const reliefStart = paint.indices.length;
  for (const room of relief) if (!room.theatre) paint.relief(room);
  const notes = theatreBelow(d.areas, seating, paint, datum);
  const common = paint.indices.length;
  for (const room of relief)
    if (room.theatre) {
      auditorium = { ...room, datum };
      paint.relief(room);
    }
  // User-supplied suite name, separate from the official atlas numbers
  // and destination search. Do not assign the tenant to a specific room.
  for (const room of relief.filter((r) => r.suite)) {
    const [part] = room.footprint
      .slice()
      .sort((a, b) => polygonArea(b) - polygonArea(a));
    const [x, y] = referencePoint(room.footprint, part);
    notes.push({
      type: "suite",
      text: "NUGSS",
      x: Math.round(x),
      z: -Math.round(y),
      y: round(room.base + roomRise),
    });
  }
  const reliefEnd = paint.indices.length;
  if (d.theatres) {
    paint.prism(supportedWalls(d.theatres.solidWalls.features));
    paint.surfaces(d.theatres.solid, "room");
  }
  const solidEnd = paint.indices.length;
  if (d.theatres) {
    paint.prism(walls);
    paint.surfaces(d.theatres.steps, "room");
  }
  if (seating.length) paint.prism(seating, stairStyle);
  const levels = new Map(
    [...d.blocks.features, ...(d.theatres?.solid.features ?? [])].map((f) => [
      f.properties.key,
      f.properties.height,
    ]),
  );
  for (const room of relief)
    for (const key of room.keys) levels.set(key, room.base + roomRise);
  // A campus number may have two stops on the same level. Keep a tap
  // bound to the public place that actually supplied the displayed number.
  const seen = new Set();
  const remember = (key) => {
    const number = directory.get(key);
    seen.add(number);
    if (duplicates.has(number))
      info.duplicateTargets.push({ floor: id, number, key });
  };
  for (const [number, ref] of references) {
    if (floorByKey.get(ref.key) !== id) continue;
    remember(ref.key);
    const [x, y] = ref.point;
    paint.labels.push([
      number,
      Math.round(x),
      round(levels.get(ref.key) ?? ref.height),
      -Math.round(y),
    ]);
    if (ref.kind) info.markers.push({ floor: id, number, kind: ref.kind });
  }
  for (const f of display.labels.features) {
    const p = f.properties;
    const number = directory.get(p.key);
    if (
      !number ||
      floorByKey.get(p.key) !== id ||
      p.access === "staff" ||
      p.restricted
    )
      continue;
    const first = !seen.has(number);
    if (first) remember(p.key);
    const [x, y] = local(f.geometry.coordinates);
    const z = levels.get(p.key) ?? p.height ?? p.floorTop ?? 0;
    if (first) {
      const point = anchors.get(p.key)?.point;
      paint.labels.push(
        point
          ? [number, Math.round(point[0]), round(z), -Math.round(point[1])]
          : [number, round(x), round(z), round(-y)],
      );
    }
    const b = number.split("-")[0];
    if (!/^\d{2}$/.test(b)) continue;
    if (!buildings.has(b)) buildings.set(b, []);
    buildings.get(b).push([x, y]);
  }
  // A lift can be a public destination with no room of its own.
  // Locate it at the verified graph lobby, never in the shaft.
  const lifts = campusLifts(graph, scope.levelIds, datum, model);
  for (const place of places) {
    if (
      place.role !== "Lift lobby" ||
      floorByKey.get(place.key) !== id ||
      place.d.length !== 1
    )
      continue;
    const [x, y, plane] = graph.v[place.d[0]];
    const [level, elevation] = graph.levels[plane];
    if (!scope.levelIds.includes(level)) continue;
    const point = drawingPoint(model([x, -y]));
    const height = (elevation - datum) * 0.3048 + 0.025;
    if (
      lifts.some(
        (l) => l.x === point[0] && l.z === -point[1] && l.y === round(height),
      )
    )
      anchors.set(place.key, { point, height });
  }
  // A valid atlas room may have been left out of the compact label list.
  // Keep taps bound to an existing public stop on this exact campus floor.
  for (const [key, { point, height }] of anchors) {
    const number = directory.get(key);
    if (
      !number ||
      seen.has(number) ||
      floorByKey.get(key) !== id ||
      duplicates.has(number)
    )
      continue;
    remember(key);
    paint.labels.push([
      number,
      Math.round(point[0]),
      round(levels.get(key) ?? height),
      -Math.round(point[1]),
    ]);
  }
  info.floors[id] = {
    hash: paint.save(id, common, solidEnd),
    datum,
    lifts,
    relief: [reliefStart, reliefEnd],
    notes,
    steps: !!d.theatres || seating.length > 0,
  };
  outline ??= d.buildings;
}
assert.equal(Object.keys(info.floors).length, 5);
const outer = new Paint();
const storeys = exposedTiers(
  outline.features.map((f) => ({
    height: f.properties.height,
    color: f.properties.color,
    parts: parts(f.geometry),
  })),
);
for (const { base, height, outline: body, roofs, color } of storeys) {
  // Keep the silhouette's storey tint on both its exposed terraces and its
  // own vertical band. Adjacent bands meet only at their shared edge.
  assert.match(color, /^#[\da-f]{6}$/i);
  const tint = new Color(color);
  const top = tint.getHex();
  const side = tint.multiplyScalar(0.68).getHex();
  triangles(roofs, ([x, y]) => outer.vertex(x / 1000, y / 1000, height, top));
  for (const poly of body)
    for (const ring of poly) {
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1],
          b = ring[i];
        // Clipping can split an edge below the drawing's millimetre precision.
        if (
          Math.round(a[0]) === Math.round(b[0]) &&
          Math.round(a[1]) === Math.round(b[1])
        )
          continue;
        for (const [p, z] of [
          [a, base],
          [b, base],
          [b, height],
          [a, base],
          [b, height],
          [a, height],
        ]) {
          outer.vertex(p[0] / 1000, p[1] / 1000, z, side);
        }
      }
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
