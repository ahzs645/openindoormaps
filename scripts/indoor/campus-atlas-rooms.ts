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
import { polygonArea } from "./campus-drawing";

type Place = { key: string; kind: string; face?: string; n: string };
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
    { number: string; levelId: number; rings: Polygon }
  >();
  for (const name of Object.keys(archive)) {
    if (!name.startsWith("faces-")) continue;
    const cells: Cell[] = JSON.parse(unpack(name).toString());
    for (const cell of cells) {
      if (cell.members.length !== 1) continue;
      const place = places[cell.members[0]];
      const level = /^N(\d+)-/.exec(cell.ref);
      if (
        !place ||
        place.kind !== "Named space" ||
        place.face !== cell.ref ||
        !level
      )
        continue;
      assert(!matches.has(place.key), "Ambiguous named face in detailed atlas");
      matches.set(place.key, {
        number: place.n,
        levelId: Number(level[1]),
        rings: cell.rings,
      });
    }
  }
  return (key: string, number: string, levelId: number) => {
    const match = matches.get(key);
    if (!match || match.number !== number || match.levelId !== levelId) return;
    return match.rings.map((r) => r.map(project));
  };
}

// A single name is insufficient. Require the same physical area in both
// drawings, allowing up to 2% mismatch for projection, cuts and seams.
// Return a point only. No reference polygon becomes a room or wall.
export function matchingRoomPoint(native: MultiPolygon, atlas: Polygon) {
  const intersection = clip.intersection(native, atlas);
  const sum = (parts: MultiPolygon) =>
    parts.reduce((n, p) => n + polygonArea(p), 0);
  const common = sum(intersection);
  if (!common || common < 0.98 * Math.max(sum(native), polygonArea(atlas)))
    return;
  // The floor may be tessellated into many fragments. The common centroid
  // is useful only if it is actually inside the retained native surface.
  const merged = clip.union(intersection);
  const [largest] = merged.sort((a, b) => polygonArea(b) - polygonArea(a));
  return largest && interiorLabelPoint(largest);
}
