/** Replay only the changed planar strips against the immutable native model.
 * run a batch directly or keep one data import alive for local iteration. */
import {
  data,
  verified,
  write,
  out,
  proposalPath,
  sourceHash,
  sha,
} from "../hallway-extension/source";
import {
  nativeCirculationCells,
  nativeCirculationExactCellParts,
} from "../../../app/indoor-project/native-circulation";
import { createTwoFootCorridorSupport } from "../../../app/indoor-project/corridor-guide-support";
import { createNativeDoorApproachQuery } from "../../../app/indoor-project/native-door-approach";
import { createNativeFloorHoleQuery } from "../../../app/indoor-project/walking-support";
import { createIndoorExclusionQuery } from "../../../app/indoor-project/indoor-exclusions";
import { createDoorPassageQuery } from "../../../app/indoor-project/route-passages";
import { nativeRoomIdentityRings } from "../../../app/indoor-project/native-floor-opening-ownership";
import { pathwayCirculationOwner } from "../../../app/indoor-project/reviewed-rotunda-role";
import { nativeRoutingAccessZonesAt } from "../../../app/indoor-project/native-routing-access-zones";
import {
  nativeRationalOverlay,
  rational,
  type NativeRationalParts,
} from "../../../app/indoor-project/native-rational-overlay";
import { projectStatedTwoFootWalkingVolume } from "../../../app/indoor-project/native-stepped-stair-v2-walking-volume";
import { reviewedCorridorStripSupported } from "../../../app/indoor-project/native-public-corridor-strip";
import { projectRoutingGraph } from "../../../app/indoor-project/routing-graph";
import { readFileSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
type P = [number, number, number];
type Request = [string, P, P, string[], string];
const cells = new Map(nativeCirculationCells(data).map((c) => [c.id, c]));
const levels = new Map(data.nativeLevels.map((l) => [l.elevationFeet, l.id]));
const nodes = new Map(data.nodes.map((n) => [n.id, n]));
const prepare = () =>
  verified(() => {
    const graph = projectRoutingGraph(data, "public");
    const policy = [...graph.allAdjacency].flatMap(([n, rows]) =>
      rows.map((t) => ({
        f: n,
        t: t.to,
        e: t.edge.id,
        r: t.requiredRooms,
        p: t.passages.map((m) => m.edge.id),
        block: t.blockers.map((b) => b.kind),
      })),
    );
    write("policy", { sourceHash, policy });
    write(
      "model-rooms",
      data.records.map((t) => ({
        key: t.key,
        number: t.number,
        level: t.levelId,
        access: t.access,
        walkable: t.walkable,
        arrival: t.arrivalNodeId,
        stair: t.stair,
        through: pathwayCirculationOwner(data, t),
      })),
    );
    const apertures = new Map(data.doors?.map((d) => [d.id, d]));
    const incident = new Map<string, (typeof data.edges)[number]>();
    for (const e of data.edges)
      if (
        e.kind === "walk" &&
        e.nativeCellId &&
        e.enabled &&
        [e.from, e.to].every((v) =>
          graph.adjacency
            .get(v)
            ?.some(
              (m) =>
                m.edge.id === e.id &&
                !m.passages.length &&
                !m.requiredRooms.length &&
                !m.blockers.length,
            ),
        )
      )
        for (const k of [e.from, e.to])
          incident.set(JSON.stringify([e.nativeCellId, k]), e);
    const holes = createNativeFloorHoleQuery(data),
      outside = createIndoorExclusionQuery(data),
      passages = createDoorPassageQuery(data),
      doors = createNativeDoorApproachQuery(data);
    const lobbies = new Set(
      data.connectors
        ?.filter(
          (o) =>
            o.kind === "elevator" &&
            o.reviewedShaft &&
            o.sourceModelSha256 === data.source.modelSha256,
        )
        .flatMap((o) =>
          o.entrances
            .filter(
              (x) =>
                nodes.get(x.nodeId)?.roomKey === x.roomKey &&
                nodes.get(x.nodeId)?.levelId === x.levelId,
            )
            .map((x) => x.roomKey),
        ),
    );
    const rooms = data.records
      .filter(
        (r) =>
          !r.walkable ||
          r.access === "staff" ||
          r.stair ||
          !pathwayCirculationOwner(data, r),
      )
      .map((r) => {
        const poly = nativeRoomIdentityRings(data, r),
          pts = poly.flat(),
          xs = pts.map((p) => p[0]),
          ys = pts.map((p) => p[1]);
        return {
          key: r.key,
          lobby:
            lobbies.has(r.key) && r.walkable && r.stair && r.access !== "staff",
          poly,
          z: r.elevationFeet,
          x0: Math.min(...xs),
          x1: Math.max(...xs),
          y0: Math.min(...ys),
          y1: Math.max(...ys),
        };
      });
    const fits = new Map<
      string,
      ReturnType<typeof createTwoFootCorridorSupport>
    >();
    const halves = new Map<string, NativeRationalParts>();
    const sides = new Map<string, string>();
    function one([c, a, b, ends, kind]: Request): string {
      const z = a[2],
        level = levels.get(z),
        cell = cells.get(c);
      if (
        !cell ||
        !level ||
        cell.elevationFeet !== z ||
        b[2] !== z ||
        ![...a, ...b].every(Number.isFinite) ||
        (a[0] === b[0] && a[1] === b[1])
      )
        return "identity";
      const via = kind.startsWith("cross:") ? kind.slice(6) : "";
      if (kind === "gap")
        return reviewedCorridorStripSupported(data, c, level, z, [a, b])
          ? "pass"
          : "native";
      if (
        kind !== "corner" &&
        (holes([a, b]).length ||
          outside([a, b]).length ||
          passages(level, [a, b]).some((q) => q.edge.id !== via))
      )
        return "crossing";
      if (!fits.has(c)) {
        const face = nativeCirculationExactCellParts(data, cell);
        if (!face?.length) return "missing";
        fits.set(c, createTwoFootCorridorSupport(face, z));
      }
      const extra: NativeRationalParts = [];
      let viaIds: string[] = [];
      if (via) {
        const d = apertures.get(via),
          edge = data.edges.find((e) => e.id === via);
        if (
          !edge ||
          !d ||
          !edge.enabled ||
          edge.kind !== "door" ||
          d.levelId !== level ||
          d.state !== "connected" ||
          !d.footprintFeet ||
          !d.normalFeet ||
          !d.hostWallNativeElementId ||
          d.nativeElementId !== edge.nativeElementId
        )
          return "cross identity";
        if (
          ![edge.from, edge.to].every((id) =>
            graph.adjacency
              .get(id)
              ?.some(
                (l) =>
                  l.edge.id === via &&
                  !l.requiredRooms.length &&
                  !l.blockers.length &&
                  !l.passages.length,
              ),
          )
        )
          return "cross policy";
        if (!passages(level, [a, b]).some((q) => q.edge.id === via))
          return "finite crossing";
        viaIds = [edge.from, edge.to];
      }
      for (const id of [...ends, ...viaIds]) {
        const node = nodes.get(id),
          key = JSON.stringify([c, id]),
          e = incident.get(key);
        if (
          !node ||
          !e ||
          (!viaIds.includes(id) &&
            ![a, b].some((t) => t.every((x, i) => x === node.pointFeet[i]))) ||
          !cell.roomKeys.includes(node.roomKey)
        )
          return "terminal";
        if (!halves.has(key))
          halves.set(
            key,
            doors(e, new Set([id]))
              .filter((s) => s.z === z)
              .flatMap((v) => v.exactParts ?? []),
          );
        if (viaIds.includes(id) && !halves.get(key)!.length) return "no half";
        extra.push(...halves.get(key)!);
      }
      if (
        !fits.get(c)!(
          [
            [a[0], a[1]],
            [b[0], b[1]],
          ],
          extra,
        )
      )
        return "strip";
      const x0 = Math.min(a[0], b[0]) - 1.1,
        y0 = Math.min(a[1], b[1]) - 1.1,
        x1 = Math.max(a[0], b[0]) + 1.1,
        y1 = Math.max(a[1], b[1]) + 1.1;
      const masks = rooms
        .filter(
          (r) =>
            // An existing reviewed lift lobby can contribute only the
            // terminal shoulder on its own short cross-door segment.
            !(
              via &&
              r.lobby &&
              viaIds.some(
                (id) =>
                  nodes.get(id)?.roomKey === r.key &&
                  [a, b].some((t) =>
                    t.every((x, i) => x === nodes.get(id)!.pointFeet[i]),
                  ),
              ) &&
              Math.hypot(a[0] - b[0], a[1] - b[1]) < 4.2
            ) &&
            Math.abs(r.z - z) < 0.05 &&
            r.x1 >= x0 &&
            r.y1 >= y0 &&
            r.x0 <= x1 &&
            r.y0 <= y1,
        )
        .map((r) => r.poly);
      const body = [
        [
          projectStatedTwoFootWalkingVolume(a, b, rational(z), rational(z), 6)
            .unclippedStatedStripFeet,
        ],
      ];
      if (
        masks.length &&
        nativeRationalOverlay("intersection", body, masks).length
      )
        return "room";
      if (
        nativeRoutingAccessZonesAt(data, z).some(
          (r) => nativeRationalOverlay("intersection", body, r.parts).length,
        )
      )
        return "zone";
      return "pass";
    }
    return (tasks: Request[]) =>
      tasks.map((task, i) => {
        const key = JSON.stringify(task);
        if (!sides.has(key)) {
          try {
            sides.set(key, one(task));
          } catch {
            sides.set(key, "exception");
          }
        }
        if (i % 500 === 0)
          console.log("checked", i, tasks.length, sides.size, Date.now());
        return sides.get(key)!;
      });
  });
const checker = prepare();
function processFile(file: string) {
  const bytes = readFileSync(file),
    tasks: Request[] = JSON.parse(bytes.toString());
  assert(Array.isArray(tasks));
  const results = verified(() => checker(tasks));
  write("answer-tmp", { sourceHash, inputHash: sha(bytes), results });
  renameSync(join(out, "answer-tmp.json"), file + ".checked");
  console.log(
    "complete",
    file,
    results.length,
    results.filter((s) => s === "pass").length,
    Date.now(),
  );
}
if (proposalPath !== "listen") processFile(proposalPath);
else {
  console.log("ready");
  for (let i = 1; i <= 180; i++) {
    const file = join(out, "batch" + i + ".json");
    let wait = 0;
    while (!existsSync(file)) {
      if (existsSync(join(out, "stop")) || wait++ > 3600) process.exit(0);
      await new Promise((r) => setTimeout(r, 450));
    }
    processFile(file);
  }
}
