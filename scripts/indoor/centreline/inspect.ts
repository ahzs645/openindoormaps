import {
  data,
  verified,
  write,
  sourceHash,
  arcHash,
  bytes,
  sha,
} from "../hallway-extension/source";
import {
  nativeCirculationCells,
  nativeCirculationExactCellParts,
} from "../../../app/indoor-project/native-circulation";
import { nativeExactPartsForProposals } from "../../../app/indoor-project/native-exact-planar-topology";
import { nativeRoomIdentityRings } from "../../../app/indoor-project/native-floor-opening-ownership";
import { pathwayCirculationOwner } from "../../../app/indoor-project/reviewed-rotunda-role";
import { createNativeDoorApproachQuery } from "../../../app/indoor-project/native-door-approach";
import { projectRoutingGraph } from "../../../app/indoor-project/routing-graph";
import { nativeRoutingAccessZonesAt } from "../../../app/indoor-project/native-routing-access-zones";
verified(() => {
  const c = nativeCirculationCells(data);
  const g = projectRoutingGraph(data, "public");
  const allowed = data.edges.filter(
    (e) =>
      e.kind === "walk" &&
      e.nativeCellId &&
      e.enabled &&
      [e.from, e.to].every((v) =>
        g.adjacency
          .get(v)
          ?.some(
            (m) =>
              m.edge.id === e.id &&
              !m.passages.length &&
              !m.requiredRooms.length &&
              !m.blockers.length,
          ),
      ),
  );
  const ids = new Set(allowed.map((e) => e.nativeCellId));
  const shapes = c
    .filter((t) => ids.has(t.id))
    .map((t) => [
      t.id,
      t.roomKeys,
      t.elevationFeet,
      nativeExactPartsForProposals(
        nativeCirculationExactCellParts(data, t) ?? [],
      ),
    ]);
  write("faces", shapes);
  write("evidence", {
    sourceHash,
    arcHash,
    cache: sha(bytes),
    eligible: allowed.map((e) => e.id),
  });
  write("levels", data.nativeLevels);
  write("nodes", data.nodes);
  write("edges", data.edges);
  write(
    "rooms",
    data.records.map((r) => ({
      k: r.key,
      id: r.levelId,
      t: r.number,
      n: r.name,
      ok:
        r.walkable &&
        r.access !== "staff" &&
        !r.stair &&
        pathwayCirculationOwner(data, r),
      b: r.building,
      poly: nativeRoomIdentityRings(data, r),
    })),
  );
  write(
    "doors",
    data.doors?.map((d) => [
      d.id,
      d.levelId,
      d.normalFeet,
      d.footprintFeet,
      d.state,
      d.hostWallNativeElementId,
    ]),
  );
  write(
    "zones",
    data.nativeLevels.map((l) => [
      l.id,
      nativeExactPartsForProposals(
        nativeRoutingAccessZonesAt(data, l.elevationFeet).flatMap(
          (q) => q.parts,
        ),
      ),
    ]),
  );
  console.log("rooms, cells", data.records.length, shapes.length);
  const caps = new Map();
  const doors = createNativeDoorApproachQuery(data);
  for (const e of allowed)
    for (const v of [e.from, e.to]) {
      const key = JSON.stringify([e.nativeCellId, v]);
      if (caps.has(key) || !v.startsWith("door:")) continue;
      const parts = doors(e, new Set([v]))
        .filter((q) => q.z === e.pointsFeet[0][2])
        .flatMap((q) => q.exactParts ?? []);
      if (parts.length) caps.set(key, nativeExactPartsForProposals(parts));
    }
  write("caps", Object.fromEntries(caps));
  console.log("caps", caps.size);
});
