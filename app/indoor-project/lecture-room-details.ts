import pc, { type MultiPolygon as ClipParts } from "polygon-clipping";
import type {
  FeatureCollection,
  MultiLineString,
  MultiPolygon,
  Polygon,
} from "geojson";
import type { IndoorDataset } from "./contract";
import { hiddenLectureStairIds } from "./lecture-stair-display";
import {
  nativeLectureFloorOwner,
  nativeLectureFloorOwners,
} from "./native-lecture-ownership";
import { ROOM_BLOCK_HEIGHT_METRES } from "./display-geometry";
import { geographicPoint } from "./routing";

// Draw measured treads only for a uniquely owned, already visible recess.
// Keep them out of stair markers, selection geometry and route preparation.
export function lectureRoomDetails(
  data: IndoorDataset,
  areas: FeatureCollection<Polygon | MultiPolygon>,
) {
  const tiers: FeatureCollection<MultiPolygon> = {
    type: "FeatureCollection",
    features: [],
  };
  const rims: FeatureCollection<MultiLineString> = {
    type: "FeatureCollection",
    features: [],
  };
  const covers: FeatureCollection<MultiPolygon> = {
    type: "FeatureCollection",
    features: [],
  };
  const result = { tiers, rims, covers };
  if (!data.stairDisplay?.sourceFlights?.length) return result;
  const recessed = new Map(
    areas.features.flatMap(({ properties: p }) =>
      p?.nativeBoundaryPartsFeet?.length && Number.isFinite(p.recessTop)
        ? [[p.key, p] as const]
        : [],
    ),
  );
  if (recessed.size === 0) return result;
  const hidden = hiddenLectureStairIds(data);
  const owners = nativeLectureFloorOwners(data);
  const emitted = new Set<string>();
  const project = (pt: [number, number]) => geographicPoint(data, pt);
  for (const stair of data.stairDisplay.sourceFlights) {
    if (!hidden.has(stair.stairElementId) || stair.treads.length === 0)
      continue;
    const candidates = owners.filter(
      ({ levelIds, room }) =>
        stair.buildings.includes(room.building) &&
        levelIds.length === stair.levelIds.length &&
        levelIds.every((id) => stair.levelIds.includes(id)),
    );
    const keys = new Set(
      stair.treads.map((t) =>
        nativeLectureFloorOwner(candidates, stair.levelIds[0], [t.ringFeet]),
      ),
    );
    const [key] = keys;
    if (keys.size !== 1 || !key) continue;
    const p = recessed.get(key);
    const room = candidates.find((o) => o.room.key === key)?.room;
    if (
      !p ||
      !room ||
      !stair.levelIds.includes(p.levelId) ||
      !Number.isFinite(p.floorTop)
    )
      continue;
    try {
      const steps = stair.treads.flatMap((t) => {
        const height =
          p.base +
          (t.elevationFeet - p.elevationFeet) *
            data.alignment.verticalMetresPerFoot;
        if (!(height > p.floorTop && height < p.recessTop)) return [];
        // Honour the post-cut slab, including any holes or missing fragments.
        const parts = pc.intersection([t.ringFeet], p.nativeBoundaryPartsFeet);
        if (parts.length === 0) return [];
        return [
          {
            type: "Feature" as const,
            properties: {
              key,
              levelId: p.levelId,
              base: p.floorTop,
              height,
              tierFraction: (height - p.base) / (p.recessTop - p.base),
            },
            geometry: {
              type: "MultiPolygon" as const,
              coordinates: parts.map((part) =>
                part.map((ring) => ring.map(project)),
              ),
            },
          },
        ];
      });
      if (steps.length !== stair.treads.length) continue;
      tiers.features.push(...steps);
      if (emitted.has(key)) continue;
      emitted.add(key);
      // The upper landing extends past the seating cut. Follow the room's
      // entrance footprint, never a line across the top of the stairs.
      // The optional schematic cover follows the post-cut seating footprint.
      // Keep its holes, never fill the upper landing or register a closed room.
      const footprint = p.nativeBoundaryPartsFeet as ClipParts;
      covers.features.push({
        type: "Feature",
        properties: {
          key,
          base: p.recessTop,
          height: p.recessTop + ROOM_BLOCK_HEIGHT_METRES,
          color: "#ffce7c",
          displayOnly: true,
        },
        geometry: {
          type: "MultiPolygon",
          coordinates: footprint.map((part) =>
            part.map((path) => {
              const points = path.map(project);
              const first = points[0],
                last = points.at(-1)!;
              if (first[0] !== last[0] || first[1] !== last[1])
                points.push(first);
              return points;
            }),
          ),
        },
      });
      const ring = room.ringsFeet[0];
      rims.features.push({
        type: "Feature",
        properties: {
          key,
          levelId: room.levelId,
          lowerLevelId: p.levelId,
          base: p.recessTop,
        },
        geometry: {
          type: "MultiLineString",
          coordinates: [[...ring, ring[0]].map(project)],
        },
      });
    } catch {
      // An unusable contour cannot establish a partial flight.
    }
  }
  return result;
}
