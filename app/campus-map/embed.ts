// This adapter owns the public campus data, native search ranking and workers.
// GeoToolkit owns the directory contract, visitor interaction and scene.
import type { CampusFloor } from "../indoor-project/campus-link";
import {
  openIndoorMapsDirectory,
  renderIndoorGuide,
  type IndoorPlace,
} from "../indoor-project/vendor/geo-toolkit/indoor/index.js";
import { createIndoorVisitor } from "../indoor-project/vendor/geo-toolkit/indoor/rendering.js";
import type { POI } from "../types/poi";
import { createCampusView, campusManifest, drawings } from "./scene-view";
import {
  campusDirections,
  destination,
  destinations,
  example,
  floorAt,
  floors,
  geocoder,
  profiles,
} from "./venue";
import { projection } from "./scene-data";
import places from "./scene/places.json";
import scene from "./scene/scene.json";
import viewportCss from "./scene-viewport.css?inline";

function describe(p: POI): IndoorPlace<CampusFloor> {
  return {
    key: places[p.id].key,
    name: p.name,
    description: p.metadata?.description ?? "",
    building: p.buildingId,
    floor: floorAt(p.floor!),
    local: [p.coordinates[0], p.coordinates[1]],
  };
}
function placeId(key: string) {
  const p = destination(key);
  if (!p) throw new Error("Unknown campus destination.");
  return p.id;
}
const directory = openIndoorMapsDirectory(
  destinations.map((point) => describe(point)),
  places.map((p) => p.number),
  scene.duplicateTargets,
  (query, limit) =>
    geocoder.getAutocompleteResults(query, limit).map((p) => places[p.id].key),
);
export const campus = {
  ...createIndoorVisitor<CampusFloor>({
    directory,
    projection,
    floors,
    initial: "1",
    createView: createCampusView,
    style: viewportCss,
    label: (p) => places[placeId(p.key)].number,
    buildingFloor: drawings.buildingFloor,
    directions: (from, to, profile, signal) =>
      campusDirections(placeId(from), placeId(to), profile, signal),
  }),
  renderIndoorGuide,
  manifest: campusManifest,
  outlineHash: campusManifest.outline,
  profiles,
  example: [describe(example.from), describe(example.to)],
  hasSteps: (floor: CampusFloor) => scene.floors[floor].steps,
};
