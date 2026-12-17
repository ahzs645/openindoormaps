import {
  floorJourney as projectFloor,
  projectOpenIndoorPoint,
  type IndoorDrawing,
  type IndoorLabel,
} from "../indoor-project/vendor/geo-toolkit/indoor/index.js";
import type { CentralPath } from "./solve";
import {
  campusFloorForLevels,
  type CampusFloor,
} from "../indoor-project/campus-link";
import scene from "./scene/scene.json";

export type Label = IndoorLabel;
export type SceneData = IndoorDrawing;

export function floorOf(level: number): CampusFloor {
  const f = campusFloorForLevels([level]);
  if (!f) throw new Error("Unsupported route floor");
  return f;
}
export function routePoint(p: number[], floor: CampusFloor) {
  return projectOpenIndoorPoint(p, scene.transform, scene.floors[floor].datum);
}
export const projection = { floorOf, project: routePoint };
export function floorJourney(path: CentralPath, floor: CampusFloor) {
  return projectFloor(path, floor, projection);
}

export { decodeOpenIndoorDrawing as decodeScene } from "../indoor-project/vendor/geo-toolkit/indoor/index.js";
