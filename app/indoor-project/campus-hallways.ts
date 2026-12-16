import type { FeatureCollection, LineString, Point } from "geojson";
import { campusFloorForLevels, matchesCampusSource } from "./campus-link";
import type { ProgressiveShell } from "./progressive-delivery";
import stopKeys from "../campus-map/stops.json";
import preview from "./campus-hallways.json";
import manifest from "../campus-map/manifest.json";
import adjustedLevels from "../campus-map/arrival-planes.json";
import type { IndoorDataset, IndoorRecord } from "./contract";
import { geographicPoint } from "./routing";

/** Display only. No native room, guide, edge, access or route is changed. */
export function supportsCampusHallways(
  data: Pick<
    IndoorDataset,
    "source" | "boundaryPatchState" | "doorAperturePatchState"
  >,
): boolean {
  return (
    preview.graphSha256 === manifest.graph &&
    matchesCampusSource(preview.source) &&
    matchesCampusSource(data?.source) &&
    data.boundaryPatchState?.regenerated !== false &&
    data.doorAperturePatchState?.regenerated !== false
  );
}

const anchors = new Map(preview.anchors.map((stop) => [stop.key, stop]));

type StopSource = Pick<
  IndoorDataset,
  "source" | "nativeLevels" | "boundaryPatchState" | "doorAperturePatchState"
> & { records: readonly { key: string }[] };

const hallStops = new Map(preview.hallStops.map((s) => [s.key, s]));
export const upperHallStops = new Map(
  preview.hallStops.filter((s) => s.upper).map((s) => [s.key, s.number]),
);
const references = new Map(preview.references.map((r) => [r.key, r]));

/** Hints never become routing aliases. Keep the exact source identity even
 * when two labels carry the same printed number on different floors. */
export function campusReference(key: string) {
  return preview.graphSha256 === manifest.graph
    ? references.get(key)
    : undefined;
}
export function campusHallStop(
  key: string,
  data: Pick<StopSource, "nativeLevels">,
) {
  const stop = hallStops.get(key);
  if (!stop || !stopKeys.includes(key)) return;
  const level = data.nativeLevels.find((l) => l.id === stop.levelId);
  if (
    !level ||
    !Number.isFinite(level.elevationFeet) ||
    Math.abs(level.elevationFeet - stop.elevationFeet) > 0.001
  )
    return;
  const anchor = anchors.get(key);
  if (
    anchor?.levelId !== level.id ||
    anchor.point.length !== 2 ||
    !anchor.point.every(Number.isFinite)
  )
    return;
  return stop;
}

// Only add reviewed public hall stops. Endpoints in a controlled corridor
// remain in the separate access review and never enter this host's records.
function hallRecords(data: StopSource): IndoorRecord[] {
  if (!supportsCampusHallways(data)) return [];
  const records: IndoorRecord[] = [];
  for (const key of hallStops.keys()) {
    const stop = campusHallStop(key, data);
    if (!stop || data.records.some((r) => r.key === key)) continue;
    records.push({
      key,
      number: stop.number,
      name: stop.name,
      building: stop.building,
      levelId: stop.levelId,
      elevationFeet: stop.elevationFeet,
      elevationEvidence: stop.upper
        ? "Level hall above 07-239"
        : "Hallway approach only",
      surfaceId: "campus-plane:" + stop.plane,
      circulation: true,
      stair: false,
      access: "unknown",
      walkable: true,
      confidence: 0,
      ringsFeet: [],
      properties: { centralHallStop: true, upperHallStop: stop.upper },
    });
  }
  return records;
}

// These five room numbers mark points in shared halls. Their historical
// department names stay on the source records and in Prepared project.
const sharedAreas = new Map([
  ["rm-1487816-ef5f79f5075f", "08-145"],
  ["rm-1487816-f75f11f50bb7", "08-146"],
  ["rm-1487816-f76297f50bba", "08-149"],
  ["rm-400176-959343fd209c", "08-337"],
  ["rm-402367-69c1390cfefe", "08-436"],
]);

export function campusSharedName(key: string, number: string) {
  return preview.graphSha256 === manifest.graph &&
    sharedAreas.has(key) &&
    sharedAreas.get(key) === number
    ? "Shared hallway"
    : undefined;
}

// Derive names on the central view only. Keep keys, levels, walkability,
// geometry, arrival data and access unchanged, including 08-337.
function centralRecords<T extends ProgressiveShell["records"][number]>(
  records: T[],
): T[] {
  let next = records;
  records.forEach((record, i) => {
    const name = campusSharedName(record.key, record.number);
    if (!name || record.name === name) return;
    if (next === records) next = records.slice();
    next[i] = { ...record, name };
  });
  return next;
}

export function campusNavigationData(data: IndoorDataset): IndoorDataset {
  if (!supportsCampusHallways(data)) return data;
  const added = hallRecords(data);
  const records = centralRecords(data.records);
  let visitor = data.visitor;
  // The normal native chooser gives a curated displayName precedence.
  for (const [key, number] of sharedAreas) {
    const place = visitor?.places[key];
    if (
      !visitor ||
      !place?.displayName ||
      place.displayName === "Shared hallway" ||
      !records.some((r) => r.key === key && r.number === number)
    )
      continue;
    if (visitor === data.visitor)
      visitor = { ...visitor, places: { ...visitor.places } };
    visitor.places[key] = { ...place, displayName: "Shared hallway" };
  }
  if (
    added.length === 0 &&
    records === data.records &&
    visitor === data.visitor
  )
    return data;
  return {
    ...data,
    records: added.length > 0 ? [...records, ...added] : records,
    ...(visitor && { visitor }),
  };
}

export function campusVisitorRecords(
  shell: Pick<ProgressiveShell, "source" | "nativeLevels" | "records">,
): ProgressiveShell["records"] {
  if (!supportsCampusHallways(shell)) return shell.records;
  const added = hallRecords(shell);
  const records = centralRecords(shell.records);
  return added.length > 0 ? [...records, ...added] : records;
}

/** Camera target for a central stop with one matching arrival.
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
  const label =
    "area" in row && typeof row.area === "string" ? row.area : "Stair approach";
  const choices = row.points.map(({ door, point }) => ({
    levelId: row.levelId,
    position: geographicPoint(data, point),
    door,
    label: door === null ? label : "Door " + door,
  }));
  // Name the pair along its strongest geographic axis. Longitude is
  // narrower than latitude here, and the map can be rotated independently.
  if (choices.length === 2) {
    const [a, b] = choices.map((item) => item.position);
    const east = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) * Math.PI) / 360);
    const horizontal = Math.abs(east) > Math.abs(b[1] - a[1]);
    const axis = horizontal ? 0 : 1;
    const names = horizontal ? ["East", "West"] : ["North", "South"];
    choices.sort((u, v) => v.position[axis] - u.position[axis]);
    for (const [i, item] of choices.entries())
      item.label = names[i] + " door · " + item.door;
  }
  return choices;
}

/** When browsing central hallways, locate the actual arrival before the
 * source label. Only pass a dataset for an eligible central endpoint.
 * Standard browsing and places without a matching arrival keep their label. */
export function campusFocusTargets(
  record: Pick<IndoorRecord, "key" | "levelId"> & {
    geographic?: [number, number];
  },
  central?: IndoorDataset,
): CampusArrival[] {
  if (central) {
    const choices = campusArrivalChoices(central, record);
    if (choices.length > 0) return choices;
  }
  const position =
    (central && campusStopPoint(central, record)) ?? record.geographic;
  return position
    ? [{ levelId: record.levelId, position, door: null, label: "" }]
    : [];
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
  measured = false,
  avoidLifts = false,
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
      (stop.kind === "elevator" && avoidLifts) ||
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

  // The checked approaches lie entirely on their own level. Never project
  // the rising flight as an XY shortcut on either floor. A shared landing
  // still needs its path when only one of the adjoining stairs is closed.
  if (measured === true && preview.measured) {
    for (const arm of preview.measured.arms) {
      if (!levels.has(arm.levelId) || !scope(arm.building)) continue;
      const stairIds = arm.stairIds.filter((id) => !excluded.has(Number(id)));
      if (stairIds.length === 0) continue;
      hallwayPaths.features.push({
        type: "Feature",
        id: arm.edgeId,
        properties: {
          role: "trunk",
          measured: true,
          levelId: arm.levelId,
          edgeId: arm.edgeId,
          stairIds,
        },
        geometry: { type: "LineString", coordinates: arm.path.map(project) },
      });
    }
    for (const pin of preview.measured.pins) {
      const { levelId, targetLevelId, connectorId, edgeId, steps } = pin;
      if (
        !levels.has(levelId) ||
        !scope(pin.building) ||
        excluded.has(Number(connectorId))
      )
        continue;
      const text = landingText(steps + " steps", levelId, targetLevelId);
      pathConnections.features.push({
        type: "Feature",
        // A repeated assembly can serve two different floors from one level.
        id: "measured:" + edgeId + "@" + levelId,
        properties: {
          ...text,
          role: "transition",
          kind: "stairs",
          measured: true,
          connectorId,
          edgeId,
          edgeIds: [edgeId],
          levelId,
          steps,
          landingName: pin.name,
          doorIds: pin.doorIds,
          detail: pin.name + "\n" + text.label + "\nCheck access on site",
        },
        geometry: { type: "Point", coordinates: project(pin.point) },
      });
    }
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
          ...(rise.landingName ? { landingName: rise.landingName } : {}),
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
