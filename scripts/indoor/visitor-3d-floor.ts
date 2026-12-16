import { coordinateDepth } from "../../app/indoor-project/visitor-3d-floor";
import { precisionSurfaceUnionGeometry } from "../../app/indoor-project/precision-surface-union";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import type { IndoorDataset } from "../../app/indoor-project/contract";
import type { PreparedFloor } from "../../app/indoor-project/prepared-floor";
import type {
  ProgressiveShell,
  ProgressiveOverview,
  ProgressivePresentationContext,
} from "../../app/indoor-project/progressive-delivery";
import type { VisitorDetails } from "../../app/indoor-project/visitor-3d-details";
import type { Visitor3dFloor } from "../../app/indoor-project/visitor-3d-floor";
import { mapDrawingFeatures } from "../../app/indoor-project/map-drawing-features";
import {
  closedRoomBlocks,
  visitorWallViews,
  recessedAreas,
} from "../../app/indoor-project/room-block-view";
import { visitorRoomSurfaces } from "../../app/indoor-project/visitor-room-surfaces";
import { nativeSurfacePerimeters } from "../../app/indoor-project/native-surface-perimeters";
import {
  lectureRoomDetails,
  fittedLectureSurfaces,
} from "../../app/indoor-project/lecture-room-details";
import { solidRoomGaps } from "../../app/indoor-project/solid-room-gaps";
import { simplifiedBlockSurfaces } from "../../app/indoor-project/block-silhouette";
import { campusSilhouette } from "../../app/indoor-project/campus-silhouette";

const empty = { type: "FeatureCollection" as const, features: [] };
type Shapes = FeatureCollection<MultiPolygon>;
function combine(a: Shapes, b: Shapes): Shapes {
  return {
    type: "FeatureCollection",
    features: [...a.features, ...b.features],
  };
}

// Same per-feature exact union as the precision surface worker. Leave
// the original hit collections and the separately computed sides intact.
function paint<T extends MultiPolygon | Polygon>(
  source: FeatureCollection<T>,
): FeatureCollection<T> {
  return {
    ...source,
    features: source.features.map((f) =>
      f.properties?.nativeFloor === true ||
      f.geometry.type !== "MultiPolygon" ||
      f.geometry.coordinates.length <= 1
        ? f
        : { ...f, geometry: precisionSurfaceUnionGeometry(f.geometry) as T },
    ),
  };
}

// Match the progressive page's native 3D mode, including the separate
// ramp context, source treads, solid theatre dividers and exact pick shapes.
export function compileDrawing(
  shell: ProgressiveShell,
  source: PreparedFloor,
  context: ProgressivePresentationContext,
  overview: ProgressiveOverview,
  details: VisitorDetails,
): Visitor3dFloor {
  if (!shell.display.nativeIndoorEnvelopes)
    throw new Error("Native floors required");
  const { presentation } = source;
  const { display } = presentation;
  const { records, doorFootprints } = display;
  const data: IndoorDataset = {
    format: "reviter-indoor",
    version: 1,
    generator: "reviter/indoor-pipeline-1",
    source: shell.source,
    alignment: shell.alignment,
    nativeLevels: shell.nativeLevels,
    floors: shell.floors,
    records,
    edges: context.rampEdges,
    nodes: context.rampNodes,
    rampDisplay: context.rampDisplay,
    walls: [],
    issues: [],
    report: shell.report,
    walkingSupport: details.walkingSupport,
    doors: details.doors,
    stairDisplay: {
      generator: "reviter/native-stair-display-1",
      version: 1,
      sourceModelSha256: shell.source.modelSha256,
      flights: [],
      sourceFlights: details.seating,
    },
  };
  const lower = recessedAreas(
    source.stairCutAreas,
    records,
    data,
    source.stairCutRooms,
  );
  const areas = visitorRoomSurfaces(lower.areas, false);
  const edges = nativeSurfacePerimeters(data, areas);
  const lecture =
    lower.drops.size > 0 ? lectureRoomDetails(data, lower.areas) : undefined;
  const walls = visitorWallViews(context.extrusionWalls, source.stairCutAreas, {
    lines: edges,
    doors: doorFootprints,
    rims: lecture?.rims,
    insets: lecture?.insets,
  });
  const fitted = lecture?.covers.features.length
    ? fittedLectureSurfaces(lecture, walls.roomOutlines)
    : undefined;
  const solid = fitted
    ? solidRoomGaps(fitted.solid, walls.exterior)
    : undefined;
  const pick = closedRoomBlocks(source.stairCutRooms, records);
  const blocks = simplifiedBlockSurfaces(data, pick, doorFootprints);
  const drawing = {
    areas: paint(mapDrawingFeatures(areas)),
    blocks: paint(mapDrawingFeatures(blocks)),
    areaEdges: mapDrawingFeatures(edges),
    blockEdges: mapDrawingFeatures(nativeSurfacePerimeters(data, blocks)),
    walls: combine(walls.exterior, walls.panels),
    theatres:
      solid && fitted
        ? {
            solid: paint(solid.rooms),
            steps: paint(fitted.steps),
            solidWalls: combine(solid.walls, walls.panels),
          }
        : undefined,
    drops: [...lower.drops],
    buildings: campusSilhouette(data, source.stairCutAreas),
  };
  // The 3D tint layer needs no audit metadata or room membership lists.
  // Keep all properties on the original geographic hit surfaces.
  const tint = {
    ...presentation.overviewGeometry,
    features: presentation.overviewGeometry.features.map((f) => ({
      ...f,
      properties: {
        circulation: f.properties?.circulation,
        building: f.properties?.building,
      },
    })),
  };
  const floor: PreparedFloor = {
    presentation: {
      display: {
        records,
        labels: mapDrawingFeatures(display.labels),
        areas: mapDrawingFeatures(display.areas),
        walls: empty,
        exposedWalls: empty,
        roomBlocks: empty,
        doorFootprints: mapDrawingFeatures(doorFootprints),
        doorMarkers: empty,
        uncutSurfaces: display.uncutSurfaces,
        lowerRooms: mapDrawingFeatures(display.lowerRooms),
        lowerWalls: mapDrawingFeatures(display.lowerWalls),
        lowerOpenings: mapDrawingFeatures(display.lowerOpenings),
      },
      simpleWalls: empty,
      visitorWalls: empty,
      simpleRooms: empty,
      simpleDoors: empty,
      simpleAreas: empty,
      nativeWindowPlanWalls: { exposed: empty, simple: empty, visitor: empty },
      nativeStairs: empty,
      nativeWindows: empty,
      overviewGeometry: tint,
      overviewLabels: presentation.overviewLabels,
    },
    physicalGround: empty,
    assumedRoomBlocks: empty,
    hallwayPaths: empty,
    pathConnections: empty,
    stairCutAreas: mapDrawingFeatures(areas),
    stairCutRooms: mapDrawingFeatures(pick),
    nativeStairKeys: source.nativeStairKeys,
    stairSurroundKeys: source.stairSurroundKeys,
    selectionAreas: mapDrawingFeatures(source.selectionAreas),
    nativeStairs: mapDrawingFeatures(source.nativeStairs),
  };
  return {
    drawing,
    floor,
    context: { ...context, extrusionWalls: empty, visitorLabels: empty },
    overview,
  };
}

export function encodeDrawing(input: unknown) {
  const geometries: unknown[] = [];
  const ids = new Map<string, number>();
  const points: number[][] = [];
  const index = new Map<number, Map<number, number>>();
  const topology: number[] = [];
  let last = 0;
  function write(n: number) {
    while (n > 127) {
      topology.push((n & 127) | 128);
      n >>>= 7;
    }
    topology.push(n);
  }
  function pack(v: unknown, depth: number) {
    if (!Array.isArray(v)) throw new Error("Invalid coordinates");
    if (depth) {
      write(v.length);
      for (const nested of v) pack(nested, depth - 1);
      return;
    }
    const [x, y] = v;
    if (v.length !== 2 || !Number.isFinite(x) || !Number.isFinite(y))
      throw new Error("Expected geographic pair");
    let ys = index.get(x);
    if (!ys) {
      ys = new Map();
      index.set(x, ys);
    }
    let i = ys.get(y);
    if (i === undefined) {
      i = points.length;
      points.push(v);
      ys.set(y, i);
    }
    const delta = i - last;
    last = i;
    write(((delta << 1) ^ (delta >> 31)) >>> 0);
  }
  const body = JSON.stringify(input, (_key, value) => {
    if (value?.type !== "FeatureCollection") return value;
    const features = (value as FeatureCollection).features.map((f) => {
      if (!("coordinates" in f.geometry))
        throw new Error("Unexpected feature geometry");
      const key = JSON.stringify(f.geometry);
      let id = ids.get(key);
      if (id === undefined) {
        id = geometries.length;
        ids.set(key, id);
        pack(f.geometry.coordinates, coordinateDepth(f.geometry.type));
        geometries.push({ ...f.geometry, coordinates: undefined });
      }
      return { ...f, geometry: id };
    });
    return { ...value, features };
  });
  const n = points.length;
  const head = Buffer.alloc(8 + n * 16),
    pair = Buffer.alloc(16);
  head.writeUInt32LE(n);
  head.writeUInt32LE(topology.length, 4);
  for (let i = 0; i < n; i++) {
    pair.writeDoubleLE(points[i][0]);
    pair.writeDoubleLE(points[i][1], 8);
    for (let j = 0; j < 16; j++) head[8 + j * n + i] = pair[j];
  }
  return Buffer.concat([
    head,
    Buffer.from(topology),
    Buffer.from(
      '{"geometries":' + JSON.stringify(geometries) + ',"body":' + body + "}",
    ),
  ]);
}
