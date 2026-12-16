import clip, {
  type MultiPolygon,
  type Polygon,
  type Pair,
} from "polygon-clipping";
import { ShapeUtils, Vector2 } from "three";
import { interiorLabelPoint } from "../../app/indoor-project/interior-label-point";

// Export coordinates are local to the map in millimetres. Do the planar
// operations at the same precision as the final position buffer.
export function drawingPoint([x, y]: number[]): Pair {
  return [Math.round(x * 1000), Math.round(y * 1000)];
}

type Tier = { height: number; parts: MultiPolygon };
/**
 * A solid overview occupies the union of everything above each elevation.
 * Draw only the exposed terraces and their outer sides. Never extrude each
 * storey down through its neighbours, or cover a courtyard with a bounding box.
 */
export function exposedTiers(tiers: Tier[]) {
  const sorted = [...tiers].sort((a, b) => b.height - a.height);
  let above: MultiPolygon = [];
  return sorted.map(({ height, parts }, i) => {
    const base = sorted[i + 1]?.height ?? 0;
    if (!(height > base))
      throw new Error("Expected distinct positive storey heights");
    const outline = clip.union(parts, above);
    const roofs =
      above.length === 0 ? outline : clip.difference(outline, above);
    above = outline;
    return { base, height, outline, roofs };
  });
}

export const zoneColors = {
  retail: 0xea_b9_d4,
  dining: 0xf7_ce_a0,
  learning: 0xb7_d9_ee,
  shared: 0xb8_df_d2,
  entrance: 0xd5_eb_e5,
};
export function displayZone(name: string): keyof typeof zoneColors | undefined {
  if (/\b(bookstore|book shop|retail)\b/i.test(name)) return "retail";
  if (
    /\b(dining hall|food pick ?up|cafeteria|cafe|coffee|grab[ '’]n[ '’]go)\b/i.test(
      name.normalize("NFD").replaceAll(/\p{M}/gu, ""),
    )
  )
    return "dining";
  if (
    /\b(library|study (area|space|carrels)|reading lounge|general collections|stack area|computer lab|gallery|service point)\b/i.test(
      name,
    )
  )
    return "learning";
  if (
    /\b(lounge|commons|common area|lobby|atrium|rotunda|reception|waiting|open area|chance meeting|multi purpose hall|agora|plaza street)\b/i.test(
      name,
    )
  )
    return "shared";
  if (/^vestibule$/i.test(name.trim())) return "entrance";
  return;
}

const area = (p: Polygon) =>
  p.reduce((sum, ring, i) => {
    let twice = 0;
    for (let j = 0; j < ring.length; j++) {
      const [x, y] = ring[j],
        q = ring[(j + 1) % ring.length];
      twice += x * q[1] - y * q[0];
    }
    return sum + ((i === 0 ? 1 : -1) * Math.abs(twice)) / 2;
  }, 0);

// A reviewed name can colour its own part of a shared face. Never give
// the entire region one member's colour, or turn a hint into a solid.
// All cuts, including stair openings, must survive the clipping operation.
export function clippedZone(
  face: MultiPolygon,
  hint: Polygon,
  occupied: MultiPolygon,
) {
  const free =
    occupied.length === 0 ? [hint] : clip.difference(hint, ...occupied);
  let pieces = clip.intersection(face, free);
  pieces = pieces.filter((p) => area(p) > 0).sort((a, b) => area(b) - area(a));
  if (pieces.length === 0) return;
  const point = interiorLabelPoint(pieces[0]);
  if (!point) return;
  return { pieces, point };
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
