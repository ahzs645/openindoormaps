import {
  BookOpen,
  BriefcaseBusiness,
  Coffee,
  DoorOpen,
  GraduationCap,
  MapPin,
  Plus,
  Users,
} from "lucide-react";
import type { VenueFloorStack } from "../types/location";
import { type POIFeature, IndoorGeocoder } from "../utils/indoor-geocoder";
import { poiFromFeature } from "../utils/poi";
import {
  CAMPUS_SOURCE,
  type CampusFloor,
  type CampusProfile,
} from "../indoor-project/campus-link";
import {
  requestCampusPath,
  centralStepInstructions,
  toCentralRoute,
} from "../indoor-project/central-routing";
import {
  campusAccessReminder,
  campusFilterNote,
  loadCampusFilters,
} from "../indoor-project/campus-filters";
import { loadExcludedStairs } from "../indoor-project/stair-exclusions";
import type { IndoorDataset } from "../indoor-project/contract";
import { floorOf } from "./scene-data";
import type { CentralPath } from "./solve";
import places from "./scene/places.json";
import info from "./scene/scene.json";
import directory from "./directory.json";

export const floors: CampusFloor[] = ["4", "3", "2", "1", "B"];
export const levelOf = (floor: string) => (floor === "B" ? 0 : Number(floor));
export const floorTitle = (level: number) =>
  level === 0 ? "Basement" : "Floor " + level;
export const floorAt = (level: number) =>
  floors.find((f) => levelOf(f) === level) ?? "1";
export const profiles = [
  { value: "walk", label: "Walking" },
  { value: "nosteps", label: "Avoid steps" },
  { value: "strict", label: "Step and clearance checks" },
] as const;
export const profileOf = (value: string | null) =>
  profiles.find((p) => p.value === value)?.value ?? "walk";

const groups = [
  {
    name: "Study & teaching",
    Icon: GraduationCap,
    match: /classroom|seminar|teaching|lectur|study|lab\b|theatre|computer/i,
  },
  {
    name: "Food & coffee",
    Icon: Coffee,
    match: /dining|cafe|food|coffee|restaurant|cafeteria/i,
  },
  {
    name: "Washrooms",
    Icon: Users,
    match: /washroom|toilet|all gender|shower/i,
  },
  {
    name: "Campus services",
    Icon: BookOpen,
    match: /bookstore|library|service|reception|lounge|centre/i,
  },
  {
    name: "Offices",
    Icon: BriefcaseBusiness,
    match: /office|meeting|administration/i,
  },
  {
    name: "Entrances & lifts",
    Icon: DoorOpen,
    match: /elevator|lift|stair|entrance|vestibule|ramp/i,
  },
  { name: "Other places", Icon: MapPin, match: /.*/ },
];
export const homeCategories = [
  ...groups.slice(0, -1),
  { name: "See All", Icon: Plus },
];
if (directory.graph !== info.graph || directory.items.length !== places.length)
  throw new Error("Incompatible campus directory");
const features: POIFeature[] = places.map(({ floor, label, number }, id) => {
  const [title, building, x, z] = directory.items[id];
  const name = String(title);
  const category = groups.find((group) => group.match.test(name))!.name;
  const suite = ["06-370", "06-372", "06-376"].includes(number);
  const description = suite ? name + " · Near the NUGSS suite" : name;
  return {
    type: "Feature",
    geometry: {
      type: "Point",
      coordinates: [Number(x) / 1000, Number(z) / 1000],
    },
    properties: {
      id,
      name: label,
      building_id: String(building),
      floor: levelOf(floor),
      type: "room",
      metadata: {
        building_name: "Building " + building,
        floor_name: floorTitle(levelOf(floor)),
        direct_category_ids: [category],
        category,
        description,
        search_label: description,
        keywords: [
          description,
          category,
          "Building " + building,
          ...(["07-301", "07-312"].includes(number)
            ? ["cafeteria", "café", "cafe"]
            : []),
        ],
      },
    },
  };
});
export const campus = {
  data: {
    pois: { type: "FeatureCollection" as const, features },
    categories: groups.map(({ name }) => ({
      id: name,
      name,
      color: "#00629d",
    })),
  },
  mapConfig: {
    floorNames: Object.fromEntries(
      floors.map((f) => [levelOf(f), floorTitle(levelOf(f))]),
    ),
  },
};
export const destinations = features.map((feature) => poiFromFeature(feature));
const byKey = new Map(places.map((p, i) => [p.key, destinations[i]]));
export const destination = (key: string | null) =>
  key ? (byKey.get(key) ?? null) : null;
export function pickRoom(number: string, floor: CampusFloor) {
  const target = info.duplicateTargets.find(
    (t) => t.number === number && t.floor === floor,
  );
  if (target) return destination(target.key);
  return destinations[
    places.findIndex((p) => p.number === number && p.floor === floor)
  ];
}
export const example = {
  from: pickRoom("08-155", "1")!,
  to: pickRoom("10-1060", "1")!,
};
class CampusGeocoder extends IndoorGeocoder {
  override getAutocompleteResults(query: string, max = 8) {
    const exact = destinations.filter(
      (p) => p.name.toLowerCase() === query.trim().toLowerCase(),
    );
    return [
      ...exact,
      ...super
        .getAutocompleteResults(query, max)
        .filter((p) => !exact.some((x) => x.id === p.id)),
    ].slice(0, max);
  }
  override indoorGeocodeInput(query: string) {
    const matches = this.getAutocompleteResults(query);
    if (
      matches.length === 1 ||
      matches[0]?.name.toLowerCase() === query.trim().toLowerCase()
    )
      return matches[0];
    throw new Error("Select a location from the results.");
  }
}
export const geocoder = new CampusGeocoder(features);
const stack = (
  id: string,
  name: string,
  shortName: string,
): VenueFloorStack => {
  const available = floors.filter((f) =>
    destinations.some(
      (p) => p.floor === levelOf(f) && (id === "all" || p.buildingId === id),
    ),
  );
  return {
    id,
    name,
    shortName,
    defaultFloor: available.includes("1") ? 1 : levelOf(available.at(-1)!),
    floors: available.map((f) => {
      const level = levelOf(f);
      return {
        id: id + "-" + f,
        name: floorTitle(level),
        shortName: f,
        level,
        bounds: [],
      };
    }),
  };
};
export const stacks = [
  stack("all", "UNBC campus", "U"),
  ...[...new Set(destinations.map((p) => p.buildingId!))]
    .sort()
    .map((id) => stack(id, "Building " + id, id)),
];

export function campusInstructions(
  path: CentralPath,
  from: string,
  to: string,
) {
  const levels = [...new Set(path.nodes.map((n) => n.levelId))];
  // The worker has already solved this path. Supply a local, empty
  // instruction context for the common turn formatter, never for routing.
  // Its camera uses pointsFeet, so no private GIS registration is needed.
  const data: IndoorDataset = {
    format: "reviter-indoor",
    version: 1,
    generator: "reviter/indoor-pipeline-1",
    source: { modelFileName: "", ...CAMPUS_SOURCE },
    alignment: {
      horizontalMetresPerFoot: 0.3048,
      verticalMetresPerFoot: 0.3048,
      originFeet: [0, 0, 0],
      originGeographic: [0, 0],
      rotationRadians: 0,
      projectionLatitude: 0,
      rmsMetres: 0,
      referenceCount: 0,
    },
    floors: floors.map((f) => ({
      id: f,
      elevationFeet: info.floors[f].datum,
      levelIds: levels.filter((n) => floorOf(n) === f),
      name: floorTitle(levelOf(f)),
    })),
    nativeLevels: [],
    records: [],
    nodes: [],
    walls: [],
    edges: [],
    issues: [],
    report: {
      recordCount: 0,
      routableArrivals: 0,
      components: 0,
      largestComponentArrivals: 0,
      unmatchedDoors: 0,
      cellSizeFeet: 0,
      omittedSourceLabels: 0,
    },
  };
  return centralStepInstructions(data, toCentralRoute(data, path), from, to);
}

export async function campusDirections(
  from: number,
  to: number,
  mode: CampusProfile,
  signal: AbortSignal,
) {
  const filters = loadCampusFilters();
  const result = await requestCampusPath(
    places[from].key,
    places[to].key,
    mode,
    loadExcludedStairs(CAMPUS_SOURCE.modelSha256),
    signal,
    filters,
  );
  if ("error" in result) throw new Error(result.error);
  const { path } = result;
  const instructions = campusInstructions(
    path,
    places[from].label,
    places[to].label,
  );
  if (instructions.length === 0)
    throw new Error("Unable to prepare directions for this trip.");
  const warnings = [
    ...new Set([
      ...path.warnings,
      campusFilterNote(mode, filters),
      campusAccessReminder,
    ]),
  ].filter((s): s is string => !!s);
  return { path, instructions, warnings, metres: path.metres };
}
