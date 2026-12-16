import {
  nativeSlabJoinClosures,
  NATIVE_SLAB_JOIN_TOLERANCE_FEET,
} from "../../../app/indoor-project/native-slab-join-closures";
/** Optional, explicit survey of seams between two parts of one indoor face.
 * Check raw and joined slab support independently. No geometry in the imported
 * dataset, host masks, adjacency or cache is modified. */
import { data, verified, write, out } from "../hallway-extension/source";
import {
  nativeCirculationCells,
  nativeCirculationExactCellParts,
} from "../../../app/indoor-project/native-circulation";
import { nativeExactPartsForProposals } from "../../../app/indoor-project/native-exact-planar-topology";
import { createNativeFloorHoleQuery } from "../../../app/indoor-project/walking-support";
import { createDoorPassageQuery } from "../../../app/indoor-project/route-passages";
import {
  nativeRationalOverlay as overlay,
  rational,
  type NativeRationalOverlayInput as Parts,
} from "../../../app/indoor-project/native-rational-overlay";
import { nativeRationalIntersectionOperand as local } from "../../../app/indoor-project/native-rational-intersection-broadphase";
import { projectStatedTwoFootWalkingVolume } from "../../../app/indoor-project/native-stepped-stair-v2-walking-volume";
import { nativeRoomIdentityRings } from "../../../app/indoor-project/native-floor-opening-ownership";
import { pathwayCirculationOwner } from "../../../app/indoor-project/reviewed-rotunda-role";
import { nativeRoutingAccessZonesAt } from "../../../app/indoor-project/native-routing-access-zones";
import { createNativeIndoorEnvelopeIndex } from "../../../app/indoor-project/native-indoor-envelopes";
import { createNativeRoutingMaterialQuery } from "../../../app/indoor-project/native-routing-material";
import { createNativeExactBoundaryMaterialQuery } from "../../../app/indoor-project/native-boundary-material";
import { indoorExclusionParts } from "../../../app/indoor-project/indoor-exclusions";
import { nativeAuthoredStairTreads } from "../../../app/indoor-project/native-authored-stair-treads";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
type P = [number, number, number];
verified(() => {
  const rows = JSON.parse(
    readFileSync(join(out, "inspection.json"), "utf8"),
  ) as [
    [number, number, number, string, string, string | null, P[]],
    string[][],
  ][];
  const reports = [];
  const joins = new Map<number, ReturnType<typeof nativeSlabJoinClosures>>();
  const cells = nativeCirculationCells(data),
    source = data.source.modelSha256;
  assert(
    data.walkingSupport?.sourceModelSha256 === source &&
      data.nativeMaterialSections?.sourceModelSha256 === source &&
      data.stairDisplay?.sourceModelSha256 === source,
  );
  const envelopes = createNativeIndoorEnvelopeIndex(
    data.nativeIndoorEnvelopes,
    source,
  );
  const materials = createNativeRoutingMaterialQuery(data),
    boundary = createNativeExactBoundaryMaterialQuery(data);
  const treads = nativeAuthoredStairTreads(
    data.nativeSourceStairMaterials?.authoredTreadRoles,
    source,
  );
  const steps = [...treads.values()].flat();
  for (const f of data.stairDisplay.sourceFlights ?? [])
    steps.push(...f.treads);
  const seen = new Set<string>();
  for (const [row, checks] of rows) {
    const [cost, u, v, c, node, leaf, pts] = row;
    if (
      seen.has(node) ||
      checks[0][0] !== "strip" ||
      checks.slice(1).some((q) => q.some((t) => t !== "pass"))
    )
      continue;
    const ce = cells.find((r) => r.id === c)!,
      face = nativeCirculationExactCellParts(data, ce)!;
    const [a, b] = pts,
      z = a[2],
      level = data.nativeLevels.find((l) => l.elevationFeet === z)!.id;
    const id = node.slice(0, node.lastIndexOf(":")),
      door = data.doors!.find((d) => d.id === id),
      edge = data.edges.find((e) => e.id === id);
    const sourceNode = data.nodes.find((n) => n.id === node);
    if (
      !door?.hostWallNativeElementId ||
      door.state !== "connected" ||
      !edge?.enabled ||
      edge.kind !== "door" ||
      ![edge.from, edge.to].includes(node) ||
      !sourceNode ||
      !ce.roomKeys.includes(sourceNode.roomKey) ||
      !sourceNode.pointFeet.every((p, i) => p === a[i])
    )
      continue;
    const body = overlay("union", [
      [
        projectStatedTwoFootWalkingVolume(a, b, rational(z), rational(z), 6)
          .unclippedStatedStripFeet,
      ],
    ]);
    const gap = overlay("difference", body, face);
    const failures: string[] = [];
    const report = {
      node,
      cost,
      u,
      v,
      c,
      leaf,
      pts,
      failures,
      maxWidthFeet: 0,
      rawSlab: false,
      joinedSlab: false,
      reviewOnly: false,
    };
    function veto(key: string, parts: Parts) {
      const relevant = local(body, parts);
      if (relevant.length && overlay("intersection", body, relevant).length)
        failures.push(key);
    }
    if (!gap.length || gap.length > 2) failures.push("shape");
    for (const part of nativeExactPartsForProposals(gap)) {
      const ring = part[0],
        [x, y] = ring[0],
        len = ([a, b]: number[]) => Math.hypot(a - x, b - y),
        q = ring.reduce((p, t) => (len(p) > len(t) ? p : t));
      const d = len(q),
        nx = (q[1] - y) / d,
        ny = (x - q[0]) / d;
      const width = Math.max(
        ...ring.map(([a, b]) => Math.abs((a - x) * nx + (b - y) * ny)),
      );
      report.maxWidthFeet = Math.max(report.maxWidthFeet, width);
      if (
        part.length !== 1 ||
        !(width < NATIVE_SLAB_JOIN_TOLERANCE_FEET) ||
        !(d > 0 && d < 3.6) ||
        ring.some((p) => Math.hypot(p[0] - a[0], p[1] - a[1]) > 3)
      )
        failures.push("extent");
      if (failures.length) continue;
      // Require positive width strips on opposite sides within the identical native face.
      for (const sign of [-1, 1]) {
        const shift = (p: number[], k: number): [number, number] => [
          p[0] + sign * k * nx,
          p[1] + sign * k * ny,
        ];
        const side = [
          [
            [
              shift(ring[0], 0.000001),
              shift(q, 0.000001),
              shift(q, 0.025),
              shift(ring[0], 0.025),
            ],
          ],
        ];
        if (overlay("difference", side, face).length) failures.push("side");
      }
    }
    if (!failures.length) {
      const envelope = envelopes.parts(z);
      if (overlay("intersection", gap, envelope).length)
        failures.push("not solely envelope");
      const slabs = data.walkingSupport.floors
        .filter(
          (f) =>
            ce.nativeFloorIds.includes(f.nativeElementId) &&
            f.elevationFeet === z,
        )
        .flatMap((f) => f.partsFeet ?? [f.ringsFeet]);
      const original = data.walkingSupport.floors
        .filter((f) => f.elevationFeet === z)
        .map((f) => ({
          nativeElementId: f.nativeElementId,
          partsFeet: f.partsFeet ?? [f.ringsFeet],
        }));
      if (!joins.has(z)) joins.set(z, nativeSlabJoinClosures(original));
      const exact = joins.get(z)!;
      report.rawSlab =
        !!slabs.length && !overlay("difference", body, slabs).length;
      report.joinedSlab =
        !!slabs.length && !overlay("difference", body, slabs, exact).length;
      if (!report.joinedSlab) {
        if (
          !slabs.length ||
          overlay("difference", body, slabs, exact, gap).length
        )
          failures.push("slab");
        report.reviewOnly = true;
      }
      console.log(
        "support",
        report.rawSlab,
        report.joinedSlab,
        report.reviewOnly,
      );

      if (
        createNativeFloorHoleQuery(data)([a, b]).length ||
        createDoorPassageQuery(data)(level, [a, b]).length
      )
        failures.push("hole or passage");
      for (const h of [undefined, z + 0.1, z + 4]) {
        const m = materials(z, h);
        veto("materials", [
          ...m.parts.map((r) => r.rings),
          ...(m.derivedParts ?? []),
          ...data.walls
            .filter(
              (w) =>
                w.levelId === level &&
                (!m.known.has(w.nativeElementId) ||
                  (w.reviewPatchId && m.present.has(w.nativeElementId))),
            )
            .flatMap(boundary),
        ]);
      }
      veto(
        "door",
        data
          .doors!.filter((d) => d.levelId === level && d.footprintFeet)
          .map((d) => [d.footprintFeet!]),
      );
      veto(
        "fixture",
        (data.circulationGeometry?.fixtures ?? [])
          .filter((f) => f.elevationFeet === z)
          .map((f) => f.ringsFeet),
      );
      veto(
        "stairs",
        steps
          .filter((t) => t.elevationFeet > z + 0.05 && t.elevationFeet < z + 6)
          .map((t) => [t.ringFeet]),
      );
      veto("exclusion", indoorExclusionParts(data, z));
      veto(
        "room",
        data.records
          .filter(
            (r) =>
              r.levelId === level &&
              (!r.walkable ||
                r.stair ||
                r.access === "staff" ||
                !pathwayCirculationOwner(data, r)),
          )
          .map((r) => nativeRoomIdentityRings(data, r)),
      );
      veto(
        "access",
        nativeRoutingAccessZonesAt(data, z).flatMap((t) => t.parts),
      );
      for (const other of cells)
        if (other.elevationFeet === z && other.id !== c) {
          const peer = nativeCirculationExactCellParts(data, other);
          if (!peer) failures.push("unknown neighbor");
          else veto("other cell", peer);
        }
    }
    reports.push(report);
    console.log(node, v, report.maxWidthFeet, [...new Set(failures)]);
    if (!failures.length) seen.add(node);
  }
  write("seam-checks", reports);
});
