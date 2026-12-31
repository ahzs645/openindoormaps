import {
  createIndoorScene,
  type IndoorRoomLabels,
  type IndoorSceneStatus,
} from "../indoor-project/vendor/geo-toolkit/indoor/rendering.js";
import type { CampusFloor } from "../indoor-project/campus-link";
import { projection, type SceneData } from "./scene-data";
import info from "./scene/scene.json";
import {
  createIndoorDrawingProvider,
  runIndoorWorker,
  type IndoorManifest,
} from "../indoor-project/vendor/geo-toolkit/indoor/index.js";
import { campusRevision } from "./revision";
import { stacks, floors, floorAt } from "./venue";
import directory from "./directory.json";
import places from "./scene/places.json";

const urls = import.meta.glob<string>("./scene/*.bin", {
  query: "?url&no-inline",
  import: "default",
  eager: true,
});
const labelColors = new Map(
  info.markers.map(({ floor, number, kind }) => [
    floor + "/" + number,
    info.colors[kind as keyof typeof info.colors],
  ]),
);

// Keep the source assets local. Only serializable public metadata crosses
// the boundary, and the worker checks the encoded bytes before decoding.
if (directory.graph !== campusRevision.revision)
  throw new Error("Campus directory changed");
export const campusManifest: IndoorManifest<CampusFloor> = {
  schemaVersion: 1,
  id: campusRevision.id,
  revision: info.graph,
  axes: "Y-up",
  units: "metres",
  outline: info.outline,
  floors: floors.map((id) => ({ id, sha256: info.floors[id].hash })),
  buildings: stacks
    .filter((s) => s.id !== "all")
    .map((s) => ({
      id: s.id,
      initial: floorAt(s.defaultFloor),
      floors: s.floors.map((f) => floorAt(f.level)),
    })),
};
export const drawings = createIndoorDrawingProvider(
  campusRevision,
  campusManifest,
  {
    async read(floor, hash, signal) {
      const asset = urls["./scene/" + (floor ?? "campus") + ".bin"];
      if (!asset) throw new Error("Missing campus drawing");
      const input = { url: new URL(asset, location.href).href, hash };
      const scene = await runIndoorWorker<typeof input, SceneData | null>(
        () =>
          new Worker(new URL("scene.worker.ts", import.meta.url), {
            type: "module",
          }),
        input,
        signal,
      );
      if (!scene) throw new Error("Missing or invalid campus drawing");
      return scene;
    },
  },
);

export function createCampusView(
  host: HTMLElement,
  initial: CampusFloor,
  notify: (state: IndoorSceneStatus) => void,
  select: (room: string) => void,
  onBuilding: (id: string) => void,
  layout: "overlay" | "docked" = "overlay",
  onOutline?: (drawing: SceneData) => void,
  roomLabels?: IndoorRoomLabels<CampusFloor>,
) {
  return createIndoorScene<CampusFloor>(host, {
    initial,
    layout,
    onOutline,
    onStatus: notify,
    onSelect: select,
    onBuilding,
    floors: info.floors,
    projection,
    loadDrawing: drawings.loadDrawing,
    roomLabels,
    roomNumber: (floor, key) =>
      places.find((p) => p.floor === floor && p.key === key)?.number,
    labelColor: (floor, text) => labelColors.get(floor + "/" + text),
    labels: { scene: "3D campus map", plan: "Simple 2D campus map" },
    bearing: { landscape: -1.19, portrait: -0.16 },
  });
}
export type CampusView = ReturnType<typeof createCampusView>;
export type SceneStatus = IndoorSceneStatus;
