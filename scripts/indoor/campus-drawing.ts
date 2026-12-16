import clip, {
  type MultiPolygon,
  type Polygon,
  type Pair,
} from "polygon-clipping";
import { ShapeUtils, Vector2 } from "three";
import type { IndoorRecord } from "../../app/indoor-project/contract";
import { isDisplayPassage } from "../../app/indoor-project/display-passages";
import { interiorLabelPoint } from "../../app/indoor-project/interior-label-point";

// Export coordinates are local to the map in millimetres. Do the planar
// operations at the same precision as the final position buffer.
export function drawingPoint([x, y]: number[]): Pair {
  return [Math.round(x * 1000), Math.round(y * 1000)];
}

type Tier = { height: number; parts: MultiPolygon; color?: string };
/**
 * A solid overview occupies the union of everything above each elevation.
 * Draw only the exposed terraces and their outer sides. Never extrude each
 * storey down through its neighbours, or cover a courtyard with a bounding box.
 */
export function exposedTiers(tiers: Tier[]) {
  const sorted = [...tiers].sort((a, b) => b.height - a.height);
  let above: MultiPolygon = [];
  return sorted.map(({ height, parts, color }, i) => {
    const base = sorted[i + 1]?.height ?? 0;
    if (!(height > base))
      throw new Error("Expected distinct positive storey heights");
    const outline = clip.union(parts, above);
    const roofs =
      above.length === 0 ? outline : clip.difference(outline, above);
    above = outline;
    return { base, height, outline, roofs, color };
  });
}

// Member records carry reviewed use. A shared native region can have a
// non-circulation primary owner even when part of it is a walking route.
export function isPathway(record: IndoorRecord) {
  return (
    record.walkable &&
    !record.stair &&
    record.access !== "staff" &&
    isDisplayPassage(record)
  );
}

// A numbered corridor may refer to the arrival of a generated ramp landing
// rather than own a floor region. Only an exact level and arrival match can
// supply a fallback label. No proximity matching or new portal is implied.
export function landingReferences(records: IndoorRecord[], owned: Set<string>) {
  const byArrival = new Map<string, IndoorRecord[]>();
  for (const r of records) {
    if (!r.number || !r.arrivalNodeId || owned.has(r.key) || !isPathway(r))
      continue;
    const list = byArrival.get(r.arrivalNodeId) ?? [];
    list.push(r);
    byArrival.set(r.arrivalNodeId, list);
  }
  return (owner: IndoorRecord) => {
    if (
      !owner.arrivalNodeId ||
      owner.properties.generatedLanding !== true ||
      !isPathway(owner)
    )
      return [];
    return (byArrival.get(owner.arrivalNodeId) ?? []).filter(
      (r) => r.levelId === owner.levelId,
    );
  };
}

export const markerColors = { retail: 0xea_b9_d4, dining: 0xf7_ce_a0 };

// These names can only style the label. They never create a surface.
export function markerKind(
  record: IndoorRecord,
): keyof typeof markerColors | undefined {
  if (
    isPathway(record) ||
    !record.walkable ||
    record.stair ||
    record.access === "staff"
  )
    return;
  if (/\b(bookstore|book shop|retail)\b/i.test(record.name)) return "retail";
  if (
    /\b(dining hall|food pick ?up|cafeteria|cafe|coffee shop)\b/i.test(
      record.name.normalize("NFD").replaceAll(/\p{M}/gu, ""),
    )
  )
    return "dining";
  return;
}

export const polygonArea = (p: Polygon) =>
  p.reduce((sum, ring, i) => {
    let twice = 0;
    for (let j = 0; j < ring.length; j++) {
      const [x, y] = ring[j],
        q = ring[(j + 1) % ring.length];
      twice += x * q[1] - y * q[0];
    }
    return sum + ((i === 0 ? 1 : -1) * Math.abs(twice)) / 2;
  }, 0);

// A reference contour locates a number within the existing floor, clear of
// holes and stairs. Return only a point so callers cannot paint the contour.
export function referencePoint(face: MultiPolygon, hint: Polygon) {
  const [largest] = clip
    .intersection(face, hint)
    .filter((p) => polygonArea(p) > 0)
    .sort((a, b) => polygonArea(b) - polygonArea(a));
  return largest && interiorLabelPoint(largest);
}

export function triangles(parts: MultiPolygon, emit: (p: Pair) => void) {
  for (const poly of parts) {
    const rings = poly.map((r) => r.map(([x, y]) => new Vector2(x, y)));
    // ShapeUtils removes a duplicate closing point in place.
    const faces = ShapeUtils.triangulateShape(rings[0], rings.slice(1));
    const vertices = rings.flat();
    for (const tri of faces)
      for (const i of tri) emit([vertices[i].x, vertices[i].y]);
  }
}
