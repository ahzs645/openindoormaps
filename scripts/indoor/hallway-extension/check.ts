import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import type { SharedGuidePoint as Point } from "../../../app/indoor-project/shared-corridor-guides";
import {
  verified,
  sha,
  sourceHash,
  arcHash,
  bytes,
  arcs,
  positions,
  old,
  data,
  same,
  write,
  proposalPath,
} from "./source";
import { proveSeam } from "./seams";
import { checkedSpans } from "./spans";
/** Check proposals against the complete physical source. No cached geometry or access
 * result from a different project or a modified source is accepted. */
import { projectRoutingGraph } from "../../../app/indoor-project/routing-graph";
import { hallwayRouteEndpoints } from "../../../app/indoor-project/route-endpoints";
import { indexCorridorRoutingScope } from "../../../app/indoor-project/corridor-routing-scope";
import { createNativeDoorApproachQuery } from "../../../app/indoor-project/native-door-approach";
import { createNativeTransitRefinementPolicy } from "../../../app/indoor-project/native-walk-transit-owners";
import { nativeRoomDoorJunction } from "../../../app/indoor-project/native-room-door-junction";
import { nativeDoorClearOpening } from "../../../app/indoor-project/native-door-clear-opening";
import {
  nativeRationalOverlay,
  rational,
  type NativeRationalParts,
} from "../../../app/indoor-project/native-rational-overlay";
import { projectStatedTwoFootWalkingVolume } from "../../../app/indoor-project/native-stepped-stair-v2-walking-volume";
import {
  createTwoFootCorridorSupport,
  createCorridorGuideSupport,
} from "../../../app/indoor-project/corridor-guide-support";
import {
  nativeCirculationCells,
  nativeCirculationExactCellParts,
} from "../../../app/indoor-project/native-circulation";
import { nativeExactPartsForProposals } from "../../../app/indoor-project/native-exact-planar-topology";
import { createDoorPassageQuery } from "../../../app/indoor-project/route-passages";
import { createNativeFloorHoleQuery } from "../../../app/indoor-project/walking-support";
import { createIndoorExclusionQuery } from "../../../app/indoor-project/indoor-exclusions";
import { corridorGuideLength } from "../../../app/indoor-project/shared-corridor-guides";
const proposals: Record<string, Point[][]> = proposalPath
  ? JSON.parse(readFileSync(proposalPath, "utf8"))
  : {};
verified(() => {
  const graph = projectRoutingGraph(data, "public");
  const scope = indexCorridorRoutingScope(data);
  const eligible = new Set(scope.eligible.map((e) => e.id));
  const doors = createNativeDoorApproachQuery(data),
    passages = createDoorPassageQuery(data),
    holes = createNativeFloorHoleQuery(data),
    outside = createIndoorExclusionQuery(data);
  const nodes = scope.nodes;
  const lobbies = new Set(
    data.connectors
      ?.filter(
        (c) =>
          c.kind === "elevator" &&
          c.reviewedShaft &&
          c.sourceModelSha256 === data.source.modelSha256,
      )
      .flatMap((c) =>
        c.entrances
          .filter(
            (e) =>
              nodes.get(e.nodeId)?.roomKey === e.roomKey &&
              nodes.get(e.nodeId)?.levelId === e.levelId,
          )
          .map((e) => e.roomKey),
      ),
  );
  const clear = (id: string, from: string) =>
    graph.adjacency
      .get(from)
      ?.some(
        (l) =>
          l.edge.id === id &&
          !l.blockers.length &&
          !l.requiredRooms.length &&
          !l.passages.length,
      );
  const candidate = data.edges.filter((e) => {
    if (
      old.has(e.id) ||
      !e.enabled ||
      e.kind !== "walk" ||
      !e.nativeCellId ||
      e.lengthMetres <= 0 ||
      !clear(e.id, e.from) ||
      !clear(e.id, e.to)
    )
      return false;
    const a = nodes.get(e.from)!,
      b = nodes.get(e.to)!;
    if (
      a.levelId !== b.levelId ||
      a.pointFeet[2] !== b.pointFeet[2] ||
      !same(a.pointFeet, e.pointsFeet[0]) ||
      !same(b.pointFeet, e.pointsFeet.at(-1)!)
    )
      return false;
    for (const n of [a, b]) {
      const p = positions.get(JSON.stringify([n.id]));
      if (p && !same(n.pointFeet, p)) return false;
    }
    return (
      eligible.has(e.id) ||
      (a.roomKey === b.roomKey &&
        lobbies.has(a.roomKey) &&
        graph.records.get(a.roomKey)?.stair &&
        [a, b].every((n) => n.kind === "arrival" || n.kind === "portal"))
    );
  });
  const cells = nativeCirculationCells(data);
  const results = [];
  const seams = new Map<string, NativeRationalParts>();
  const tracks = new Map(
    data.edges
      .filter((e) => e.kind === "door")
      .flatMap((e) => [e.from, e.to].map((id) => [id, e] as const)),
  );
  const byDoor = new Map(data.doors?.map((d) => [d.id, d]));

  const shapes: Record<string, unknown> = {};
  const ends: Record<string, unknown> = {};
  const entrances = Object.fromEntries(
    data.records.map((r) => [
      r.key,
      [true, false].map((dep) =>
        hallwayRouteEndpoints(data, graph, r, dep, true).map((a) => [
          a.nodeId,
          a.entrance?.entranceEdgeId,
        ]),
      ),
    ]),
  );
  write("entrances", entrances);
  console.log("checked source, candidate walks", candidate.length);
  for (const cell of cells) {
    const edges = candidate.filter((e) => e.nativeCellId === cell.id);
    if (!edges.length) continue;
    const face = nativeCirculationExactCellParts(data, cell);
    if (!face?.length) continue;
    shapes[cell.id] = nativeExactPartsForProposals(face);
    const checkWithCaps = createTwoFootCorridorSupport(
      face,
      cell.elevationFeet,
    );
    const support = createCorridorGuideSupport(
      face,
      cell.elevationFeet,
      edges,
      doors,
    );
    for (const e of edges) {
      const a = nodes.get(e.from)!,
        b = nodes.get(e.to)!;
      const parts: NativeRationalParts = [];
      for (const node of [a, b]) {
        const half = doors(e, new Set([node.id]))
          .filter((q) => q.z === cell.elevationFeet)
          .flatMap((q) => q.exactParts ?? []);
        ends[node.id] = nativeExactPartsForProposals(half);
        parts.push(...half);
      }
      const transit = createNativeTransitRefinementPolicy(
        data,
        [e],
        e.pointsFeet,
      );
      const cuts: NativeRationalParts = [];
      function caps() {
        for (const n of [a, b]) {
          const key = JSON.stringify([n.id, cell.id]);
          if (!seams.has(key)) {
            seams.set(key, []);
            const edge = tracks.get(n.id),
              d = edge && byDoor.get(edge.id);
            if (
              !edge ||
              !edge.enabled ||
              !d?.normalFeet ||
              !d.footprintFeet ||
              d.state !== "connected" ||
              !d.hostWallNativeElementId ||
              d.nativeElementId !== edge.nativeElementId ||
              d.levelId !== n.levelId
            )
              continue;
            const other = n.id === edge.from ? edge.to : edge.from;
            const peers = new Set(
              data.edges
                .filter(
                  (s) =>
                    s.kind === "walk" &&
                    s.nativeCellId &&
                    s.enabled &&
                    (s.from === other || s.to === other),
                )
                .map((q) => q.nativeCellId),
            );
            const peer = cells.find((c) => peers.has(c.id));
            if (
              peers.size !== 1 ||
              !peer ||
              peer.elevationFeet !== cell.elevationFeet ||
              !cell.roomKeys.includes(n.roomKey) ||
              !peer.roomKeys.includes(nodes.get(other)!.roomKey)
            )
              continue;
            const aperture =
              nativeDoorClearOpening(data, d, cell.elevationFeet) ??
              d.footprintFeet;
            seams.set(
              key,
              nativeRoomDoorJunction(
                data,
                aperture,
                d.normalFeet,
                cell,
                peer,
                true,
              ),
            );
          }
          cuts.push(...seams.get(key)!);
        }
      }
      const z = rational(cell.elevationFeet);
      let tried = false,
        withJunction = false,
        independentlyProven = false;
      function reason(p: Point[]) {
        if (
          p.length < 2 ||
          p.length > 64 ||
          p.some(
            (v) =>
              v.length !== 3 ||
              v[2] !== cell.elevationFeet ||
              !v.every(Number.isFinite),
          ) ||
          !same(p[0], a.pointFeet) ||
          !same(p.at(-1)!, b.pointFeet)
        )
          return "terminal";
        if (p.some((q, i) => i && same(q, p[i - 1]))) return "duplicate";
        if (
          passages(a.levelId, p).length ||
          passages(a.levelId, e.pointsFeet).length
        )
          return "door";
        if (holes(p).length || outside(p).length) return "floor";
        const xy = p.map(([x, y]): [number, number] => [x, y]);
        withJunction = false;
        independentlyProven = false;
        if (!support.edgeSupported(xy, e.from, e.to)) {
          if (!tried) {
            caps();
            tried = true;
          }
          if (!cuts.length || !checkWithCaps(xy, [...parts, ...cuts])) {
            const extra = proveSeam(data, cell, face!, [...parts, ...cuts], p);
            if (
              !extra.length ||
              !checkWithCaps(xy, [...parts, ...cuts, ...extra])
            )
              return "clearance";
            independentlyProven = true;
          }
          withJunction = true;
        }
        if (!eligible.has(e.id)) {
          const treads = data.stairDisplay?.sourceFlights?.flatMap((f) =>
            f.treads
              .filter(
                (t) =>
                  t.elevationFeet > cell.elevationFeet &&
                  t.elevationFeet - (t.thicknessFeet ?? 0) <
                    cell.elevationFeet + 6,
              )
              .map((t) => [t.ringFeet]),
          );
          if (!treads) return "missing stair evidence";
          const body = p
            .slice(1)
            .map((b, i) => [
              projectStatedTwoFootWalkingVolume(p[i], b, z, z, 6)
                .unclippedStatedStripFeet,
            ]);
          if (
            treads.length &&
            nativeRationalOverlay("intersection", body, treads).length
          )
            return "tread";
        }
        if (!transit(p)) return "transit";
        return "ok";
      }
      const paths = [
        ...(proposals[e.id] ?? []),
        [a.pointFeet, b.pointFeet],
        e.pointsFeet,
      ];
      const checked = [];
      for (const p of paths) {
        const status = reason(p);
        checked.push(status);
        if (status === "ok") break;
      }
      const pts =
        checked.at(-1) === "ok" ? paths[checked.length - 1] : undefined;
      results.push({
        id: e.id,
        cell: cell.id,
        from: e.from,
        to: e.to,
        source: e.pointsFeet,
        level: a.levelId,
        lobby: !eligible.has(e.id),
        checked,
        withJunction,
        independentlyProven,
        points: pts,
        metres: pts
          ? corridorGuideLength(pts) * data.alignment.horizontalMetresPerFoot
          : undefined,
      });
    }
    console.log(
      cell.id,
      results.length,
      results.filter((x) => x.points).length,
    );
  }
  assert.equal(results.length, candidate.length);
  write("shapes", shapes);
  write("halves", ends);
  write("checked", {
    sourceHash,
    arcHash,
    cache: sha(bytes),
    proposalHash: proposalPath ? sha(readFileSync(proposalPath)) : null,
    results,
  });
  const spans = checkedSpans(data, graph, positions, arcs, results);
  write("spans", spans);
  console.log("Additional same-hall spans", spans.length);
});
