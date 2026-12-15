import type { FeatureCollection, LineString, Point } from "geojson";
import { campusFloorForLevels, matchesCampusSource } from "./campus-link";
import preview from "./campus-hallways.json";
import manifest from "../campus-map/manifest.json";
import adjustedLevels from "../campus-map/arrival-planes.json";
import type { IndoorDataset, IndoorRecord } from "./contract";
import { geographicPoint } from "./routing";

/** Display only. No native room, guide, edge, access or route is changed. */
export function supportsCampusHallways(data: IndoorDataset): boolean {
  return (
    preview.graphSha256 === manifest.graph &&
    matchesCampusSource(preview.source) &&
    matchesCampusSource(data?.source) &&
    data.boundaryPatchState?.regenerated !== false &&
    data.doorAperturePatchState?.regenerated !== false
  );
}

const anchors = new Map(preview.anchors.map((stop) => [stop.key, stop]));

/** Camera target for a central stop without a native map position.
 * A landing has its own arrival, distinct from the end of the stair flight.
 * Never substitute an adjacent door, another plane, or the nearest marker. */
export function campusStopPoint(
  data: IndoorDataset,
  record: Pick<IndoorRecord, "key" | "levelId">,
): [number, number] | undefined {
  if (!supportsCampusHallways(data)) return;
  const anchor = anchors.get(record.key);
  if (anchor?.levelId !== record.levelId) return;
  return geographicPoint(data, anchor.point);
}

const arrivals = new Map(preview.arrivals.map((row) => [row.key, row]));
const arrivalLevels = new Map(Object.entries(adjustedLevels));

export type CampusArrival = {
  levelId: number;
  position: [number, number];
  door: number | null;
  label: string;
};

/** Camera choices only. Do not average two theatre doors or transfer the
 * source room's lower elevation to a raised corridor arrival. */
export function campusArrivalChoices(
  data: IndoorDataset,
  record: Pick<IndoorRecord, "key" | "levelId">,
): CampusArrival[] {
  if (!supportsCampusHallways(data)) return [];
  const row = arrivals.get(record.key);
  if (
    !row ||
    row.sourceLevelId !== record.levelId ||
    row.levelId !== (arrivalLevels.get(record.key) ?? record.levelId)
  )
    return [];
  const choices = row.points.map(({ door, point }) => ({
    levelId: row.levelId,
    position: geographicPoint(data, point),
    door,
    label: door === null ? "Stair approach" : "Door " + door,
  }));
  // Use geographic north, regardless of how the user rotates the plan.
  if (choices.length === 2) {
    choices.sort((a, b) => b.position[1] - a.position[1]);
    for (const [i, item] of choices.entries())
      item.label = (i === 0 ? "North" : "South") + " door · " + item.door;
  }
  return choices;
}

export type CampusOverlay = {
  hallwayPaths: FeatureCollection<LineString>;
  pathConnections: FeatureCollection<LineString | Point>;
};

/** The direction is always from this landing toward its opposite endpoint.
 * Native height changes inside one campus floor must never look like storeys.
 */
function landingText(kind: string, from: number, to: number, metres?: number) {
  const floor = campusFloorForLevels([from]);
  const target = campusFloorForLevels([to]);
  const up = metres === undefined ? Number(target) > Number(floor) : metres > 0;
  const direction = up ? "Up" : "Down";
  const distance = Math.abs(metres ?? 0)
    .toFixed(1)
    .replace(/\.0$/, "");
  const movement =
    floor === target
      ? direction + " " + distance + " m on Floor " + floor
      : direction + " to Floor " + target;
  const origin =
    floor === target
      ? up
        ? "lower landing"
        : "upper landing"
      : "Floor " + floor;
  return {
    // At intermediate zoom, distinguish nearby steps and ramps by name.
    // The full floor instruction remains on the pin, on tap and on a route.
    compactLabel:
      floor === target
        ? kind + " · " + direction + " " + distance + " m"
        : movement,
    detail: kind + " · From " + origin + "\n" + movement,
    label: kind + " · " + movement,
    fromLevelId: from,
    toLevelId: to,
    direction,
    sameFloor: floor === target,
  };
}

/** For the opt-in visitor network only. A matching empty scope deliberately
 * returns empty collections so a held or isolated native path cannot leak in.
 * Other projects and mixed campus levels keep their own prepared display.
 */
export function campusHallways(
  data: IndoorDataset,
  levelIds: readonly number[],
  building: string,
  excludedNativeStairIds: readonly number[] = [],
): CampusOverlay | undefined {
  if (!supportsCampusHallways(data) || !campusFloorForLevels(levelIds))
    return undefined;
  const levels = new Set(levelIds);
  const scope = (b: string) => building === "all" || building === b;
  const excluded = new Set(excludedNativeStairIds);
  const project = (p: number[]) => geographicPoint(data, p);
  const hallwayPaths: FeatureCollection<LineString> = {
    type: "FeatureCollection",
    features: [],
  };
  const pathConnections: FeatureCollection<LineString | Point> = {
    type: "FeatureCollection",
    features: [],
  };

  for (const { levelId, buildings, role, warning, lines } of preview.groups) {
    if (!levels.has(levelId) || !buildings.some(scope)) continue;
    for (const line of lines) {
      // Compact records contain the source graph edge ID, then local XY pairs.
      const edgeId = line[0],
        coordinates = [];
      for (let i = 1; i < line.length; i += 2)
        coordinates.push(project([line[i], line[i + 1]]));
      hallwayPaths.features.push({
        type: "Feature",
        id: edgeId,
        properties: { edgeId, levelId, role, ...(warning ? { warning } : {}) },
        geometry: { type: "LineString", coordinates },
      });
    }
  }

  // One pin per physical landing. Inter-floor flights and shafts must never
  // form diagonal paths through another storey's offices in a planar preview.
  for (const stop of preview.stops) {
    if (
      !levels.has(stop.levelId) ||
      !scope(stop.building) ||
      (stop.kind === "stairs" && excluded.has(Number(stop.id)))
    )
      continue;
    const targets = stop.targets
      .map((level) => campusFloorForLevels([level]))
      .sort();
    const text =
      stop.kind === "stairs"
        ? landingText("Stairs", stop.levelId, stop.targets[0])
        : {
            label: "Lift · " + targets.join(", "),
            compactLabel: "Lift · " + targets.join(", "),
            detail:
              "Lift · From Floor " +
              campusFloorForLevels([stop.levelId]) +
              "\nStops at " +
              targets.join(", "),
          };
    pathConnections.features.push({
      type: "Feature",
      id: stop.id + "@" + stop.levelId,
      properties: {
        role: "transition",
        kind: stop.kind,
        connectorId: stop.id,
        edgeId: stop.edgeIds[0],
        edgeIds: stop.edgeIds,
        levelId: stop.levelId,
        ...text,
      },
      geometry: { type: "Point", coordinates: project(stop.point) },
    });
  }

  // Short rises join physical planes within a campus floor. A raw level view
  // gets only its own landing. The combined floor gets the full saved path.
  for (const rise of preview.short) {
    if (rise.kind === "local-steps" && excluded.has(Number(rise.id))) continue;
    const side = rise.levels.findIndex(
      (level, i) => levels.has(level) && scope(rise.buildings[i]),
    );
    if (side === -1) continue;
    const combined = rise.levels.every((level) => levels.has(level));
    const properties = {
      role: "transition",
      kind: rise.kind,
      connectorId: rise.id,
      edgeId: rise.edgeId,
      ...(combined
        ? { fromLevelId: rise.levels[0], toLevelId: rise.levels[1] }
        : { levelId: rise.levels[side] }),
    };
    if (combined)
      hallwayPaths.features.push({
        type: "Feature",
        id: rise.edgeId,
        properties: { ...properties, role: "trunk", heightsFeet: rise.z },
        geometry: { type: "LineString", coordinates: rise.path.map(project) },
      });
    // Show both directions on a shared map. A building or native level
    // selection gets only the landings in scope, with the same path as before.
    for (const [index, levelId] of rise.levels.entries()) {
      if (!levels.has(levelId) || !scope(rise.buildings[index])) continue;
      const target = rise.levels[1 - index];
      const here = index === 0 ? 0 : rise.path.length - 1;
      const there = index === 0 ? rise.path.length - 1 : 0;
      const riseMetres =
        (rise.z[there] - rise.z[here]) * data.alignment.verticalMetresPerFoot;
      pathConnections.features.push({
        type: "Feature",
        id: rise.id + "@" + levelId,
        properties: {
          ...properties,
          edgeIds: [rise.edgeId],
          levelId,
          riseMetres,
          ...landingText(
            rise.kind === "ramp" ? "Ramp" : "Steps",
            levelId,
            target,
            riseMetres,
          ),
        },
        geometry: { type: "Point", coordinates: project(rise.path[here]) },
      });
    }
  }
  return { hallwayPaths, pathConnections };
}
