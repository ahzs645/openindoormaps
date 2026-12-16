import {
  verified,
  sha,
  sourceHash,
  arcHash,
  arcs,
  positions,
  data,
  write,
  proposalPath,
} from "./source";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { projectRoutingGraph } from "../../../app/indoor-project/routing-graph";
import { hallwayRouteEndpoints } from "../../../app/indoor-project/route-endpoints";
import { createNativeDoorApproachQuery } from "../../../app/indoor-project/native-door-approach";
import { nativeRoomDoorJunction } from "../../../app/indoor-project/native-room-door-junction";
import { nativeDoorClearOpening } from "../../../app/indoor-project/native-door-clear-opening";
import {
  nativeRationalOverlay,
  rational,
} from "../../../app/indoor-project/native-rational-overlay";
import { projectStatedTwoFootWalkingVolume } from "../../../app/indoor-project/native-stepped-stair-v2-walking-volume";
import { createTwoFootCorridorSupport } from "../../../app/indoor-project/corridor-guide-support";
import {
  nativeCirculationCells,
  nativeCirculationExactCellParts,
} from "../../../app/indoor-project/native-circulation";
import { nativeRoomIdentityRings } from "../../../app/indoor-project/native-floor-opening-ownership";
import { nativeRoutingAccessZonesAt } from "../../../app/indoor-project/native-routing-access-zones";
import { createDoorPassageQuery } from "../../../app/indoor-project/route-passages";
import { createNativeFloorHoleQuery } from "../../../app/indoor-project/walking-support";
import { createIndoorExclusionQuery } from "../../../app/indoor-project/indoor-exclusions";
import { proveSeam } from "./seams";
import type { SharedGuidePoint as Point } from "../../../app/indoor-project/shared-corridor-guides";
const raw = readFileSync(proposalPath);
assert.equal(
  sha(raw),
  "0c8e20a21737b8b0115cf5732c2cc36664dd70373f04ecdd811c9819660d212b",
);
const original: {
  key: string;
  departVertex?: string;
  arriveVertex?: string;
}[] = JSON.parse(raw.toString());
verified(() => {
  const graph = projectRoutingGraph(data, "public");
  const doors = createNativeDoorApproachQuery(data),
    passages = createDoorPassageQuery(data),
    holes = createNativeFloorHoleQuery(data),
    outside = createIndoorExclusionQuery(data);
  const nodes = new Map(data.nodes.map((n) => [n.id, n]));
  const edges = new Map(data.edges.map((e) => [e.id, e]));
  const cells = nativeCirculationCells(data);
  const anchors = new Map<string, Set<string>>();
  const key = (n: string, c: string) =>
    JSON.stringify([nodes.get(n)!.roomKey, nodes.get(n)!.levelId, c]);
  for (const arc of arcs) {
    const [id, loc] = JSON.parse(arc.f);
    const edge = edges.get(arc.e);
    if (
      !loc ||
      !nodes.has(id) ||
      !edge?.nativeCellId ||
      ![edge.from, edge.to].includes(id)
    )
      continue;
    const [cell, ...point] = JSON.parse(loc);
    if (
      cell !== edge.nativeCellId ||
      JSON.stringify(positions.get(arc.f)) !== JSON.stringify(point)
    )
      continue;
    if (
      ![edge.from, edge.to].every((a) =>
        graph.adjacency
          .get(a)
          ?.some(
            (l) =>
              l.edge.id === edge.id &&
              !l.blockers.length &&
              !l.passages.length &&
              !l.requiredRooms.length,
          ),
      )
    )
      continue;
    const k = key(id, cell);
    if (!anchors.has(k)) anchors.set(k, new Set());
    anchors.get(k)!.add(arc.f);
  }
  const branches = [];
  const support = new Map<
    string,
    ReturnType<typeof createTwoFootCorridorSupport>
  >();
  // Never let a directory endpoint become a shortcut through a room.
  // Give it a private leaf outside its own measured doorway.
  for (const stop of original) {
    const r = graph.records.get(stop.key);
    if (
      stop.arriveVertex ||
      stop.departVertex ||
      !r?.walkable ||
      r.access === "staff" ||
      r.circulation ||
      r.stair
    )
      continue;
    const to = hallwayRouteEndpoints(data, graph, r, false, true);
    const from = hallwayRouteEndpoints(data, graph, r, true, true);
    for (const { nodeId, entrance } of from) {
      const n = nodes.get(nodeId);
      if (
        !n ||
        !entrance?.entranceEdgeId ||
        !to.some(
          (o) =>
            o.nodeId === nodeId &&
            o.entrance?.entranceEdgeId === entrance.entranceEdgeId,
        )
      )
        continue;
      const room = graph.records.get(n.roomKey),
        door = edges.get(entrance.entranceEdgeId);
      const d = data.doors?.find((d) => d.id === entrance.entranceEdgeId);
      if (
        !room?.circulation ||
        !room.walkable ||
        room.access === "staff" ||
        room.stair ||
        !door?.enabled ||
        door.kind !== "door" ||
        d?.state !== "connected" ||
        !d.normalFeet ||
        !d.footprintFeet ||
        !d.hostWallNativeElementId ||
        door.nativeElementId !== d.nativeElementId ||
        d.levelId !== n.levelId
      )
        continue;
      const other = door.from === nodeId ? door.to : door.from;
      if (nodes.get(other)?.roomKey !== r.key) continue;
      const walks = (id: string) =>
        data.edges.filter(
          (e) =>
            e.enabled &&
            e.kind === "walk" &&
            e.nativeCellId &&
            (e.from === id || e.to === id),
        );
      const owners = new Set(walks(other).map((e) => e.nativeCellId));
      const otherCell =
        owners.size === 1 ? cells.find((c) => owners.has(c.id)) : undefined;
      const z = n.pointFeet[2];
      for (const cellId of new Set(walks(nodeId).map((e) => e.nativeCellId!))) {
        const cell = cells.find((c) => c.id === cellId);
        const incident = walks(nodeId).find(
          (e) =>
            e.nativeCellId === cellId &&
            graph.adjacency
              .get(nodeId)
              ?.some((l) => l.edge.id === e.id && !l.blockers.length),
        );
        if (
          !cell ||
          !incident ||
          cell.elevationFeet !== z ||
          !cell.roomKeys.includes(n.roomKey)
        )
          continue;
        const face = nativeCirculationExactCellParts(data, cell);
        if (!face?.length) continue;
        const half = doors(incident, new Set([nodeId]))
          .filter((v) => v.z === z)
          .flatMap((v) => v.exactParts ?? []);
        if (!support.has(cellId))
          support.set(cellId, createTwoFootCorridorSupport(face, z));
        const fits = support.get(cellId)!;
        const compare = (id: string) =>
          Math.hypot(
            n.pointFeet[0] - positions.get(id)![0],
            n.pointFeet[1] - positions.get(id)![1],
          );
        const candidates = [...(anchors.get(key(nodeId, cellId)) ?? [])]
          .sort((u, v) => compare(u) - compare(v))
          .slice(0, 12);
        for (const target of candidates) {
          const p = positions.get(target)!;
          const dist = compare(target);
          if (dist < 0.1 || dist > 35 || p[2] !== z) continue;
          const points: Point[] = [n.pointFeet, p];
          if (
            passages(n.levelId, points).length ||
            outside(points).length ||
            holes(points).length
          )
            continue;
          const xy = points.map(([x, y]): [number, number] => [x, y]);
          const parts = [...half];
          if (!fits(xy, parts)) {
            if (!half.length || !otherCell) continue;
            const aperture =
              nativeDoorClearOpening(data, d, z) ?? d.footprintFeet;
            parts.push(
              ...nativeRoomDoorJunction(
                data,
                aperture,
                d.normalFeet,
                cell,
                otherCell,
                true,
              ),
            );
            if (!fits(xy, parts)) {
              const gap = proveSeam(data, cell, face, parts, points);
              if (!gap.length || !fits(xy, [...parts, ...gap])) continue;
            }
          }
          const body = [
            [
              projectStatedTwoFootWalkingVolume(
                points[0],
                points[1],
                rational(z),
                rational(z),
                6,
              ).unclippedStatedStripFeet,
            ],
          ];
          const x0 = Math.min(points[0][0], p[0]) - 2,
            y0 = Math.min(points[0][1], p[1]) - 2,
            x1 = Math.max(points[0][0], p[0]) + 2,
            y1 = Math.max(points[0][1], p[1]) + 2;
          const masks = data.records
            .filter(
              (r) =>
                Math.abs(r.elevationFeet - z) < 0.05 &&
                (!r.walkable ||
                  r.stair ||
                  !r.circulation ||
                  r.access === "staff"),
            )
            .map((r) => nativeRoomIdentityRings(data, r))
            .filter(
              (g) =>
                g[0]?.length &&
                !g[0].every((a) => a[0] < x0) &&
                !g[0].every((a) => a[0] > x1) &&
                !g[0].every((a) => a[1] < y0) &&
                !g[0].every((a) => a[1] > y1),
            );
          if (
            masks.length &&
            nativeRationalOverlay("intersection", body, masks).length
          )
            continue;
          if (
            nativeRoutingAccessZonesAt(data, z).some(
              (t) =>
                nativeRationalOverlay("intersection", body, t.parts).length,
            )
          )
            continue;
          branches.push({
            key: r.key,
            from: JSON.stringify(["hallway-entrance", r.key, door.id]),
            to: target,
            door: door.id,
            terminal: nodeId,
            cell: cellId,
            level: n.levelId,
            points,
            metres: dist * data.alignment.horizontalMetresPerFoot,
          });
          break;
        }
      }
    }
  }
  write("branches", { sourceHash, arcHash, branches });
  console.log("Checked leaves", branches.length);
});
