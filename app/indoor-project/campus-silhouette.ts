import type { FeatureCollection, MultiPolygon } from "geojson";
import clip, { type MultiPolygon as Parts } from "polygon-clipping";
import type { IndoorDataset } from "./contract";
import { geographicPoint } from "./routing";

type Shapes = FeatureCollection<MultiPolygon>;
const cache = new WeakMap<IndoorDataset | FeatureCollection, Shapes>();
const empty: Shapes = { type: "FeatureCollection", features: [] };

/**
 * Distant, illustrative building shells only. Merge adjacent slab elements on
 * each logical storey before extrusion, so split levels never double the walls.
 * Height and tint encode storey order, not a surveyed roof elevation. Preserve
 * interior rings, disconnected wings and actual linking slabs. Do not infer
 * connectivity from a shell or use it for selection or navigation.
 */
export function campusSilhouette(
  data: IndoorDataset,
  preparedAreas?: FeatureCollection,
): Shapes {
  const support = data.walkingSupport;
  if (support && support.sourceModelSha256 !== data.source.modelSha256)
    return empty;
  // A progressive visitor has only the checked current scope. Keep its
  // footprint local to that scope. Never fetch other levels to infer height.
  const key = support ? data : preparedAreas;
  if (!key) return empty;
  const cached = cache.get(key);
  if (cached) return cached;
  const result: Shapes = { type: "FeatureCollection", features: [] };
  const tiers: Parts[] = [];
  if (support) {
    const levels = new Map(
      data.nativeLevels.map((l) => [l.id, l.elevationFeet]),
    );
    const floors = [...data.floors].sort(
      (a, b) => a.elevationFeet - b.elevationFeet,
    );
    for (const floor of floors) {
      const elevations = floor.levelIds.map((id) => levels.get(id));
      tiers.push(
        support.floors.flatMap((slab) =>
          elevations.some(
            (z) => z !== undefined && Math.abs(z - slab.elevationFeet) < 0.05,
          )
            ? (slab.partsFeet ?? [slab.ringsFeet])
            : [],
        ),
      );
    }
  } else if (preparedAreas) {
    const parts: Parts = [];
    for (const { properties: p } of preparedAreas.features) {
      if (p?.nativeFloor !== true) continue;
      if (!p.nativeBoundaryPartsFeet?.length) return empty;
      parts.push(...p.nativeBoundaryPartsFeet);
    }
    tiers.push(parts);
  }
  for (const parts of tiers) {
    if (parts.length === 0) continue;
    try {
      // Use the compact original floor profiles, never the tessellated paint
      // cells. MapLibre simplifies this separate drawing at overview scale.
      const merged: Parts = clip.union(parts[0], ...parts.slice(1));
      if (merged.length === 0) continue;
      const storey = support ? result.features.length + 1 : 2;
      result.features.push({
        type: "Feature",
        properties: {
          height: 3.5 * storey,
          color: ["#8ca7ba", "#a4bbc9", "#b3cbd6", "#c6dbe1", "#d5e5e7"][
            Math.min(storey - 1, 4)
          ],
        },
        geometry: {
          type: "MultiPolygon",
          coordinates: merged.map((p) =>
            p.map((ring) => ring.map((point) => geographicPoint(data, point))),
          ),
        },
      });
    } catch {
      // Keep the existing flat overview if a floor cannot be assembled.
      cache.set(key, empty);
      return empty;
    }
  }
  cache.set(key, result);
  return result;
}
