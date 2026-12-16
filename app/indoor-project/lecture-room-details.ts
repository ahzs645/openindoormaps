import pc, { type MultiPolygon as ClipParts } from "polygon-clipping";
import type {
  FeatureCollection,
  MultiLineString,
  MultiPolygon,
  Polygon,
} from "geojson";
import type { RoomOutlines, StaffInset } from "./room-block-view";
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
  const openings = new Map<string, ClipParts>();
  const insets: StaffInset[] = [];
  const result = { tiers, rims, covers, openings, insets };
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
      // Retain the measured lower face as the fallback and as the inner
      // edge of the exposed ledge. The upper room can have its own holes.
      const footprint = p.nativeBoundaryPartsFeet as ClipParts;
      openings.set(
        key,
        room.ringsFeet.slice(1).map((hole) => [hole.map(project)]),
      );
      covers.features.push({
        type: "Feature",
        properties: {
          key,
          levelId: room.levelId,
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
  // A separate staff face can sit on the same lower slab between rooms.
  // Require two distinct, measured lower-door neighbours at one datum.
  if (emitted.size >= 2 && data.doors?.length) {
    for (const { properties: p } of areas.features) {
      if (
        !p?.key ||
        p.access !== "staff" ||
        !p.restricted ||
        p.circulation ||
        !p.nativePhysical ||
        p.boundarySource !== "source-native-face" ||
        p.boundaryReviewRequired ||
        p.placeCount !== 1 ||
        !Number.isFinite(p.base) ||
        p.nativeBoundaryPartsFeet?.length !== 1 ||
        p.nativeBoundaryPartsFeet[0].length !== 1
      )
        continue;
      const neighbours = new Set<string>();
      for (const door of data.doors) {
        if (
          door.levelId !== p.levelId ||
          door.state !== "connected" ||
          !door.footprintFeet?.length ||
          door.roomKeys.length !== 2 ||
          !door.roomKeys.includes(p.key)
        )
          continue;
        for (const key of door.roomKeys)
          if (emitted.has(key)) neighbours.add(key);
      }
      if (neighbours.size < 2) continue;
      const adjacent = rims.features.filter((r) =>
        neighbours.has(r.properties?.key),
      );
      const base = adjacent[0].properties!.base;
      if (
        !adjacent.every(
          (r) =>
            r.properties?.lowerLevelId === p.levelId &&
            r.properties?.base === base,
        )
      )
        continue;
      insets.push({
        key: p.key,
        base,
        lowerCorners: covers.features
          .filter((f) => neighbours.has(f.properties?.key))
          .flatMap((f) => f.geometry.coordinates.flatMap((part) => part[0])),
        lowerBase: p.base,
        lowerLevelId: p.levelId,
        neighbours: [...neighbours],
        ring: p.nativeBoundaryPartsFeet[0][0].map(project),
      });
    }
  }
  return result;
}

// Only simplified 3D room paint uses the joined contour. Do not change
// native treads, areas, hits, portal states or the detailed height view.
export function fittedLectureSurfaces(
  lecture: ReturnType<typeof lectureRoomDetails>,
  outlines: RoomOutlines,
) {
  const stepped = [...lecture.tiers.features];
  const covers = lecture.covers.features.map((cover) => {
    const p = cover.properties!;
    const outline = outlines.get(p.key);
    const lower = cover.geometry.coordinates as ClipParts;
    if (!outline || lower.length !== 1) return cover;
    try {
      const holes: ClipParts = [
        ...lower[0].slice(1).map((hole) => [hole]),
        ...(lecture.openings.get(p.key) ?? []),
      ];
      const top = pc.difference([outline.ring as [number, number][]], holes);
      if (top.length !== 1 || pc.intersection(top, lower).length === 0)
        return cover;
      if (outline.sharedEdges.length > 0) {
        const edge = pc.intersection(
          pc.difference(top, lower),
          pc.union(outline.sharedEdges as ClipParts),
        );
        if (edge.length > 0)
          stepped.push({
            type: "Feature",
            properties: {
              displayOnly: true,
              base: p.base,
              height: p.base + 0.03,
              color: "#b9b9b4",
            },
            geometry: { type: "MultiPolygon", coordinates: edge },
          });
      }
      return { ...cover, geometry: { ...cover.geometry, coordinates: top } };
    } catch {
      return cover;
    }
  });
  // Use flat staff paint at the entrance plane, never an extruded block.
  // Exclude partial fits and overlaps. The lower floor remains untouched.
  for (const inset of lecture.insets) {
    const joined = outlines.get(inset.key);
    if (!joined) continue;
    try {
      const shape = pc.union([joined.ring as [number, number][]]);
      if (
        shape.length !== 1 ||
        shape[0].length !== 1 ||
        pc.difference([inset.ring], shape).length > 0 ||
        covers.some(
          (c) =>
            pc.intersection(shape, c.geometry.coordinates as ClipParts).length,
        )
      )
        continue;
      const z = inset.base + 0.025;
      const levelId = lecture.rims.features.find((f) =>
        inset.neighbours.includes(f.properties?.key),
      )?.properties?.levelId;
      covers.push({
        type: "Feature",
        properties: {
          key: inset.key,
          levelId,
          access: "staff",
          displayOnly: true,
          base: z,
          height: z,
        },
        geometry: { type: "MultiPolygon", coordinates: shape },
      });
    } catch {
      // Leave the measured staff floor visible if its edges cannot be joined.
    }
  }
  return {
    solid: { ...lecture.covers, features: covers },
    steps: { ...lecture.tiers, features: stepped },
  };
}
