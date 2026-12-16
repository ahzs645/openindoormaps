import type { CentralPath } from "./solve";
import {
  campusFloorForLevels,
  type CampusFloor,
} from "../indoor-project/campus-link";
import scene from "./scene/scene.json";

export type Label = [text: string, x: number, y: number, z: number];
export type SceneData = {
  positions: Float32Array;
  colors: Uint8Array;
  indices: Uint32Array;
  common: number;
  solidEnd: number;
  labels: Label[];
};

// No project, picking or graph deserialization. Each file contains exactly
// one indexed, pre-coloured campus shell or occupied floor in local metres.
export function decodeScene(bytes: Uint8Array): SceneData {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = (i: number) => view.getUint32(i * 4, true);
  const count = read(1),
    length = read(2),
    common = read(3),
    solidEnd = read(4);
  const start = 5 + count * 4,
    end = (start + length) * 4;
  if (
    read(0) !== 1 ||
    count === 0 ||
    length === 0 ||
    end >= bytes.length ||
    common > solidEnd ||
    solidEnd > length ||
    length % 3 ||
    common % 3 ||
    solidEnd % 3
  )
    throw new Error("Invalid campus drawing");
  const positions = new Float32Array(count * 3);
  const colors = new Uint8Array(count * 3);
  const indices = new Uint32Array(length);
  for (let i = 0; i < count; i++) {
    const rgb = read(5 + 3 * count + i);
    for (let j = 0; j < 3; j++) {
      positions[i * 3 + j] =
        view.getInt32((5 + j * count + i) * 4, true) / 1000;
      colors[i * 3 + j] = (rgb >>> (16 - 8 * j)) & 255;
    }
  }
  let previous = 0;
  for (let i = 0; i < length; i++) {
    previous += view.getInt32((start + i) * 4, true);
    if (previous < 0 || previous >= count)
      throw new Error("Invalid campus triangle");
    indices[i] = previous;
  }
  const labels: Label[] = JSON.parse(
    new TextDecoder().decode(bytes.subarray(end)),
  );
  if (
    !Array.isArray(labels) ||
    labels.some(
      (label) =>
        !Array.isArray(label) ||
        label.length !== 4 ||
        typeof label[0] !== "string" ||
        !label.slice(1).every((n) => Number.isFinite(n)),
    )
  )
    throw new Error("Invalid campus labels");
  return { positions, colors, indices, common, solidEnd, labels };
}

export function floorOf(level: number): CampusFloor {
  const f = campusFloorForLevels([level]);
  if (!f) throw new Error("Unsupported route floor");
  return f;
}
export function routePoint(
  p: number[],
  floor: CampusFloor,
): [number, number, number] {
  const [o, x, y] = scene.transform;
  const axis = (k: number) =>
    o[k] + (x[k] - o[k]) * p[0] + (y[k] - o[k]) * p[1];
  return [
    axis(0),
    (p[2] - scene.floors[floor].datum) * 0.3048 + 0.09,
    -axis(1),
  ];
}
// Never join separated parts of a journey across a different floor.
export function floorJourney(path: CentralPath, floor: CampusFloor) {
  const segments = path.edges.flatMap((e, i) =>
    floorOf(path.nodes[i].levelId) === floor &&
    floorOf(path.nodes[i + 1].levelId) === floor
      ? [e.pointsFeet.map((p) => routePoint(p, floor))]
      : [],
  );
  const stops = path.nodes.flatMap((node, i) => {
    if (floorOf(node.levelId) !== floor) return [];
    const prev = path.nodes[i - 1],
      next = path.nodes[i + 1];
    let label = "";
    if (!prev) label = "A";
    else if (!next) label = "B";
    else if (floorOf(next.levelId) !== floor)
      label = "To " + floorOf(next.levelId);
    else if (floorOf(prev.levelId) !== floor)
      label = "From " + floorOf(prev.levelId);
    return label ? [{ label, point: routePoint(node.pointFeet, floor) }] : [];
  });
  return { segments, stops };
}
