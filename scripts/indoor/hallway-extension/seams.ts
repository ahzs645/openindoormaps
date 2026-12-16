import {
  nativeCirculationExactIndex,
  type NativeCirculationCell,
} from "../../../app/indoor-project/native-circulation";
import { nativeExactPartsForProposals } from "../../../app/indoor-project/native-exact-planar-topology";
import { nativeRationalIntersectionOperand } from "../../../app/indoor-project/native-rational-intersection-broadphase";
import { nativeRoutingAccessZonesAt } from "../../../app/indoor-project/native-routing-access-zones";
import { createNativeExactRoutingAuthority } from "../../../app/indoor-project/native-exact-routing-authority";
import { routingCalculationValue } from "../../../app/indoor-project/routing-cache";
import {
  nativeRationalOverlay,
  rational,
  type NativeRationalParts,
} from "../../../app/indoor-project/native-rational-overlay";
import { projectStatedTwoFootWalkingVolume } from "../../../app/indoor-project/native-stepped-stair-v2-walking-volume";
import type { IndoorDataset } from "../../../app/indoor-project/contract";
import type { SharedGuidePoint as Point } from "../../../app/indoor-project/shared-corridor-guides";

/** Only nominate narrow discrepancies near the original terminal. Size is
 * never authority. The full exact deficit must independently be indoor slab
 * outside every material, other face, fixture, tread, zone and door mask. */
export function proveSeam(
  data: IndoorDataset,
  cell: NativeCirculationCell,
  face: NativeRationalParts,
  parts: NativeRationalParts,
  p: Point[],
) {
  const index = nativeCirculationExactIndex(data);
  if (!index || !data.circulationGeometry || !parts.length) return [];
  const z = cell.elevationFeet;
  const body = p
    .slice(1)
    .map((b, i) => [
      projectStatedTwoFootWalkingVolume(p[i], b, rational(z), rational(z), 6)
        .unclippedStatedStripFeet,
    ]);
  const gap = nativeRationalOverlay("difference", body, face, parts);
  if (!gap.length) return [];
  for (const part of nativeExactPartsForProposals(gap)) {
    const ring = part[0];
    if (!ring?.length || part.length !== 1) return [];
    if (
      ![p[0], p.at(-1)!].some((v) =>
        ring.every((q) => Math.hypot(q[0] - v[0], q[1] - v[1]) < 4),
      )
    )
      return [];
    const [x, y] = ring[0];
    const length = ([a, b]: [number, number]) => Math.hypot(a - x, b - y);
    const [u, v] = ring.reduce((a, b) => (length(a) > length(b) ? a : b));
    if (
      ring.some(
        ([a, b]) =>
          Math.abs((a - x) * (v - y) - (b - y) * (u - x)) >
          1e-7 * Math.hypot(u - x, v - y),
      )
    )
      return [];
  }
  const exact = routingCalculationValue(
    data,
    "native-exact-routing-authority",
    () => createNativeExactRoutingAuthority(data),
  );
  const floor = exact(z, gap);
  if (!floor.length || nativeRationalOverlay("difference", gap, floor).length) {
    console.log("insufficient native support", cell.id, p[0][0], p.at(-1)![0]);
    return [];
  }
  for (const neighbor of data.circulationGeometry.cells) {
    if (neighbor.elevationFeet !== z || neighbor.id === cell.id) continue;
    const other = neighbor.exactFaceId && index.parts(neighbor.exactFaceId);
    if (!other) return [];
    const local = nativeRationalIntersectionOperand(gap, other);
    if (
      local.length &&
      nativeRationalOverlay("intersection", gap, local).length
    ) {
      console.log("foreign face", cell.id, neighbor.id);
      return [];
    }
  }
  for (const zone of nativeRoutingAccessZonesAt(data, z))
    if (nativeRationalOverlay("intersection", gap, zone.parts).length)
      return [];
  return gap;
}
