import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { Buffer } from "node:buffer";
import { strict as assert } from "node:assert";
import clip, {
  type Pair,
  type Polygon,
  type MultiPolygon,
} from "polygon-clipping";
import { interiorLabelPoint } from "../../app/indoor-project/interior-label-point";
import { nativePlanarPointInParts } from "../../app/indoor-project/native-planar-path-support";
import { polygonArea, triangles } from "./campus-drawing";

type Place = {
  key: string;
  kind: string;
  face?: string;
  n: string;
  t: string;
  xy: Pair;
};
type Cell = { ref: string; members: number[]; rings: Polygon };

// Read the checked, detailed 2D atlas as data. Never run its scripts, copy
// source outlines to Pages, or use its place list to expand public access.
export function atlasRoomFaces(
  bytes: Buffer,
  assetHash: string,
  graph: string,
  project: (p: Pair) => Pair,
) {
  const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  assert.equal(hash(bytes), assetHash, "Unexpected detailed atlas");
  const line = gunzipSync(bytes)
    .toString()
    .split("\n")
    .find((l) => l.startsWith("const ARCHIVE="));
  assert(line, "Missing atlas archive");
  const archive: Record<string, string> = JSON.parse(
    line.slice(line.indexOf("{"), line.lastIndexOf("}") + 1),
  );
  const unpack = (key: string) =>
    gunzipSync(Buffer.from(archive[key], "base64"));
  const network = unpack("network");
  assert.equal(
    hash(network),
    graph,
    "Detailed atlas and route directory disagree",
  );
  const places: Place[] = JSON.parse(network.toString()).places;
  const matches = new Map<
    string,
    { cell: Cell; levelId: number; place: Place; owners: string[] }
  >();
  for (const name of Object.keys(archive)) {
    if (!name.startsWith("faces-")) continue;
    const cells: Cell[] = JSON.parse(unpack(name).toString());
    for (const cell of cells) {
      const level = /^N(\d+)-/.exec(cell.ref);
      const members = cell.members.map((i) => places[i]);
      // A mixed hallway/room footprint still describes open circulation.
      // A shared suite must retain every owner and has no internal partition.
      if (
        !level ||
        members.length === 0 ||
        !members.every(
          (p) =>
            p?.face === cell.ref &&
            p.kind ===
              (members.length === 1 ? "Named space" : "Shared footprint"),
        )
      )
        continue;
      const owners = members.map((p) => p.key);
      for (const place of members) {
        assert(
          !matches.has(place.key),
          "Ambiguous room face in detailed atlas",
        );
        matches.set(place.key, {
          place,
          cell,
          owners,
          levelId: Number(level[1]),
        });
      }
    }
  }
  return (key: string, number: string, levelId: number) => {
    const match = matches.get(key);
    if (!match || match.place.n !== number || match.levelId !== levelId) return;
    const { cell, place, owners } = match;
    // Atlas label coordinates are in the SVG's downward-positive frame.
    return {
      name: place.t,
      owners,
      ref: cell.ref,
      point: project([place.xy[0], -place.xy[1]]),
      rings: cell.rings.map((r) => r.map(project)),
    };
  };
}

type Room = NonNullable<ReturnType<ReturnType<typeof atlasRoomFaces>>>;
const sum = (parts: MultiPolygon) =>
  parts.reduce((n, p) => n + polygonArea(p), 0);

// The atlas can separate several destinations which the physical export
// deliberately keeps connected. Only paint on the supporting native face.
// Never infer a boundary from a room name, a stop or a reference contour.
export function atlasRoomPaint<T extends Room>(
  native: MultiPolygon,
  rooms: T[],
  whole: boolean,
) {
  if (rooms.length === 0) return;
  const byFace = new Map(rooms.map((r) => [r.ref, r]));
  const areas = [...byFace.values()].map((r) => r.rings);
  const combined = clip.union(areas);
  const total = sum(combined);
  if (!total || sum(areas) > total + 1) return;
  const overlap = sum(clip.intersection(native, combined));
  // A room front opening onto a corridor must itself be supported. A
  // collection replacing a full room floor must also cover that floor.
  if (overlap < 0.98 * (whole ? Math.max(total, sum(native)) : total)) return;
  const tiles: T[] = [];
  for (const room of byFace.values()) {
    const parts = clip.intersection(native, room.rings);
    // Prevent a large neighbour from hiding a poorly matched small room.
    if (
      parts.length === 0 ||
      sum(parts) < 0.95 * polygonArea(room.rings) ||
      rooms.some(
        (r) => r.ref === room.ref && !nativePlanarPointInParts(r.point, parts),
      )
    )
      return;
    tiles.push(room);
  }
  return tiles;
}

// A single name is insufficient. Require the same physical area in both
// drawings, allowing up to 2% mismatch for projection, cuts and seams.
// Return a point only. No reference polygon becomes a room or wall.
export function matchingRoomPoint(native: MultiPolygon, atlas: Polygon) {
  const intersection = clip.intersection(native, atlas);
  const common = sum(intersection);
  if (!common || common < 0.98 * Math.max(sum(native), polygonArea(atlas)))
    return;
  // The floor may be tessellated into many fragments. The common centroid
  // is useful only if it is actually inside the retained native surface.
  const merged = clip.union(intersection);
  const [largest] = merged.sort((a, b) => polygonArea(b) - polygonArea(a));
  return largest && interiorLabelPoint(largest);
}

// A rear platform is a separate upper-level floor in a recessed theatre.
// Require both physical contact at its own measured entrance and a unique
// cover over most of the platform. The outside lobby has a separate owner.
export function theatrePlatform(
  floor: MultiPolygon,
  covers: { key: string; footprint: MultiPolygon; doors: MultiPolygon[] }[],
) {
  const overlaps = covers.filter(
    (c) => sum(clip.intersection(floor, c.footprint)) > 1,
  );
  if (overlaps.length !== 1) return;
  const [owner] = overlaps;
  if (sum(clip.intersection(floor, owner.footprint)) <= sum(floor) / 2) return;
  // At most 2 mm for independent rounding of a shared edge in the export.
  const contact = owner.doors.some((door) =>
    door.some(([ring]) =>
      ring.some(
        ([x, y]) =>
          clip.intersection(floor, [
            [
              [x - 2, y - 2],
              [x + 2, y - 2],
              [x + 2, y + 2],
              [x - 2, y + 2],
              [x - 2, y - 2],
            ],
          ]).length > 0,
      ),
    ),
  );
  if (contact) return owner.key;
}

// Clip only original triangles that cross an atlas edge. Merging a whole
// hallway before triangulating can lose narrow strips around columns.
export function tintTriangles(rooms: { rings: Polygon; color: number }[]) {
  const masks = rooms.map(({ rings, color }) => {
    const x = rings[0].map((p) => p[0]),
      y = rings[0].map((p) => p[1]);
    return {
      rings,
      color,
      left: Math.min(...x),
      right: Math.max(...x),
      bottom: Math.min(...y),
      top: Math.max(...y),
    };
  });
  return (
    tri: Pair[],
    base: number,
    emit: (p: Pair, color: number) => void,
  ) => {
    const original: MultiPolygon = [[[...tri, tri[0]]]];
    let rest = original;
    for (const m of masks) {
      if (
        tri.every(([x]) => x <= m.left) ||
        tri.every(([x]) => x >= m.right) ||
        tri.every(([, y]) => y <= m.bottom) ||
        tri.every(([, y]) => y >= m.top)
      )
        continue;
      const part = clip.intersection(rest, m.rings);
      if (part.length === 0) continue;
      const remainder = clip.difference(rest, m.rings);
      if (remainder.length === 0 && rest === original) {
        for (const v of tri) emit(v, m.color);
        return;
      }
      triangles(part, (p) => emit(p, m.color));
      rest = remainder;
      if (rest.length === 0) return;
    }
    if (rest === original) {
      for (const v of tri) emit(v, base);
    } else triangles(rest, (p) => emit(p, base));
  };
}
